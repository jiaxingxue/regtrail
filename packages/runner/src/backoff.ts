/** Exponential backoff with full jitter: random(0, min(maxMs, baseMs * 2^attempt)). Attempt counts from 0. */
export function backoffDelay(
  attempt: number,
  random: () => number = Math.random,
  baseMs = 1000,
  maxMs = 60000,
): number {
  const n = Math.max(0, Math.floor(attempt));
  const cap = Math.min(maxMs, baseMs * 2 ** Math.min(n, 60));
  const r = Math.min(Math.max(random(), 0), 1);
  return Math.floor(r * cap);
}
