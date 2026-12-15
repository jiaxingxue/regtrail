/**
 * Persistent job queue (contracts/job-protocol.md §3–§4, §6). Implements the contract `JobSource` so the embedded
 * runner uses exactly the same lease/heartbeat/result semantics as remote runners over HTTP.
 * All state lives in SQLite: a gateway restart loses nothing; leases simply expire and are re-offered.
 */
import { EventEmitter } from 'node:events';
import type {
  AttestationLabel,
  JobLease,
  JobSource,
  RulesApi,
  RunComputation,
  SignedRunnerResult,
} from '@regtrail/contracts';
import type { GatewayConfig } from '../config.js';
import { canonicalJson, deriveRunnerKey, verifyResultSignature } from '../crypto.js';
import type { JobRow, Repos } from '../db/repos.js';
import type { Ids } from '../ids.js';
import type { Logger } from '../log.js';

export class JobError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'JobError';
  }
}

export const ATTESTATION_RANK: Record<AttestationLabel, number> = {
  demo: 0,
  'partner-attested': 1,
  'bank-executed': 2,
};

export interface JobQueueDeps {
  repos: Repos;
  rules: Pick<RulesApi, 'resultHash'>;
  config: GatewayConfig;
  now: () => Date;
  ids: Ids;
  log: Logger;
  /** Called after a job reaches a terminal state (done / failed / canceled) so the run can be settled. */
  onJobSettled: (runId: string) => void;
}

export interface JobQueue extends JobSource {
  /** Runner-scoped variants used by the HTTP routes: 409 unless the job is leased to `runnerId`. */
  heartbeatAs(runnerId: string | null, jobId: string, leaseId: string): Promise<{ leaseExpiresAt: string }>;
  submitAs(
    runnerId: string | null,
    jobId: string,
    leaseId: string,
    signed: SignedRunnerResult,
  ): Promise<{ accepted: true; runId: string }>;
  failAs(runnerId: string | null, jobId: string, leaseId: string, code: string, message: string): Promise<void>;
  /** Wake long-pollers (called after jobs are inserted). */
  notify(): void;
  /** Re-queue expired leases, time out stale jobs, detect unclaimed (offline) jobs. Returns affected run ids. */
  sweep(): string[];
  /** Mark all open jobs of a run canceled. */
  cancelRun(runId: string): void;
  close(): void;
}

