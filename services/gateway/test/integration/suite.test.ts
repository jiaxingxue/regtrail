/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * WP5 integration suite (BUILD-SPEC §4): the REAL @regtrail/rules, the REAL runner (embedded and over HTTP) and the
 * demo connector; fake Jira/Confluence/push via fetchImpl; injected clock.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { NOT_LEGAL_ADVICE, type RuleId } from '@regtrail/contracts';
import { rules } from '@regtrail/rules';
import { HttpJobSource, register, startRunner } from '@regtrail/runner';
import { createDemoConnector, PLANTED_FAILURES } from '@regtrail/runner/demo';
import { flattenAdf } from '../fixtures/fake-atlassian.js';
import { createClock, rpc, sendMessageBody, tmpDataDir, USER_TOKEN } from '../helpers/harness.js';
import { createApiEnv, normalizePack, seedDemoJira, triggerClaims, type ApiEnv } from '../api/helpers.js';

const FIXTURE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../fixtures/context-pack-iss7.json');

function assignment(issueKey: string, summary: string) {
  return sendMessageBody((b) => {
    b.params.message.parts[0].text = `You have been assigned to a work item "${summary}". Analyze the details of the work item and get started.`;
    b.params.message.parts[1].data.issue.fields.key = issueKey;
    b.params.message.parts[1].data.issue.fields.summary = summary;
    b.params.message.parts[2].data.browsingContext.url = `https://ridgeline-demo.atlassian.net/browse/${issueKey}`;
  });
}

function reply(text: string, taskId: string, contextId: string) {
  return sendMessageBody((b) => {
    b.params.message.taskId = taskId;
    b.params.message.contextId = contextId;
    b.params.message.parts = [{ text }];
  });
}

const getTask = (env: ApiEnv, id: string) =>
  rpc(env.tg, env.url, { jsonrpc: '2.0', id: 9, method: 'GetTask', params: { tenant: '', id } });

