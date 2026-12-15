/**
 * fetch-based Confluence Cloud REST client (v2 pages/spaces + CQL search), contracts/api.md §0.
 * Base URL = https://api.atlassian.com/ex/confluence/<cloudId> (the FIT apiBaseUrl is Jira-specific).
 * Tokens are passed per client instance and never logged; errors never include them.
 */

export class ConfluenceError extends Error {
  readonly code = 'CONFLUENCE_ERROR' as const;
  constructor(
    message: string,
    readonly status: number,
    readonly method: string,
    readonly path: string,
  ) {
    super(message);
    this.name = 'ConfluenceError';
  }
}

export interface ConfluenceSpace {
  id: string;
  key: string;
  name?: string;
}

export interface ConfluencePage {
  id: string;
  title: string;
  spaceId?: string;
  status?: string;
  version?: { number: number; createdAt?: string };
  body?: { storage?: { value: string; representation: 'storage' } };
  _links?: { webui?: string; base?: string; tinyui?: string };
}

export interface ConfluenceClient {
  /** Space by key, or null when it does not exist (or is not visible to the token). */
  getSpaceByKey(key: string): Promise<ConfluenceSpace | null>;
  /** Exact-title lookup in a space (current pages only). */
  findPageByTitle(spaceId: string, title: string): Promise<ConfluencePage | null>;
  getPage(pageId: string): Promise<ConfluencePage>;
  createPage(o: { spaceId: string; title: string; storage: string; parentId?: string }): Promise<ConfluencePage>;
  updatePage(o: { id: string; title: string; storage: string; versionNumber: number }): Promise<ConfluencePage>;
  /** CQL search (`/wiki/rest/api/search`). */
  searchCql(cql: string, limit?: number): Promise<{ results: { content?: { id: string; title: string } }[] }>;
}

export interface ConfluenceClientOptions {
  /** https://api.atlassian.com/ex/confluence/<cloudId> */
  baseUrl: string;
  token: string;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  retries?: number;
}

export const confluenceBaseUrl = (cloudId: string): string =>
  `https://api.atlassian.com/ex/confluence/${encodeURIComponent(cloudId)}`;

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export function createConfluenceClient(opts: ConfluenceClientOptions): ConfluenceClient {
  const f = opts.fetchImpl ?? fetch;
  const sleep = opts.sleep ?? defaultSleep;
  const retries = opts.retries ?? 2;
  const base = opts.baseUrl.replace(/\/+$/, '');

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
        throw new ConfluenceError(
          `Confluence ${method} ${path} network error: ${(e as Error).message}`,
          0,
          method,
          path,
        );
      }
      if ((resp.status === 429 || resp.status >= 500) && attempt < retries) {
        const ra = Number(resp.headers.get('retry-after'));
        await sleep(Number.isFinite(ra) && ra > 0 ? Math.min(ra, 30) * 1000 : 500 * 2 ** attempt);
        attempt++;
        continue;
      }
      if (!resp.ok) {
        let detail = '';
        try {
          const parsed = JSON.parse(await resp.text()) as { message?: string; errors?: { title?: string }[] };
          detail = [parsed.message, ...(parsed.errors ?? []).map((e) => e.title)]
            .filter(Boolean)
            .join('; ')
            .slice(0, 300);
        } catch {
          // ignore non-JSON bodies
        }
        throw new ConfluenceError(
          `Confluence ${method} ${path} failed: ${resp.status}${detail ? ` ${detail}` : ''}`,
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

  const q = encodeURIComponent;
  return {
    async getSpaceByKey(key) {
      const r = await call<{ results?: ConfluenceSpace[] }>('GET', `/wiki/api/v2/spaces?keys=${q(key)}&limit=1`);
      return r?.results?.find((s) => s.key === key) ?? r?.results?.[0] ?? null;
    },
    async findPageByTitle(spaceId, title) {
      const r = await call<{ results?: ConfluencePage[]; _links?: { base?: string } }>(
        'GET',
        `/wiki/api/v2/pages?space-id=${q(spaceId)}&title=${q(title)}&status=current&limit=5`,
      );
      const page = r?.results?.find((p) => p.title === title) ?? null;
      if (page && r?._links?.base) page._links = { ...(page._links ?? {}), base: r._links.base };
      return page;
    },
    getPage: (pageId) => call<ConfluencePage>('GET', `/wiki/api/v2/pages/${q(pageId)}`),
    createPage: (o) =>
      call<ConfluencePage>('POST', `/wiki/api/v2/pages`, {
        spaceId: o.spaceId,
        status: 'current',
        title: o.title,
        ...(o.parentId ? { parentId: o.parentId } : {}),
        body: { representation: 'storage', value: o.storage },
      }),
    updatePage: (o) =>
      call<ConfluencePage>('PUT', `/wiki/api/v2/pages/${q(o.id)}`, {
        id: o.id,
        status: 'current',
        title: o.title,
        body: { representation: 'storage', value: o.storage },
        version: { number: o.versionNumber },
      }),
    searchCql: (cql, limit = 10) =>
      call<{ results: { content?: { id: string; title: string } }[] }>(
        'GET',
        `/wiki/rest/api/search?cql=${q(cql)}&limit=${limit}`,
      ),
  };
}

/** `confluence(cloudId, token)` → ConfluenceClient. Same token rules as Jira (user vs system). */
export type ConfluenceClientFactory = (cloudId: string, token: string) => ConfluenceClient;

/** Browsable URL of a page: `_links.base + _links.webui`, else `<siteUrl>/wiki + webui`, else a relative webui. */
export function pageUrl(page: ConfluencePage, siteUrl?: string): string {
  const webui = page._links?.webui ?? `/pages/viewpage.action?pageId=${encodeURIComponent(page.id)}`;
  if (/^https?:\/\//.test(webui)) return webui;
  const base = page._links?.base ?? (siteUrl ? `${siteUrl.replace(/\/+$/, '')}/wiki` : '');
  return `${base}${webui}`;
}

/** Escapes text for Confluence storage format (XHTML). */
export function xmlEscape(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
