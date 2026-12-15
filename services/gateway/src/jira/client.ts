/**
 * fetch-based Jira Cloud REST client. Base URL = FIT app.apiBaseUrl (https://api.atlassian.com/ex/jira/<cloudId>).
 * Tokens are passed per client instance and never logged; errors never include them.
 */
import type { AdfDoc } from './adf.js';

export class JiraError extends Error {
  readonly code = 'JIRA_ERROR' as const;
  constructor(
    message: string,
    readonly status: number,
    readonly method: string,
    readonly path: string,
  ) {
    super(message);
    this.name = 'JiraError';
  }
}

export interface JiraIssue {
  id: string;
  key: string;
  fields: {
    summary?: string;
    description?: unknown;
    labels?: string[];
    status?: { name: string };
    reporter?: { accountId: string; displayName?: string } | null;
    [k: string]: unknown;
  };
}

export interface JiraTransition {
  id: string;
  name: string;
  to?: { name: string; id?: string };
}

export interface JiraClientOptions {
  apiBaseUrl: string;
  token: string;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  /** Retries for 5xx (429 retries up to maxRetries429). */
  retries?: number;
}

export interface JiraClient {
  getIssue(key: string, fields?: string[]): Promise<JiraIssue>;
  addComment(key: string, body: AdfDoc): Promise<{ id: string }>;
  getTransitions(key: string): Promise<JiraTransition[]>;
  transition(key: string, transitionId: string): Promise<void>;
  /** Picks a transition by target status name (case-insensitive). Returns false (quietly) if none matches. */
  transitionTo(key: string, statusName: string): Promise<boolean>;
  addLabels(key: string, labels: string[]): Promise<void>;
  createIssue(o: {
    projectKey: string;
    summary: string;
    description?: AdfDoc;
    labels?: string[];
    issueType?: string;
  }): Promise<{ id: string; key: string }>;
  updateIssue(key: string, fields: Record<string, unknown>): Promise<void>;
  linkIssues(inwardKey: string, outwardKey: string, type?: string): Promise<void>;
  searchJql(
    jql: string,
    opts?: { fields?: string[]; maxResults?: number; nextPageToken?: string },
  ): Promise<{
    issues: JiraIssue[];
    nextPageToken?: string;
  }>;
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export function createJiraClient(opts: JiraClientOptions): JiraClient {
  const f = opts.fetchImpl ?? fetch;
  const sleep = opts.sleep ?? defaultSleep;
  const retries = opts.retries ?? 2;
  const base = opts.apiBaseUrl.replace(/\/+$/, '');

  async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
    let attempt = 0;
    for (;;) {
      let resp: Response;
      try {
        resp = await f(`${base}${path}`, {
          method,
          headers: {
            Authorization: `Bearer ${opts.token}`,
            Accept: 'application/json',
            ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
          },
          ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        });
      } catch (e) {
        if (attempt < retries) {
          await sleep(500 * 2 ** attempt++);
          continue;
        }
        throw new JiraError(`Jira ${method} ${path} network error: ${(e as Error).message}`, 0, method, path);
      }
      const retryable = resp.status === 429 || resp.status >= 500;
      if (retryable && attempt < (resp.status === 429 ? Math.max(retries, 3) : retries)) {
        const ra = Number(resp.headers.get('retry-after'));
        await sleep(Number.isFinite(ra) && ra > 0 ? Math.min(ra, 30) * 1000 : 500 * 2 ** attempt);
        attempt++;
        continue;
      }
      if (!resp.ok) {
        let detail = '';
        try {
          const t = await resp.text();
          const parsed = JSON.parse(t) as { errorMessages?: string[]; errors?: Record<string, string> };
          detail = [...(parsed.errorMessages ?? []), ...Object.values(parsed.errors ?? {})].join('; ').slice(0, 300);
        } catch {
          // ignore non-JSON bodies
        }
        throw new JiraError(
          `Jira ${method} ${path} failed: ${resp.status}${detail ? ` ${detail}` : ''}`,
          resp.status,
          method,
          path,
        );
      }
      if (resp.status === 204) return undefined as T;
      const t = await resp.text();
      return (t ? JSON.parse(t) : undefined) as T;
    }
  }

  const k = (key: string) => encodeURIComponent(key);

  const client: JiraClient = {
    getIssue: (key, fields = ['labels', 'summary', 'description', 'status', 'reporter']) =>
      call<JiraIssue>('GET', `/rest/api/3/issue/${k(key)}?fields=${fields.map(encodeURIComponent).join(',')}`),
    addComment: (key, body) => call<{ id: string }>('POST', `/rest/api/3/issue/${k(key)}/comment`, { body }),
    getTransitions: async (key) =>
      (await call<{ transitions: JiraTransition[] }>('GET', `/rest/api/3/issue/${k(key)}/transitions`)).transitions ??
      [],
    transition: (key, id) => call<void>('POST', `/rest/api/3/issue/${k(key)}/transitions`, { transition: { id } }),
    async transitionTo(key, statusName) {
      const want = statusName.toLowerCase();
      const ts = await client.getTransitions(key);
      const t =
        ts.find((x) => (x.to?.name ?? '').toLowerCase() === want) ?? ts.find((x) => x.name.toLowerCase() === want);
      if (!t) return false;
      await client.transition(key, t.id);
      return true;
    },
    addLabels: (key, labels) =>
      call<void>('PUT', `/rest/api/3/issue/${k(key)}`, { update: { labels: labels.map((l) => ({ add: l })) } }),
    createIssue: (o) =>
      call<{ id: string; key: string }>('POST', `/rest/api/3/issue`, {
        fields: {
          project: { key: o.projectKey },
          issuetype: { name: o.issueType ?? 'Task' },
          summary: o.summary,
          ...(o.description ? { description: o.description } : {}),
          ...(o.labels ? { labels: o.labels } : {}),
        },
      }),
    updateIssue: (key, fields) => call<void>('PUT', `/rest/api/3/issue/${k(key)}`, { fields }),
    linkIssues: (inwardKey, outwardKey, type = 'Relates') =>
      call<void>('POST', `/rest/api/3/issueLink`, {
        type: { name: type },
        inwardIssue: { key: inwardKey },
        outwardIssue: { key: outwardKey },
      }),
    searchJql: async (jql, o = {}) => {
      const r = await call<{ issues?: JiraIssue[]; nextPageToken?: string }>('POST', `/rest/api/3/search/jql`, {
        jql,
        fields: o.fields ?? ['summary', 'status', 'labels'],
        maxResults: o.maxResults ?? 50,
        ...(o.nextPageToken ? { nextPageToken: o.nextPageToken } : {}),
      });
      return { issues: r.issues ?? [], ...(r.nextPageToken ? { nextPageToken: r.nextPageToken } : {}) };
    },
  };
  return client;
}

export type JiraClientFactory = (apiBaseUrl: string, token: string) => JiraClient;