describe('integration (real rules + runner + demo data)', () => {
  let env: ApiEnv;
  let keys: Record<string, string>;
  beforeAll(async () => {
    env = await createApiEnv();
    keys = seedDemoJira(env.fa);
  });
  afterAll(async () => env.close());

  it('1. assignment replay "Test RE2 provisional credit – Kestrel – Nov 2026" → job → runner → push → GetTask (unwrapped) → ADF comment + In Review + @mention', async () => {
    const summary = 'Test RE2 provisional credit – Kestrel – Nov 2026';
    const s = await rpc(env.tg, env.url, assignment(keys['TR-1']!, summary));
    expect(s.json.result.task.status.state).toBe('TASK_STATE_WORKING');
    const taskId = s.json.result.task.id;
    await env.tg.gw.whenIdle();
    const g = await getTask(env, taskId);
    expect(g.json.result.task).toBeUndefined();
    expect(g.json.result.id).toBe(taskId);
    expect(g.json.result.status.state).toBe('TASK_STATE_COMPLETED');
    const text = g.json.result.status.message.parts[0].text as string;
    expect(text).toMatch(
      /^RegTrail test result: RE2 · Kestrel Card · 2026-11-01 to 2026-11-30 · [\d,]+ rows tested · FAIL/,
    );
    expect(text).toContain('12 CFR 1005.11(c)');
    expect(text.endsWith(NOT_LEGAL_ADVICE)).toBe(true);
    const comments = env.fa.comments(keys['TR-1']);
    expect(comments).toHaveLength(1);
    expect(comments[0]!.auth).toBe(`Bearer ${USER_TOKEN}`);
    const adf = comments[0]!.body.body;
    // The reporter (the person who asked) is mentioned; the comment itself is authored with the actor's token.
    expect(adf.content[0].content[0]).toEqual({ type: 'mention', attrs: { id: '712020:reporter-0001' } });
    expect(JSON.stringify(adf)).toContain('https://www.ecfr.gov/');
    expect(env.fa.issues.get(keys['TR-1']!)!.fields.status.name).toBe('In Review');
    const pushes = env.fa.pushes().map((p) => p.body.statusUpdate.status.state);
    expect(pushes.at(-1)).toBe('TASK_STATE_COMPLETED');
  }, 60_000);

  it('2. mention with the comment body in a data part; ambiguous period → INPUT_REQUIRED → "Last month" → COMPLETED', async () => {
    const body = sendMessageBody((b) => {
      b.params.message.parts[0].text = 'You have been mentioned in a comment on a work item. Respond to the comment.';
      b.params.message.parts[1].data.invocationType = 'ISSUE_COMMENT_MENTION';
      b.params.message.parts[1].data.issue.fields.key = keys['TR-3'];
      b.params.message.parts.push({
        data: {
          comment: {
            body: {
              type: 'doc',
              version: 1,
              content: [
                { type: 'paragraph', content: [{ type: 'text', text: '@RegTrail Test Runner test RE3 for Pinecone' }] },
              ],
            },
          },
        },
      });
    });
    const s = await rpc(env.tg, env.url, body);
    const { id: taskId, contextId } = s.json.result.task;
    await env.tg.gw.whenIdle();
    const g1 = await getTask(env, taskId);
    expect(g1.json.result.status.state).toBe('TASK_STATE_INPUT_REQUIRED');
    expect(g1.json.result.status.message.parts[1].data.options).toContain('Last month');
    const c = await rpc(env.tg, env.url, reply('Last month', taskId, contextId));
    expect(c.json.result.task.id).toBe(taskId);
    await env.tg.gw.whenIdle();
    const g2 = await getTask(env, taskId);
    expect(g2.json.result.status.state).toBe('TASK_STATE_COMPLETED');
    expect(g2.json.result.status.message.parts[0].text).toContain('RE3 · Pinecone Wallet · 2026-11-01 to 2026-11-30');
    expect(env.fa.comments(keys['TR-3'])).toHaveLength(1);
  }, 60_000);

  it('4. ISS-7 assignment → lookback asks for the period → "Since 2022-09-01 (4-year lookback)" → lookback result; Sep–Nov 2026 → 41 cases / $18,240.00', async () => {
    const iss = keys['ISS-7']!;
    const s = await rpc(env.tg, env.url, assignment(iss, 'Late provisional credit – Kestrel'));
    const { id: taskId, contextId } = s.json.result.task;
    await env.tg.gw.whenIdle();
    const g1 = await getTask(env, taskId);
    expect(g1.json.result.status.state).toBe('TASK_STATE_INPUT_REQUIRED');
    expect(g1.json.result.status.message.parts[1].data.options).toEqual([
      'Last 12 months',
      'Since 2023-01-01',
      'Since 2022-09-01 (4-year lookback)',
    ]);
    await rpc(env.tg, env.url, reply('Since 2022-09-01 (4-year lookback)', taskId, contextId));
    await env.tg.gw.whenIdle();
    const g2 = await getTask(env, taskId);
    expect(g2.json.result.status.state).toBe('TASK_STATE_COMPLETED');
    const text = g2.json.result.status.message.parts[0].text as string;
    // P2 #27: the period appears once in the headline.
    const head = text.split('\n')[0]!;
    expect(head).toContain('· 2022-09-01 to 2026-12-15 · RE2 · Kestrel Card · ');
    expect(head.split('2022-09-01 to 2026-12-15')).toHaveLength(2);
    expect(text).toMatch(/Lookback 2022-09-01 to 2026-12-15 \(RE2\): \d+ affected cases, \$[\d,]+\.\d\d/);
    const run = env.tg.gw.repos.runs.get(env.tg.gw.repos.tasks.get(taskId)!.runId!)!;
    expect(run.result!.lookback!.affectedCases).toBeGreaterThan(41);
    // NEEDS-AGENTS #9: lookbacks get the same post-run step (comment + mention + In Review).
    expect(env.fa.issues.get(iss)!.fields.status.name).toBe('In Review');

    // Period given up front: Sep–Nov 2026.
    const s2 = await rpc(env.tg, env.url, assignment(iss, 'Late provisional credit – Kestrel'));
    const t2 = s2.json.result.task;
    await env.tg.gw.whenIdle();
    await rpc(env.tg, env.url, reply('Sep–Nov 2026', t2.id, t2.contextId));
    await env.tg.gw.whenIdle();
    const g3 = await getTask(env, t2.id);
    expect(g3.json.result.status.message.parts[0].text).toContain(
      'Lookback 2026-09-01 to 2026-11-30 (RE2): 41 affected cases, $18,240.00',
    );

    // NEEDS-AGENTS #26: approve the 4-year lookback's scope; a re-run the next day keeps the approved end date.
    const firstRunId = env.tg.gw.repos.tasks.get(taskId)!.runId!;
    const d = await env.call('POST', '/decisions', {
      issueKey: iss,
      type: 'lookback-scope',
      value: 'approved',
      rationale: 'Approved 2022-09-01 to 2026-12-15',
      linkedRunId: firstRunId,
    });
    expect(d.status).toBe(201);
    env.clock.set('2026-12-16T15:00:00.000Z');
    const s3 = await rpc(env.tg, env.url, assignment(iss, 'Late provisional credit – Kestrel'));
    const t3 = s3.json.result.task;
    await env.tg.gw.whenIdle();
    await rpc(env.tg, env.url, reply('Since 2022-09-01 (4-year lookback)', t3.id, t3.contextId));
    await env.tg.gw.whenIdle();
    const g4 = await getTask(env, t3.id);
    const t4 = g4.json.result.status.message.parts[0].text as string;
    expect(env.tg.gw.repos.runs.get(env.tg.gw.repos.tasks.get(t3.id)!.runId!)!.scope.period).toEqual({
      from: '2022-09-01',
      to: '2026-12-15',
    });
    expect(t4).toContain(`Under the approved lookback scope 2022-09-01 to 2026-12-15`);
    expect(t4).toContain(`based on run ${firstRunId}`);
    env.clock.set('2026-12-15T15:00:00.000Z');
  }, 90_000);

  it('5. context pack for ISS-7 matches the fixture', async () => {
    // Make the state match the fixture: Confluence pages + one monitor/radar (demo load), only the Sep–Nov lookback.
    const env2 = await createApiEnv();
    try {
      const k = seedDemoJira(env2.fa);
      await env2.call('POST', '/demo/load', {}, { user: false, system: true, claims: triggerClaims('admin') });
      await env2.tg.gw.whenIdle();
      const s = await rpc(env2.tg, env2.url, assignment(k['ISS-7']!, 'Late provisional credit – Kestrel'));
      await env2.tg.gw.whenIdle();
      await rpc(env2.tg, env2.url, reply('Sep–Nov 2026', s.json.result.task.id, s.json.result.task.contextId));
      await env2.tg.gw.whenIdle();
      const r = await env2.call('GET', `/context-pack?issueKey=${k['ISS-7']}`);
      expect(normalizePack(r.json)).toEqual(JSON.parse(fs.readFileSync(FIXTURE, 'utf8')));
    } finally {
      await env2.close();
    }
  }, 90_000);
});

