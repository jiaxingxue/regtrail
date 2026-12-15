// In-memory cache of generated histories (generation is deterministic, so caching is safe).
import { buildHistory, DEMO_SEED, type DemoHistory } from './history.js';

const cache = new Map<string, DemoHistory>();

export function getHistory(seed: string = DEMO_SEED): DemoHistory {
  let h = cache.get(seed);
  if (!h) {
    h = buildHistory(seed);
    cache.set(seed, h);
  }
  return h;
}

/** Test hook: drop cached histories (simulates a process restart). */
export function resetHistoryCache(): void {
  cache.clear();
}
