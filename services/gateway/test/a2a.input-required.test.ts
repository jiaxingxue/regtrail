/* eslint-disable @typescript-eslint/no-explicit-any */
/** INPUT_REQUIRED round trip (BUILD-SPEC §4 WP4 done-when) + mention extraction + lookback period question. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestGateway, listen, rpc, sendMessageBody, type TestGateway } from './helpers/harness.js';

function mentionBody(commentAdf: unknown, o: { taskId?: string; contextId?: string } = {}) {
  return sendMessageBody((b) => {
    b.params.message.taskId = o.taskId ?? '';
    b.params.message.contextId = o.contextId ?? '';
    b.params.message.parts[0].text =
      'You have been mentioned in a comment on work item "RegTrail spike test". Respond to the comment.';
    b.params.message.parts[1].data.invocationType = 'ISSUE_COMMENT_MENTION';
    // The exact key for the comment body is unrecorded; the agent searches every data part.
    b.params.message.parts[1].data.comment = { id: '10042', body: commentAdf };
  });
}

const adf = (t: string) => ({
  type: 'doc',
  version: 1,
  content: [
    {
      type: 'paragraph',
      content: [
        {
          type: 'mention',
          attrs: { id: '712020:5c7d4337-7ddc-4b47-b8d0-57a691f7aa14', text: '@RegTrail Test Runner' },
        },
        { type: 'text', text: ` ${t}` },
      ],
    },
  ],
});

function replyBody(text: string, o: { taskId?: string; contextId?: string }) {
  return sendMessageBody((b) => {
    b.params.message.taskId = o.taskId ?? '';
    b.params.message.contextId = o.contextId ?? '';
    b.params.message.parts = [{ text }];
  });
}

describe('INPUT_REQUIRED round trip', () => {
  let tg: TestGateway;
  let http: { url: string; close: () => Promise<void> };
  beforeEach(async () => {
    tg = await createTestGateway();
    http = await listen(tg.gw.app);
    tg.fetch.issues.set('RT-1', { summary: 'RegTrail spike test', labels: [] });
  });
  afterEach(async () => {
    await http.close();
    await tg.gw.close();
  });

  it('mention without partner → INPUT_REQUIRED (+push) → continuation by taskId "Kestrel" → WORKING → COMPLETED, comment once', async () => {
    const s = await rpc(tg, http.url, mentionBody(adf('test RE2 since 2026-12-01')));
    const taskId = s.json.result.task.id;
    const contextId = s.json.result.task.contextId;
    await tg.gw.whenIdle();

    const g1 = await rpc(tg, http.url, { jsonrpc: '2.0', id: 1, method: 'GetTask', params: { id: taskId } });
    const st = g1.json.result.status;
    expect(st.state).toBe('TASK_STATE_INPUT_REQUIRED');
    expect(st.message.role).toBe('ROLE_AGENT');
    // P2 #29: one line; the question already lists the options.
    expect(st.message.parts[0].text).toBe('Which partner? Kestrel / Pinecone / Larkspur / All');
    expect(st.message.parts[1].data).toMatchObject({
      question: expect.any(String),
      options: ['Kestrel', 'Pinecone', 'Larkspur', 'All'],
    });
    expect(tg.fetch.pushes().map((p: any) => p.body.statusUpdate.status.state)).toEqual(['TASK_STATE_INPUT_REQUIRED']);
    const row = tg.gw.repos.tasks.get(taskId)!;
    expect(row.pendingQuestion!.field).toBe('partner');
    expect(row.partialScope).toMatchObject({ ruleIds: ['RE2'] });
    expect(tg.fetch.comments()).toHaveLength(0);

    // Continuation: same taskId
    const c = await rpc(tg, http.url, replyBody('Kestrel', { taskId, contextId }));
    expect(c.json.result.task.id).toBe(taskId);
    expect(c.json.result.task.status.state).toBe('TASK_STATE_WORKING');
    await tg.gw.whenIdle();

    const g2 = await rpc(tg, http.url, { jsonrpc: '2.0', id: 2, method: 'GetTask', params: { id: taskId } });
    expect(g2.json.result.status.state).toBe('TASK_STATE_COMPLETED');
    expect(g2.json.result.status.message.parts[0].text).toContain('RE2 · Kestrel Card · 2026-12-01 to 2026-12-15');
    expect(tg.fetch.pushes().map((p: any) => p.body.statusUpdate.status.state)).toEqual([
      'TASK_STATE_INPUT_REQUIRED',
      'TASK_STATE_WORKING',
      'TASK_STATE_COMPLETED',
    ]);
    expect(tg.fetch.comments()).toHaveLength(1);
    const run = tg.gw.repos.runs.get(tg.gw.repos.tasks.get(taskId)!.runId!)!;
    expect(run.scope.partners).toEqual(['kestrel']);
    expect(run.trigger.source).toBe('agent-mention');
    // NEEDS-AGENTS #9: after input-required the post-run step matches single-turn assignments (comment + In Review).
    expect(tg.fetch.calls.some((c) => c.url.includes('/transitions'))).toBe(true);

    // Re-delivery of a completed task's id is a new task (never re-posts the old comment).
    const again = await rpc(tg, http.url, replyBody('Kestrel', { taskId }));
    expect(again.json.result.task.id).not.toBe(taskId);
    await tg.gw.whenIdle();
  });

  it('reply from Rovo Chat with its own push URL: the final state goes to BOTH URLs, before the comment (#30)', async () => {
    const s = await rpc(tg, http.url, mentionBody(adf('test RE2 since 2026-12-01')));
    const { id: taskId, contextId } = s.json.result.task;
    await tg.gw.whenIdle();
    const firstUrl = tg.fetch.pushes()[0]!.url;
    const chatUrl = 'https://a2a.atlassian.com/v1/forge/callback/push/chat-session/other';
    const body = replyBody('Kestrel', { taskId, contextId });
    body.params.configuration = {
      taskPushNotificationConfig: { url: chatUrl, authentication: { scheme: 'ForgeToken' } },
    };
    await rpc(tg, http.url, body);
    await tg.gw.whenIdle();
    const done = tg.fetch.pushes().filter((p: any) => p.body.statusUpdate.status.state === 'TASK_STATE_COMPLETED');
    expect(done.map((p) => p.url).sort()).toEqual([chatUrl, firstUrl].sort());
    const idx = (pred: (c: any) => boolean) => tg.fetch.calls.findIndex(pred);
    const lastPush = Math.max(
      ...tg.fetch.calls.map((c, i) =>
        c.url.includes('/callback/push/') && (c as any).body?.statusUpdate?.status?.state === 'TASK_STATE_COMPLETED'
          ? i
          : -1,
      ),
    );
    expect(lastPush).toBeLessThan(idx((c) => c.method === 'POST' && c.url.endsWith('/comment')));
  });

  it('continuation matched by contextId when taskId is empty', async () => {
    const s = await rpc(tg, http.url, mentionBody(adf('test RE2 since 2026-12-01')));
    const { id: taskId, contextId } = s.json.result.task;
    await tg.gw.whenIdle();
    const c = await rpc(tg, http.url, replyBody('Pinecone', { contextId }));
    expect(c.json.result.task.id).toBe(taskId);
    await tg.gw.whenIdle();
    const t = tg.gw.repos.tasks.get(taskId)!;
    expect(t.task.status.state).toBe('TASK_STATE_COMPLETED');
    expect(tg.gw.repos.runs.get(t.runId!)!.scope.partners).toEqual(['pinecone']);
  });

  it('unknown taskId on a reply → treated as a new task', async () => {
    const c = await rpc(
      tg,
      http.url,
      replyBody('test RE1 for Larkspur since 2026-11-01', { taskId: 'does-not-exist' }),
    );
    expect(c.json.result.task.id).not.toBe('does-not-exist');
    await tg.gw.whenIdle();
    expect(tg.gw.repos.tasks.get(c.json.result.task.id)!.task.status.state).toBe('TASK_STATE_COMPLETED');
  });

  it('assignment of a regtrail-issue item without a period → lookback period question with explicit options', async () => {
    tg.fetch.issues.set('RT-1', { summary: 'Late provisional credit – Kestrel RE2', labels: ['regtrail-issue'] });
    const s = await rpc(
      tg,
      http.url,
      sendMessageBody(
        (b) => (b.params.message.parts[1].data.issue.fields.summary = 'Late provisional credit – Kestrel RE2'),
      ),
    );
    const taskId = s.json.result.task.id;
    await tg.gw.whenIdle();
    const t = tg.gw.repos.tasks.get(taskId)!;
    expect(t.task.status.state).toBe('TASK_STATE_INPUT_REQUIRED');
    expect(t.pendingQuestion).toMatchObject({
      field: 'period',
      options: ['Last 12 months', 'Since 2023-01-01', 'Since 2022-09-01 (4-year lookback)'],
    });
    await rpc(tg, http.url, replyBody('Since 2023-01-01', { taskId }));
    await tg.gw.whenIdle();
    const done = tg.gw.repos.tasks.get(taskId)!;
    expect(done.task.status.state).toBe('TASK_STATE_COMPLETED');
    const run = tg.gw.repos.runs.get(done.runId!)!;
    expect(run.kind).toBe('lookback');
    expect(run.scope.period).toEqual({ from: '2023-01-01', to: '2026-12-15' });
  });
});
