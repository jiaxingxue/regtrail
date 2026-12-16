/* eslint-disable @typescript-eslint/no-explicit-any */
/** Every remaining /api route in contracts/api.md §2: runs, decisions, rules, runners, settings, status, issues, auth. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { NOT_LEGAL_ADVICE } from '@regtrail/contracts';
import { flattenAdf } from '../fixtures/fake-atlassian.js';
import { USER_TOKEN } from '../helpers/harness.js';
import { apiClaims, createApiEnv, PRINCIPAL, runAndWait, seedDemoJira, type ApiEnv } from './helpers.js';

describe('/api routes', () => {
  let env: ApiEnv;
  let keys: Record<string, string>;
  beforeAll(async () => {
    env = await createApiEnv();
    keys = seedDemoJira(env.fa);
  });
  afterAll(async () => env.close());

  it('rejects calls without a valid FIT (401)', async () => {
    const r = await fetch(`${env.url}/api/status`);
    expect(r.status).toBe(401);
    const bad = await fetch(`${env.url}/api/rules`, { headers: { authorization: 'Bearer nope' } });
    expect(bad.status).toBe(401);
  });

  // ------------------------------------------------------------------ runs
  describe('runs', () => {
    let runId: string;
    it('POST /api/run (text) → 202, result comment on the issue with the user token', async () => {
      const r = await env.call('POST', '/run', { text: 'test RE2 for Kestrel Nov 2026', issueKey: keys['TR-1'] });
      expect(r.status).toBe(202);
      expect(r.json).toMatchObject({ status: 'queued', normalized: 'RE2 · Kestrel Card · 2026-11-01 to 2026-11-30' });
      expect(r.json.runners).toEqual([
        { runnerId: 'embedded-demo', runnerName: 'Ridgeline demo runner', attestation: 'demo', partners: ['kestrel'] },
      ]);
      runId = r.json.runId;
      await env.tg.gw.runs.waitForRun(runId, 60_000);
      await env.tg.gw.whenIdle();
      const c = env.fa.comments(keys['TR-1']);
      expect(c).toHaveLength(1);
      expect(c[0]!.auth).toBe(`Bearer ${USER_TOKEN}`);
      expect(flattenAdf(c[0]!.body.body)).toContain(runId);
      // NEEDS-AGENTS #9: same post-run step as the agent paths: @mention of the reporter + In Review.
      expect(c[0]!.body.body.content[0].content[0]).toEqual({ type: 'mention', attrs: { id: '712020:reporter-0001' } });
      expect(env.fa.issues.get(keys['TR-1']!)!.fields.status.name).toBe('In Review');
    }, 60_000);

    it('POST /api/run: ambiguous → needs-input; unrecognized → 400; neither → 400', async () => {
      const a = await env.call('POST', '/run', { text: 'test RE2 for Pinecone' });
      expect(a.status).toBe(200);
      expect(a.json).toMatchObject({ status: 'needs-input' });
      expect(a.json.options).toContain('Last month');
      const u = await env.call('POST', '/run', { text: 'make me a sandwich' });
      expect(u.status).toBe(400);
      expect(u.json.error.code).toBe('SCOPE_UNRECOGNIZED');
      expect((await env.call('POST', '/run', {})).status).toBe(400);
    });

    it('GET /api/run/:runId → run + summaryText (template) + disclaimer; 404 otherwise', async () => {
      const r = await env.call('GET', `/run/${runId}`);
      expect(r.status).toBe(200);
      expect(r.json.run.status).toBe('completed');
      expect(r.json.summaryText).toMatch(
        /^RegTrail test result: RE2 · Kestrel Card · 2026-11-01 to 2026-11-30 · [\d,]+ rows tested · FAIL/,
      );
      expect(r.json.summaryText.endsWith(NOT_LEGAL_ADVICE)).toBe(true);
      expect(r.json.disclaimer).toBe(NOT_LEGAL_ADVICE);
      expect((await env.call('GET', '/run/R-NOPE')).status).toBe(404);
    });

    it('GET /api/runs → newest first, exceptions stripped, filter by issueKey', async () => {
      await runAndWait(env, { text: 'test RE3 for Pinecone since Dec 1' });
      const all = await env.call('GET', '/runs?limit=5');
      expect(all.json.runs.length).toBe(2);
      expect(all.json.runs[0].scope.ruleIds).toEqual(['RE3']);
      for (const run of all.json.runs) for (const rule of run.result.rules) expect(rule.exceptions).toBeUndefined();
      const one = await env.call('GET', `/runs?issueKey=${keys['TR-1']}`);
      expect(one.json.runs.map((x: any) => x.runId)).toEqual([runId]);
    }, 60_000);

    it('another tenant cannot read the run', async () => {
      const claims = apiClaims() as any;
      claims.context.cloudId = 'other-cloud';
      claims.app.apiBaseUrl = 'https://api.atlassian.com/ex/jira/other-cloud';
      expect((await env.call('GET', `/run/${runId}`, undefined, { claims })).status).toBe(404);
      expect((await env.call('GET', '/runs', undefined, { claims })).json.runs).toEqual([]);
    });
  });

  // ------------------------------------------------------------------ decisions
  describe('decisions', () => {
    it('POST validates input', async () => {
      const base = { issueKey: keys['ISS-7'], type: 'severity', value: 'high', rationale: 'Repeat of MRA-3.' };
      expect((await env.call('POST', '/decisions', { ...base, type: 'bogus' })).status).toBe(400);
      expect((await env.call('POST', '/decisions', { ...base, value: '' })).status).toBe(400);
      expect((await env.call('POST', '/decisions', { ...base, issueKey: 'nope' })).status).toBe(400);
      const ra = await env.call('POST', '/decisions', { ...base, type: 'risk-accept' });
      expect(ra.status).toBe(400);
      expect(ra.json.error.message).toMatch(/expiresAt/);
      const claims = apiClaims() as any;
      delete claims.principal;
      expect((await env.call('POST', '/decisions', base, { claims })).status).toBe(400);
    });

    it('POST records the decision (actor = FIT principal), ledger entry, ADF comment; GET lists it', async () => {
      const r = await env.call('POST', '/decisions', {
        issueKey: keys['ISS-7'],
        type: 'severity',
        value: 'high',
        rationale: 'Repeat of MRA-3 (HOLIDAY-CALC).',
      });
      expect(r.status).toBe(201);
      const d = r.json.decision;
      expect(d).toMatchObject({ issueKey: keys['ISS-7'], type: 'severity', value: 'high', actorAccountId: PRINCIPAL });
      expect(d.ledgerHash).toMatch(/^[0-9a-f]{64}$/);
      expect(r.json.commentPosted).toBe(true);
      const tenantId = d.tenantId;
      const ledger = env.tg.gw.repos.ledger.list(tenantId, { kind: 'decision' });
      expect(ledger.at(-1)!.hash).toBe(d.ledgerHash);
      expect(env.tg.gw.repos.ledger.verifyChain(tenantId).ok).toBe(true);
      const c = env.fa.comments(keys['ISS-7']).at(-1)!;
      expect(c.auth).toBe(`Bearer ${USER_TOKEN}`);
      expect(flattenAdf(c.body.body)).toMatch(/Decision recorded:\s+Severity = high\./);
      const list = await env.call('GET', `/decisions?issueKey=${keys['ISS-7']}`);
      expect(list.json.decisions.map((x: any) => x.id)).toEqual([d.id]);
    });

    it('Jira failure does not lose the decision (commentPosted false)', async () => {
      env.fa.fail.jira = 500;
      const r = await env.call('POST', '/decisions', {
        issueKey: keys['ISS-7'],
        type: 'escalate',
        value: 'committee',
        rationale: 'Repeat finding.',
      });
      delete env.fa.fail.jira;
      expect(r.status).toBe(201);
      expect(r.json.commentPosted).toBe(false);
    });
  });

  // ------------------------------------------------------------------ rules
  it('GET /api/rules and /api/rules/:ruleId (case-insensitive; 404 unknown)', async () => {
    const all = await env.call('GET', '/rules');
    expect(all.json.rulePacks.map((p: any) => p.version)).toEqual(['regE-1005.11@v1.1', 'cfpb-complaints@v1.1']);
    const one = await env.call('GET', '/rules/re2');
    expect(one.status).toBe(200);
    expect(one.json).toMatchObject({ rule: { ruleId: 'RE2' }, rulePackVersion: 'regE-1005.11@v1.1' });
    expect(one.json.calendarVersion).toMatch(/^frb-/);
    expect((await env.call('GET', '/rules/RE9')).status).toBe(404);
  });

  // ------------------------------------------------------------------ runners
  it('runners: list (embedded demo), create token + command, revoke', async () => {
    const list = await env.call('GET', '/runners');
    expect(list.json.runners).toEqual([
      expect.objectContaining({ runnerId: 'embedded-demo', embedded: true, status: 'online', attestation: 'demo' }),
    ]);
    expect(
      (await env.call('POST', '/runners', { name: 'x', partners: ['nope'], attestation: 'bank-executed' })).status,
    ).toBe(400);
    expect((await env.call('POST', '/runners', { name: 'x', partners: ['kestrel'], attestation: 'demo' })).status).toBe(
      400,
    );
    const c = await env.call('POST', '/runners', {
      name: 'Kestrel laptop',
      partners: ['kestrel'],
      attestation: 'partner-attested',
    });
    expect(c.status).toBe(201);
    expect(c.json.registrationToken).toBeTruthy();
    expect(c.json.command).toBe(
      `node packages/runner/dist/src/cli.js register --gateway https://regtrail-gw-chris.fly.dev --token ${c.json.registrationToken} --name "Kestrel laptop"`,
    );
    const reg = await fetch(`${env.url}/runner/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ registrationToken: c.json.registrationToken, name: 'Kestrel laptop', connector: 'files' }),
    });
    const { runnerId } = (await reg.json()) as any;
    let runners = (await env.call('GET', '/runners')).json.runners;
    expect(runners.find((r: any) => r.runnerId === runnerId)).toMatchObject({
      name: 'Kestrel laptop',
      partners: ['kestrel'],
      attestation: 'partner-attested',
      connector: 'files',
      status: 'online',
      embedded: false,
    });
    expect(JSON.stringify(runners)).not.toContain(c.json.registrationToken);
    expect((await env.call('DELETE', '/runners/embedded-demo')).status).toBe(400);
    expect((await env.call('DELETE', '/runners/rnr_unknown')).status).toBe(404);
    const del = await env.call('DELETE', `/runners/${runnerId}`);
    expect(del.json).toEqual({ runnerId, status: 'revoked' });
    runners = (await env.call('GET', '/runners')).json.runners;
    expect(runners.find((r: any) => r.runnerId === runnerId).status).toBe('revoked');
  });

  // ------------------------------------------------------------------ settings + status
  it('GET/PUT /api/settings with calendar preview and validation', async () => {
    const g = await env.call('GET', '/settings');
    expect(g.json).toMatchObject({
      spaceKey: 'RT',
      confluenceSpaceKey: 'RT',
      timeZone: 'America/New_York',
      radarWithinBusinessDays: 2,
      demoRunnerEnabled: true,
    });
    expect(g.json.calendar.version).toMatch(/^frb-/);
    expect(g.json.calendar.nonBusinessDayReceipt).toBe('next-is-day-1');
    expect(g.json.calendarPreview[0]).toEqual({ date: '2026-12-25', name: expect.stringMatching(/Christmas/) });
    expect(g.json.calendarPreview.every((h: any) => h.date >= '2026-12-15' && h.date < '2027-12-15')).toBe(true);

    for (const bad of [
      { spaceKey: 'r t' },
      { timeZone: 'Mars/Base' },
      { thresholds: { RE9: 0.9 } },
      { thresholds: { RE2: 2 } },
      { radarWithinBusinessDays: -1 },
      { demoRunnerEnabled: 'yes' },
      { procedureUrl: 'http://insecure' },
      { calendar: { version: 'x' } },
      { calendar: { ...g.json.calendar, nonBusinessDayReceipt: 'next-is-day-2' } },
    ]) {
      expect((await env.call('PUT', '/settings', bad)).status, JSON.stringify(bad)).toBe(400);
    }
    const p = await env.call('PUT', '/settings', {
      thresholds: { RE2: 0.97 },
      radarWithinBusinessDays: 3,
      confluenceSpaceKey: 'COMP',
    });
    expect(p.status).toBe(200);
    expect(p.json).toMatchObject({
      thresholds: { RE2: 0.97 },
      radarWithinBusinessDays: 3,
      confluenceSpaceKey: 'COMP',
      spaceKey: 'RT',
    });
    expect((await env.call('GET', '/rules/RE2')).json.threshold).toBe(0.97);
    await env.call('PUT', '/settings', { thresholds: {}, radarWithinBusinessDays: 2, confluenceSpaceKey: 'RT' });
  });

  it('GET /api/status', async () => {
    const s = await env.call('GET', '/status');
    expect(s.json).toMatchObject({
      gateway: { version: '1.0.0', time: '2026-12-15T15:00:00.000Z' },
      runners: { online: 1, offline: 0 },
      lastMonitorAt: null,
      lastRadarAt: null,
      tenant: { installed: true, spaceKey: 'RT' },
    });
  });

  // ------------------------------------------------------------------ issues
  it('GET /api/issues: JQL with the user token, split into issues / MRAs / radar, partner filter', async () => {
    const r = await env.call('GET', '/issues');
    expect(r.status).toBe(200);
    expect(r.json.issues.map((i: any) => i.key)).toEqual([keys['ISS-7']]);
    expect(r.json.mras.map((i: any) => i.key)).toEqual([keys['MRA-3']]);
    expect(r.json.radar).toEqual([]);
    const call = env.fa.calls.filter((c) => c.path.endsWith('/search/jql')).at(-1)!;
    expect(call.auth).toBe(`Bearer ${USER_TOKEN}`);
    expect(call.body.jql).toBe(
      'project = "RT" AND labels in ("regtrail-issue", "regtrail-radar", "regtrail-mra") AND statusCategory != Done ORDER BY updated DESC',
    );
    expect((await env.call('GET', '/issues?partner=pinecone')).json.issues).toEqual([]);
    expect((await env.call('GET', '/issues?includeMras=false')).json.mras).toEqual([]);
    // Jira down: last known result + degraded.
    env.fa.fail.jira = 503;
    const d = await env.call('GET', '/issues');
    expect(d.status).toBe(200);
    expect(d.json.issues.map((i: any) => i.key)).toEqual([keys['ISS-7']]);
    expect(d.json.degraded.reason).toMatch(/Jira unavailable/);
    const nd = await env.call('GET', '/issues?partner=larkspur');
    expect(nd.status).toBe(502);
    expect(nd.json.error.code).toBe('JIRA_ERROR');
    delete env.fa.fail.jira;
  });
});

describe('degraded mode: runner offline', () => {
  let env: ApiEnv;
  beforeAll(async () => {
    env = await createApiEnv();
  });
  afterAll(async () => env.close());

  it('monitor with the demo runner disabled and no runner → RUNNER_OFFLINE, KRIs keep last known data with degraded', async () => {
    const ok = await env.call('POST', '/monitor', {}, { user: false });
    expect(ok.json.status).toBe('queued');
    await env.tg.gw.whenIdle();
    await env.call('PUT', '/settings', { demoRunnerEnabled: false });
    env.clock.advance(24 * 3600_000); // next daily slot
    const r = await env.call('POST', '/monitor', {}, { user: false });
    expect(r.status).toBe(200);
    expect(r.json.status).toBe('failed');
    expect(r.json.error.code).toBe('RUNNER_OFFLINE');
    await env.tg.gw.whenIdle();
    const k = await env.call('GET', '/kris');
    expect(k.status).toBe(200);
    expect(ok.json.runIds).toContain(k.json.lastRunId);
    expect(k.json.partners.length).toBe(3);
    expect(k.json.degraded).toMatchObject({ reason: expect.stringMatching(/no runner is registered/) });
    const radar = await env.call('GET', '/radar');
    expect(radar.status).toBe(200);
    expect(radar.json.degraded.reason).toMatch(/no runner is registered/);
    expect(radar.json.items).toEqual([]);
  }, 60_000);
});
