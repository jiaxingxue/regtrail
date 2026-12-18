/* eslint-disable @typescript-eslint/no-explicit-any */
/** Extraction, ledger chain, health/debug mounting, minimal /api, offline replies, gateway push retries, log redaction. */
import { afterEach, describe, expect, it } from 'vitest';
import { NOT_LEGAL_ADVICE } from '@regtrail/contracts';
import { extractInvocation } from '../src/a2a/extract.js';
import { createLogger, redact } from '../src/log.js';
import {
  createTestGateway,
  fitFor,
  listen,
  loadFixture,
  post,
  rpc,
  sendMessageBody,
  USER_TOKEN,
  type TestGateway,
} from './helpers/harness.js';

const CLOUD_ID = '07f725d6-ea5e-41d0-9453-7a7f6fe8be05';

describe('extractInvocation', () => {
  it('assignment fixture: skips the generic preamble, reads issue fields and accountId', () => {
    const msg = (loadFixture('SendMessage').body as any).params.message;
    const e = extractInvocation(msg);
    expect(e).toMatchObject({
      invocationType: 'ISSUE_ASSIGNMENT',
      issueKey: 'RT-1',
      issueId: '66400',
      summary: 'RegTrail spike test',
      requestText: '',
      userAccountId: '712020:4d22fe40-4735-44a4-9685-510982158fdc',
      browsingUrl: 'https://one-atlas-kcud.atlassian.net/browse/RT-1',
    });
  });

  it('mention: finds the comment body in any data part (plain or ADF) and ignores ids/urls', () => {
    const msg = structuredClone((loadFixture('SendMessage').body as any).params.message);
    msg.parts[0].text = 'You have been mentioned in a comment on a work item.';
    msg.parts[1].data.invocationType = 'ISSUE_COMMENT_MENTION';
    msg.parts.push({
      data: { commentBody: 'radar for Pinecone', commentId: '123', authorAccountId: '712020:aaaa-bbbb-cccc-dddd-eeee' },
    });
    msg.parts[1].data.issue.fields.description = {
      type: 'doc',
      version: 1,
      content: [{ type: 'paragraph', content: [{ type: 'text', text: 'desc' }] }],
    };
    const e = extractInvocation(msg);
    expect(e.requestText).toBe('radar for Pinecone');
    expect(e.description).toBe('desc');
    expect(e.issueText).toBe('RegTrail spike test\ndesc');
  });
});

