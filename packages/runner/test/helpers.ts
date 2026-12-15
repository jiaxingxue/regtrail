// Test helpers: synthetic jobs, a stub `evaluate`, and an in-process fake gateway implementing job-protocol.md.
// All data is synthetic (tokenized refs only).
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { JobSpec, RulesApi, RunComputation, SignedRunnerResult } from '@regtrail/contracts';
import {
  canonicalJson,
  deriveRunnerKey,
  sha256Hex,
  verifyRequestSignature,
  verifyResultSignature,
} from '../src/index.js';

export function makeJob(overrides: Partial<JobSpec> = {}): JobSpec {
  return {
    jobId: 'job-0001',
    runId: 'run-0001',
    tenantId: 'tenant-synthetic',
    kind: 'test',
    scope: {
      kind: 'test',
      rulePackId: 'regE-1005.11',
      ruleIds: ['RE2'],
      partners: ['kestrel'],
      period: { from: '2026-11-01', to: '2026-11-30' },
    },
    population: {
      rulePackId: 'regE-1005.11',
      partners: ['kestrel'],
      period: { from: '2026-11-01', to: '2026-11-30' },
      asOf: '2026-12-15T12:00:00.000Z',
      status: 'all',
    },
    issuedAt: '2026-12-15T12:00:00.000Z',
    attempt: 1,
    ...overrides,
  };
}

/** Stub rules.evaluate: counts rows, returns a structurally valid RunComputation with a recomputable resultHash. */
export const stubEvaluate: RulesApi['evaluate'] = (job, data) => {
  const body: Omit<RunComputation, 'resultHash'> = {
    runId: job.runId,
    kind: job.kind,
    scope: job.scope,
    rulePackId: job.scope.rulePackId,
    rulePackVersion: 'regE-1005.11@v1',
    calendarVersion: 'frb-2026-2027@v1',
    receiptConvention: 'next-is-day-1',
    asOf: job.population.asOf,
    populationQueryHash: data.populationQueryHash,
    rowCount: data.disputes.length + data.complaints.length,
    rules: [
      {
        ruleId: 'RE2',
        title: 'Provisional credit timeliness',
        citation: '12 CFR 1005.11(c)(2)(i)',
        citationUrl: 'https://www.ecfr.gov/current/title-12/part-1005/section-1005.11#p-1005.11(c)(2)(i)',
        kind: 'automated',
        evaluated: data.disputes.length,
        pass: data.disputes.length,
        fail: 0,
        na: 0,
        needsData: 0,
        passRate: data.disputes.length ? 1 : null,
        exceptions: [],
        exceptionsTotal: 0,
      },
    ],
    partners: [],
    kris: [],
  };
  const { runId: _r, ...hashed } = body;
  return { ...body, resultHash: sha256Hex(canonicalJson(hashed)) };
};

export function syntheticDisputeCsv(rows: number, opts: { partner?: string; prefix?: string } = {}): string {
  const partner = opts.partner ?? 'kestrel';
  const prefix = opts.prefix ?? 'KST';
  const header =
    'case_ref,partner_id,transfer_type,amount_cents,transaction_date,notice_received_date,notice_channel,provisional_credit_date,written_explanation_sent,status';
  const lines = [header];
  for (let i = 0; i < rows; i++) {
    const day = String((i % 28) + 1).padStart(2, '0');
    lines.push(
      [
        `${prefix}-${(0xa00000 + i).toString(16)}`,
        partner,
        i % 2 ? 'atm' : 'pos-debit',
        String(1000 + i * 37),
        `2026-10-${day}`,
        `2026-11-${day}`,
        i % 3 ? 'written' : 'oral',
        i % 4 ? `2026-11-${String(Math.min(28, (i % 28) + 3)).padStart(2, '0')}` : '',
        i % 2 ? 'true' : 'false',
        i % 5 ? 'closed' : 'open',
      ].join(','),
    );
  }
  return lines.join('\n') + '\n';
}

// ---------------------------------------------------------------------------------------------
// Fake gateway (node:http) implementing contracts/job-protocol.md for end-to-end tests.
// ---------------------------------------------------------------------------------------------

export interface FakeGateway {
  url: string;
  close(): Promise<void>;
  enqueue(job: JobSpec): void;
  /** Accepted results (signature verified with the runner key). */
  results: SignedRunnerResult[];
  rejected: { status: number; reason: string }[];
  failures: { jobId: string; code: string; message: string }[];
  heartbeats: string[];
  authFailures: number;
  registrationToken: string;
  revoke(runnerId: string): void;
}

