/**
 * Run orchestration: routing (job-protocol.md §4), job creation, completion (merge + ledger), events.
 */
import { EventEmitter } from 'node:events';
import {
  DEMO_PARTNERS,
  type ErrorCode,
  type JobSpec,
  type PartnerId,
  type PopulationSpec,
  type RulesApi,
  type RunComputation,
  type RunRecord,
  type RunTrigger,
  type TestScope,
} from '@regtrail/contracts';
import type { GatewayConfig } from '../config.js';
import type { JobRow, Repos, RunnerRow, RunRow } from '../db/repos.js';
import type { Db } from '../db/index.js';
import type { Ids } from '../ids.js';
import { errFields, type Logger } from '../log.js';
import { createJobQueue, type JobQueue } from '../jobs/queue.js';
import { kriMonthRows } from './kri-history.js';

export const EMBEDDED_RUNNER_ID = 'embedded-demo';
export const EMBEDDED_RUNNER_NAME = 'Ridgeline demo runner';
/** Tenant id used for the single global embedded runner row (it serves every tenant's embedded jobs). */
export const EMBEDDED_TENANT = '*';

const TERMINAL = new Set(['completed', 'failed', 'canceled']);
const ERROR_CODES = new Set<ErrorCode>([
  'UNAUTHENTICATED',
  'FORBIDDEN',
  'NOT_FOUND',
  'BAD_REQUEST',
  'SCOPE_AMBIGUOUS',
  'SCOPE_UNRECOGNIZED',
  'RUNNER_OFFLINE',
  'RUNNER_TIMEOUT',
  'SIGNATURE_INVALID',
  'JIRA_ERROR',
  'INTERNAL',
]);

export type RunListener = (run: RunRecord) => void;

export interface CreateRunInput {
  tenantId: string;
  scope: TestScope;
  trigger: RunTrigger;
  issueKey?: string;
}

export interface RunService {
  queue: JobQueue;
  /** Creates the run + one job per routed runner. A run that cannot be routed is returned already `failed`. */
  createRun(input: CreateRunInput): RunRecord;
  get(runId: string): RunRow | undefined;
  getForTenant(tenantId: string, runId: string): RunRow | undefined;
  /** Listener gets every run that reaches a terminal state (completed, failed or canceled). Returns unsubscribe. */
  onCompleted(listener: RunListener): () => void;
  /** Resolves with the run once terminal, or its current state after `timeoutMs`. */
  waitForRun(runId: string, timeoutMs: number): Promise<RunRecord | undefined>;
  /** Re-evaluate a run after one of its jobs settled. */
  settle(runId: string): void;
  cancelRun(runId: string, reason?: string): void;
  /** Settle every non-terminal run (startup). */
  settleAll(): void;
  close(): void;
}

export interface RunServiceDeps {
  db: Db;
  repos: Repos;
  rules: Pick<RulesApi, 'mergeComputations' | 'resultHash'>;
  config: GatewayConfig;
  now: () => Date;
  ids: Ids;
  log: Logger;
}

/** "3:02 pm PT" (same PT day as now) or "Dec 14, 3:02 pm PT". */
export function formatPt(at: Date, now: Date): string {
  const tz = 'America/Los_Angeles';
  const day = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(d);
  const time = new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit', hour12: true })
    .format(at)
    .replace(/\s?([AP])M$/i, (_m, a: string) => ` ${a.toLowerCase()}m`);
  if (day(at) === day(now)) return `${time} PT`;
  const date = new Intl.DateTimeFormat('en-US', { timeZone: tz, month: 'short', day: 'numeric' }).format(at);
  return `${date}, ${time} PT`;
}

export function offlineMessage(runner: Pick<RunnerRow, 'name' | 'lastSeenAt'>, now: Date): string {
  return runner.lastSeenAt
    ? `${runner.name} offline since ${formatPt(new Date(runner.lastSeenAt), now)}`
    : `${runner.name} has not connected yet`;
}

function partnerName(id: PartnerId): string {
  return DEMO_PARTNERS.find((p) => p.id === id)?.name ?? id;
}