describe('3. monitor and radar sweeps with an injected clock', () => {
  let env: ApiEnv;
  beforeAll(async () => {
    env = await createApiEnv({ clock: createClock('2026-12-15T15:00:00.000Z') });
  });
  afterAll(async () => env.close());

  it('day 1 opens deduplicated items; day 2 updates in place; Pinecone RE2 breach + trend alert (F9) produces an issue', async () => {
    await env.call('POST', '/monitor', {}, { user: false, system: true, claims: triggerClaims() });
    await env.call('POST', '/radar-sweep', {}, { user: false, system: true, claims: triggerClaims('radar') });
    await env.tg.gw.whenIdle();
    const tenantId = env.tg.gw.repos.tenants.list()[0]!.tenantId;
    const mon1 = env.tg.gw.repos.jiraItems.list(tenantId, 'monitor:');
    const rad1 = env.tg.gw.repos.jiraItems.list(tenantId, 'radar:');
    expect(mon1.map((m) => m.dedupeKey)).toContain('monitor:pinecone:RE2');
    const pine = env.fa.issues.get(mon1.find((m) => m.dedupeKey === 'monitor:pinecone:RE2')!.issueKey)!;
    expect(flattenAdf(pine.fields.comment.comments[0]!.body)).toContain('(trend alert)');
    expect(rad1.every((r) => r.dedupeKey.endsWith(':2026-12-15'))).toBe(true);
    const count1 = env.fa.issues.size;

    env.clock.set('2026-12-15T16:00:00.000Z'); // next hourly sweep, same day
    await env.call('POST', '/radar-sweep', {}, { user: false, system: true, claims: triggerClaims('radar') });
    await env.tg.gw.whenIdle();
    expect(env.fa.issues.size).toBe(count1);

    env.clock.set('2026-12-16T15:00:00.000Z'); // +1 day
    await env.call('POST', '/monitor', {}, { user: false, system: true, claims: triggerClaims() });
    await env.call('POST', '/radar-sweep', {}, { user: false, system: true, claims: triggerClaims('radar') });
    await env.tg.gw.whenIdle();
    const mon2 = env.tg.gw.repos.jiraItems.list(tenantId, 'monitor:');
    expect(mon2.map((m) => [m.dedupeKey, m.issueKey])).toEqual(mon1.map((m) => [m.dedupeKey, m.issueKey]));
    expect(pine.fields.comment.comments.length).toBe(2);
    const rad2 = env.tg.gw.repos.jiraItems.list(tenantId, 'radar:').filter((r) => r.dedupeKey.endsWith(':2026-12-16'));
    expect(rad2.length).toBeGreaterThan(0);
    expect(env.fa.issues.size).toBe(count1 + rad2.length);
  }, 90_000);
});

