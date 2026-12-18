import crypto from 'node:crypto';

const B32 = 'ABCDEFGHJKMNPQRSTVWXYZ0123456789'; // Crockford-ish, no I/L/O/U

export interface Ids {
  uuid(): string;
  /** 'R-' + 8 chars base32. */
  runId(): string;
  /** Prefixed random id, e.g. job_..., rnr_... */
  id(prefix: string): string;
  /** #37: random RE6 sample seed (12 hex chars), drawn once per sample and stored with it. */
  sampleSeed(): string;
}

export function randomBase32(n: number, bytes: (n: number) => Buffer = crypto.randomBytes): string {
  const b = bytes(n);
  let s = '';
  for (let i = 0; i < n; i++) s += B32[b[i]! % 32];
  return s;
}

export const defaultIds: Ids = {
  uuid: () => crypto.randomUUID(),
  runId: () => `R-${randomBase32(8)}`,
  id: (prefix) => `${prefix}_${crypto.randomBytes(12).toString('base64url')}`,
  sampleSeed: () => crypto.randomBytes(6).toString('hex'),
};

/** Deterministic ids for tests. */
export function sequentialIds(seed = 'T'): Ids {
  let n = 0;
  let seeds = 0;
  const next = () => (++n).toString(36).toUpperCase().padStart(6, '0');
  return {
    uuid: () => `00000000-0000-4000-8000-${seed.padEnd(6, '0').slice(0, 6).toLowerCase()}${next().toLowerCase()}`,
    runId: () => `R-${seed}${next()}`,
    id: (prefix) => `${prefix}_${seed}${next()}`,
    sampleSeed: () => `5eed${(++seeds).toString(16).padStart(8, '0')}`,
  };
}
