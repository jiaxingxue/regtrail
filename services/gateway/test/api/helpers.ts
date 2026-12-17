/* eslint-disable @typescript-eslint/no-explicit-any */
/** /api test helpers: a gateway with the REAL rules + embedded demo runner and a fake Jira/Confluence. */
import { LABELS } from '@regtrail/contracts';
import { rules } from '@regtrail/rules';
import { DEMO_SCENARIO } from '@regtrail/runner/demo';
import { embeddedRunnerDeps } from '../../src/server.js';
import {
  createClock,
  createTestGateway,
  listen,
  loadFixture,
  SYSTEM_TOKEN,
  USER_TOKEN,
  type TestClock,
  type TestGateway,
} from '../helpers/harness.js';
import { createFakeAtlassian, type FakeAtlassian } from '../fixtures/fake-atlassian.js';

export const CLOUD_ID = '07f725d6-ea5e-41d0-9453-7a7f6fe8be05';
export const PRINCIPAL = '712020:4d22fe40-4735-44a4-9685-510982158fdc';
/** FIT claims of an /api call from the Forge app (UI resolver / action). */
export const apiClaims = (): Record<string, unknown> => {
  const c = structuredClone(loadFixture('SendMessage').fitClaims) as any;
  c.app.module = { type: 'xen:macro', key: 'regtrail-hub' };
  c.context.moduleKey = 'regtrail-hub';
  return c;
};
/** FIT claims of a scheduled trigger (no principal). */
export const triggerClaims = (key = 'monitor-trigger'): Record<string, unknown> => {
  const c = structuredClone(loadFixture('installed').fitClaims) as any;
  c.app.module = { type: 'scheduledTrigger', key };
  c.context.moduleKey = key;
  return c;
};

export interface ApiEnv {
  tg: TestGateway;
  fa: FakeAtlassian;
  url: string;
  clock: TestClock;
  call(
    method: string,
    path: string,
    body?: unknown,
    o?: { user?: boolean; system?: boolean; claims?: Record<string, unknown> },
  ): Promise<{ status: number; json: any }>;
  close(): Promise<void>;
}

export async function createApiEnv(
  o: { real?: boolean; clock?: TestClock; dataDir?: string; fa?: FakeAtlassian; embedded?: boolean } = {},
): Promise<ApiEnv> {
  const fa = o.fa ?? createFakeAtlassian();
  const clock = o.clock ?? createClock('2026-12-15T15:00:00.000Z');
  const tg = await createTestGateway({
    clock,
    ...(o.dataDir ? { dataDir: o.dataDir } : {}),
    ...(o.embedded === false ? { embedded: false } : {}),
    deps: {
      fetchImpl: fa.fetch,
      ...(o.real === false
        ? {}
        : { rules, ...(o.embedded === false ? {} : { embedded: { ...embeddedRunnerDeps, pollWaitMs: 100 } }) }),
    },
  });
  const http = await listen(tg.gw.app);
  const env: ApiEnv = {
    tg,
    fa,
    url: http.url,
    clock,
    async call(method, path, body, co = {}) {
      const fit = await tg.fit.mint(co.claims ?? apiClaims(), { nowSec: Math.floor(clock.now().getTime() / 1000) });
      const r = await fetch(`${http.url}/api${path}`, {
        method,
        headers: {
          authorization: `Bearer ${fit}`,
          'content-type': 'application/json',
          ...(co.user === false ? {} : { 'x-forge-oauth-user': USER_TOKEN }),
          ...(co.system ? { 'x-forge-oauth-system': SYSTEM_TOKEN } : {}),
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
      const text = await r.text();
      return { status: r.status, json: text ? JSON.parse(text) : undefined };
    },
    async close() {
      await http.close();
      await tg.gw.close();
    },
  };
  return env;
}

/** Seed the DEMO_SCENARIO items into the fake Jira (RT-1..RT-6) with the ISS-7 ↔ MRA-3 link. Returns ref → key. */
export function seedDemoJira(fa: FakeAtlassian): Record<string, string> {
  const keys: Record<string, string> = {};
  let n = 0;
  for (const item of DEMO_SCENARIO.items) {
    const key = `RT-${++n}`;
    keys[item.ref] = key;
    fa.addIssue({
      key,
      summary: item.summary,
      description: item.description,
      labels: [...item.labels],
      duedate: item.dueDate,
      ...(item.ref === 'ISS-7' ? { assignee: { accountId: '712020:owner-0002', displayName: 'Sam Compliance' } } : {}),
    });
  }
  fa.link(keys['ISS-7']!, keys['MRA-3']!);
  return keys;
}

/** Run a scope through the gateway (POST /api/run) and wait for completion. */
export async function runAndWait(env: ApiEnv, body: Record<string, unknown>): Promise<any> {
  const r = await env.call('POST', '/run', body);
  if (r.status !== 202) throw new Error(`run not queued: ${r.status} ${JSON.stringify(r.json)}`);
  const done = await env.tg.gw.runs.waitForRun(r.json.runId, 60_000);
  return done;
}

/** Drop timestamps and replace run ids (random per gateway) with stable placeholders. */
export function normalizePack(pack: any): any {
  const p = structuredClone(pack);
  delete p.generatedAt;
  const ids = new Map<string, string>();
  const rid = (id: string) => {
    if (!ids.has(id)) ids.set(id, `<run-${ids.size + 1}>`);
    return ids.get(id)!;
  };
  for (const r of p.priorRuns ?? []) {
    r.runId = rid(r.runId);
    r.createdAt = '<ts>';
  }
  if (p.latestLookback) p.latestLookback.runId = rid(p.latestLookback.runId);
  if (p.escalation?.answer)
    p.escalation.answer = String(p.escalation.answer).replace(/\bR-[0-9A-Z]{8,}\b/g, (m: string) => rid(m));
  if (p.freshness?.lastRunAt) p.freshness.lastRunAt = '<ts>';
  for (const d of p.decisions ?? []) {
    d.id = '<id>';
    d.createdAt = '<ts>';
    d.ledgerHash = '<hash>';
  }
  return p;
}

export { LABELS };