describe('6. planted failures F1–F10 are caught through the gateway', () => {
  let env: ApiEnv;
  beforeAll(async () => {
    env = await createApiEnv();
  });
  afterAll(async () => env.close());

  async function run(scope: Record<string, unknown>) {
    const r = await env.call('POST', '/run', { scope, source: 'hub' });
    expect(r.status).toBe(202);
    const done = await env.tg.gw.runs.waitForRun(r.json.runId, 60_000);
    expect(done!.status).toBe('completed');
    return done!;
  }

  /**
   * Every ref must be an exception (fail, or needs-data for F5's timeline misclassification) of one of `ruleIds`;
   * lookback sample lists cover windows with more than 50 exceptions per rule.
   */
  async function expectCaught(f: (typeof PLANTED_FAILURES)[number], ruleIds: RuleId[]) {
    const pack = ruleIds[0]!.startsWith('CP') ? 'cfpb-complaints' : 'regE-1005.11';
    const scope = { rulePackId: pack, ruleIds, partners: [f.partnerId], period: f.period };
    const t = await run({ kind: 'test', ...scope });
    const caught = new Set(t.result!.rules.flatMap((r) => r.exceptions.map((e) => e.ref)));
    const truncated = t.result!.rules.some((r) => r.exceptionsTotal > r.exceptions.length);
    if (truncated) {
      const lb = await run({ kind: 'lookback', ...scope });
      expect(lb.result!.lookback!.affectedCases).toBeLessThanOrEqual(100);
      for (const r of lb.result!.lookback!.sampleRefs) caught.add(r);
    }
    const missing = f.refs.filter((r) => !caught.has(r));
    expect(missing, `${f.id} missing refs`).toEqual([]);
  }

  const byId = (id: string) => PLANTED_FAILURES.find((f) => f.id === id)!;

  it('F1–F6: each ref is an exception of its expected rule', async () => {
    for (const id of ['F1', 'F2', 'F3', 'F4', 'F5', 'F6']) {
      const f = byId(id);
      await expectCaught(f, [f.expectedRule as RuleId]);
    }
    // F1 lookback numbers.
    const lb = await run({
      kind: 'lookback',
      rulePackId: 'regE-1005.11',
      ruleIds: ['RE2'],
      partners: ['kestrel'],
      period: byId('F1').period,
    });
    expect(lb.result!.lookback).toMatchObject({ affectedCases: 41, affectedAmountCents: byId('F1').totalAmountCents });
  }, 120_000);

  it('F7 (CP1/CP2) and F8 (CP3 when requested)', async () => {
    await expectCaught(byId('F7'), ['CP1', 'CP2']);
    await expectCaught(byId('F8'), ['CP3']);
  }, 60_000);

  it('F9: Pinecone RE2 KRI breach + month-over-month trend alert; its refs are RE2 exceptions', async () => {
    await env.call('POST', '/monitor', {}, { user: false });
    await env.tg.gw.whenIdle();
    const k = await env.call('GET', '/kris?partner=pinecone');
    const re2 = k.json.partners[0].kris.find((x: any) => x.ruleId === 'RE2');
    expect(re2).toMatchObject({ breached: true, trendAlert: true, period: { from: '2026-11-01', to: '2026-11-30' } });
    expect(re2.momChangePts).toBeLessThan(-5);
    await expectCaught(byId('F9'), ['RE2']);
  }, 60_000);

  it('F10: repeat finding — HOLIDAY-CALC in 2025 (refs are RE2 exceptions) + MRA link → isRepeat', async () => {
    await expectCaught(byId('F10'), ['RE2']);
    const keys = seedDemoJira(env.fa);
    const p = (await env.call('GET', `/context-pack?issueKey=${keys['ISS-7']}`)).json;
    expect(p.repeatFinding).toMatchObject({ isRepeat: true, relatedKey: keys['MRA-3'] });
    expect(p.repeatFinding.reason).toContain('HOLIDAY-CALC');
    expect(p.recommendation.step).toBe(rules.getRule('RE2')!.playbook.onRepeat);
  }, 60_000);
});