export function createJobQueue(deps: JobQueueDeps): JobQueue {
  const { repos, config, log } = deps;
  const events = new EventEmitter();
  events.setMaxListeners(1000);
  let closed = false;
  const iso = (ms: number) => new Date(ms).toISOString();
  const nowIso = () => deps.now().toISOString();

  function waitForSignal(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        events.off('enqueued', done);
        events.off('close', done);
        resolve();
      };
      const timer = setTimeout(done, ms);
      events.once('enqueued', done);
      events.once('close', done);
    });
  }

  function tryClaim(runnerId: string): JobLease | null {
    const runner = repos.runners.get(runnerId);
    if (!runner || runner.status !== 'active') throw new JobError(401, 'UNAUTHENTICATED', 'unknown or revoked runner');
    const now = deps.now();
    repos.runners.touch(runnerId, now.toISOString());
    const candidates = repos.jobs.queuedFor(runnerId, runner.embedded ? null : runner.tenantId);
    for (const job of candidates) {
      if (!job.partners.every((p) => runner.partners.includes(p))) continue; // never offer out-of-scope partners
      const run = repos.runs.get(job.runId);
      if (!run || run.status === 'canceled' || run.status === 'failed' || run.status === 'completed') {
        repos.jobs.setStatus(job.jobId, 'canceled', now.toISOString(), { clearLease: true });
        continue;
      }
      const attempt = job.attempt + 1;
      const spec = { ...job.spec, attempt };
      const leaseId = deps.ids.id('lease');
      const leaseExpiresAt = iso(now.getTime() + config.leaseMs);
      if (!repos.jobs.lease(job.jobId, leaseId, leaseExpiresAt, spec, attempt, now.toISOString())) continue;
      if (run.status === 'queued') repos.runs.update(run.runId, { status: 'running' }, now.toISOString());
      log.info('job leased', { jobId: job.jobId, runId: job.runId, runnerId, attempt });
      return { job: spec, leaseId, leaseExpiresAt };
    }
    return null;
  }

  function currentLease(runnerId: string | null, jobId: string, leaseId: string): JobRow {
    const job = repos.jobs.get(jobId);
    if (!job) throw new JobError(404, 'NOT_FOUND', 'unknown job');
    if (runnerId !== null && job.runnerId !== runnerId)
      throw new JobError(409, 'LEASE_LOST', 'job is not leased to this runner');
    if (job.status !== 'leased' || job.leaseId !== leaseId) throw new JobError(409, 'LEASE_LOST', 'lease lost');
    return job;
  }

  async function heartbeatAs(runnerId: string | null, jobId: string, leaseId: string) {
    const job = currentLease(runnerId, jobId, leaseId);
    const now = deps.now();
    const leaseExpiresAt = iso(now.getTime() + config.leaseMs);
    if (!repos.jobs.extendLease(job.jobId, leaseId, leaseExpiresAt, now.toISOString())) {
      throw new JobError(409, 'LEASE_LOST', 'lease lost');
    }
    repos.runners.touch(job.runnerId, now.toISOString());
    return { leaseExpiresAt };
  }

  async function submitAs(runnerId: string | null, jobId: string, leaseId: string, signed: SignedRunnerResult) {
    const existing = repos.jobs.get(jobId);
    if (!existing) throw new JobError(404, 'NOT_FOUND', 'unknown job');
    // Idempotent re-post of the same accepted result.
    if (existing.status === 'done' && existing.result && signed && existing.result.signature === signed.signature) {
      if (runnerId === null || existing.runnerId === runnerId)
        return { accepted: true as const, runId: existing.runId };
    }
    // 1. lease current and owned by this runner
    const job = currentLease(runnerId, jobId, leaseId);
    const runner = repos.runners.get(job.runnerId);
    if (!runner || runner.status !== 'active') throw new JobError(401, 'UNAUTHENTICATED', 'unknown or revoked runner');
    // 2. signature with the runner's derived key
    const key = deriveRunnerKey(config.runnerKey, runner.runnerId, runner.keyVersion);
    if (!signed || typeof signed !== 'object' || !signed.result || !verifyResultSignature(signed, key)) {
      throw new JobError(422, 'SIGNATURE_INVALID', 'result signature is invalid');
    }
    const r = signed.result;
    const c: RunComputation | undefined = r.computation;
    // 3. result matches what the gateway issued
    if (!c || r.jobId !== job.jobId || r.runnerId !== job.runnerId || c.runId !== job.runId) {
      throw new JobError(422, 'SCOPE_MISMATCH', 'result does not match the issued job');
    }
    if (c.kind !== job.spec.kind || canonicalJson(c.scope) !== canonicalJson(job.spec.scope)) {
      throw new JobError(422, 'SCOPE_MISMATCH', 'result scope does not match the issued scope');
    }
    if (!(c.partners ?? []).every((p) => job.partners.includes(p.partnerId))) {
      throw new JobError(422, 'SCOPE_MISMATCH', 'result covers partners that were not issued');
    }
    // 4. result hash recomputes
    const { resultHash, ...rest } = c;
    if (deps.rules.resultHash(rest) !== resultHash)
      throw new JobError(422, 'RESULT_HASH_MISMATCH', 'resultHash does not recompute');
    // 5. attestation <= registered attestation
    if (
      !(r.attestation in ATTESTATION_RANK) ||
      ATTESTATION_RANK[r.attestation] > ATTESTATION_RANK[runner.attestation]
    ) {
      throw new JobError(422, 'ATTESTATION_INVALID', 'attestation exceeds the runner registration');
    }
    const at = nowIso();
    repos.jobs.setStatus(job.jobId, 'done', at, { result: signed, error: null, clearLease: true });
    repos.runners.touch(runner.runnerId, at, r.runnerVersion);
    log.info('job result accepted', {
      jobId: job.jobId,
      runId: job.runId,
      runnerId: runner.runnerId,
      rowCount: c.rowCount,
    });
    deps.onJobSettled(job.runId);
    return { accepted: true as const, runId: job.runId };
  }

  async function failAs(runnerId: string | null, jobId: string, leaseId: string, code: string, message: string) {
    const job = currentLease(runnerId, jobId, leaseId);
    const error = { code: String(code || 'RUNNER_ERROR').slice(0, 64), message: String(message ?? '').slice(0, 300) };
    const at = nowIso();
    if (job.attempt < job.maxAttempts) {
      repos.jobs.setStatus(job.jobId, 'queued', at, { error, clearLease: true });
      log.warn('job failed; re-queued', { jobId, runId: job.runId, attempt: job.attempt, code: error.code });
      events.emit('enqueued');
    } else {
      repos.jobs.setStatus(job.jobId, 'failed', at, { error, clearLease: true });
      log.warn('job failed permanently', { jobId, runId: job.runId, attempt: job.attempt, code: error.code });
      deps.onJobSettled(job.runId);
    }
  }

  function sweep(): string[] {
    const now = deps.now();
    const nowMs = now.getTime();
    const at = now.toISOString();
    const affected = new Set<string>();
    let requeued = false;
    for (const job of repos.jobs.listByStatus(['queued', 'leased'])) {
      const issuedMs = Date.parse(job.issuedAt);
      if (nowMs - issuedMs > config.jobTimeoutMs) {
        repos.jobs.setStatus(job.jobId, 'failed', at, {
          error: {
            code: 'RUNNER_TIMEOUT',
            message: `job timed out after ${Math.round(config.jobTimeoutMs / 60000)} min`,
          },
          clearLease: true,
        });
        affected.add(job.runId);
        continue;
      }
      if (job.status === 'leased' && job.leaseExpiresAt && Date.parse(job.leaseExpiresAt) < nowMs) {
        if (job.attempt < job.maxAttempts) {
          repos.jobs.setStatus(job.jobId, 'queued', at, {
            error: { code: 'LEASE_EXPIRED', message: 'lease expired; re-queued' },
            clearLease: true,
          });
          requeued = true;
          log.warn('lease expired; job re-queued', { jobId: job.jobId, runId: job.runId, attempt: job.attempt });
        } else {
          repos.jobs.setStatus(job.jobId, 'failed', at, {
            error: { code: 'RUNNER_TIMEOUT', message: 'lease expired on the last attempt' },
            clearLease: true,
          });
          affected.add(job.runId);
        }
        continue;
      }
      if (job.status === 'queued' && job.attempt === 0 && nowMs - issuedMs > config.claimTimeoutMs) {
        repos.jobs.setStatus(job.jobId, 'failed', at, {
          error: { code: 'RUNNER_OFFLINE', message: 'job was not claimed in time' },
          clearLease: true,
        });
        affected.add(job.runId);
      }
    }
    if (requeued) events.emit('enqueued');
    for (const runId of affected) deps.onJobSettled(runId);
    return [...affected];
  }

  return {
    async claim(runnerId, waitMs) {
      const deadline = Date.now() + Math.max(0, waitMs);
      for (;;) {
        if (closed) return null;
        const lease = tryClaim(runnerId);
        if (lease) return lease;
        const remaining = deadline - Date.now();
        if (remaining <= 0) return null;
        await waitForSignal(Math.min(remaining, 1000));
      }
    },
    heartbeat: (jobId, leaseId) => heartbeatAs(null, jobId, leaseId),
    submit: (jobId, leaseId, signed) => submitAs(null, jobId, leaseId, signed),
    fail: (jobId, leaseId, code, message) => failAs(null, jobId, leaseId, code, message),
    heartbeatAs,
    submitAs,
    failAs,
    notify: () => events.emit('enqueued'),
    sweep,
    cancelRun(runId) {
      const at = nowIso();
      for (const j of repos.jobs.listByRun(runId)) {
        if (j.status === 'queued' || j.status === 'leased')
          repos.jobs.setStatus(j.jobId, 'canceled', at, { clearLease: true });
      }
    },
    close() {
      closed = true;
      events.emit('close');
    },
  };
}
