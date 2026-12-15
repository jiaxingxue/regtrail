import { createHmac, timingSafeEqual } from 'node:crypto';
import type { RunnerResult, SignedRunnerResult } from '@regtrail/contracts';
import { canonicalJson, sha256Hex } from './canonical.js';

/** Default allowed clock skew for signed runner requests (job-protocol.md §2). */
export const MAX_REQUEST_SKEW_SECONDS = 300;

function hmacHex(key: string, message: string): string {
  return createHmac('sha256', key).update(message, 'utf8').digest('hex');
}

function safeEqualHex(a: string, b: string): boolean {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  if (!/^[0-9a-f]+$/i.test(a) || !/^[0-9a-f]+$/i.test(b)) return false;
  const ba = Buffer.from(a.toLowerCase(), 'hex');
  const bb = Buffer.from(b.toLowerCase(), 'hex');
  if (ba.length !== bb.length || ba.length === 0) return false;
  return timingSafeEqual(ba, bb);
}

/** runnerKey = 'rk_' + base64url(HMAC-SHA256(masterKey, "runner:" + runnerId + ":" + keyVersion)). */
export function deriveRunnerKey(masterKey: string, runnerId: string, keyVersion: number): string {
  if (!masterKey) throw new Error('deriveRunnerKey: master key is empty');
  const mac = createHmac('sha256', masterKey).update(`runner:${runnerId}:${keyVersion}`, 'utf8').digest('base64url');
  return `rk_${mac}`;
}

/** Signs canonicalJson(result) with the runner key (hex HMAC-SHA256). */
export function signResult(result: RunnerResult, runnerKey: string): SignedRunnerResult {
  return { result, signature: hmacHex(runnerKey, canonicalJson(result)) };
}

/** Timing-safe verification of a signed result. */
export function verifyResultSignature(signed: SignedRunnerResult, runnerKey: string): boolean {
  if (!signed || typeof signed !== 'object' || !signed.result) return false;
  const expected = hmacHex(runnerKey, canonicalJson(signed.result));
  return safeEqualHex(expected, signed.signature);
}

function requestMessage(method: string, pathWithQuery: string, timestamp: number, body: string): string {
  return `${method.toUpperCase()}\n${pathWithQuery}\n${timestamp}\n${sha256Hex(body ?? '')}`;
}

/** X-RegTrail-Signature = hex HMAC-SHA256(runnerKey, `${METHOD}\n${pathWithQuery}\n${timestamp}\n${sha256hex(body)}`). */
export function signRequest(o: {
  method: string;
  pathWithQuery: string;
  timestamp: number;
  body: string;
  runnerKey: string;
}): string {
  return hmacHex(o.runnerKey, requestMessage(o.method, o.pathWithQuery, o.timestamp, o.body));
}

/** Verifies a request signature and that |nowSeconds - timestamp| <= maxSkewSeconds (default 300). Timing-safe. */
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
  const maxSkew = o.maxSkewSeconds ?? MAX_REQUEST_SKEW_SECONDS;
  if (!Number.isFinite(o.timestamp) || !Number.isFinite(o.nowSeconds)) return false;
  if (Math.abs(o.nowSeconds - o.timestamp) > maxSkew) return false;
  const expected = signRequest(o);
  return safeEqualHex(expected, o.signature);
}
