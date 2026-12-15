import { describe, expect, it } from 'vitest';
import type { DataConnector, JobLease, JobSource, SignedRunnerResult } from '@regtrail/contracts';
import {
  HttpJobSource,
  RunnerAuthError,
  backoffDelay,
  deriveRunnerKey,
  startRunner,
  verifyResultSignature,
  type RunnerLogger,
} from '../src/index.js';
import { makeJob, stubEvaluate, waitFor } from './helpers.js';

const KEY = deriveRunnerKey('test-only-master', 'rnr_1', 1);
const identity = {
  runnerId: 'rnr_1',
  runnerName: 'Kestrel runner (test)',
  attestation: 'partner-attested' as const,
  version: '1.0.0',
};
const fixedNow = () => new Date('2026-12-15T12:00:00.000Z');

function memLogger() {
  const lines: { level: string; msg: string; f?: Record<string, unknown> }[] = [];
  const logger: RunnerLogger = {
    info: (msg, f) => lines.push({ level: 'info', msg, f }),
    warn: (msg, f) => lines.push({ level: 'warn', msg, f }),
    error: (msg, f) => lines.push({ level: 'error', msg, f }),
  };
  return { lines, logger };
}

const emptyConnector = (delayMs = 0): DataConnector => ({
  kind: 'files',
  describe: async () => ({ sourceId: 'files:test', mappingHash: 'm'.repeat(64) }),
  load: async () => {
    if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
    return { disputes: [], complaints: [] };
  },
});

describe('backoffDelay', () => {
  it('is full jitter over min(60 s, 1 s * 2^n)', () => {
    expect(backoffDelay(0, () => 0.5)).toBe(500);
    expect(backoffDelay(1, () => 0.5)).toBe(1000);
    expect(backoffDelay(3, () => 0.5)).toBe(4000);
    expect(backoffDelay(10, () => 0.5)).toBe(30000);
    expect(backoffDelay(100, () => 0.999999)).toBeLessThan(60000);
    expect(backoffDelay(5, () => 0)).toBe(0);
    expect(backoffDelay(2, () => 1, 100, 1000)).toBe(400);
  });
});

describe('startRunner poll loop with HttpJobSource', () => {
  it('backs off with increasing full-jitter delays on 502/503/ECONNRESET, resets after success, stops on 401', async () => {
    const job = makeJob();
    const responses: (() => Response)[] = [
      () => new Response('bad gateway', { status: 502 }),
      () => new Response('unavailable', { status: 503 }),
      () => {
        throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } });
      },
      () => new Response(null, { status: 204 }),
      () => Response.json({ job, leaseId: 'lease-1', leaseExpiresAt: '2026-12-15T12:01:00.000Z' }),
      // after the job: errors again -> attempt counter must have been reset
      () => new Response('bad gateway', { status: 502 }),
      () => new Response('bad gateway', { status: 502 }),
      () => new Response(null, { status: 204 }),
      () => new Response('{"error":{"code":"UNAUTHENTICATED"}}', { status: 401 }),
    ];
    const submitted: SignedRunnerResult[] = [];
    const calls: string[] = [];
    const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(String(input));
      const headers = new Headers(init?.headers);
      expect(headers.get('x-regtrail-runner')).toBe('rnr_1');
      expect(headers.get('x-regtrail-signature')).toMatch(/^[0-9a-f]{64}$/);
      // The key never appears in headers or URLs.
      expect(JSON.stringify([...headers.entries()]) + url.href).not.toContain(KEY);
      calls.push(`${init?.method} ${url.pathname}`);
      if (url.pathname.endsWith('/result')) {
        const body = JSON.parse(String(init?.body)) as SignedRunnerResult & { leaseId: string };
        submitted.push({ result: body.result, signature: body.signature });
        return Response.json({ accepted: true, runId: job.runId });
      }
      if (url.pathname.endsWith('/heartbeat')) return Response.json({ leaseExpiresAt: '2026-12-15T12:02:00.000Z' });
      const next = responses.shift();
      if (!next) throw new Error('no more responses');
      return next();
    }) as typeof fetch;

    const sleeps: number[] = [];
    const { lines, logger } = memLogger();
    const handle = startRunner({
      source: new HttpJobSource({
        gatewayUrl: 'https://gw.example.test',
        runnerId: 'rnr_1',
        runnerKey: KEY,
        fetchImpl,
        now: fixedNow,
      }),
      connector: emptyConnector(),
      identity,
      runnerKey: KEY,
      evaluate: stubEvaluate,
      logger,
      now: fixedNow,
      random: () => 0.5,
      sleep: async (ms) => {
        sleeps.push(ms);
      },
      heartbeatMs: 60_000,
    });
    const outcome = await handle.done;
    expect(outcome.reason).toBe('auth-error');
    if (outcome.reason === 'auth-error') expect(outcome.error).toBeInstanceOf(RunnerAuthError);
    expect(handle.running).toBe(false);
    expect(handle.jobsCompleted).toBe(1);
    // 502 -> 500, 503 -> 1000, ECONNRESET -> 2000, 204 -> idle 1000 (reset), job, 502 -> 500 (reset), 502 -> 1000, 204 idle
    expect(sleeps).toEqual([500, 1000, 2000, 1000, 500, 1000, 1000]);
    expect(lines.filter((l) => l.msg === 'poll failed; backing off').map((l) => l.f?.error)).toEqual([
      'HTTP_502',
      'HTTP_503',
      'ECONNRESET',
      'HTTP_502',
      'HTTP_502',
    ]);
    expect(lines.some((l) => l.level === 'error' && /re-register this runner/.test(l.msg))).toBe(true);
    expect(submitted).toHaveLength(1);
    expect(verifyResultSignature(submitted[0]!, KEY)).toBe(true);
    expect(calls.filter((c) => c.endsWith('/result'))).toHaveLength(1);
    // No log line carries the key.
    expect(JSON.stringify(lines)).not.toContain(KEY);
  });
});

