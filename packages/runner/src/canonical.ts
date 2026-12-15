import { createHash } from 'node:crypto';

/**
 * Canonical JSON: object keys sorted recursively (UTF-16 code-unit order), no whitespace,
 * `undefined` (and functions/symbols) dropped from objects and written as `null` in arrays,
 * exactly like `JSON.stringify` otherwise. Same algorithm as `@regtrail/rules` canonicalJson.
 */
export function canonicalJson(value: unknown): string {
  const out = encode(value);
  return out === undefined ? 'null' : out;
}

function encode(value: unknown): string | undefined {
  if (value !== null && typeof value === 'object' && typeof (value as { toJSON?: unknown }).toJSON === 'function') {
    value = (value as { toJSON: () => unknown }).toJSON();
  }
  if (value === undefined || typeof value === 'function' || typeof value === 'symbol') return undefined;
  if (typeof value === 'bigint') return JSON.stringify(value.toString());
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) {
    return '[' + value.map((v) => encode(v) ?? 'null').join(',') + ']';
  }
  const obj = value as Record<string, unknown>;
  const parts: string[] = [];
  for (const key of Object.keys(obj).sort()) {
    const enc = encode(obj[key]);
    if (enc !== undefined) parts.push(JSON.stringify(key) + ':' + enc);
  }
  return '{' + parts.join(',') + '}';
}

/** sha256 hex of a UTF-8 string or bytes. */
export function sha256Hex(data: string | Uint8Array): string {
  return createHash('sha256').update(data).digest('hex');
}
