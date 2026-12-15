/** Canonical JSON + sha256 (contracts/types.ts header: keys sorted recursively, no whitespace, `undefined` dropped). */
import { createHash } from 'node:crypto';
import type { RunComputation, Sha256Hex } from '@regtrail/contracts';

export function canonicalJson(value: unknown): string {
  return serialize(value) ?? 'null';
}

/**
 * Hand-rolled serializer: JSON.stringify would put integer-like keys first regardless of insertion order,
 * so keys are sorted by UTF-16 code unit order here and emitted explicitly.
 */
function serialize(value: unknown): string | undefined {
  if (value === null) return 'null';
  switch (typeof value) {
    case 'string':
      return JSON.stringify(value);
    case 'number':
      return Number.isFinite(value) ? JSON.stringify(value) : 'null';
    case 'boolean':
      return value ? 'true' : 'false';
    case 'bigint':
      return JSON.stringify(value.toString());
    case 'undefined':
    case 'function':
    case 'symbol':
      return undefined;
  }
  const obj = value as Record<string, unknown> & { toJSON?: () => unknown };
  if (typeof obj.toJSON === 'function') return serialize(obj.toJSON());
  if (Array.isArray(value)) return `[${value.map((v) => serialize(v) ?? 'null').join(',')}]`;
  const parts: string[] = [];
  for (const key of Object.keys(obj).sort()) {
    const v = serialize(obj[key]);
    if (v !== undefined) parts.push(`${JSON.stringify(key)}:${v}`);
  }
  return `{${parts.join(',')}}`;
}

export function sha256(text: string): Sha256Hex {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

/** Hash of a computation excluding `runId` and `resultHash`. */
export function resultHash(c: Omit<RunComputation, 'resultHash'> | RunComputation): Sha256Hex {
  const { runId: _runId, resultHash: _rh, ...rest } = c as RunComputation;
  return sha256(canonicalJson(rest));
}
