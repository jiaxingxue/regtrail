// Gateway client for Forge functions (actions + UI Kit resolvers).
// invokeRemote appends `path` directly to remotes[gateway].baseUrl (verified in spike K10) and attaches the FIT and
// x-forge-oauth-* headers itself; we never see or log them. We never log request or response bodies either.
import { invokeRemote } from '@forge/api';
import type { GatewayResult } from './shared/constants';

export type { GatewayResult } from './shared/constants';
export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'DELETE';

/** Default per-call timeout. Forge UI resolvers have a 25 s budget; actions slightly more. */
export const DEFAULT_TIMEOUT_MS = 20_000;

class TimeoutError extends Error {}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const t = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new TimeoutError(`timed out after ${ms} ms`)), ms);
  });
  return Promise.race([p, t]).finally(() => clearTimeout(timer));
}

function errorFromBody(body: unknown): { code: string; message: string } | undefined {
  if (body && typeof body === 'object' && 'error' in body) {
    const e = (body as { error?: unknown }).error;
    if (e && typeof e === 'object') {
      const { code, message } = e as { code?: unknown; message?: unknown };
      return { code: typeof code === 'string' ? code : 'ERROR', message: typeof message === 'string' ? message : '' };
    }
  }
  return undefined;
}

/**
 * Calls a gateway route. Never throws: network errors and timeouts come back as `{ ok: false, status: 0 }`.
 * `path` must start with `/` and may include a query string (build it with `withQuery`).
 */
export async function callGateway<T = unknown>(
  method: HttpMethod,
  path: string,
  body?: unknown,
  opts: { timeoutMs?: number } = {},
): Promise<GatewayResult<T>> {
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const route = path.split('?')[0];
  try {
    const res = await withTimeout(
      invokeRemote('gateway', {
        path,
        method,
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
      timeoutMs,
    );
    let data: unknown = null;
    try {
      const text = await res.text();
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }
    const ok = res.ok;
    // Log route + status only (no query values, no bodies, no headers).
    console.log(`gateway ${method} ${route} -> ${res.status}`);
    const error = ok
      ? undefined
      : (errorFromBody(data) ?? { code: 'HTTP_' + res.status, message: `Gateway returned ${res.status}` });
    return { ok, status: res.status, data: data as T | null, ...(error ? { error } : {}) };
  } catch (e) {
    const timedOut = e instanceof TimeoutError;
    console.warn(`gateway ${method} ${route} -> ${timedOut ? 'timeout' : 'network error'}`);
    return {
      ok: false,
      status: 0,
      data: null,
      error: timedOut
        ? { code: 'TIMEOUT', message: `No response from the RegTrail gateway within ${Math.round(timeoutMs / 1000)} s` }
        : { code: 'UNAVAILABLE', message: 'The RegTrail gateway could not be reached' },
    };
  }
}

/** Appends a query string with URL-encoded values; undefined/null/'' values are dropped. */
export function withQuery(path: string, params: Record<string, string | number | boolean | null | undefined>): string {
  const parts = Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`);
  return parts.length ? `${path}?${parts.join('&')}` : path;
}
