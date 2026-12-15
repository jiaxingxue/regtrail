/** Jira REST client: URLs, methods, ADF bodies, retries, error mapping without token leaks. */
import { describe, expect, it } from 'vitest';
import { createJiraClient, JiraError } from '../src/jira/client.js';
import { adfToText, doc, mention, p, text } from '../src/jira/adf.js';

const BASE = 'https://api.atlassian.com/ex/jira/cloud-1';

function fake(responses: { status: number; body?: unknown; headers?: Record<string, string> }[]) {
  const calls: { url: string; method: string; headers: Record<string, string>; body: unknown }[] = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    calls.push({
      url,
      method: init.method ?? 'GET',
      headers: init.headers as Record<string, string>,
      body: init.body ? JSON.parse(String(init.body)) : undefined,
    });
    const r = responses.shift() ?? { status: 200, body: {} };
    return new Response(r.body === undefined ? null : JSON.stringify(r.body), {
      status: r.status,
      headers: r.headers ?? {},
    });
  }) as unknown as typeof fetch;
  const sleeps: number[] = [];
  const client = createJiraClient({
    apiBaseUrl: BASE,
    token: 'tok-secret',
    fetchImpl,
    sleep: async (ms) => void sleeps.push(ms),
  });
  return { client, calls, sleeps };
}

describe('jira client', () => {
  it('getIssue, addComment (ADF), transitions, labels, createIssue, link, JQL', async () => {
    const { client, calls } = fake([
      { status: 200, body: { id: '1', key: 'RT-1', fields: { labels: ['a'] } } },
      { status: 201, body: { id: 'c1' } },
      { status: 200, body: { transitions: [{ id: '31', name: 'Review', to: { name: 'In Review' } }] } },
      { status: 204 },
      { status: 204 },
      { status: 201, body: { id: '9', key: 'RT-9' } },
      { status: 201 },
      { status: 200, body: { issues: [{ id: '1', key: 'RT-1', fields: {} }] } },
    ]);
    expect((await client.getIssue('RT-1')).fields.labels).toEqual(['a']);
    const body = doc(p(mention('acc'), text(' hi')));
    expect(await client.addComment('RT-1', body)).toEqual({ id: 'c1' });
    expect(await client.transitionTo('RT-1', 'in review')).toBe(true);
    await client.addLabels('RT-1', ['regtrail-issue']);
    expect(
      await client.createIssue({
        projectKey: 'RT',
        summary: 'S',
        labels: ['regtrail-radar'],
        description: doc(p(text('d'))),
      }),
    ).toEqual({ id: '9', key: 'RT-9' });
    await client.linkIssues('RT-7', 'RT-3');
    expect((await client.searchJql('labels = regtrail-issue')).issues).toHaveLength(1);

    expect(calls.map((c) => `${c.method} ${c.url.replace(BASE, '')}`)).toEqual([
      'GET /rest/api/3/issue/RT-1?fields=labels,summary,description,status,reporter',
      'POST /rest/api/3/issue/RT-1/comment',
      'GET /rest/api/3/issue/RT-1/transitions',
      'POST /rest/api/3/issue/RT-1/transitions',
      'PUT /rest/api/3/issue/RT-1',
      'POST /rest/api/3/issue',
      'POST /rest/api/3/issueLink',
      'POST /rest/api/3/search/jql',
    ]);
    expect(calls[0]!.headers.Authorization).toBe('Bearer tok-secret');
    expect(calls[1]!.body).toEqual({
      body: {
        type: 'doc',
        version: 1,
        content: [
          {
            type: 'paragraph',
            content: [
              { type: 'mention', attrs: { id: 'acc' } },
              { type: 'text', text: ' hi' },
            ],
          },
        ],
      },
    });
    expect(calls[3]!.body).toEqual({ transition: { id: '31' } });
    expect(calls[4]!.body).toEqual({ update: { labels: [{ add: 'regtrail-issue' }] } });
    expect(calls[5]!.body).toMatchObject({
      fields: { project: { key: 'RT' }, issuetype: { name: 'Task' }, summary: 'S', labels: ['regtrail-radar'] },
    });
    expect(calls[6]!.body).toEqual({
      type: { name: 'Relates' },
      inwardIssue: { key: 'RT-7' },
      outwardIssue: { key: 'RT-3' },
    });
    expect(calls[7]!.body).toMatchObject({ jql: 'labels = regtrail-issue', maxResults: 50 });
  });

  it('transitionTo returns false quietly when no matching transition exists', async () => {
    const { client, calls } = fake([
      { status: 200, body: { transitions: [{ id: '1', name: 'Done', to: { name: 'Done' } }] } },
    ]);
    expect(await client.transitionTo('RT-1', 'In Review')).toBe(false);
    expect(calls).toHaveLength(1);
  });

  it('retries 429 honoring Retry-After and 5xx, then maps errors to JIRA_ERROR without the token', async () => {
    const a = fake([
      { status: 429, headers: { 'retry-after': '2' } },
      { status: 503 },
      { status: 200, body: { id: '1', key: 'RT-1', fields: {} } },
    ]);
    await a.client.getIssue('RT-1');
    expect(a.sleeps).toEqual([2000, 1000]);
    const b = fake([{ status: 500 }, { status: 500 }, { status: 500 }]);
    const err = await b.client.getIssue('RT-1').catch((e) => e);
    expect(err).toBeInstanceOf(JiraError);
    expect(err.code).toBe('JIRA_ERROR');
    expect(b.calls).toHaveLength(3);
    const c = fake([{ status: 404, body: { errorMessages: ['Issue does not exist'] } }]);
    const e2 = await c.client.addComment('RT-404', doc()).catch((e) => e);
    expect(e2.status).toBe(404);
    expect(e2.message).toContain('Issue does not exist');
    expect(JSON.stringify({ m: e2.message, s: e2.stack })).not.toContain('tok-secret');
  });

  it('adfToText flattens ADF', () => {
    expect(adfToText(doc(p(text('a '), mention('x')), p(text('b'))))).toBe('a \nb\n');
    expect(adfToText('plain')).toBe('plain');
  });
});
