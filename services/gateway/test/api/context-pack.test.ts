/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * GET /api/context-pack for the demo ISS-7 against the expected fixture (test/fixtures/context-pack-iss7.json), plus
 * decisions/recommendation/alert behavior and degraded mode. Regenerate the fixture with
 * REGTRAIL_WRITE_FIXTURES=1 npx vitest run services/gateway/test/api/context-pack.test.ts
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { NOT_LEGAL_ADVICE } from '@regtrail/contracts';
import { rules } from '@regtrail/rules';
import { createApiEnv, normalizePack, seedDemoJira, triggerClaims, type ApiEnv } from './helpers.js';

const FIXTURE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../fixtures/context-pack-iss7.json');

describe('context pack (ISS-7)', () => {
  let env: ApiEnv;
  let keys: Record<string, string>;
  let lookbackRunId: string;
  beforeAll(async () => {
    env = await createApiEnv();
    keys = seedDemoJira(env.fa);
    // Demo loader: finds the seeded items, creates the Confluence procedure pages, runs monitor + radar.
    const load = await env.call(
      'POST',
      '/demo/load',
      {},
      { user: false, system: true, claims: triggerClaims('admin') },
    );
    expect(load.status).toBe(200);
    await env.tg.gw.whenIdle();
    // A lookback for ISS-7 over Sep–Nov 2026.
    const r = await env.call('POST', '/run', {
      text: 'lookback RE2 for Kestrel 2026-09-01 to 2026-11-30',
      issueKey: keys['ISS-7'],
    });
    expect(r.status).toBe(202);
    lookbackRunId = r.json.runId;
    await env.tg.gw.runs.waitForRun(r.json.runId, 60_000);
    await env.tg.gw.whenIdle();
  }, 120_000);
  afterAll(async () => env.close());

  it('#33: partner-level escalation sees a completed RE2 lookback on any work item (no new lookback step)', async () => {
    const r = await env.call('GET', '/kris?partner=kestrel');
    const e = r.json.partners[0].escalation;
    expect(e.answer).toMatch(new RegExp(`; lookback ${lookbackRunId} \\(${keys['ISS-7']}\\) is on record\\.$`));
    expect(e.answer).not.toContain('scope a lookback');
    expect(e.scopeLookback).toBe(false);
    expect(e.nextSteps.some((x: string) => x.startsWith('Scope a lookback'))).toBe(false);
    // #34: the freshness time is the monitor run's, not the lookback's.
    const cp = await env.call('GET', `/context-pack?issueKey=${keys['ISS-7']}`);
    const tenantId = env.tg.gw.repos.tenants.list()[0]!.tenantId;
    const monitorAt = env.tg.gw.repos.runs.list(tenantId, { kind: 'monitor', status: 'completed', limit: 1 })[0]!
      .completedAt;
    expect(cp.json.freshness.lastRunAt).toBe(monitorAt);
    // Pinecone has no lookback on record: still "and scope a lookback".
    const p = await env.call('GET', '/kris?partner=pinecone');
    expect(p.json.partners[0].escalation.answer).toBe('Yes, escalate (consumer impact on RE2) and scope a lookback.');
  });

  it('matches the expected fixture (excluding timestamps and run ids)', async () => {
    const r = await env.call('GET', `/context-pack?issueKey=${keys['ISS-7']}`);
    expect(r.status).toBe(200);
    const got = normalizePack(r.json);
    if (process.env.REGTRAIL_WRITE_FIXTURES === '1') fs.writeFileSync(FIXTURE, JSON.stringify(got, null, 2) + '\n');
    const expected = JSON.parse(fs.readFileSync(FIXTURE, 'utf8'));
    expect(got).toEqual(expected);
  });

  it('has the key facts: RE2 + citation, Kestrel RE2 KRI ~93.1% breached, repeat of MRA-3, onRepeat step, lookback 41 / $18,240.00', async () => {
    const r = await env.call('GET', `/context-pack?issueKey=${keys['ISS-7']}`);
    const p = r.json;
    const re2 = rules.getRule('RE2')!;
    expect(p.item).toMatchObject({ key: keys['ISS-7'], kind: 'issue', summary: 'Late provisional credit – Kestrel' });
    expect(p.item.url).toBe(`https://ridgeline-demo.atlassian.net/browse/${keys['ISS-7']}`);
    expect(p.rule).toEqual({
      ruleId: 'RE2',
      title: re2.title,
      citation: re2.citation,
      citationUrl: re2.citationUrl,
      rulePackVersion: 'regE-1005.11@v1.1',
    });
    expect(p.partner.id).toBe('kestrel');
    const kri = p.partner.kris.find((k: any) => k.ruleId === 'RE2');
    expect(kri.value).toBeCloseTo(0.931, 3);
    expect(kri.breached).toBe(true);
    expect(['elevated', 'high']).toContain(p.partner.riskTier);
    expect(p.repeatFinding).toMatchObject({ isRepeat: true, relatedKey: keys['MRA-3'] });
    expect(p.repeatFinding.reason).toContain('HOLIDAY-CALC');
    expect(p.recommendation.step).toBe(re2.playbook.onRepeat);
    expect(p.latestLookback).toMatchObject({
      period: { from: '2026-09-01', to: '2026-11-30' },
      affectedCases: 41,
      affectedAmountCents: 1_824_000,
    });
    expect(p.priorRuns[0].summary).toContain('41 affected cases, $18,240.00');
    expect(p.procedure).toMatchObject({
      title: 'Reg E Dispute Procedure',
      source: 'confluence',
      lastUpdated: '2026-12-01',
    });
    expect(p.procedure.url).toMatch(/^https:\/\/ridgeline-demo\.atlassian\.net\/wiki\/spaces\/RT\/pages\/\d+\//);
    expect(p.mras.map((m: any) => m.key)).toEqual([keys['MRA-3']]);
    expect(p.owners).toEqual([
      { role: 'reporter', accountId: '712020:reporter-0001', displayName: 'Dana Reviewer' },
      { role: 'assignee', accountId: '712020:owner-0002', displayName: 'Sam Compliance' },
    ]);
    expect(p.alerts).toContain(`${keys['MRA-3']} commitment due 2027-01-31 (in 47 days)`);
    expect(p.disclaimer).toBe(NOT_LEGAL_ADVICE);
    // Reads used the user token.
    const jiraReads = env.fa.calls.filter((c) => c.path.includes(`/issue/${keys['ISS-7']}`) && c.method === 'GET');
    expect(jiraReads.at(-1)!.auth).toBe('Bearer test-user-token-value');
  });

  it('decisions drive alerts and the recommendation (risk acceptance ≤ 14 days; lookback approved)', async () => {
    const issueKey = keys['ISS-7'];
    const ra = await env.call('POST', '/decisions', {
      issueKey,
      type: 'risk-accept',
      value: 'accepted pending partner fix',
      rationale: 'Partner calendar fix scheduled.',
      expiresAt: '2026-12-22',
    });
    expect(ra.status).toBe(201);
    let p = (await env.call('GET', `/context-pack?issueKey=${issueKey}`)).json;
    expect(p.decisions).toHaveLength(1);
    expect(p.alerts).toContain('Risk acceptance (accepted pending partner fix) expires 2026-12-22 (in 7 days)');

    // An approved lookback scope on an issue without a lookback run → "Assign … to run the lookback".
    const mra = keys['TR-1'];
    await env.call('POST', '/decisions', {
      issueKey: mra,
      type: 'lookback-scope',
      value: 'approved: Sep–Nov 2026',
      rationale: 'Committee approved.',
    });
    p = (await env.call('GET', `/context-pack?issueKey=${mra}`)).json;
    expect(p.recommendation.step).toBe('Assign to RegTrail Test Runner to run the lookback');
    expect(p.recommendation.reason).toMatch(/^Scope approved 2026-12-15 \d\d:\d\d UTC; no lookback run yet$/);

    // ISS-7: the lookback ran before the approval → re-run under the approved scope (P2 #23).
    const iss = (await env.call('GET', `/context-pack?issueKey=${issueKey}`)).json;
    const lookbackRun = iss.latestLookback.runId;
    env.clock.advance(60_000);
    await env.call('POST', '/decisions', {
      issueKey,
      type: 'lookback-scope',
      value: 'approved',
      rationale: 'Sep–Nov 2026 approved.',
      linkedRunId: lookbackRun,
    });
    p = (await env.call('GET', `/context-pack?issueKey=${issueKey}`)).json;
    expect(p.recommendation.step).toBe('Re-run the lookback under the approved scope (assign to RegTrail Test Runner)');
    expect(p.recommendation.reason).toContain(`the last lookback (${lookbackRun}, `);
    expect(p.recommendation.reason).not.toMatch(/approved \(approved\)/);

    // After a lookback under the approved scope → escalate + remediation (P2 #28).
    env.clock.advance(60_000);
    const r = await env.call('POST', '/run', {
      text: 'lookback RE2 for Kestrel 2026-09-01 to 2026-11-30',
      issueKey,
    });
    await env.tg.gw.runs.waitForRun(r.json.runId, 60_000);
    await env.tg.gw.whenIdle();
    p = (await env.call('GET', `/context-pack?issueKey=${issueKey}`)).json;
    expect(p.recommendation.step).toBe('Escalate to Committee; plan remediation for 41 affected cases ($18,240.00)');
    expect(p.recommendation.reason).toContain(
      `Lookback ${r.json.runId} under the approved scope (2026-09-01 to 2026-11-30)`,
    );
  }, 60_000);

  it('404 for an unknown work item; 400 for a bad key', async () => {
    expect((await env.call('GET', '/context-pack?issueKey=RT-999')).status).toBe(404);
    expect((await env.call('GET', '/context-pack?issueKey=not a key')).status).toBe(400);
  });

  it('degraded: Jira down → local data with degraded marker; Confluence down → citation fallback', async () => {
    env.fa.fail.confluence = 403;
    let p = (await env.call('GET', `/context-pack?issueKey=${keys['ISS-7']}`)).json;
    expect(p.procedure).toMatchObject({ source: 'citation', url: rules.getRule('RE2')!.citationUrl });
    expect(p.alerts.some((a: string) => /Confluence procedure page .* unavailable \(403\)/.test(a))).toBe(true);
    delete env.fa.fail.confluence;
    env.fa.fail.jira = 503;
    const r = await env.call('GET', `/context-pack?issueKey=${keys['ISS-7']}`);
    expect(r.status).toBe(200);
    p = r.json;
    expect(p.degraded.reason).toMatch(/Jira unavailable/);
    expect(p.item).toMatchObject({ key: keys['ISS-7'], status: 'Unknown' });
    expect(p.priorRuns.length).toBeGreaterThan(0);
    delete env.fa.fail.jira;
  });
  it('#33: prefers the latest lookback under an approved scope over a later unapproved one', async () => {
    const tenantId = env.tg.gw.repos.tenants.list()[0]!.tenantId;
    const iss = keys['ISS-7']!;
    // Approve the scope, then run a lookback on ISS-7 (approved) and a later one on another item (not approved).
    const d = await env.call('POST', '/decisions', {
      issueKey: iss,
      type: 'lookback-scope',
      value: 'approved',
      rationale: 'Approved scope for the test',
      linkedRunId: lookbackRunId,
    });
    expect(d.status).toBeLessThan(300);
    const approved = await env.call('POST', '/run', {
      text: 'lookback RE2 for Kestrel 2026-09-01 to 2026-11-30',
      issueKey: iss,
    });
    await env.tg.gw.runs.waitForRun(approved.json.runId, 60_000);
    const other = await env.call('POST', '/run', {
      text: 'lookback RE2 for Kestrel 2026-10-01 to 2026-11-30',
      issueKey: keys['MRA-3'],
    });
    await env.tg.gw.runs.waitForRun(other.json.runId, 60_000);
    await env.tg.gw.whenIdle();
    expect(
      env.tg.gw.repos.runs.get(other.json.runId)!.completedAt! >=
        env.tg.gw.repos.runs.get(approved.json.runId)!.completedAt!,
    ).toBe(true);
    const r = await env.call('GET', '/kris?partner=kestrel');
    expect(r.json.partners[0].escalation.answer).toContain(`; lookback ${approved.json.runId} (${iss}) is on record.`);
    void tenantId;
  });
});
