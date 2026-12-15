/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * In-memory fake of the Jira Cloud REST v3 + Confluence v2 endpoints the gateway uses, plus A2A push callbacks.
 * Plug into createTestGateway({ deps: { fetchImpl: fa.fetch } }). A tiny JQL subset is supported:
 *   project = "X" · labels in (...) · labels = "x" · summary ~ "words" · key in (...) · statusCategory != Done
 */
export interface FakeIssue {
  id: string;
  key: string;
  fields: {
    summary: string;
    description: unknown;
    labels: string[];
    status: { name: string; statusCategory: { key: string } };
    reporter: { accountId: string; displayName: string } | null;
    assignee: { accountId: string; displayName: string } | null;
    issuelinks: any[];
    comment: { comments: { id: string; body: unknown }[] };
    duedate: string | null;
    issuetype: { name: string };
  };
}

export interface FakePage {
  id: string;
  spaceId: string;
  title: string;
  status: 'current';
  body: { storage: { value: string; representation: 'storage' } };
  version: { number: number; createdAt: string };
  _links: { webui: string };
}

export interface Call {
  url: string;
  method: string;
  path: string;
  auth: string | undefined;
  body: any;
}

export interface FakeAtlassian {
  fetch: typeof fetch;
  calls: Call[];
  issues: Map<string, FakeIssue>;
  pages: Map<string, FakePage>;
  spaces: { id: string; key: string; name: string }[];
  /** Force every Jira (or Confluence) call to fail with this status (0 = network error). */
  fail: { jira?: number; confluence?: number };
  pushes(): Call[];
  comments(key?: string): Call[];
  /** Add an issue directly (e.g. DEMO items) and return it. */
  addIssue(o: {
    key: string;
    summary: string;
    description?: string | unknown;
    labels?: string[];
    status?: string;
    duedate?: string | null;
    reporter?: { accountId: string; displayName: string } | null;
    assignee?: { accountId: string; displayName: string } | null;
  }): FakeIssue;
  link(a: string, b: string): void;
  siteBase: string;
}

const adfText = (s: string) => ({
  type: 'doc',
  version: 1,
  content: s.split('\n').map((l) => ({ type: 'paragraph', content: [{ type: 'text', text: l }] })),
});

function flatten(n: any): string {
  if (n == null) return '';
  if (typeof n === 'string') return n;
  if (Array.isArray(n)) return n.map(flatten).join(' ');
  if (n.type === 'text') return n.text ?? '';
  return flatten(n.content ?? []);
}

const unq = (s: string) =>
  s
    .trim()
    .replace(/^"(.*)"$/s, '$1')
    .replace(/\\"/g, '"');
const list = (s: string) =>
  [...s.matchAll(/"((?:[^"\\]|\\.)*)"|([^,\s]+)/g)].map((m) => (m[1] ?? m[2] ?? '').replace(/\\"/g, '"'));

export function matchJql(jql: string, i: FakeIssue): boolean {
  const q = jql.replace(/ORDER BY.*$/i, '');
  const project = /project\s*=\s*("[^"]*"|\S+)/i.exec(q);
  if (project && !i.key.startsWith(`${unq(project[1]!)}-`)) return false;
  const labelsIn = /labels\s+in\s*\(([^)]*)\)/i.exec(q);
  if (labelsIn && !list(labelsIn[1]!).some((l) => i.fields.labels.includes(l))) return false;
  const labelsEq = /labels\s*=\s*("[^"]*"|\S+)/i.exec(q);
  if (labelsEq && !i.fields.labels.includes(unq(labelsEq[1]!))) return false;
  const keyIn = /key\s+in\s*\(([^)]*)\)/i.exec(q);
  if (keyIn && !list(keyIn[1]!).includes(i.key)) return false;
  const summary = /summary\s*~\s*("(?:[^"\\]|\\.)*")/i.exec(q);
  if (summary) {
    const words = unq(summary[1]!).toLowerCase().split(/\s+/).filter(Boolean);
    const s = i.fields.summary.toLowerCase();
    if (!words.every((w) => s.includes(w))) return false;
  }
  if (/statusCategory\s*!=\s*Done/i.test(q) && i.fields.status.statusCategory.key === 'done') return false;
  return true;
}

