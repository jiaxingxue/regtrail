/**
 * A2A push callback (contracts/a2a.ts PushStatusUpdate): POST with the invoking user's token, expect 202,
 * retry 429/502/503 honoring Retry-After, max 5 attempts, exponential backoff. Never logs the token.
 */
import type { PushStatusUpdate, TaskState } from '@regtrail/contracts';
import { errFields, type Logger } from '../log.js';

export interface PushOptions {
  url: string;
  token: string | undefined;
  taskId: string;
  contextId: string;
  state: TaskState;
  timestamp: string;
  fetchImpl: typeof fetch;
  sleep: (ms: number) => Promise<void>;
  log: Logger;
  maxAttempts?: number;
  baseDelayMs?: number;
}

export type PushOutcome =
  | { ok: true; status: number; attempts: number }
  | { ok: false; status: number | 'error' | 'skipped'; attempts: number };

const RETRYABLE = new Set([429, 502, 503]);

export async function sendPush(o: PushOptions): Promise<PushOutcome> {
  if (!o.url || !o.token) {
    o.log.warn('push skipped', { taskId: o.taskId, reason: !o.url ? 'no push url' : 'no user token' });
    return { ok: false, status: 'skipped', attempts: 0 };
  }
  const body: PushStatusUpdate = {
    statusUpdate: { taskId: o.taskId, contextId: o.contextId, status: { state: o.state, timestamp: o.timestamp } },
  };
  const max = o.maxAttempts ?? 5;
  const base = o.baseDelayMs ?? 1000;
  let last: number | 'error' = 'error';
  for (let attempt = 1; attempt <= max; attempt++) {
    let retryAfterMs: number | null = null;
    try {
      const r = await o.fetchImpl(o.url, {
        method: 'POST',
        headers: { Authorization: `Bearer ${o.token}`, 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(body),
      });
      last = r.status;
      o.log.info('push callback', { taskId: o.taskId, state: o.state, status: r.status, attempt });
      if (r.status >= 200 && r.status < 300) return { ok: true, status: r.status, attempts: attempt };
      if (!RETRYABLE.has(r.status)) return { ok: false, status: r.status, attempts: attempt };
      const ra = r.headers.get('retry-after');
      if (ra) {
        const secs = Number(ra);
        retryAfterMs = Number.isFinite(secs) ? secs * 1000 : Math.max(0, Date.parse(ra) - Date.now());
      }
    } catch (e) {
      last = 'error';
      o.log.warn('push callback error', { taskId: o.taskId, attempt, ...errFields(e) });
    }
    if (attempt < max) {
      const backoff = base * 2 ** (attempt - 1);
      await o.sleep(Math.min(retryAfterMs ?? backoff, 60_000));
    }
  }
  o.log.warn('push callback gave up', { taskId: o.taskId, state: o.state, status: last });
  return { ok: false, status: last, attempts: max };
}