export function createRunService(deps: RunServiceDeps): RunService {
  const { repos, config, log } = deps;
  const events = new EventEmitter();
  events.setMaxListeners(1000);
  const nowIso = () => deps.now().toISOString();

  const queue = createJobQueue({
    repos,
    rules: deps.rules,
    config,
    now: deps.now,
    ids: deps.ids,
    log,
    onJobSettled: (runId) => settle(runId),
  });

  let closed = false;

  function emit(runId: string) {
    if (closed) return;
    const run = repos.runs.get(runId);
    if (!run) return;
    for (const l of events.listeners('completed') as RunListener[]) {
      try {
        l(run);
      } catch (e) {
        log.error('run listener failed', { runId, ...errFields(e) });
      }
    }
  }

  function failRun(runId: string, code: ErrorCode, message: string) {
    queue.cancelRun(runId);
    const at = nowIso();
    repos.runs.update(runId, { status: 'failed', error: { code, message }, completedAt: at }, at);
    log.warn('run failed', { runId, code, message });
    emit(runId);
  }

  function failureMessage(job: JobRow): { code: ErrorCode; message: string } {
    const runner = repos.runners.get(job.runnerId);
    const name = runner?.name ?? job.runnerId;
    const code = (job.error?.code ?? 'INTERNAL') as ErrorCode;
    if (code === 'RUNNER_OFFLINE' || (code as string) === 'LEASE_EXPIRED') {
      return { code: 'RUNNER_OFFLINE', message: runner ? offlineMessage(runner, deps.now()) : `${name} offline` };
    }
    if (code === 'RUNNER_TIMEOUT')
      return { code, message: `${name} did not finish in time (${job.error?.message ?? 'timeout'})` };
    return {
      code: ERROR_CODES.has(code) ? code : 'INTERNAL',
      message: `${name} reported ${job.error?.code ?? 'an error'}${job.error?.message ? `: ${job.error.message}` : ''}`,
    };
  }

  function complete(run: RunRow, jobs: JobRow[]) {
    const parts = jobs.map((j) => j.result!.result.computation);
    let merged: RunComputation;
    try {
      merged = parts.length === 1 ? parts[0]! : deps.rules.mergeComputations(parts);
    } catch (e) {
      log.error('merge failed', { runId: run.runId, ...errFields(e) });
      failRun(run.runId, 'INTERNAL', 'could not merge runner results');
      return;
    }
    const runners = jobs.map((j) => ({
      runnerId: j.result!.result.runnerId,
      runnerName: j.result!.result.runnerName,
      attestation: j.result!.result.attestation,
      partners: j.partners,
    }));
    const at = nowIso();
    // CLAUDE.md #7: every run records these fields in the hash-chained ledger.
    const payload = {
      runId: run.runId,
      kind: run.kind,
      rulePackVersion: merged.rulePackVersion,
      calendarVersion: merged.calendarVersion,
      asOf: merged.asOf,
      populationQueryHash: merged.populationQueryHash,
      rowCount: merged.rowCount,
      sampleSeed: merged.sample?.seed ?? null,
      resultHash: merged.resultHash,
      runnerId: runners.map((r) => r.runnerId).join(','),
      attestation: runners.map((r) => r.attestation).join(','),
      runners: jobs.map((j) => ({
        runnerId: j.result!.result.runnerId,
        attestation: j.result!.result.attestation,
        connector: j.result!.result.connector,
        runnerVersion: j.result!.result.runnerVersion,
        partners: j.partners,
        resultHash: j.result!.result.computation.resultHash,
        populationQueryHash: j.result!.result.computation.populationQueryHash,
      })),
    };
    deps.db.transaction(() => {
      const entry = repos.ledger.append(run.tenantId, 'run', run.runId, payload, at);
      repos.runs.update(
        run.runId,
        { status: 'completed', result: merged, runners, error: null, ledgerHash: entry.hash, completedAt: at },
        at,
      );
      if (run.kind === 'monitor') repos.kriMonths.upsertMany(run.tenantId, kriMonthRows(run.runId, merged));
    })();
    log.info('run completed', { runId: run.runId, resultHash: merged.resultHash, rowCount: merged.rowCount });
    emit(run.runId);
  }

  function settle(runId: string) {
    const run = repos.runs.get(runId);
    if (!run || TERMINAL.has(run.status)) return;
    const jobs = repos.jobs.listByRun(runId);
    const failed = jobs.find((j) => j.status === 'failed');
    if (failed) {
      const { code, message } = failureMessage(failed);
      failRun(runId, code, message);
      return;
    }
    if (jobs.length && jobs.every((j) => j.status === 'done')) complete(run, jobs);
  }

  function route(tenantId: string, partners: PartnerId[], demoEnabled: boolean) {
    const runners = repos.runners.listByTenant(tenantId).filter((r) => !r.embedded && r.status === 'active');
    const byRunner = new Map<string, { runner: RunnerRow | null; partners: PartnerId[] }>();
    const unrouted: PartnerId[] = [];
    for (const partner of partners) {
      const cands = runners
        .filter((r) => r.partners.includes(partner))
        .sort((a, b) => b.priority - a.priority || (b.lastSeenAt ?? '').localeCompare(a.lastSeenAt ?? ''));
      const chosen = cands[0];
      const key = chosen ? chosen.runnerId : demoEnabled ? EMBEDDED_RUNNER_ID : null;
      if (!key) {
        unrouted.push(partner);
        continue;
      }
      const slot = byRunner.get(key) ?? { runner: chosen ?? null, partners: [] };
      slot.partners.push(partner);
      byRunner.set(key, slot);
    }
    return { byRunner, unrouted };
  }

  function createRun(input: CreateRunInput): RunRecord {
    const now = deps.now();
    const at = now.toISOString();
    const settings = repos.tenants.getSettings(input.tenantId);
    const partners = input.scope.partners.length ? [...new Set(input.scope.partners)] : DEMO_PARTNERS.map((p) => p.id);
    const scope: TestScope = { ...input.scope, partners };
    const runId = deps.ids.runId();
    const trigger: RunTrigger = { ...input.trigger, ...(input.issueKey ? { issueKey: input.issueKey } : {}) };
    const { byRunner, unrouted } = route(input.tenantId, partners, settings.demoRunnerEnabled);
    const embedded = repos.runners.get(EMBEDDED_RUNNER_ID);

    const planned = [...byRunner.entries()].map(([runnerId, slot]) => ({
      runnerId,
      runnerName: slot.runner?.name ?? embedded?.name ?? EMBEDDED_RUNNER_NAME,
      attestation: slot.runner?.attestation ?? ('demo' as const),
      partners: slot.partners,
    }));

    const run: RunRow = {
      runId,
      tenantId: input.tenantId,
      status: 'queued',
      kind: scope.kind,
      scope,
      trigger,
      createdAt: at,
      updatedAt: at,
      issueKey: input.issueKey ?? trigger.issueKey ?? null,
      completedAt: null,
      runners: planned,
    };

    let error: { code: ErrorCode; message: string } | undefined;
    if (unrouted.length) {
      error = {
        code: 'RUNNER_OFFLINE',
        message: `no runner is registered for ${unrouted.map(partnerName).join(', ')} and the demo runner is disabled`,
      };
    } else {
      for (const slot of byRunner.values()) {
        const r = slot.runner;
        if (r && (!r.lastSeenAt || now.getTime() - Date.parse(r.lastSeenAt) > config.runnerOfflineMs)) {
          error = { code: 'RUNNER_OFFLINE', message: offlineMessage(r, now) };
          break;
        }
      }
    }

    if (error) {
      run.status = 'failed';
      run.error = error;
      run.completedAt = at;
      repos.runs.insert(run);
      log.warn('run not routed', { runId, code: error.code, message: error.message });
      setImmediate(() => emit(runId));
      return run;
    }

    const jobs: JobRow[] = [...byRunner.entries()].map(([runnerId, slot]) => {
      const jobId = deps.ids.id('job');
      const jobScope: TestScope = { ...scope, partners: slot.partners };
      const population: PopulationSpec = {
        rulePackId: scope.rulePackId,
        partners: slot.partners,
        period: scope.period,
        asOf: at,
        status: scope.kind === 'radar' ? 'open' : 'all',
      };
      const spec: JobSpec = {
        jobId,
        runId,
        tenantId: input.tenantId,
        kind: scope.kind,
        scope: jobScope,
        population,
        ...(settings.calendar ? { calendar: settings.calendar } : {}),
        ...(Object.keys(settings.thresholds ?? {}).length ? { thresholds: settings.thresholds } : {}),
        issuedAt: at,
        attempt: 0,
      };
      return {
        jobId,
        runId,
        tenantId: input.tenantId,
        runnerId,
        partners: slot.partners,
        spec,
        status: 'queued',
        attempt: 0,
        maxAttempts: config.maxAttempts,
        leaseId: null,
        leaseExpiresAt: null,
        result: null,
        error: null,
        issuedAt: at,
        updatedAt: at,
      };
    });

    deps.db.transaction(() => {
      repos.runs.insert(run);
      for (const jr of jobs) repos.jobs.insert(jr);
    })();
    log.info('run queued', { runId, kind: scope.kind, jobs: jobs.length, runners: planned.map((p) => p.runnerId) });
    queue.notify();
    return run;
  }

  async function waitForRun(runId: string, timeoutMs: number): Promise<RunRecord | undefined> {
    const cur = repos.runs.get(runId);
    if (!cur || TERMINAL.has(cur.status)) return cur;
    return new Promise((resolve) => {
      const listener: RunListener = (run) => {
        if (run.runId !== runId) return;
        clearTimeout(timer);
        events.off('completed', listener);
        resolve(run);
      };
      const timer = setTimeout(() => {
        events.off('completed', listener);
        resolve(repos.runs.get(runId));
      }, timeoutMs);
      events.on('completed', listener);
      events.once('closing', () => {
        clearTimeout(timer);
        events.off('completed', listener);
        resolve(repos.runs.get(runId));
      });
      // Close the race between the read above and subscribing.
      const again = repos.runs.get(runId);
      if (again && TERMINAL.has(again.status)) listener(again);
    });
  }

  return {
    queue,
    createRun,
    get: (runId) => repos.runs.get(runId),
    getForTenant: (tenantId, runId) => repos.runs.getForTenant(tenantId, runId),
    onCompleted(listener) {
      events.on('completed', listener);
      return () => events.off('completed', listener);
    },
    waitForRun,
    settle,
    cancelRun(runId, reason = 'canceled') {
      const run = repos.runs.get(runId);
      if (!run || TERMINAL.has(run.status)) return;
      queue.cancelRun(runId);
      const at = nowIso();
      repos.runs.update(
        runId,
        { status: 'canceled', error: { code: 'BAD_REQUEST', message: reason }, completedAt: at },
        at,
      );
      emit(runId);
    },
    settleAll() {
      for (const r of repos.runs.listByStatus(['queued', 'running'])) settle(r.runId);
    },
    close() {
      closed = true;
      queue.close();
      events.emit('closing');
      events.removeAllListeners();
    },
  };
}
