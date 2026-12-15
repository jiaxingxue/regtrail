/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Contract tests replaying the recorded Jira payloads in test/fixtures/a2a/* (installed, SendMessage, GetTask),
 * with FITs minted from the recorded claims against a local JWKS.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { NOT_LEGAL_ADVICE } from '@regtrail/contracts';
import {
  createTestGateway,
  eventually,
  fitFor,
  listen,
  loadFixture,
  post,
  rpc,
  sendMessageBody,
  SYSTEM_TOKEN,
  USER_TOKEN,
  type TestGateway,
} from './helpers/harness.js';

const CLOUD_ID = '07f725d6-ea5e-41d0-9453-7a7f6fe8be05';

describe('A2A contract (recorded fixtures)', () => {
  let tg: TestGateway;
  let http: { url: string; close: () => Promise<void> };

  beforeEach(async () => {
    tg = await createTestGateway();
    http = await listen(tg.gw.app);
  });
  afterEach(async () => {
    await http.close();
    await tg.gw.close();
  });

  it('replays the installed event: upserts the tenant and appends an install ledger entry', async () => {
    const fx = loadFixture('installed');
    const fit = await fitFor(tg, fx.fitClaims);
    const r = await post(`${http.url}/atlassian/installed`, fx.body, {
      authorization: `Bearer ${fit}`,
      'x-forge-oauth-system': SYSTEM_TOKEN,
    });
    expect(r.status).toBe(200);
    expect(r.json).toEqual({ ok: true });
    const t = tg.gw.repos.tenants.get(CLOUD_ID)!;
    expect(t.installationId).toBe('370c867c-7348-434e-b179-7700ff2770ea');
    expect(t.apiBaseUrl).toBe(`https://api.atlassian.com/ex/jira/${CLOUD_ID}`);
    expect(t.installerAccount).toBe('712020:4d22fe40-4735-44a4-9685-510982158fdc');
    expect(t.status).toBe('installed');
    const ledger = tg.gw.repos.ledger.list(CLOUD_ID);
    expect(ledger.map((e) => e.kind)).toEqual(['install']);
    expect(tg.gw.repos.ledger.verifyChain(CLOUD_ID)).toEqual({ ok: true, length: 1 });
    // Idempotent re-delivery
    const again = await post(`${http.url}/atlassian/installed`, fx.body, {
      authorization: `Bearer ${await fitFor(tg, fx.fitClaims)}`,
    });
    expect(again.status).toBe(200);
    expect(tg.gw.repos.tenants.list()).toHaveLength(1);
  });

  it('uninstall marks the tenant uninstalled and revokes its runners', async () => {
    const fx = loadFixture('installed');
    await post(`${http.url}/atlassian/installed`, fx.body, {
      authorization: `Bearer ${await fitFor(tg, fx.fitClaims)}`,
    });
    const tok = tg.gw.registry.createRegistrationToken({
      tenantId: CLOUD_ID,
      name: 'Kestrel laptop',
      partners: ['kestrel'],
      attestation: 'partner-attested',
    });
    const reg = tg.gw.registry.register({ registrationToken: tok.registrationToken, attestation: 'partner-attested' });
    const r = await post(
      `${http.url}/atlassian/uninstalled`,
      { ...fx.body, eventType: 'avi:forge:uninstalled:app' },
      { authorization: `Bearer ${await fitFor(tg, fx.fitClaims)}` },
    );
    expect(r.status).toBe(200);
    expect(tg.gw.repos.tenants.get(CLOUD_ID)!.status).toBe('uninstalled');
    expect(tg.gw.repos.runners.get(reg.runnerId)!.status).toBe('revoked');
  });

  it('replays SendMessage: responds immediately with a WORKING task and persists it', async () => {
    tg.fetch.issues.set('RT-1', { summary: 'RegTrail spike test', labels: [] });
    const body = loadFixture('SendMessage').body;
    const r = await rpc(tg, http.url, body);
    expect(r.status).toBe(200);
    expect(r.json.jsonrpc).toBe('2.0');
    expect(r.json.id).toBe('b95f5887-2bc5-43bc-8874-59f729243e99');
    const task = r.json.result.task;
    expect(task.status.state).toBe('TASK_STATE_WORKING');
    expect(task.status.message.role).toBe('ROLE_AGENT');
    expect(task.id).toBeTruthy();
    expect(task.contextId).toBeTruthy();
    const row = tg.gw.repos.tasks.get(task.id)!;
    expect(row.tenantId).toBe(CLOUD_ID);
    expect(row.issueKey).toBe('RT-1');
    expect(row.invocationType).toBe('ISSUE_ASSIGNMENT');
    expect(row.pushUrl).toContain('https://a2a.atlassian.com/v1/forge/callback/push/');
    // Tokens are never persisted.
    const raw = JSON.stringify(tg.gw.db.prepare('SELECT * FROM tasks').all());
    expect(raw).not.toContain(USER_TOKEN);
    expect(raw).not.toContain(SYSTEM_TOKEN);
    await tg.gw.whenIdle();
  });

  it('replays GetTask for an unknown task id: -32001', async () => {
    const fx = loadFixture('GetTask');
    const r = await rpc(tg, http.url, fx.body);
    expect(r.status).toBe(200);
    expect(r.json).toEqual({
      jsonrpc: '2.0',
      id: '1d921abe-6aa4-4afd-a0c1-18b2fe830619',
      error: { code: -32001, message: 'Task not found' },
    });
  });

  it('full flow: SendMessage (recorded body) → GetTask returns the UNWRAPPED task', async () => {
    tg.fetch.issues.set('RT-1', { summary: 'RegTrail spike test', labels: [] });
    const s = await rpc(tg, http.url, loadFixture('SendMessage').body);
    const taskId = s.json.result.task.id;
    await tg.gw.whenIdle();
    const g = await rpc(tg, http.url, { ...loadFixture('GetTask').body, params: { tenant: '', id: taskId } });
    expect(g.json.error).toBeUndefined();
    expect(g.json.result.id).toBe(taskId);
    expect(g.json.result.task).toBeUndefined(); // unwrapped
    // "RegTrail spike test" has a test keyword but no partner: the agent asks instead of guessing.
    expect(g.json.result.status.state).toBe('TASK_STATE_INPUT_REQUIRED');
  });

  it('assignment of a test request: runs, completes with message + artifact, comments once, transitions, mentions, pushes', async () => {
    tg.fetch.issues.set('RT-1', {
      summary: 'Test RE2 for Kestrel since 2026-12-01',
      labels: ['regtrail-test-request'],
    });
    const body = sendMessageBody((b) => {
      b.params.message.parts[1].data.issue.fields.summary = 'Test RE2 for Kestrel since 2026-12-01';
    });
    const s = await rpc(tg, http.url, body);
    const taskId = s.json.result.task.id;
    await tg.gw.whenIdle();

    const g = await rpc(tg, http.url, { jsonrpc: '2.0', id: 2, method: 'GetTask', params: { id: taskId } });
    const task = g.json.result;
    expect(task.status.state).toBe('TASK_STATE_COMPLETED');
    const text: string = task.status.message.parts[0].text;
    expect(text).toContain('RE2 · 12 CFR 1005.11(c)(2)(i) · 7 of 100 failed (93% vs 98%)');
    expect(text).toContain('KES-2b8c44');
    expect(text).toMatch(
      /Run R-\S+ · rule pack regE-1005.11@v1 · calendar frb-2026-2027@v1 \(non-business-day receipt: next-is-day-1\) · as of .* · result hash [0-9a-f]{8}… · runner Ridgeline demo runner \(demo\)/,
    );
    expect(text.endsWith(NOT_LEGAL_ADVICE)).toBe(true);
    expect(task.artifacts[0].name).toBe('regtrail-result');
    const data = task.artifacts[0].parts[1].data;
    expect(data.runId).toMatch(/^R-/);
    expect(data.resultHash).toMatch(/^[0-9a-f]{64}$/);
    expect(data.rulePackVersion).toBe('regE-1005.11@v1');

    // Jira: GET issue (user token), one ADF comment with a mention, transition to In Review.
    const issueGet = tg.fetch.calls.find(
      (c) => c.method === 'GET' && c.url.includes('/rest/api/3/issue/RT-1?fields='),
    )!;
    expect(issueGet.url).toBe(
      `https://api.atlassian.com/ex/jira/${CLOUD_ID}/rest/api/3/issue/RT-1?fields=labels,summary,description,status,reporter`,
    );
    expect(issueGet.headers.authorization).toBe(`Bearer ${USER_TOKEN}`);
    const comments = tg.fetch.comments();
    expect(comments).toHaveLength(1);
    const adf = (comments[0]!.body as any).body;
    expect(adf.type).toBe('doc');
    expect(adf.content[0].content[0]).toEqual({
      type: 'mention',
      attrs: { id: '712020:4d22fe40-4735-44a4-9685-510982158fdc' },
    });
    expect(JSON.stringify(adf)).toContain('"href":"https://www.ecfr.gov/');
    expect(comments[0]!.headers.authorization).toBe(`Bearer ${USER_TOKEN}`);
    const tr = tg.fetch.calls.find((c) => c.method === 'POST' && c.url.endsWith('/transitions'))!;
    expect(tr.body).toEqual({ transition: { id: '31' } });

    // Push after the state change, with the user token, PushStatusUpdate body.
    const pushes = tg.fetch.pushes();
    expect(pushes).toHaveLength(1);
    expect(pushes[0]!.headers.authorization).toBe(`Bearer ${USER_TOKEN}`);
    expect((pushes[0]!.body as any).statusUpdate).toMatchObject({ taskId, status: { state: 'TASK_STATE_COMPLETED' } });

    // Run + ledger (CLAUDE.md #7)
    const run = tg.gw.repos.runs.get(data.runId)!;
    expect(run.status).toBe('completed');
    expect(run.issueKey).toBe('RT-1');
    const entry = tg.gw.repos.ledger.list(CLOUD_ID, { kind: 'run' })[0]! as any;
    expect(Object.keys(entry.payload)).toEqual(
      expect.arrayContaining([
        'rulePackVersion',
        'calendarVersion',
        'asOf',
        'populationQueryHash',
        'rowCount',
        'sampleSeed',
        'resultHash',
        'runnerId',
        'attestation',
      ]),
    );
    expect(entry.payload.runnerId).toBe('embedded-demo');
    expect(entry.payload.attestation).toBe('demo');
    expect(run.ledgerHash).toBe(entry.hash);
  });

  it('unrecognized request → COMPLETED with help text (and a public comment)', async () => {
    tg.fetch.issues.set('RT-1', { summary: 'Order new laptops', labels: [] });
    const body = sendMessageBody((b) => {
      b.params.message.parts[1].data.issue.fields.summary = 'Order new laptops';
    });
    const s = await rpc(tg, http.url, body);
    await tg.gw.whenIdle();
    const t = tg.gw.repos.tasks.get(s.json.result.task.id)!;
    expect(t.task.status.state).toBe('TASK_STATE_COMPLETED');
    expect(t.task.status.message!.parts[0]).toMatchObject({
      text: expect.stringContaining("didn't recognize a test request"),
    });
    expect(tg.fetch.comments()).toHaveLength(1);
    expect(tg.gw.repos.runs.list(CLOUD_ID)).toHaveLength(0);
  });

  it('CancelTask cancels a working task; canceling again → -32002; unknown → -32001', async () => {
    tg.fetch.issues.set('RT-1', { summary: 'Test RE2 for Kestrel', labels: ['regtrail-test-request'] });
    await tg.gw.close(); // stop the embedded runner so the run stays queued
    tg = await createTestGateway({ embedded: false });
    await http.close();
    http = await listen(tg.gw.app);
    tg.fetch.issues.set('RT-1', { summary: 'Test RE2 for Kestrel', labels: ['regtrail-test-request'] });
    const s = await rpc(
      tg,
      http.url,
      sendMessageBody((b) => (b.params.message.parts[1].data.issue.fields.summary = 'Test RE2 for Kestrel')),
    );
    const id = s.json.result.task.id;
    await eventually(() => tg.gw.repos.tasks.get(id)!.runId);
    const c = await rpc(tg, http.url, { jsonrpc: '2.0', id: 3, method: 'CancelTask', params: { id } });
    expect(c.json.result.status.state).toBe('TASK_STATE_CANCELED');
    const runId = tg.gw.repos.tasks.get(id)!.runId!;
    expect(tg.gw.repos.runs.get(runId)!.status).toBe('canceled');
    expect(tg.gw.repos.jobs.listByRun(runId).every((j) => j.status === 'canceled')).toBe(true);
    const again = await rpc(tg, http.url, { jsonrpc: '2.0', id: 4, method: 'CancelTask', params: { id } });
    expect(again.json.error.code).toBe(-32002);
    const unknown = await rpc(tg, http.url, { jsonrpc: '2.0', id: 5, method: 'CancelTask', params: { id: 'nope' } });
    expect(unknown.json.error.code).toBe(-32001);
    await tg.gw.whenIdle();
    expect(tg.fetch.comments()).toHaveLength(0);
  });

  it('JSON-RPC errors: bad JSON → -32700, unknown method → -32601, missing parts → -32602', async () => {
    const fit = await fitFor(tg);
    const bad = await post(`${http.url}/a2a/json-rpc`, '{not json', { authorization: `Bearer ${fit}` });
    expect(bad.json).toEqual({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
    const unk = await rpc(tg, http.url, { jsonrpc: '2.0', id: 9, method: 'Frobnicate', params: {} });
    expect(unk.json.error.code).toBe(-32601);
    const inv = await rpc(tg, http.url, { jsonrpc: '2.0', id: 10, method: 'SendMessage', params: {} });
    expect(inv.json.error.code).toBe(-32602);
  });

  it('GetTask is tenant-scoped', async () => {
    tg.fetch.issues.set('RT-1', { summary: 'RegTrail spike test', labels: [] });
    const s = await rpc(tg, http.url, loadFixture('SendMessage').body);
    await tg.gw.whenIdle();
    const other = structuredClone(loadFixture('SendMessage').fitClaims) as any;
    other.context.cloudId = 'another-cloud';
    other.app.apiBaseUrl = 'https://api.atlassian.com/ex/jira/another-cloud';
    const g = await rpc(
      tg,
      http.url,
      { jsonrpc: '2.0', id: 1, method: 'GetTask', params: { id: s.json.result.task.id } },
      { claims: other },
    );
    expect(g.json.error.code).toBe(-32001);
  });

  it('auto-creates the tenant from FIT claims when the install event was missed', async () => {
    expect(tg.gw.repos.tenants.get(CLOUD_ID)).toBeUndefined();
    tg.fetch.issues.set('RT-1', { summary: 'RegTrail spike test', labels: [] });
    await rpc(tg, http.url, loadFixture('SendMessage').body);
    await tg.gw.whenIdle();
    expect(tg.gw.repos.tenants.get(CLOUD_ID)!.apiBaseUrl).toBe(`https://api.atlassian.com/ex/jira/${CLOUD_ID}`);
  });
});