export async function startFakeGateway(): Promise<FakeGateway> {
  const master = 'test-only-master-' + Math.random().toString(36).slice(2);
  const registrationToken = 'rtr_test_' + Math.random().toString(36).slice(2);
  const runners = new Map<string, { key: string; revoked: boolean }>();
  const queue: JobSpec[] = [];
  const leases = new Map<string, { leaseId: string; runnerId: string; job: JobSpec }>();
  let tokenUsed = false;
  let seq = 0;

  const gw: Omit<FakeGateway, 'url' | 'close'> = {
    enqueue: (job) => queue.push(job),
    results: [],
    rejected: [],
    failures: [],
    heartbeats: [],
    authFailures: 0,
    registrationToken,
    revoke: (id) => {
      const r = runners.get(id);
      if (r) r.revoked = true;
    },
  };

  const send = (res: ServerResponse, status: number, body?: unknown) => {
    res.writeHead(status, body === undefined ? {} : { 'content-type': 'application/json' });
    res.end(body === undefined ? undefined : JSON.stringify(body));
  };

  const readBody = (req: IncomingMessage) =>
    new Promise<string>((resolve) => {
      let s = '';
      req.on('data', (c: Buffer) => (s += c.toString('utf8')));
      req.on('end', () => resolve(s));
    });

  const server: Server = createServer(async (req, res) => {
    const body = await readBody(req);
    const url = req.url ?? '/';
    if (req.method === 'POST' && url === '/runner/register') {
      const b = JSON.parse(body) as { registrationToken?: string; name?: string };
      if (b.registrationToken !== registrationToken || tokenUsed)
        return send(res, 401, { error: { code: 'UNAUTHENTICATED' } });
      tokenUsed = true;
      const runnerId = `rnr_${++seq}`;
      const key = deriveRunnerKey(master, runnerId, 1);
      runners.set(runnerId, { key, revoked: false });
      return send(res, 200, {
        runnerId,
        runnerKey: key,
        tenantId: 'tenant-synthetic',
        partners: ['kestrel'],
        pollIntervalMs: 50,
        leaseMs: 300,
      });
    }
    // Every other call must be signed.
    const runnerId = String(req.headers['x-regtrail-runner'] ?? '');
    const ts = Number(req.headers['x-regtrail-timestamp']);
    const sig = String(req.headers['x-regtrail-signature'] ?? '');
    const r = runners.get(runnerId);
    const ok =
      r &&
      !r.revoked &&
      verifyRequestSignature({
        method: req.method ?? 'GET',
        pathWithQuery: url,
        timestamp: ts,
        body,
        runnerKey: r.key,
        signature: sig,
        nowSeconds: Math.floor(Date.now() / 1000),
      });
    if (!ok || !r) {
      gw.authFailures++;
      return send(res, 401, { error: { code: 'UNAUTHENTICATED' } });
    }
    if (req.method === 'GET' && url.startsWith('/runner/poll')) {
      const job = queue.shift();
      if (!job) {
        await new Promise((x) => setTimeout(x, 20));
        return send(res, 204);
      }
      const leaseId = `lease_${++seq}`;
      leases.set(job.jobId, { leaseId, runnerId, job });
      return send(res, 200, { job, leaseId, leaseExpiresAt: new Date(Date.now() + 300).toISOString() });
    }
    const m = /^\/runner\/jobs\/([^/]+)\/(heartbeat|result|fail)$/.exec(url);
    if (req.method === 'POST' && m) {
      const jobId = decodeURIComponent(m[1]!);
      const b = JSON.parse(body) as SignedRunnerResult & { leaseId: string; code?: string; message?: string };
      const lease = leases.get(jobId);
      if (!lease || lease.leaseId !== b.leaseId || lease.runnerId !== runnerId)
        return send(res, 409, { error: { code: 'CONFLICT' } });
      if (m[2] === 'heartbeat') {
        gw.heartbeats.push(jobId);
        return send(res, 200, { leaseExpiresAt: new Date(Date.now() + 300).toISOString() });
      }
      if (m[2] === 'fail') {
        gw.failures.push({ jobId, code: String(b.code), message: String(b.message) });
        leases.delete(jobId);
        return send(res, 200, { ok: true });
      }
      const signed: SignedRunnerResult = { result: b.result, signature: b.signature };
      if (!verifyResultSignature(signed, r.key)) {
        gw.rejected.push({ status: 422, reason: 'SIGNATURE_INVALID' });
        return send(res, 422, { error: { code: 'SIGNATURE_INVALID' } });
      }
      if (signed.result.jobId !== jobId || signed.result.computation.runId !== lease.job.runId) {
        gw.rejected.push({ status: 422, reason: 'SCOPE_MISMATCH' });
        return send(res, 422, { error: { code: 'BAD_REQUEST' } });
      }
      const { resultHash, runId: _runId, ...rest } = signed.result.computation;
      if (sha256Hex(canonicalJson(rest)) !== resultHash) {
        gw.rejected.push({ status: 422, reason: 'RESULT_HASH' });
        return send(res, 422, { error: { code: 'BAD_REQUEST' } });
      }
      gw.results.push(signed);
      leases.delete(jobId);
      return send(res, 200, { accepted: true, runId: lease.job.runId });
    }
    send(res, 404, { error: { code: 'NOT_FOUND' } });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  return Object.assign(gw, {
    url: `http://127.0.0.1:${port}`,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  });
}

export async function waitFor(cond: () => boolean, timeoutMs = 5000): Promise<void> {
  const start = Date.now();
  while (!cond()) {
    if (Date.now() - start > timeoutMs) throw new Error('waitFor: timed out');
    await new Promise((r) => setTimeout(r, 10));
  }
}
