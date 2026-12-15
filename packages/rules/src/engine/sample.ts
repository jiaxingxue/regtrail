import type { Sha256Hex } from '@regtrail/contracts';
import { sha256 } from '../hash.js';

export const DEFAULT_SAMPLE_SIZE = 25;

/** Default seed when scope.sample is absent: first 12 hex chars of the population query hash. */
export function defaultSeed(populationQueryHash: Sha256Hex): string {
  return populationQueryHash.slice(0, 12);
}

/**
 * Seeded, re-performable sample: de-duplicate, rank each ref by sha256(seed + ref) (ties by ref), take `size`,
 * return sorted by ref. Independent of input order. Re-performable by hand with any sha256 tool.
 */
export function seededSample(refs: string[], size: number, seed: string): string[] {
  const unique = [...new Set(refs)].sort();
  const n = Math.max(0, Math.min(Math.floor(size), unique.length));
  return unique
    .map((ref) => ({ ref, rank: sha256(seed + ref) }))
    .sort((a, b) => (a.rank < b.rank ? -1 : a.rank > b.rank ? 1 : a.ref < b.ref ? -1 : a.ref > b.ref ? 1 : 0))
    .slice(0, n)
    .map((x) => x.ref)
    .sort();
}
