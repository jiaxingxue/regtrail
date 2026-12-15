/** Push callback retries: 429 (Retry-After) → 502 → 202; give up after 5; no retry on 4xx; no token → skipped. */
import { describe, expect, it } from 'vitest';
import { sendPush } from '../src/a2a/push.js';
import { silentLogger } from '../src/log.js';

function scripted(responses: { status: number; headers?: Record<string, string> }[]) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const r = responses.shift() ?? { status: 202 };
    return new Response(null, { status: r.status, headers: r.headers ?? {} });
  }) as unknown as typeof fetch;
  return { fetchImpl, calls };
}

const base = {
  url: 'https://a2a.atlassian.com/v1/forge/callback/push/cloud/uuid',
  token: 'user-token',
  taskId: 't1',
  contextId: 'c1',
  state: 'TASK_STATE_COMPLETED' as const,
  timestamp: '2026-12-15T17:00:00.000Z',
  log: silentLogger,
};

describe('push callback', () => {
  it('retries 429 honoring Retry-After, then 502 with backoff, then succeeds on 202', async () => {
    const { fetchImpl, calls } = scripted([
      { status: 429, headers: { 'retry-after': '3' } },
      { status: 502 },
      { status: 202 },
    ]);
    const sleeps: number[] = [];
    const out = await sendPush({ ...base, fetchImpl, sleep: async (ms) => void sleeps.push(ms) });
    expect(out).toEqual({ ok: true, status: 202, attempts: 3 });
    expect(sleeps).toEqual([3000, 2000]); // Retry-After 3 s; then 1 s × 2^1
    expect(calls).toHaveLength(3);
    const init = calls[0]!.init;
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer user-token');
    expect(JSON.parse(String(init.body))).toEqual({
      statusUpdate: {
        taskId: 't1',
        contextId: 'c1',
        status: { state: 'TASK_STATE_COMPLETED', timestamp: '2026-12-15T17:00:00.000Z' },
      },
    });
  });

  it('gives up after 5 attempts with exponential backoff', async () => {
    const { fetchImpl, calls } = scripted(Array.from({ length: 10 }, () => ({ status: 503 })));
    const sleeps: number[] = [];
    const out = await sendPush({ ...base, fetchImpl, sleep: async (ms) => void sleeps.push(ms) });
    expect(out).toEqual({ ok: false, status: 503, attempts: 5 });
    expect(calls).toHaveLength(5);
    expect(sleeps).toEqual([1000, 2000, 4000, 8000]);
  });

  it('does not retry other errors and skips without a token', async () => {
    const a = scripted([{ status: 400 }]);
    expect(await sendPush({ ...base, fetchImpl: a.fetchImpl, sleep: async () => {} })).toEqual({
      ok: false,
      status: 400,
      attempts: 1,
    });
    const b = scripted([]);
    expect(await sendPush({ ...base, token: undefined, fetchImpl: b.fetchImpl, sleep: async () => {} })).toMatchObject({
      status: 'skipped',
    });
    expect(b.calls).toHaveLength(0);
  });

  it('retries network errors', async () => {
    let n = 0;
    const fetchImpl = (async () => {
      if (n++ === 0) throw new Error('ECONNRESET');
      return new Response(null, { status: 202 });
    }) as unknown as typeof fetch;
    expect(await sendPush({ ...base, fetchImpl, sleep: async () => {} })).toEqual({
      ok: true,
      status: 202,
      attempts: 2,
    });
  });
});
