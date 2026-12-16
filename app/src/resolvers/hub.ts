// Hub (jira:globalPage) resolver: partner KRIs, radar, recent runs, runner status, Run now.
import Resolver from '@forge/resolver';
import { callGateway, withQuery } from '../gateway';
import { localError, str, UI_TIMEOUT_MS } from './shared';

export async function getHub() {
  const t = { timeoutMs: UI_TIMEOUT_MS };
  // P2 #14: tests, lookbacks and monitor runs in the main list; hourly radar sweeps in a separate small list.
  const [kris, radar, runs, radarRuns, status, runners] = await Promise.all([
    callGateway('GET', '/api/kris', undefined, t),
    callGateway('GET', '/api/radar', undefined, t),
    callGateway('GET', withQuery('/api/runs', { kind: 'test,lookback,monitor', limit: 10 }), undefined, t),
    callGateway('GET', withQuery('/api/runs', { kind: 'radar', limit: 3 }), undefined, t),
    callGateway('GET', '/api/status', undefined, t),
    callGateway('GET', '/api/runners', undefined, t),
  ]);
  return { kris, radar, runs, radarRuns, status, runners, fetchedAt: new Date().toISOString() };
}

export async function runNow(payload: { text?: unknown; scope?: unknown } = {}) {
  const text = str(payload.text);
  if (!text) return localError('Type what to test, e.g. "test RE2 for Kestrel since Dec 1".');
  return callGateway('POST', '/api/run', { text, source: 'hub' }, { timeoutMs: UI_TIMEOUT_MS });
}

export async function getRun(payload: { runId?: unknown } = {}) {
  const runId = str(payload.runId);
  if (!runId) return localError('Missing run ID.');
  return callGateway('GET', `/api/run/${encodeURIComponent(runId)}`, undefined, { timeoutMs: UI_TIMEOUT_MS });
}

export const hubResolver = new Resolver()
  .define('getHub', () => getHub())
  .define('runNow', ({ payload }) => runNow(payload))
  .define('getRun', ({ payload }) => getRun(payload))
  .getDefinitions();