export function createFakeAtlassian(o: { siteBase?: string; project?: string } = {}): FakeAtlassian {
  const calls: Call[] = [];
  const issues = new Map<string, FakeIssue>();
  const pages = new Map<string, FakePage>();
  const spaces = [{ id: '98304', key: 'RT', name: 'RegTrail' }];
  const siteBase = o.siteBase ?? 'https://ridgeline-demo.atlassian.net';
  let seq = 0;
  let idSeq = 10000;
  let pageSeq = 500000;
  const now = () => '2026-12-01T12:00:00.000Z';

  const fa: FakeAtlassian = {
    calls,
    issues,
    pages,
    spaces,
    fail: {},
    siteBase,
    pushes: () => calls.filter((c) => c.url.includes('/callback/push/')),
    comments: (key) =>
      calls.filter((c) => c.method === 'POST' && /\/comment$/.test(c.path) && (!key || c.path.includes(`/${key}/`))),
    addIssue(x) {
      const n = Number(/-(\d+)$/.exec(x.key)?.[1] ?? 0);
      seq = Math.max(seq, n);
      const issue: FakeIssue = {
        id: String(++idSeq),
        key: x.key,
        fields: {
          summary: x.summary,
          description: typeof x.description === 'string' ? adfText(x.description) : (x.description ?? null),
          labels: x.labels ?? [],
          status: {
            name: x.status ?? 'To Do',
            statusCategory: {
              key: x.status === 'Done' ? 'done' : x.status === 'In Progress' ? 'indeterminate' : 'new',
            },
          },
          reporter:
            x.reporter === undefined ? { accountId: '712020:reporter-0001', displayName: 'Dana Reviewer' } : x.reporter,
          assignee: x.assignee ?? null,
          issuelinks: [],
          comment: { comments: [] },
          duedate: x.duedate ?? null,
          issuetype: { name: 'Task' },
        },
      };
      issues.set(x.key, issue);
      return issue;
    },
    link(a, b) {
      const A = issues.get(a);
      const B = issues.get(b);
      if (!A || !B) throw new Error('link: unknown issue');
      const stub = (i: FakeIssue) => ({
        key: i.key,
        id: i.id,
        fields: { summary: i.fields.summary, status: { name: i.fields.status.name } },
      });
      A.fields.issuelinks.push({ type: { name: 'Relates' }, outwardIssue: stub(B) });
      B.fields.issuelinks.push({ type: { name: 'Relates' }, inwardIssue: stub(A) });
    },
    fetch: (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method ?? 'GET').toUpperCase();
      const h = (init?.headers ?? {}) as Record<string, string>;
      const auth = h.Authorization ?? h.authorization;
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      const u = new URL(url);
      calls.push({ url, method, path: u.pathname, auth, body });
      const json = (status: number, b?: unknown) =>
        new Response(b === undefined ? null : JSON.stringify(b), {
          status,
          headers: { 'content-type': 'application/json' },
        });

      if (url.includes('/callback/push/')) return json(202, {});

      // ---------------------------------------------------------- Confluence
      if (u.pathname.startsWith('/ex/confluence/')) {
        if (fa.fail.confluence !== undefined) {
          if (fa.fail.confluence === 0) throw new TypeError('fetch failed');
          return json(fa.fail.confluence, { message: 'forced failure' });
        }
        const path = u.pathname.replace(/^\/ex\/confluence\/[^/]+/, '');
        if (path === '/wiki/api/v2/spaces' && method === 'GET') {
          const keys = (u.searchParams.get('keys') ?? '').split(',');
          return json(200, { results: spaces.filter((s) => keys.includes(s.key)) });
        }
        if (path === '/wiki/api/v2/pages' && method === 'GET') {
          const sid = u.searchParams.get('space-id');
          const title = u.searchParams.get('title');
          return json(200, {
            results: [...pages.values()].filter((p) => p.spaceId === sid && (!title || p.title === title)),
            _links: { base: `${siteBase}/wiki` },
          });
        }
        if (path === '/wiki/api/v2/pages' && method === 'POST') {
          const id = String(++pageSeq);
          const page: FakePage = {
            id,
            spaceId: body.spaceId,
            title: body.title,
            status: 'current',
            body: { storage: { value: body.body.value, representation: 'storage' } },
            version: { number: 1, createdAt: now() },
            _links: { webui: `/spaces/RT/pages/${id}/${encodeURIComponent(body.title.replace(/\s+/g, '+'))}` },
          };
          pages.set(id, page);
          return json(200, { ...page, _links: { ...page._links, base: `${siteBase}/wiki` } });
        }
        const m = /^\/wiki\/api\/v2\/pages\/(\d+)$/.exec(path);
        if (m && method === 'GET') {
          const p = pages.get(m[1]!);
          return p
            ? json(200, { ...p, _links: { ...p._links, base: `${siteBase}/wiki` } })
            : json(404, { message: 'not found' });
        }
        return json(404, { message: 'no fake route' });
      }

      // ---------------------------------------------------------- Jira
      if (fa.fail.jira !== undefined) {
        if (fa.fail.jira === 0) throw new TypeError('fetch failed');
        return json(fa.fail.jira, { errorMessages: ['forced failure'] });
      }
      const path = u.pathname.replace(/^\/ex\/jira\/[^/]+/, '');
      if (path === '/rest/api/3/search/jql' && method === 'POST') {
        const res = [...issues.values()]
          .filter((i) => matchJql(body.jql, i))
          .slice(0, body.maxResults ?? 50)
          .map((i) => ({ id: i.id, key: i.key, fields: i.fields }));
        return json(200, { issues: res });
      }
      if (path === '/rest/api/3/issue' && method === 'POST') {
        const f = body.fields;
        const key = `${f.project.key}-${++seq}`;
        fa.addIssue({ key, summary: f.summary, description: f.description, labels: f.labels ?? [] });
        return json(201, { id: issues.get(key)!.id, key });
      }
      if (path === '/rest/api/3/issueLink' && method === 'POST') {
        fa.link(body.inwardIssue.key, body.outwardIssue.key);
        return json(201);
      }
      const m = /^\/rest\/api\/3\/issue\/([^/]+)(\/[a-z]+)?$/.exec(path);
      if (m) {
        const key = decodeURIComponent(m[1]!);
        const issue = issues.get(key);
        if (!issue)
          return json(404, { errorMessages: ['Issue does not exist or you do not have permission to see it.'] });
        const sub = m[2];
        if (!sub && method === 'GET') return json(200, { id: issue.id, key: issue.key, fields: issue.fields });
        if (!sub && method === 'PUT') {
          if (body.fields) Object.assign(issue.fields, body.fields);
          for (const l of body.update?.labels ?? []) if (l.add) issue.fields.labels.push(l.add);
          return json(204);
        }
        if (sub === '/comment' && method === 'POST') {
          const id = `c${calls.length}`;
          issue.fields.comment.comments.push({ id, body: body.body });
          return json(201, { id });
        }
        if (sub === '/transitions' && method === 'GET')
          return json(200, {
            transitions: [
              { id: '21', name: 'Start', to: { name: 'In Progress' } },
              { id: '31', name: 'Ready for review', to: { name: 'In Review' } },
            ],
          });
        if (sub === '/transitions' && method === 'POST') {
          if (body.transition.id === '31')
            issue.fields.status = { name: 'In Review', statusCategory: { key: 'indeterminate' } };
          return json(204);
        }
      }
      return json(404, { errorMessages: ['not found in fake'] });
    }) as typeof fetch,
  };
  return fa;
}

export const flattenAdf = flatten;
