/* eslint-disable @typescript-eslint/no-explicit-any */
/** POST /api/demo/load (idempotent Jira items + Confluence pages) and POST /api/run/:runId/workpaper (P1). */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { NOT_LEGAL_ADVICE } from '@regtrail/contracts';
import { DEMO_SCENARIO } from '@regtrail/runner/demo';
import { flattenAdf } from '../fixtures/fake-atlassian.js';
import { SYSTEM_TOKEN, USER_TOKEN } from '../helpers/harness.js';
import { createApiEnv, runAndWait, triggerClaims, type ApiEnv } from './helpers.js';

const ADMIN = () => triggerClaims('regtrail-admin');

describe('POST /api/demo/load', () => {
  let env: ApiEnv;
  beforeAll(async () => {
    env = await createApiEnv();
  });
  afterAll(async () => env.close());

  it('needs the system token', async () => {
    const r = await env.call('POST', '/demo/load', {}, { system: false });
    expect(r.status).toBe(400);
    expect(r.json.error.message).toMatch(/system token/);
  });

  it('creates the scenario items, links, due date, Confluence pages; kicks a monitor run and a radar sweep', async () => {
    const r = await env.call('POST', '/demo/load', {}, { user: false, system: true, claims: ADMIN() });
    expect(r.status).toBe(200);
    expect(r.json.created.map((i: any) => i.summary)).toEqual(DEMO_SCENARIO.items.map((i) => i.summary));
    expect(r.json.existing).toEqual([]);
    expect(r.json.confluencePages).toEqual([
      {
        title: 'Reg E Dispute Procedure',
        url: expect.stringMatching(/^https:\/\/ridgeline-demo\.atlassian\.net\/wiki\/spaces\/RT\/pages\/\d+\//),
        status: 'created',
      },
      { title: 'Complaint Handling Procedure', url: expect.any(String), status: 'created' },
      { title: 'Partner Oversight Policy', url: expect.any(String), status: 'created' },
    ]);
    expect(r.json.monitorRunId).toMatch(/^R-/);
    expect(r.json.radarRunId).toMatch(/^R-/);
    expect(r.json.disclaimer).toBe(NOT_LEGAL_ADVICE);
    await env.tg.gw.whenIdle();

    const byRef = Object.fromEntries(DEMO_SCENARIO.items.map((it, i) => [it.ref, r.json.created[i].key]));
    const iss7 = env.fa.issues.get(byRef['ISS-7'])!;
    expect(iss7.fields.labels).toEqual(['regtrail-issue']);
    expect(flattenAdf(iss7.fields.description)).toContain('Root cause: HOLIDAY-CALC');
    const links = iss7.fields.issuelinks.map((l: any) => (l.inwardIssue ?? l.outwardIssue).key).sort();
    expect(links).toEqual([byRef['MRA-3'], byRef['PROC-1']].sort());
    expect(env.fa.issues.get(byRef['MRA-3'])!.fields.duedate).toBe('2027-01-31');

    // All Jira/Confluence writes used the system token and stayed in RT.
    const writes = env.fa.calls.filter((c) => c.method !== 'GET' && !c.url.includes('/callback/'));
    expect(writes.length).toBeGreaterThan(0);
    for (const w of writes) expect(w.auth).toBe(`Bearer ${SYSTEM_TOKEN}`);
    for (const i of env.fa.issues.values()) expect(i.key).toMatch(/^RT-\d+$/);

    // Pages: synthetic, eCFR links, disclaimer.
    const pages = [...env.fa.pages.values()];
    expect(pages.map((p) => p.title)).toEqual([
      'Reg E Dispute Procedure',
      'Complaint Handling Procedure',
      'Partner Oversight Policy',
    ]);
    for (const p of pages) expect(p.body.storage.value).toContain(NOT_LEGAL_ADVICE);
    expect(pages[0]!.body.storage.value).toContain('https://www.ecfr.gov/');

    const settings = (await env.call('GET', '/settings')).json;
    expect(Object.keys(settings.procedurePages).sort()).toEqual([
      'CP1',
      'CP2',
      'CP3',
      'RE1',
      'RE2',
      'RE3',
      'RE4',
      'RE5',
      'RE6',
    ]);
    expect(settings.procedurePages.RE2.title).toBe('Reg E Dispute Procedure');
    expect(settings.procedurePages.CP1.title).toBe('Complaint Handling Procedure');
    expect(settings.siteUrl).toBe('https://ridgeline-demo.atlassian.net');

    const st = (await env.call('GET', '/status')).json;
    expect(st.lastMonitorAt).toBeTruthy();
    expect(st.lastRadarAt).toBeTruthy();
  }, 60_000);

  it('is idempotent: a second load creates nothing new', async () => {
    const before = { issues: env.fa.issues.size, pages: env.fa.pages.size };
    const links = env.fa.calls.filter((c) => c.path.endsWith('/issueLink')).length;
    const r = await env.call('POST', '/demo/load', {}, { user: false, system: true, claims: ADMIN() });
    expect(r.status).toBe(200);
    expect(r.json.created).toEqual([]);
    expect(r.json.existing).toHaveLength(DEMO_SCENARIO.items.length);
    expect(r.json.confluencePages.map((p: any) => p.status)).toEqual(['existing', 'existing', 'existing']);
    await env.tg.gw.whenIdle();
    // Monitor/radar may update their own items in place, but no new demo issues, pages or links.
    expect(env.fa.pages.size).toBe(before.pages);
    expect(env.fa.calls.filter((c) => c.path.endsWith('/issueLink')).length).toBe(links);
    expect(env.fa.issues.size).toBe(before.issues);
  }, 60_000);

  it('finds items created earlier by label + summary when the dedupe table is empty (fresh gateway, same site)', async () => {
    const env2 = await createApiEnv({ fa: env.fa });
    try {
      const before = env.fa.issues.size;
      const r = await env2.call('POST', '/demo/load', {}, { user: false, system: true, claims: ADMIN() });
      expect(r.json.created).toEqual([]);
      expect(r.json.existing).toHaveLength(DEMO_SCENARIO.items.length);
      await env2.tg.gw.whenIdle();
      // New gateway has no monitor/radar dedupe keys yet, so those may create items; demo items are not duplicated.
      const demoSummaries = DEMO_SCENARIO.items.map((i) => i.summary);
      const dup = [...env.fa.issues.values()].filter((i) => demoSummaries.includes(i.fields.summary));
      expect(dup).toHaveLength(DEMO_SCENARIO.items.length);
      expect(env.fa.issues.size).toBeGreaterThanOrEqual(before);
    } finally {
      await env2.close();
    }
  }, 60_000);

  it('Confluence not installed (403) → pages skipped with a warning, Jira part still succeeds', async () => {
    const env3 = await createApiEnv();
    try {
      env3.fa.fail.confluence = 403;
      const r = await env3.call('POST', '/demo/load', {}, { user: false, system: true, claims: ADMIN() });
      expect(r.status).toBe(200);
      expect(r.json.created).toHaveLength(DEMO_SCENARIO.items.length);
      expect(r.json.confluencePages.map((p: any) => p.status)).toEqual(['skipped', 'skipped', 'skipped']);
      expect(r.json.warnings.join(' ')).toMatch(/Confluence not available \(403\); install RegTrail on Confluence/);
      await env3.tg.gw.whenIdle();
    } finally {
      await env3.close();
    }
  }, 60_000);
});

describe('POST /api/run/:runId/workpaper (P1)', () => {
  let env: ApiEnv;
  let runId: string;
  beforeAll(async () => {
    env = await createApiEnv();
    const run = await runAndWait(env, { text: 'test RE2 for Kestrel Nov 2026' });
    runId = run.runId;
  }, 60_000);
  afterAll(async () => env.close());

  it('creates the page once (user token), then returns the existing one', async () => {
    const r = await env.call('POST', `/run/${runId}/workpaper`);
    expect(r.status).toBe(201);
    expect(r.json).toMatchObject({ pageId: expect.stringMatching(/^\d+$/), status: 'created' });
    expect(r.json.url).toMatch(/^https:\/\/ridgeline-demo\.atlassian\.net\/wiki\/spaces\/RT\/pages\//);
    const create = env.fa.calls.find((c) => c.method === 'POST' && c.path.endsWith('/wiki/api/v2/pages'))!;
    expect(create.auth).toBe(`Bearer ${USER_TOKEN}`);
    expect(create.url).toContain('/ex/confluence/07f725d6-ea5e-41d0-9453-7a7f6fe8be05/');
    const page = env.fa.pages.get(r.json.pageId)!;
    expect(page.title).toBe(`RegTrail workpaper ${runId} – RE2 · Kestrel Card · 2026-11-01 to 2026-11-30`);
    const run = env.tg.gw.repos.runs.get(runId)!;
    const body = page.body.storage.value;
    for (const s of [
      runId,
      run.result!.populationQueryHash,
      run.result!.resultHash,
      run.ledgerHash!,
      'regE-1005.11@v1.1',
      run.result!.calendarVersion,
      '<code>next-is-day-1</code>',
      '<h2>Known limitations</h2>',
      'Provisional credit amount',
      '1005.11(d)(2)',
      'Reg Z, Reg DD and BSA',
      'https://www.ecfr.gov/',
      NOT_LEGAL_ADVICE,
    ])
      expect(body).toContain(s);
    expect(body).toMatch(/<code>KST-[0-9a-f]{6}<\/code>/);
    const again = await env.call('POST', `/run/${runId}/workpaper`);
    expect(again.status).toBe(200);
    expect(again.json).toMatchObject({ pageId: r.json.pageId, status: 'existing' });
    expect(env.fa.pages.size).toBe(1);
  });

  it('404 unknown run, 409 not completed, 502 when Confluence is unavailable', async () => {
    expect((await env.call('POST', '/run/R-NOPE/workpaper')).status).toBe(404);
    const tenantId = env.tg.gw.repos.tenants.list()[0]!.tenantId;
    env.tg.gw.repos.tenants.updateSettings(tenantId, { demoRunnerEnabled: false }, '2026-12-15T15:00:00.000Z');
    const failed = await env.call('POST', '/run', { text: 'test RE1 for Kestrel Nov 2026' });
    env.tg.gw.repos.tenants.updateSettings(tenantId, { demoRunnerEnabled: true }, '2026-12-15T15:00:00.000Z');
    const w = await env.call('POST', `/run/${failed.json.runId}/workpaper`);
    expect(w.status).toBe(409);
    expect(w.json.error.message).toMatch(/is failed/);
    env.fa.fail.confluence = 404;
    const r = await env.call('POST', `/run/${runId}/workpaper`);
    expect(r.status).toBe(502);
    expect(r.json.error.message).toMatch(/install RegTrail on Confluence/);
    delete env.fa.fail.confluence;
  }, 60_000);
});
