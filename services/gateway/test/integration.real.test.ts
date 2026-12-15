/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * End-to-end with the REAL production wiring: @regtrail/rules + @regtrail/runner startRunner + the demo connector,
 * driven through the recorded A2A payload shape. Also cross-checks the gateway's signing helpers with the runner's.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { NOT_LEGAL_ADVICE, type RunnerResult } from '@regtrail/contracts';
import { rules } from '@regtrail/rules';
import * as runnerPkg from '@regtrail/runner';
import * as gwCrypto from '../src/crypto.js';
import { embeddedRunnerDeps, productionDeps } from '../src/server.js';
import { loadConfig } from '../src/config.js';
import { silentLogger } from '../src/log.js';
import { createTestGateway, listen, rpc, sendMessageBody, type TestGateway } from './helpers/harness.js';

describe('real rules + real embedded runner + demo data', () => {
  let tg: TestGateway;
  let http: { url: string; close: () => Promise<void> };
  beforeAll(async () => {
    tg = await createTestGateway({ deps: { rules, embedded: { ...embeddedRunnerDeps, pollWaitMs: 200 } } });
    http = await listen(tg.gw.app);
  });
  afterAll(async () => {
    await http.close();
    await tg.gw.close();
  });

  it('production deps use the real packages', () => {
    const d = productionDeps(loadConfig({ EMBEDDED_RUNNER: 'on' }), silentLogger);
    expect(d.rules).toBe(rules);
    expect(d.embedded?.startRunner).toBe(runnerPkg.startRunner);
    expect(productionDeps(loadConfig({ EMBEDDED_RUNNER: 'off' }), silentLogger).embedded).toBeNull();
  });

  it('assignment "Test RE2 for Kestrel since 2026-12-01" → COMPLETED with real results, comment, transition', async () => {
    const summary = 'Test RE2 for Kestrel since 2026-12-01';
    tg.fetch.issues.set('RT-1', { summary, labels: ['regtrail-test-request'] });
    const s = await rpc(
      tg,
      http.url,
      sendMessageBody((b) => (b.params.message.parts[1].data.issue.fields.summary = summary)),
    );
    const id = s.json.result.task.id;
    await tg.gw.whenIdle();
    const t = tg.gw.repos.tasks.get(id)!;
    expect(t.task.status.state).toBe('TASK_STATE_COMPLETED');
    const text = (t.task.status.message!.parts[0] as any).text as string;
    expect(text).toMatch(
      /^RegTrail test result: RE2 · Kestrel Card · 2026-12-01 to 2026-12-15 · [\d,]+ rows tested · (PASS|FAIL)/,
    );
    expect(text).toMatch(/\nRE2 · 12 CFR 1005\.11\(c\)\S* · \d+ of \d+ failed/);
    expect(text).toContain('rule pack regE-1005.11@v1.1');
    expect(text).toContain('calendar frb-2022-2027@v1.1 (non-business-day receipt: next-is-day-1)');
    expect(text).toContain('runner Ridgeline demo runner (demo)');
    expect(text.endsWith(NOT_LEGAL_ADVICE)).toBe(true);
    expect(tg.fetch.comments()).toHaveLength(1);
    const run = tg.gw.repos.runs.get(t.runId!)!;
    expect(run.result!.rowCount).toBeGreaterThan(0);
    expect(run.result!.resultHash).toBe(rules.resultHash((({ resultHash: _h, ...rest }) => rest)(run.result!)));
    expect(tg.gw.repos.ledger.verifyChain(run.tenantId).ok).toBe(true);
  }, 60_000);
});

describe('gateway signing helpers agree with @regtrail/runner', () => {
  const result = {
    jobId: 'j1',
    runnerId: 'rnr_x',
    runnerName: 'n',
    attestation: 'demo',
    runnerVersion: '1',
    connector: 'demo',
    startedAt: 'a',
    completedAt: 'b',
    computation: { z: 1, a: [1, { y: 2, b: undefined }] },
  } as unknown as RunnerResult;
  it('deriveRunnerKey, canonicalJson, signResult, signRequest are identical', () => {
    expect(gwCrypto.deriveRunnerKey('m', 'r1', 1)).toBe(runnerPkg.deriveRunnerKey('m', 'r1', 1));
    expect(gwCrypto.canonicalJson(result)).toBe(runnerPkg.canonicalJson(result));
    expect(gwCrypto.canonicalJson(result)).toBe(rules.canonicalJson(result));
    const key = runnerPkg.deriveRunnerKey('m', 'r1', 1);
    expect(gwCrypto.signResult(result, key)).toEqual(runnerPkg.signResult(result, key));
    expect(gwCrypto.verifyResultSignature(runnerPkg.signResult(result, key), key)).toBe(true);
    const o = {
      method: 'POST',
      pathWithQuery: '/runner/jobs/j1/result',
      timestamp: 1797245485,
      body: '{"a":1}',
      runnerKey: key,
    };
    expect(gwCrypto.signRequest(o)).toBe(runnerPkg.signRequest(o));
  });
});
