/* eslint-disable @typescript-eslint/no-explicit-any */
/** POST /api/monitor, POST /api/radar-sweep, GET /api/kris, GET /api/radar — real rules + embedded demo runner. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { NOT_LEGAL_ADVICE } from '@regtrail/contracts';
import { flattenAdf } from '../fixtures/fake-atlassian.js';
import { SYSTEM_TOKEN } from '../helpers/harness.js';
import { createApiEnv, triggerClaims, type ApiEnv } from './helpers.js';

describe('monitor + KRIs', () => {
  let env: ApiEnv;
  beforeAll(async () => {
    env = await createApiEnv();
  });
  afterAll(async () => env.close());

  it('GET /api/kris before any monitor run: empty, stale, degraded', async () => {
    const r = await env.call('GET', '/kris');
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({ partners: [], lastRunId: null, freshness: { lastRunAt: null, stale: true } });
    expect(r.json.degraded.reason).toMatch(/no completed monitor run/);
  });

  it('POST /api/monitor queues one run per pack and returns at once', async () => {
    const r = await env.call(
      'POST',
      '/monitor',
      { moduleKey: 'monitor-trigger' },
      { user: false, system: true, claims: triggerClaims() },
    );
    expect(r.status).toBe(200);
    expect(r.json.status).toBe('queued');
    expect(r.json.runIds).toHaveLength(2);
    expect(r.json.runId).toBe(r.json.runIds[0]);
    await env.tg.gw.whenIdle();
    const runs = r.json.runIds.map((id: string) => env.tg.gw.repos.runs.get(id)!);
    expect(runs.map((x: any) => [x.kind, x.status, x.scope.rulePackId, x.scope.period])).toEqual([
      ['monitor', 'completed', 'regE-1005.11', { from: '2025-12-01', to: '2026-12-15' }],
      ['monitor', 'completed', 'cfpb-complaints', { from: '2025-12-01', to: '2026-12-15' }],
    ]);
    expect(runs[0].trigger.source).toBe('monitor');

    // NEEDS-AGENTS #10: the same trigger from the Confluence installation (same cloudId) in the same daily slot
    // starts nothing and returns the first call's run IDs.
    const dup = await env.call('POST', '/monitor', {}, { user: false, system: true, claims: triggerClaims() });
    expect(dup.status).toBe(200);
    expect(dup.json).toMatchObject({ status: 'duplicate', runIds: r.json.runIds, slot: '2026-12-15' });
    const tenantId = env.tg.gw.repos.tenants.list()[0]!.tenantId;
    expect(env.tg.gw.repos.runs.list(tenantId, { kind: 'monitor', limit: 10 })).toHaveLength(2);
  }, 60_000);

  it('opens ONE deduplicated item per partner+rule breach with the system token (Kestrel + Pinecone RE2)', async () => {
    const items = env.tg.gw.repos.jiraItems.list(env.tg.gw.repos.tenants.list()[0]!.tenantId, 'monitor:');
    const keys = items.map((i) => i.dedupeKey);
    expect(keys).toContain('monitor:kestrel:RE2');
    expect(keys).toContain('monitor:pinecone:RE2');
    const creates = env.fa.calls.filter((c) => c.method === 'POST' && c.path.endsWith('/rest/api/3/issue'));
    expect(creates.length).toBe(items.length);
    for (const c of creates) {
      expect(c.auth).toBe(`Bearer ${SYSTEM_TOKEN}`);
      expect(c.body.fields.project.key).toBe('RT');
      expect(c.body.fields.labels).toEqual(['regtrail-issue', 'regtrail-monitor']);
    }
    const pine = env.fa.issues.get(items.find((i) => i.dedupeKey === 'monitor:pinecone:RE2')!.issueKey)!;
    expect(pine.fields.summary).toBe('KRI breach – RE2 Determination or provisional credit timing – Pinecone Wallet');
    const comment = flattenAdf(pine.fields.comment.comments[0]!.body);
    expect(comment).toMatch(
      /Pinecone Wallet RE2 \(RE2\.timeliness\) \d+(\.\d)?% for 2026-11-01 to 2026-11-30 vs threshold 98%, -\d+\.\d pts month over month \(trend alert\)/,
    );
    expect(comment).toContain('rule pack regE-1005.11@v1.1');
    expect(comment).toContain(NOT_LEGAL_ADVICE);
    expect(comment).not.toMatch(/[\w.]+@[\w-]+\.[a-z]{2,}|\b\d{12,19}\b/i); // no emails / PAN-like numbers
  });

  it('GET /api/kris: last-full-month KRIs, risk tiers, 13-month trend, fresh', async () => {
    const r = await env.call('GET', '/kris');
    expect(r.status).toBe(200);
    expect(r.json.disclaimer).toBe(NOT_LEGAL_ADVICE);
    expect(r.json.freshness.stale).toBe(false);
    expect(r.json.degraded).toBeUndefined();
    const kst = r.json.partners.find((p: any) => p.partnerId === 'kestrel');
    const re2 = kst.kris.find((k: any) => k.ruleId === 'RE2');
    expect(re2.value).toBeCloseTo(0.9307, 3);
    expect(re2.breached).toBe(true);
    expect(re2.period).toEqual({ from: '2026-11-01', to: '2026-11-30' });
    expect(re2.ruleTitle).toBe('Determination or provisional credit timing'); // #36
    expect(['elevated', 'high']).toContain(kst.riskTier);
    const pnc = r.json.partners.find((p: any) => p.partnerId === 'pinecone');
    const pre2 = pnc.kris.find((k: any) => k.ruleId === 'RE2');
    expect(pre2.breached).toBe(true);
    expect(pre2.trendAlert).toBe(true);
    expect(['elevated', 'high']).toContain(pnc.riskTier);
    const months = new Set(kst.trend.filter((t: any) => t.ruleId === 'RE2').map((t: any) => t.month));
    // 12 complete months (Dec 2025 – Nov 2026); the partial current month is never charted (NEEDS-AGENTS #11).
    expect(months.size).toBe(12);
    expect(months.has('2026-12')).toBe(false);
    const only = await env.call('GET', '/kris?partner=pinecone');
    expect(only.json.partners.map((p: any) => p.partnerId)).toEqual(['pinecone']);
    expect((await env.call('GET', '/kris?partner=nope')).status).toBe(400);
  });

  it('Run 4: open MRA on a breached rule → Kestrel high (critical once overdue); deterministic escalation (#32)', async () => {
    const tenantId = env.tg.gw.repos.tenants.list()[0]!.tenantId;
    const pineIssue = env.tg.gw.repos.jiraItems.get(tenantId, 'monitor:pinecone:RE2')!.issueKey;
    const mra = env.fa.addIssue({
      key: 'RT-913',
      summary: 'Prior-year MRA: Reg E provisional credit timing (Kestrel)',
      description:
        'Kestrel Card posted provisional credit late (rule RE2). Root cause: HOLIDAY-CALC. Commitment due 2027-01-31.',
      labels: ['regtrail-mra'],
      duedate: '2027-01-31',
    });
    // A closed MRA and one for an unbreached rule never raise a tier.
    env.fa.addIssue({ key: 'RT-914', summary: 'Old MRA RE3 (Larkspur)', labels: ['regtrail-mra'], status: 'Done' });

    const r = await env.call('GET', '/kris');
    expect(r.status).toBe(200);
    expect(r.json.degraded).toBeUndefined();
    expect(r.json.tierNote).toBeUndefined();
    const byId = Object.fromEntries(r.json.partners.map((p: any) => [p.partnerId, p]));
    expect(byId.kestrel.riskTier).toBe('high');
    expect(byId.kestrel.riskBasis).toContain('breached RE2 has open MRA RT-913 (due 2027-01-31)');
    expect(byId.kestrel.riskWatch).toBe("Becomes critical if RT-913 isn't remediated by 2027-01-31");
    expect(byId.kestrel.openMras).toEqual([
      { key: 'RT-913', partnerId: 'kestrel', ruleId: 'RE2', dueDate: '2027-01-31' },
    ]);
    expect(byId.kestrel.escalation.answer).toMatch(
      /^Yes, escalate \(high risk tier; open MRA RT-913 on RE2; consumer impact on RE2\)/,
    );
    expect(byId.pinecone.riskTier).toBe('elevated');
    expect(byId.pinecone.escalation.answer).toBe('Yes, escalate (consumer impact on RE2) and scope a lookback.');
    expect(byId.pinecone.escalation.updateItems).toEqual([pineIssue]);
    expect(byId.pinecone.escalation.nextSteps[0]).toBe(
      `Update ${pineIssue} (the open KRI breach item for RE2) rather than opening a new issue`,
    );
    // The MRA search uses the invoking user's token and only reads the RegTrail space.
    const search = env.fa.calls.filter((c) => c.path.endsWith('/rest/api/3/search/jql')).pop()!;
    expect(search.auth).not.toBe(`Bearer ${SYSTEM_TOKEN}`);
    expect(search.body.jql).toBe(
      'project = "RT" AND labels = "regtrail-mra" AND statusCategory != Done ORDER BY key ASC',
    );

    // Jira down: last known MRAs, flagged as degraded (the tier never silently drops).
    env.fa.fail.jira = 503;
    try {
      const down = await env.call('GET', '/kris');
      expect(down.json.partners.find((p: any) => p.partnerId === 'kestrel').riskTier).toBe('high');
      expect(down.json.degraded.reason).toMatch(/open MRAs/);
      expect(down.json.tierNote).toMatch(/^Open MRAs could not be read from Jira; using those last read at /);
    } finally {
      delete env.fa.fail.jira;
    }

    // Overdue commitment → critical, escalate to the CCO.
    mra.fields.duedate = '2026-12-01';
    const late = await env.call('GET', '/kris?partner=kestrel');
    const k = late.json.partners[0];
    expect(k.riskTier).toBe('critical');
    expect(k.riskWatch).toBeNull();
    expect(k.escalation.suggestedDecision).toEqual({ type: 'escalate', value: 'cco' });
    env.fa.issues.delete('RT-913');
    env.fa.issues.delete('RT-914');
  });

  it('a second monitor run the next day updates the same items in place (comment, no new issue)', async () => {
    const before = env.fa.issues.size;
    env.clock.set('2026-12-16T15:00:00.000Z');
    const r = await env.call('POST', '/monitor', {}, { user: false, system: true, claims: triggerClaims() });
    expect(r.status).toBe(200);
    await env.tg.gw.whenIdle();
    expect(env.fa.issues.size).toBe(before);
    const tenantId = env.tg.gw.repos.tenants.list()[0]!.tenantId;
    const key = env.tg.gw.repos.jiraItems.get(tenantId, 'monitor:pinecone:RE2')!.issueKey;
    expect(env.fa.issues.get(key)!.fields.comment.comments).toHaveLength(2);
    // #37: the RE6 audit sample is drawn once from the closed month (Nov 2026), stored, and reused the next day.
    const regE = env.tg.gw.repos.runs
      .list(tenantId, { kind: 'monitor', status: 'completed', limit: 10 })
      .filter((x) => x.scope.rulePackId === 'regE-1005.11');
    expect(regE.length).toBeGreaterThanOrEqual(2);
    const [today, yesterday] = regE;
    // A random seed recorded once at draw time (not predictable from the month).
    const seed = yesterday!.scope.sample!.seed;
    expect(seed).toMatch(/^[0-9a-f]{12}$/);
    expect(seed).not.toContain('2026');
    expect(yesterday!.scope.sample).toEqual({ size: 25, seed, month: '2026-11' });
    const stored = env.tg.gw.repos.samples.get(tenantId, 'regE-1005.11', '2026-11')!;
    expect(stored).toMatchObject({ seed, size: 25, runId: yesterday!.runId });
    expect(stored.refs).toHaveLength(25);
    expect(stored.refs).toEqual(yesterday!.result!.sample!.refs);
    expect(stored.populationHash).toBe(yesterday!.result!.sample!.populationHash);
    expect(today!.scope.sample).toEqual({
      size: 25,
      seed,
      month: '2026-11',
      refs: stored.refs,
      populationHash: stored.populationHash,
      populationSize: stored.populationSize,
    });
    expect(today!.result!.sample!.refs).toEqual(stored.refs);
    expect(today!.result!.sample!.reused).toBe(true);
    // The Hub shows counts and provenance, never a pass rate.
    const k = (await env.call('GET', '/kris?partner=kestrel')).json.partners[0].kris.find(
      (x: any) => x.ruleId === 'RE6',
    );
    expect(k.value).toBeNull();
    expect(k.breached).toBe(false);
    expect(k.sampleReview).toMatchObject({
      selected: 25,
      populationSize: stored.populationSize,
      seed,
      month: '2026-11',
      nextMonth: '2026-12',
      populationHash: stored.populationHash,
      reviewed: 0,
      status: 'pending-reviewer',
    });
    env.clock.set('2026-12-15T15:00:00.000Z');
  }, 60_000);

  it('trend history survives a monitor run with a narrower data window (NEEDS-AGENTS #20)', async () => {
    const tenantId = env.tg.gw.repos.tenants.list()[0]!.tenantId;
    const before = (await env.call('GET', '/kris')).json;
    const kstBefore = before.partners.find((p: any) => p.partnerId === 'kestrel').trend;
    // A later monitor run whose population only covered November (e.g. a laptop runner file).
    const latest = env.tg.gw.repos.runs.list(tenantId, { kind: 'monitor', status: 'completed', limit: 1 })[0]!;
    const narrow = {
      ...latest.result!,
      asOf: '2026-12-17T00:00:00.000Z',
      kriTrend: latest.result!.kriTrend!.map((t) =>
        t.month === '2026-11' ? t : { ...t, passRate: null, evaluated: 0 },
      ),
    };
    env.tg.gw.repos.kriMonths.upsertMany(
      tenantId,
      (await import('../../src/runs/kri-history.js')).kriMonthRows('R-NARROW', narrow),
    );
    const after = (await env.call('GET', '/kris')).json;
    const kstAfter = after.partners.find((p: any) => p.partnerId === 'kestrel').trend;
    expect(kstAfter.map((t: any) => t.month + t.ruleId).sort()).toEqual(
      kstBefore.map((t: any) => t.month + t.ruleId).sort(),
    );
  });

  it('freshness goes stale after 26 h', async () => {
    env.clock.set('2026-12-18T15:00:00.000Z');
    const r = await env.call('GET', '/kris');
    expect(r.json.freshness.stale).toBe(true);
    env.clock.set('2026-12-15T15:00:00.000Z');
  });
});

describe('radar sweep + GET /api/radar', () => {
  let env: ApiEnv;
  beforeAll(async () => {
    env = await createApiEnv();
  });
  afterAll(async () => env.close());

  it('GET /api/radar with no sweep triggers one and returns it within the wait budget', async () => {
    const r = await env.call('GET', '/radar');
    expect(r.status).toBe(200);
    expect(r.json.lastRunId).toMatch(/^R-/);
    expect(r.json.withinBusinessDays).toBe(2);
    // Days left count from the bank-local date (P2 #13): clock is 2026-12-15T15:00Z = 10:00 in New York.
    expect(r.json).toMatchObject({ asOfLocalDate: '2026-12-15', timeZone: 'America/New_York' });
    expect(r.json.items.length).toBeGreaterThan(0);
    expect(r.json.items.length).toBeLessThanOrEqual(200);
    for (const i of r.json.items) {
      expect(i.ref).toMatch(/^(KST|PNC|LKS|CMP)-[0-9a-f]{6}$/);
      expect(i.businessDaysRemaining).toBeLessThanOrEqual(2);
    }
    const total = r.json.counts.reduce((s: number, c: any) => s + c.count, 0);
    expect(total).toBe(r.json.itemsTotal);
    // Not written to Jira from a GET.
    expect(env.fa.calls.filter((c) => c.method === 'POST' && c.path.endsWith('/issue'))).toHaveLength(0);
    const k = await env.call('GET', '/radar?partner=kestrel&within=0');
    expect(k.json.items.every((i: any) => i.partnerId === 'kestrel' && i.businessDaysRemaining === 0)).toBe(true);
    // Fresh: a second GET does not start another sweep.
    const runsBefore = env.tg.gw.repos.runs.list(env.tg.gw.repos.tenants.list()[0]!.tenantId, { kind: 'radar' }).length;
    await env.call('GET', '/radar');
    expect(env.tg.gw.repos.runs.list(env.tg.gw.repos.tenants.list()[0]!.tenantId, { kind: 'radar' }).length).toBe(
      runsBefore,
    );
  }, 60_000);

  it('POST /api/radar-sweep creates one Radar item per partner per day, then updates it in place', async () => {
    const r = await env.call(
      'POST',
      '/radar-sweep',
      {},
      { user: false, system: true, claims: triggerClaims('radar-trigger') },
    );
    expect(r.status).toBe(200);
    await env.tg.gw.whenIdle();
    const tenantId = env.tg.gw.repos.tenants.list()[0]!.tenantId;
    const items = env.tg.gw.repos.jiraItems.list(tenantId, 'radar:');
    expect(items.map((i) => i.dedupeKey).sort()).toEqual(
      ['radar:kestrel:2026-12-15', 'radar:larkspur:2026-12-15', 'radar:pinecone:2026-12-15'].filter((k) =>
        items.some((i) => i.dedupeKey === k),
      ),
    );
    const kst = env.fa.issues.get(items.find((i) => i.dedupeKey === 'radar:kestrel:2026-12-15')!.issueKey)!;
    expect(kst.fields.summary).toBe('Deadline Radar – Kestrel Card – 2026-12-15');
    expect(kst.fields.labels).toEqual(['regtrail-radar']);
    const desc = flattenAdf(kst.fields.description);
    expect(desc).toMatch(/KST-[0-9a-f]{6}\s+· RE\d · [a-z/-]+ due 2026-12-\d\d/);
    expect(desc).toContain(NOT_LEGAL_ADVICE);

    const issuesBefore = env.fa.issues.size;
    env.clock.set('2026-12-15T16:00:00.000Z'); // next hourly slot, same day
    await env.call('POST', '/radar-sweep', {}, { user: false, system: true, claims: triggerClaims('radar-trigger') });
    await env.tg.gw.whenIdle();
    expect(env.fa.issues.size).toBe(issuesBefore);
    const puts = env.fa.calls.filter((c) => c.method === 'PUT' && c.path.endsWith(`/issue/${kst.key}`));
    expect(puts.length).toBe(1);
    expect(puts[0]!.auth).toBe(`Bearer ${SYSTEM_TOKEN}`);

    // Next day → a new item per partner.
    env.clock.set('2026-12-16T15:00:00.000Z');
    await env.call('POST', '/radar-sweep', {}, { user: false, system: true, claims: triggerClaims('radar-trigger') });
    await env.tg.gw.whenIdle();
    expect(env.tg.gw.repos.jiraItems.get(tenantId, 'radar:kestrel:2026-12-16')).toBeDefined();
    env.clock.set('2026-12-15T15:00:00.000Z');
  }, 90_000);
});

describe('open-MRA lookup note (PR 14 review)', () => {
  it('no cache: tiers may be understated; with cache: last read time; ok: no note', async () => {
    const { mraLookupNote } = await import('../../src/api/open-mras.js');
    const degraded = { reason: 'Jira unavailable for open MRAs: 503', since: '2026-12-17T02:00:00.000Z' };
    expect(mraLookupNote({ items: [], degraded, lastKnownAt: null })).toMatch(/risk tiers may be understated/);
    expect(mraLookupNote({ items: [], degraded, lastKnownAt: '2026-12-17T01:58:30.000Z' })).toBe(
      'Open MRAs could not be read from Jira; using those last read at 2026-12-17 01:58 UTC.',
    );
    expect(mraLookupNote({ items: [], lastKnownAt: '2026-12-17T01:58:30.000Z' })).toBeNull();
  });
});