describe('7. gateway restart mid-job', () => {
  it('a queued job survives a restart (SQLite) and completes on the next gateway', async () => {
    const dataDir = tmpDataDir();
    const clock = createClock('2026-12-15T15:00:00.000Z');
    const a = await createApiEnv({ dataDir, clock, embedded: false });
    const r = await a.call('POST', '/run', { text: 'test RE2 for Kestrel Nov 2026' });
    expect(r.status).toBe(202);
    const runId = r.json.runId;
    // Lease it and "crash" mid-job.
    const lease = await a.tg.gw.queue.claim('embedded-demo', 0);
    expect(lease!.job.runId).toBe(runId);
    await a.close();

    clock.advance(61_000); // lease expired
    const b = await createApiEnv({ dataDir, clock, fa: a.fa });
    try {
      const done = await b.tg.gw.runs.waitForRun(runId, 60_000);
      expect(done!.status).toBe('completed');
      expect(done!.result!.rowCount).toBeGreaterThan(0);
      const g = await b.call('GET', `/run/${runId}`);
      expect(g.json.run.status).toBe('completed');
      expect(b.tg.gw.repos.ledger.verifyChain(done!.tenantId).ok).toBe(true);
    } finally {
      await b.close();
    }
  }, 60_000);
});

describe('8. external runner (HttpJobSource) with 502 / ECONNRESET injection', () => {
  it('registers via /api/runners, survives transient errors, completes a Kestrel job labelled partner-attested', async () => {
    const env = await createApiEnv();
    let handle: ReturnType<typeof startRunner> | undefined;
    try {
      const tok = await env.call('POST', '/runners', {
        name: 'Kestrel laptop',
        partners: ['kestrel'],
        attestation: 'partner-attested',
      });
      expect(tok.status).toBe(201);
      const reg = await register({
        gatewayUrl: env.url,
        registrationToken: tok.json.registrationToken,
        name: 'Kestrel laptop',
        attestation: 'partner-attested',
        connector: 'demo',
      });
      let n = 0;
      const injected: string[] = [];
      const flaky: typeof fetch = async (input, init) => {
        n++;
        if (n === 1 || n === 4) {
          injected.push('502');
          return new Response('bad gateway', { status: 502 });
        }
        if (n === 2 || n === 6) {
          injected.push('ECONNRESET');
          const e = new TypeError('fetch failed') as TypeError & { cause?: unknown };
          e.cause = Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' });
          throw e;
        }
        return fetch(input, init);
      };
      const source = new HttpJobSource({
        gatewayUrl: env.url,
        runnerId: reg.runnerId,
        runnerKey: reg.runnerKey,
        fetchImpl: flaky,
        now: env.clock.now,
      });
      handle = startRunner({
        source,
        connector: createDemoConnector(),
        identity: {
          runnerId: reg.runnerId,
          runnerName: 'Kestrel laptop',
          attestation: 'partner-attested',
          version: 'test',
        },
        runnerKey: reg.runnerKey,
        evaluate: rules.evaluate,
        pollWaitMs: 1000,
        now: env.clock.now,
        sleep: (ms, signal) =>
          new Promise<void>((resolve) => {
            const t = setTimeout(resolve, Math.min(ms, 20));
            signal.addEventListener('abort', () => {
              clearTimeout(t);
              resolve();
            });
          }),
      });
      const r = await env.call('POST', '/run', { text: 'test RE2 for Kestrel Nov 2026' });
      expect(r.status).toBe(202);
      expect(r.json.runners).toEqual([
        {
          runnerId: reg.runnerId,
          runnerName: 'Kestrel laptop',
          attestation: 'partner-attested',
          partners: ['kestrel'],
        },
      ]);
      const done = await env.tg.gw.runs.waitForRun(r.json.runId, 30_000);
      expect(done!.status).toBe('completed');
      expect(done!.runners![0]).toMatchObject({ runnerId: reg.runnerId, attestation: 'partner-attested' });
      expect(injected).toEqual(expect.arrayContaining(['502', 'ECONNRESET']));
      const summary = (await env.call('GET', `/run/${r.json.runId}`)).json.summaryText;
      expect(summary).toContain('runner Kestrel laptop (partner-attested)');
    } finally {
      await handle?.stop();
      await env.close();
    }
  }, 60_000);
});
