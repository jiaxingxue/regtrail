import { describe, expect, it } from 'vitest';
import type { RunnerResult } from '@regtrail/contracts';
import {
  canonicalJson,
  deriveRunnerKey,
  signRequest,
  signResult,
  verifyRequestSignature,
  verifyResultSignature,
} from '../src/index.js';
import { makeJob, stubEvaluate } from './helpers.js';

const KEY = deriveRunnerKey('test-only-master', 'rnr_1', 1);

function sampleResult(): RunnerResult {
  const job = makeJob();
  return {
    jobId: job.jobId,
    runnerId: 'rnr_1',
    runnerName: 'Kestrel runner (test)',
    attestation: 'partner-attested',
    runnerVersion: '1.0.0',
    connector: 'files',
    startedAt: '2026-12-15T12:00:00.000Z',
    completedAt: '2026-12-15T12:00:01.000Z',
    computation: stubEvaluate(job, { disputes: [], complaints: [], populationQueryHash: 'a'.repeat(64) }),
  };
}

describe('canonicalJson', () => {
  it('sorts keys recursively, drops undefined, no whitespace', () => {
    expect(canonicalJson({ b: 1, a: { d: [3, undefined, { z: 1, y: 2 }], c: undefined }, e: null })).toBe(
      '{"a":{"d":[3,null,{"y":2,"z":1}]},"b":1,"e":null}',
    );
    expect(canonicalJson('x')).toBe('"x"');
    expect(canonicalJson(undefined)).toBe('null');
  });
  it('is independent of insertion order', () => {
    expect(canonicalJson({ x: 1, y: { b: 2, a: 1 } })).toBe(canonicalJson({ y: { a: 1, b: 2 }, x: 1 }));
  });
});

describe('deriveRunnerKey', () => {
  it('is deterministic, rk_-prefixed base64url, and changes with runnerId and keyVersion', () => {
    expect(KEY).toMatch(/^rk_[A-Za-z0-9_-]{43}$/);
    expect(deriveRunnerKey('test-only-master', 'rnr_1', 1)).toBe(KEY);
    expect(deriveRunnerKey('test-only-master', 'rnr_1', 2)).not.toBe(KEY);
    expect(deriveRunnerKey('test-only-master', 'rnr_2', 1)).not.toBe(KEY);
    expect(deriveRunnerKey('other-master', 'rnr_1', 1)).not.toBe(KEY);
  });
});

describe('signResult / verifyResultSignature', () => {
  it('verifies an untouched result', () => {
    const signed = signResult(sampleResult(), KEY);
    expect(signed.signature).toMatch(/^[0-9a-f]{64}$/);
    expect(verifyResultSignature(signed, KEY)).toBe(true);
  });
  it('survives a JSON round trip with reordered keys', () => {
    const signed = signResult(sampleResult(), KEY);
    const reordered = JSON.parse(JSON.stringify({ signature: signed.signature, result: { ...signed.result } }));
    expect(verifyResultSignature(reordered, KEY)).toBe(true);
  });
  it('rejects tampered results, wrong keys and malformed signatures', () => {
    const signed = signResult(sampleResult(), KEY);
    const tampered = structuredClone(signed);
    tampered.result.computation.rules[0]!.fail = 1;
    expect(verifyResultSignature(tampered, KEY)).toBe(false);
    const relabeled = structuredClone(signed);
    relabeled.result.attestation = 'bank-executed';
    expect(verifyResultSignature(relabeled, KEY)).toBe(false);
    expect(verifyResultSignature(signed, deriveRunnerKey('test-only-master', 'rnr_2', 1))).toBe(false);
    expect(verifyResultSignature({ ...signed, signature: 'zz' }, KEY)).toBe(false);
    expect(verifyResultSignature({ ...signed, signature: signed.signature.slice(0, 62) }, KEY)).toBe(false);
  });
});

describe('signRequest / verifyRequestSignature', () => {
  const base = {
    method: 'POST',
    pathWithQuery: '/runner/jobs/job-1/heartbeat',
    timestamp: 1_800_000_000,
    body: '{"leaseId":"l1"}',
  };
  const signature = signRequest({ ...base, runnerKey: KEY });

  it('verifies within the skew window', () => {
    expect(verifyRequestSignature({ ...base, runnerKey: KEY, signature, nowSeconds: base.timestamp })).toBe(true);
    expect(verifyRequestSignature({ ...base, runnerKey: KEY, signature, nowSeconds: base.timestamp + 300 })).toBe(true);
    expect(verifyRequestSignature({ ...base, runnerKey: KEY, signature, nowSeconds: base.timestamp - 300 })).toBe(true);
  });
  it('rejects outside the skew window', () => {
    expect(verifyRequestSignature({ ...base, runnerKey: KEY, signature, nowSeconds: base.timestamp + 301 })).toBe(
      false,
    );
    expect(verifyRequestSignature({ ...base, runnerKey: KEY, signature, nowSeconds: base.timestamp - 301 })).toBe(
      false,
    );
    expect(
      verifyRequestSignature({
        ...base,
        runnerKey: KEY,
        signature,
        nowSeconds: base.timestamp + 20,
        maxSkewSeconds: 10,
      }),
    ).toBe(false);
  });
  it('rejects any change to method, path, timestamp, body or key', () => {
    const now = base.timestamp;
    expect(verifyRequestSignature({ ...base, method: 'GET', runnerKey: KEY, signature, nowSeconds: now })).toBe(false);
    expect(
      verifyRequestSignature({
        ...base,
        pathWithQuery: '/runner/jobs/job-2/heartbeat',
        runnerKey: KEY,
        signature,
        nowSeconds: now,
      }),
    ).toBe(false);
    expect(verifyRequestSignature({ ...base, timestamp: now + 1, runnerKey: KEY, signature, nowSeconds: now })).toBe(
      false,
    );
    expect(
      verifyRequestSignature({ ...base, body: '{"leaseId":"l2"}', runnerKey: KEY, signature, nowSeconds: now }),
    ).toBe(false);
    expect(verifyRequestSignature({ ...base, runnerKey: 'rk_other', signature, nowSeconds: now })).toBe(false);
  });
  it('signs an empty body as sha256("")', () => {
    const s1 = signRequest({
      method: 'GET',
      pathWithQuery: '/runner/poll?wait=20',
      timestamp: 1,
      body: '',
      runnerKey: KEY,
    });
    expect(s1).toMatch(/^[0-9a-f]{64}$/);
    expect(
      verifyRequestSignature({
        method: 'get',
        pathWithQuery: '/runner/poll?wait=20',
        timestamp: 1,
        body: '',
        runnerKey: KEY,
        signature: s1,
        nowSeconds: 1,
      }),
    ).toBe(true);
  });
});

describe('canonicalJson parity with @regtrail/rules', () => {
  it('produces byte-identical output', async () => {
    const { rules } = await import('@regtrail/rules');
    const samples: unknown[] = [
      { b: 1, a: [1, 'x', null, undefined, { d: true, c: -0.5 }], z: undefined, '10': 'n', '2': 'm' },
      'plain',
      [new Date('2026-12-15T00:00:00.000Z'), NaN, Infinity],
      sampleResult(),
    ];
    for (const s of samples) expect(canonicalJson(s)).toBe(rules.canonicalJson(s));
  });
});