/** In-memory JobSource for loop-level tests. */
function memSource(lease: JobLease, opts: { heartbeat?: () => Promise<{ leaseExpiresAt: string }> } = {}) {
  let offered = false;
  const s = {
    heartbeats: 0,
    submitted: [] as SignedRunnerResult[],
    failed: [] as { code: string; message: string }[],
    source: {
      async claim() {
        if (offered) {
          await new Promise((r) => setTimeout(r, 5));
          return null;
        }
        offered = true;
        return lease;
      },
      async heartbeat() {
        s.heartbeats++;
        return opts.heartbeat ? opts.heartbeat() : { leaseExpiresAt: '2026-12-15T12:01:00.000Z' };
      },
      async submit(_jobId: string, _leaseId: string, signed: SignedRunnerResult) {
        s.submitted.push(signed);
        return { accepted: true as const, runId: lease.job.runId };
      },
      async fail(_jobId: string, _leaseId: string, code: string, message: string) {
        s.failed.push({ code, message });
      },
    } satisfies JobSource,
  };
  return s;
}

describe('startRunner job handling', () => {
  const lease: JobLease = { job: makeJob(), leaseId: 'lease-1', leaseExpiresAt: '2026-12-15T12:01:00.000Z' };

  it('heartbeats while a slow job runs, then submits a signed result', async () => {
    const m = memSource(lease);
    const handle = startRunner({
      source: m.source,
      connector: emptyConnector(250),
      identity,
      runnerKey: KEY,
      evaluate: stubEvaluate,
      heartbeatMs: 40,
      idleDelayMs: 5,
    });
    await waitFor(() => m.submitted.length === 1);
    await handle.stop();
    expect(m.heartbeats).toBeGreaterThanOrEqual(3);
    expect(handle.jobsCompleted).toBe(1);
    const r = m.submitted[0]!;
    expect(verifyResultSignature(r, KEY)).toBe(true);
    expect(r.result).toMatchObject({
      jobId: 'job-0001',
      runnerId: 'rnr_1',
      attestation: 'partner-attested',
      connector: 'files',
    });
    expect(r.result.computation.populationQueryHash).toMatch(/^[0-9a-f]{64}$/);
    expect(handle.running).toBe(false);
  });

  it('posts fail (no data values) when the connector throws', async () => {
    const m = memSource(lease);
    const { lines, logger } = memLogger();
    const connector: DataConnector = {
      ...emptyConnector(),
      load: async () => {
        // A raw driver error that quotes a cell value must not be forwarded.
        throw new Error("could not convert 'KST-2b8c44 Alex' to INTEGER");
      },
    };
    const handle = startRunner({
      source: m.source,
      connector,
      identity,
      runnerKey: KEY,
      evaluate: stubEvaluate,
      logger,
      idleDelayMs: 5,
    });
    await waitFor(() => m.failed.length === 1);
    await handle.stop();
    expect(m.failed[0]!.code).toBe('CONNECTOR_ERROR');
    expect(m.failed[0]!.message).toBe('Connector failed to load the population (Error)');
    expect(JSON.stringify(lines)).not.toContain('Alex');
    expect(m.submitted).toHaveLength(0);
  });

  it('forwards safe connector messages verbatim (e.g. PII rejection)', async () => {
    const m = memSource(lease);
    const { SafeRunnerError } = await import('../src/index.js');
    const connector: DataConnector = {
      ...emptyConnector(),
      load: async () => {
        throw new SafeRunnerError(
          'PII_REJECTED',
          'disputes: Source rejected: column "email" looks like consumer personal data (email).',
        );
      },
    };
    const handle = startRunner({
      source: m.source,
      connector,
      identity,
      runnerKey: KEY,
      evaluate: stubEvaluate,
      idleDelayMs: 5,
    });
    await waitFor(() => m.failed.length === 1);
    await handle.stop();
    expect(m.failed[0]).toEqual({ code: 'PII_REJECTED', message: expect.stringContaining('column "email"') });
  });

  it('abandons the job when the heartbeat reports the lease lost (409)', async () => {
    const { LeaseLostError } = await import('../src/index.js');
    const m = memSource(lease, { heartbeat: async () => Promise.reject(new LeaseLostError()) });
    const handle = startRunner({
      source: m.source,
      connector: emptyConnector(150),
      identity,
      runnerKey: KEY,
      evaluate: stubEvaluate,
      heartbeatMs: 20,
      idleDelayMs: 5,
    });
    await waitFor(() => m.heartbeats >= 1);
    await new Promise((r) => setTimeout(r, 250));
    await handle.stop();
    expect(m.submitted).toHaveLength(0);
    expect(m.failed).toHaveLength(0);
    expect(handle.jobsCompleted).toBe(0);
  });

  it('stop() ends an idle loop promptly', async () => {
    const source: JobSource = {
      claim: () => new Promise(() => {}), // a long-poll that never answers
      heartbeat: async () => ({ leaseExpiresAt: '' }),
      submit: async () => ({ accepted: true, runId: 'x' }),
      fail: async () => {},
    };
    const handle = startRunner({
      source,
      connector: emptyConnector(),
      identity,
      runnerKey: KEY,
      evaluate: stubEvaluate,
    });
    expect(handle.running).toBe(true);
    await handle.stop();
    expect(handle.running).toBe(false);
    expect(await handle.done).toEqual({ reason: 'stopped' });
  });
});