describe('gateway surfaces', () => {
  let tg: TestGateway;
  let http: { url: string; close: () => Promise<void> };
  afterEach(async () => {
    await http?.close();
    await tg?.gw.close();
  });

  it('/healthz reports db + embedded runner; /debug is not mounted in production even with DEBUG_KEY', async () => {
    tg = await createTestGateway({ env: { NODE_ENV: 'production', DEBUG_KEY: 'dbg-test' } });
    http = await listen(tg.gw.app);
    const h = (await (await fetch(`${http.url}/healthz`)).json()) as any;
    expect(h).toMatchObject({ ok: true, version: '1.3.0', db: 'ok', embeddedRunner: 'running' });
    expect((await fetch(`${http.url}/debug/runs/x`, { headers: { 'x-debug-key': 'dbg-test' } })).status).toBe(404);
  });

  it('/debug is mounted with DEBUG_KEY outside production and requires the key', async () => {
    tg = await createTestGateway({ env: { DEBUG_KEY: 'dbg-test' }, embedded: false });
    http = await listen(tg.gw.app);
    expect((await fetch(`${http.url}/debug/ledger/${CLOUD_ID}/verify`)).status).toBe(401);
    const r = await fetch(`${http.url}/debug/ledger/${CLOUD_ID}/verify`, { headers: { 'x-debug-key': 'dbg-test' } });
    expect(await r.json()).toEqual({ ok: true, length: 0 });
  });

  it('EMBEDDED_RUNNER=off → embeddedRunner stopped', async () => {
    tg = await createTestGateway({ env: { EMBEDDED_RUNNER: 'off' } });
    http = await listen(tg.gw.app);
    expect(((await (await fetch(`${http.url}/healthz`)).json()) as any).embeddedRunner).toBe('stopped');
  });

  it('minimal /api: POST /api/run (needs-input, unrecognized, queued → completed) and GET /api/run/:id', async () => {
    tg = await createTestGateway();
    http = await listen(tg.gw.app);
    const auth = async () => ({ authorization: `Bearer ${await fitFor(tg)}`, 'x-forge-oauth-user': USER_TOKEN });
    const ni = await post(`${http.url}/api/run`, { text: 'test RE2' }, await auth());
    expect(ni.status).toBe(200);
    expect(ni.json).toMatchObject({ status: 'needs-input', options: ['Kestrel', 'Pinecone', 'Larkspur', 'All'] });
    const un = await post(`${http.url}/api/run`, { text: 'hello' }, await auth());
    expect(un.status).toBe(400);
    expect(un.json.error.code).toBe('SCOPE_UNRECOGNIZED');
    const ok = await post(
      `${http.url}/api/run`,
      { text: 'test RE2 for Kestrel since 2026-12-01', issueKey: 'RT-5' },
      await auth(),
    );
    expect(ok.status).toBe(202);
    expect(ok.json).toMatchObject({
      status: 'queued',
      normalized: 'RE2 · Kestrel Card · 2026-12-01 to 2026-12-15',
      runners: [{ runnerId: 'embedded-demo' }],
    });
    await tg.gw.runs.waitForRun(ok.json.runId, 5000);
    await tg.gw.whenIdle();
    const g = await fetch(`${http.url}/api/run/${ok.json.runId}`, { headers: await auth() });
    const gj = (await g.json()) as any;
    expect(gj.run.status).toBe('completed');
    expect(gj.summaryText).toContain('RE2 · 12 CFR 1005.11(c)(2)(i)');
    expect(gj.disclaimer).toBe(NOT_LEGAL_ADVICE);
    expect(tg.fetch.comments().map((c) => c.url)).toEqual([
      `https://api.atlassian.com/ex/jira/${CLOUD_ID}/rest/api/3/issue/RT-5/comment`,
    ]);
    expect((await fetch(`${http.url}/api/run/R-NOPE`, { headers: await auth() })).status).toBe(404);
  });

  it('runner offline: the agent still COMPLETES with a clear message and a public comment (never FAILED)', async () => {
    tg = await createTestGateway({ embedded: false });
    http = await listen(tg.gw.app);
    tg.fetch.issues.set('RT-1', {
      summary: 'Test RE2 for Kestrel since 2026-12-01',
      labels: ['regtrail-test-request'],
    });
    const s = await rpc(
      tg,
      http.url,
      sendMessageBody(
        (b) => (b.params.message.parts[1].data.issue.fields.summary = 'Test RE2 for Kestrel since 2026-12-01'),
      ),
    );
    const id = s.json.result.task.id;
    for (let i = 0; i < 200 && !tg.gw.repos.tasks.get(id)!.runId; i++) await new Promise((r) => setTimeout(r, 5));
    tg.clock.advance(61_000);
    tg.gw.sweep();
    await tg.gw.whenIdle();
    const t = tg.gw.repos.tasks.get(id)!;
    expect(t.task.status.state).toBe('TASK_STATE_COMPLETED');
    const text = (t.task.status.message!.parts[0] as any).text as string;
    expect(text).toContain('Ridgeline demo runner has not connected yet');
    expect(text.endsWith(NOT_LEGAL_ADVICE)).toBe(true);
    expect(tg.fetch.comments()).toHaveLength(1);
    // No "In Review" transition for a failed run.
    expect(tg.fetch.calls.some((c) => c.method === 'POST' && c.url.endsWith('/transitions'))).toBe(false);
  });

  it('push callback through the agent retries 429 (Retry-After) and 502, then 202', async () => {
    tg = await createTestGateway();
    http = await listen(tg.gw.app);
    tg.fetch.issues.set('RT-1', { summary: 'Order laptops', labels: [] });
    tg.fetch.pushResponses.push({ status: 429, headers: { 'retry-after': '1' } }, { status: 502 });
    await rpc(
      tg,
      http.url,
      sendMessageBody((b) => (b.params.message.parts[1].data.issue.fields.summary = 'Order laptops')),
    );
    await tg.gw.whenIdle();
    expect(tg.fetch.pushes()).toHaveLength(3);
    expect(tg.sleeps).toEqual([1000, 0]);
  });

  it('ledger is append-only and verifyChain detects tampering', async () => {
    tg = await createTestGateway({ embedded: false });
    http = await listen(tg.gw.app);
    const L = tg.gw.repos.ledger;
    L.append('t', 'install', 'i', { a: 1 }, '2026-12-15T00:00:00.000Z');
    const e2 = L.append('t', 'decision', 'd', { b: 2 }, '2026-12-15T00:00:01.000Z');
    L.append('other', 'install', 'j', { c: 3 }, '2026-12-15T00:00:02.000Z');
    expect(e2.prevHash).toBe(L.list('t')[0]!.hash);
    expect(L.verifyChain('t')).toEqual({ ok: true, length: 2 });
    expect(() => tg.gw.db.prepare(`UPDATE ledger SET payload_json = '{}' WHERE ref_id = 'd'`).run()).toThrow(
      /append-only/,
    );
    expect(() => tg.gw.db.prepare(`DELETE FROM ledger`).run()).toThrow(/append-only/);
    tg.gw.db.exec('DROP TRIGGER ledger_no_update');
    tg.gw.db.prepare(`UPDATE ledger SET payload_json = '{"b":3}' WHERE ref_id = 'd'`).run();
    expect(L.verifyChain('t')).toMatchObject({ ok: false, brokenAtSeq: e2.seq });
  });
});

describe('logging', () => {
  it('redacts tokens, authorization and signature headers', () => {
    const lines: string[] = [];
    const log = createLogger({ write: (l) => lines.push(l) });
    log.info('req', {
      headers: {
        authorization: 'Bearer abc',
        'x-forge-oauth-user': 'u-tok',
        'x-regtrail-signature': 'sig',
        'a2a-version': '1.0',
      },
      runnerKey: 'rk_x',
      token: 't',
    });
    const out = lines.join('\n');
    expect(out).not.toMatch(/abc|u-tok|"sig"|rk_x|"token":"t"/);
    expect(out).toContain('1.0');
    expect(redact('Bearer xyz')).toBe('<redacted:bearer>');
  });
});
