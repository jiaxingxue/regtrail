/**
 * Signing helpers per contracts/job-protocol.md §1–§3. These mirror the agreed @regtrail/runner exports
 * (deriveRunnerKey, signResult, verifyResultSignature, signRequest, verifyRequestSignature, canonicalJson)
 * so the gateway does not depend on the runner package for security checks. A cross-check test asserts they
 * agree with @regtrail/runner once WP2 lands.
 */
import crypto from 'node:crypto';
import type { RunnerResult, SignedRunnerResult } from '@regtrail/contracts';

/** Keys sorted recursively, no whitespace, `undefined` dropped (same as @regtrail/rules canonicalJson). */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortDeep(value));
}

function sortDeep(v: unknown): unknown {
  if (Array.isArray(v)) return v.map((x) => (x === undefined ? null : sortDeep(x)));
  if (v && typeof v === 'object' && !(v instanceof Date)) {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(v as Record<string, unknown>).sort()) {
      const x = (v as Record<string, unknown>)[k];
      if (x !== undefined) out[k] = sortDeep(x);
    }
    return out;
  }
  return v;
}

export function sha256Hex(text: string | Buffer): string {
  return crypto.createHash('sha256').update(text).digest('hex');
}

export function hmacHex(key: string, text: string): string {
  return crypto.createHmac('sha256', key).update(text).digest('hex');
}

/** runnerKey = 'rk_' + base64url(HMAC-SHA256(master, "runner:" + runnerId + ":" + keyVersion)). */
export function deriveRunnerKey(masterKey: string, runnerId: string, keyVersion: number): string {
  const mac = crypto.createHmac('sha256', masterKey).update(`runner:${runnerId}:${keyVersion}`).digest('base64url');
  return `rk_${mac}`;
}

export function timingSafeEqualHex(a: string, b: string): boolean {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length || !/^[0-9a-f]*$/i.test(a)) return false;
  return crypto.timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b.toLowerCase(), 'hex'));
}

export function signResult(result: RunnerResult, runnerKey: string): SignedRunnerResult {
  return { result, signature: hmacHex(runnerKey, canonicalJson(result)) };
}

export function verifyResultSignature(signed: SignedRunnerResult, runnerKey: string): boolean {
  if (!signed || typeof signed.signature !== 'string') return false;
  return timingSafeEqualHex(hmacHex(runnerKey, canonicalJson(signed.result)), signed.signature);
}

export function requestSigningString(method: string, pathWithQuery: string, timestamp: number, body: string): string {
  return `${method.toUpperCase()}\n${pathWithQuery}\n${timestamp}\n${sha256Hex(body ?? '')}`;
}

export function signRequest(o: {
  method: string;
  pathWithQuery: string;
  timestamp: number;
  body: string;
  runnerKey: string;
}): string {
  return hmacHex(o.runnerKey, requestSigningString(o.method, o.pathWithQuery, o.timestamp, o.body));
}

export function verifyRequestSignature(o: {
  method: string;
  pathWithQuery: string;
  timestamp: number;
  body: string;
  runnerKey: string;
  signature: string;
  nowSeconds: number;
  maxSkewSeconds?: number;
}): boolean {
  if (!Number.isFinite(o.timestamp) || Math.abs(o.nowSeconds - o.timestamp) > (o.maxSkewSeconds ?? 300)) return false;
  return timingSafeEqualHex(signRequest(o), o.signature);
}

/** Registration tokens: 'rtr_' + 32 random bytes base64url; stored as sha256. */
export function newRegistrationToken(): string {
  return `rtr_${crypto.randomBytes(32).toString('base64url')}`;
}
