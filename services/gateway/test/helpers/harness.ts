/* eslint-disable @typescript-eslint/no-explicit-any */
/** Test harness: local JWKS + FIT minting, fake fetch (Jira + push), fake runners, gateway factory, HTTP server. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { fileURLToPath } from 'node:url';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type JWTVerifyGetKey } from 'jose';
import type { JobSource, RulesApi, RunnerResult } from '@regtrail/contracts';
import { createGateway, type Gateway, type GatewayDeps } from '../../src/app.js';
import { loadConfig, type GatewayConfig } from '../../src/config.js';
import { deriveRunnerKey, signResult } from '../../src/crypto.js';
import type { EmbeddedRunnerDeps, RunnerHandle, StartRunnerOptions } from '../../src/embedded.js';
import { sequentialIds } from '../../src/ids.js';
import { silentLogger } from '../../src/log.js';
import { createFakeRules } from './fake-rules.js';

export const APP_ID = 'ari:cloud:ecosystem::app/574479d2-293a-4abd-9cfd-382118888bec';
export const MASTER_KEY = 'test-master-key-not-a-real-secret';
export const USER_TOKEN = 'test-user-token-value';
export const SYSTEM_TOKEN = 'test-system-token-value';

const here = path.dirname(fileURLToPath(import.meta.url));
export const FIXTURE_DIR = path.resolve(here, '../../../../test/fixtures/a2a');

export interface Fixture {
  headers: Record<string, string>;
  fitClaims: Record<string, unknown> & { topLevelKeys?: string[] };
  body: Record<string, unknown>;
}

export function loadFixture(kind: 'installed' | 'SendMessage' | 'GetTask'): Fixture {
  const file = fs
    .readdirSync(FIXTURE_DIR)
    .find((f) => f.endsWith(`-${kind === 'installed' ? 'installed' : `a2a-${kind}`}.json`));
  if (!file) throw new Error(`fixture ${kind} not found`);
  return JSON.parse(fs.readFileSync(path.join(FIXTURE_DIR, file), 'utf8')) as Fixture;
}

// ------------------------------------------------------------------ FIT

export interface FitKit {
  jwks: JWTVerifyGetKey;
  mint(
    claims: Record<string, unknown>,
    opts?: { iss?: string; aud?: string; expSecondsFromNow?: number; nowSec?: number },
  ): Promise<string>;
  /** A key that is not in the JWKS. */
  mintWithOtherKey(claims: Record<string, unknown>, nowSec: number): Promise<string>;
}

export async function createFitKit(): Promise<FitKit> {
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const other = await generateKeyPair('RS256');
  const jwk = { ...(await exportJWK(publicKey)), kid: 'test-kid', alg: 'RS256', use: 'sig' };
  const jwks = createLocalJWKSet({ keys: [jwk] });
  const build = (claims: Record<string, unknown>) => {
    const {
      topLevelKeys: _t,
      iss: _i,
      aud: _a,
      exp: _e,
      ...rest
    } = claims as Record<string, unknown> & { topLevelKeys?: unknown };
    return rest;
  };
  return {
    jwks,
    async mint(claims, opts = {}) {
      const nowSec = opts.nowSec ?? Math.floor(Date.now() / 1000);
      return new SignJWT(build(claims))
        .setProtectedHeader({ alg: 'RS256', kid: 'test-kid' })
        .setIssuer(opts.iss ?? 'forge/invocation-token')
        .setAudience(opts.aud ?? APP_ID)
        .setIssuedAt(nowSec)
        .setNotBefore(nowSec - 1)
        .setExpirationTime(nowSec + (opts.expSecondsFromNow ?? 25))
        .setJti(`jti-${Math.random()}`)
        .sign(privateKey);
    },
    async mintWithOtherKey(claims, nowSec) {
      return new SignJWT(build(claims))
        .setProtectedHeader({ alg: 'RS256', kid: 'test-kid' })
        .setIssuer('forge/invocation-token')
        .setAudience(APP_ID)
        .setIssuedAt(nowSec)
        .setExpirationTime(nowSec + 25)
        .sign(other.privateKey);
    },
  };
}

// ------------------------------------------------------------------ fake fetch (Jira + push)

export interface FetchCall {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
}

export interface FakeFetch {
  fetch: typeof fetch;
  calls: FetchCall[];
  /** Queue of statuses for the next push callbacks (default 202). */
  pushResponses: { status: number; headers?: Record<string, string> }[];
  /** Issue data served for GET /rest/api/3/issue/:key. */
  issues: Map<string, { summary: string; description?: unknown; labels: string[] }>;
  /** Transitions served for any issue. */
  transitions: { id: string; name: string; to: { name: string } }[];
  pushes(): FetchCall[];
  comments(): FetchCall[];
}

export function createFakeFetch(): FakeFetch {
  const calls: FetchCall[] = [];
  const ff: FakeFetch = {
    calls,
    pushResponses: [],
    issues: new Map(),
    transitions: [
      { id: '21', name: 'Start', to: { name: 'In Progress' } },
      { id: '31', name: 'Ready for review', to: { name: 'In Review' } },
    ],
    pushes: () => calls.filter((c) => c.url.includes('/callback/push/')),
    comments: () => calls.filter((c) => c.method === 'POST' && /\/comment$/.test(c.url)),
    fetch: (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method ?? 'GET').toUpperCase();
      const headers = Object.fromEntries(
        Object.entries((init?.headers ?? {}) as Record<string, string>).map(([k, v]) => [k.toLowerCase(), v]),
      );
      const body = init?.body ? (JSON.parse(String(init.body)) as unknown) : undefined;
      calls.push({ url, method, headers, body });
      const json = (status: number, b?: unknown, h: Record<string, string> = {}) =>
        new Response(b === undefined ? null : JSON.stringify(b), {
          status,
          headers: { 'content-type': 'application/json', ...h },
        });
      if (url.includes('/callback/push/')) {
        const r = ff.pushResponses.shift() ?? { status: 202 };
        return json(r.status, {}, r.headers);
      }
      const m = /\/rest\/api\/3\/issue\/([^/?]+)(\/[a-z]+)?/.exec(url);
      if (m) {
        const key = decodeURIComponent(m[1]!);
        const sub = m[2];
        if (!sub && method === 'GET') {
          const i = ff.issues.get(key);
          if (!i) return json(404, { errorMessages: ['Issue does not exist'] });
          return json(200, {
            id: '66400',
            key,
            fields: {
              summary: i.summary,
              description: i.description ?? null,
              labels: i.labels,
              status: { name: 'To Do' },
            },
          });
        }
        if (sub === '/comment' && method === 'POST') return json(201, { id: `c${calls.length}` });
        if (sub === '/transitions' && method === 'GET') return json(200, { transitions: ff.transitions });
        if (sub === '/transitions' && method === 'POST') return json(204);
        if (!sub && method === 'PUT') return json(204);
      }
      return json(404, { errorMessages: ['not found in fake'] });
    }) as typeof fetch,
  };
  return ff;
}

// ------------------------------------------------------------------ fake runner (uses the real signing)

export interface FakeRunnerIdentity {
  runnerId: string;
  runnerName: string;
  attestation: RunnerResult['attestation'];
}

export function buildSignedResult(
  rules: RulesApi,
  lease: { job: import('@regtrail/contracts').JobSpec },
  id: FakeRunnerIdentity,
  key: string,
  tamper?: (r: RunnerResult) => void,
) {
  const computation = rules.evaluate(lease.job, { disputes: [], complaints: [], populationQueryHash: 'x' });
  const result: RunnerResult = {
    jobId: lease.job.jobId,
    runnerId: id.runnerId,
    runnerName: id.runnerName,
    attestation: id.attestation,
    runnerVersion: 'test',
    connector: 'demo',
    startedAt: '2026-12-15T17:00:00.000Z',
    completedAt: '2026-12-15T17:00:01.000Z',
    computation,
  };
  tamper?.(result);
  return signResult(result, key);
}

/** One claim+submit cycle against an in-process JobSource. Returns the job id or null if nothing was queued. */
export async function runOnce(
  source: JobSource,
  rules: RulesApi,
  id: FakeRunnerIdentity,
  key: string,
  waitMs = 0,
): Promise<string | null> {
  const lease = await source.claim(id.runnerId, waitMs);
  if (!lease) return null;
  await source.heartbeat(lease.job.jobId, lease.leaseId);
  await source.submit(lease.job.jobId, lease.leaseId, buildSignedResult(rules, lease, id, key));
  return lease.job.jobId;
}

/** Fake startRunner with the agreed @regtrail/runner signature (claim -> evaluate -> sign -> submit loop). */
export function fakeStartRunner(opts: StartRunnerOptions): RunnerHandle {
  let running = true;
  let jobsCompleted = 0;
  const loop = (async () => {
    while (running) {
      try {
        const lease = await opts.source.claim(opts.identity.runnerId, opts.pollWaitMs ?? 50);
        if (!lease || !running) continue;
        const computation = opts.evaluate(lease.job, { disputes: [], complaints: [], populationQueryHash: 'demo' });
        const result: RunnerResult = {
          jobId: lease.job.jobId,
          runnerId: opts.identity.runnerId,
          runnerName: opts.identity.runnerName,
          attestation: opts.identity.attestation,
          runnerVersion: opts.identity.version,
          connector: 'demo',
          startedAt: new Date().toISOString(),
          completedAt: new Date().toISOString(),
          computation,
        };
        await opts.source.submit(lease.job.jobId, lease.leaseId, signResult(result, opts.runnerKey));
        jobsCompleted++;
      } catch {
        await new Promise((r) => setTimeout(r, 20));
      }
    }
  })();
  return {
    async stop() {
      running = false;
      await loop;
    },
    get running() {
      return running;
    },
    get jobsCompleted() {
      return jobsCompleted;
    },
  };
}

export const fakeEmbedded: EmbeddedRunnerDeps = {
  startRunner: fakeStartRunner,
  createConnector: () => ({
    kind: 'demo',
    describe: async () => ({ sourceId: 'demo', mappingHash: '0'.repeat(64) }),
    load: async () => ({ disputes: [], complaints: [] }),
  }),
  version: 'test',
  pollWaitMs: 30,
};

// ------------------------------------------------------------------ gateway factory

export interface TestClock {
  now: () => Date;
  set(iso: string): void;
  advance(ms: number): void;
}

export function createClock(start = '2026-12-15T17:00:00.000Z'): TestClock {
  let t = Date.parse(start);
  return { now: () => new Date(t), set: (iso) => (t = Date.parse(iso)), advance: (ms) => (t += ms) };
}

export function tmpDataDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'regtrail-gw-'));
}

export interface TestGateway {
  gw: Gateway;
  config: GatewayConfig;
  clock: TestClock;
  fetch: FakeFetch;
  rules: RulesApi;
  fit: FitKit;
  sleeps: number[];
  dataDir: string;
}

export async function createTestGateway(
  o: {
    dataDir?: string;
    clock?: TestClock;
    fit?: FitKit;
    fetch?: FakeFetch;
    embedded?: boolean;
    config?: Partial<GatewayConfig>;
    env?: Record<string, string>;
    deps?: Partial<GatewayDeps>;
  } = {},
): Promise<TestGateway> {
  const dataDir = o.dataDir ?? tmpDataDir();
  const clock = o.clock ?? createClock();
  const fit = o.fit ?? (await createFitKit());
  const ff = o.fetch ?? createFakeFetch();
  const rules = createFakeRules();
  const sleeps: number[] = [];
  const config = loadConfig(
    { FORGE_APP_ID: APP_ID, RUNNER_KEY: MASTER_KEY, DATA_DIR: dataDir, NODE_ENV: 'test', ...(o.env ?? {}) },
    o.config ?? {},
  );
  const gw = createGateway(config, {
    rules,
    jwks: fit.jwks,
    fetchImpl: ff.fetch,
    now: clock.now,
    ids: sequentialIds(Math.random().toString(36).slice(2, 5).toUpperCase()),
    sleep: async (ms) => {
      sleeps.push(ms);
    },
    log: silentLogger,
    embedded: o.embedded === false ? null : fakeEmbedded,
    startTimers: false,
    pushBaseDelayMs: 0,
    ...(o.deps ?? {}),
  });
  return { gw, config, clock, fetch: ff, rules, fit, sleeps, dataDir };
}

export const embeddedKey = () => deriveRunnerKey(MASTER_KEY, 'embedded-demo', 1);

// ------------------------------------------------------------------ HTTP

export async function listen(app: Gateway['app']): Promise<{ url: string; close: () => Promise<void> }> {
  const server: Server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

/** Polls `fn` until it returns truthy (real time), for async background work. */
export async function eventually<T>(fn: () => T | Promise<T>, timeoutMs = 5000): Promise<T> {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error('eventually: timed out');
    await new Promise((r) => setTimeout(r, 10));
  }
}

// ------------------------------------------------------------------ request helpers

export const nowSec = (tg: TestGateway) => Math.floor(tg.clock.now().getTime() / 1000);

export async function fitFor(
  tg: TestGateway,
  claims: Record<string, unknown> = loadFixture('SendMessage').fitClaims,
): Promise<string> {
  return tg.fit.mint(claims, { nowSec: nowSec(tg) });
}

export async function post(
  url: string,
  body: unknown,
  headers: Record<string, string> = {},
): Promise<{ status: number; json: any; text: string }> {
  const r = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
  const text = await r.text();
  let json: any;
  try {
    json = text ? JSON.parse(text) : undefined;
  } catch {
    json = undefined;
  }
  return { status: r.status, json, text };
}

/** POST /a2a/json-rpc with a freshly minted FIT (fixture claims) and the Forge token headers. */
export async function rpc(
  tg: TestGateway,
  baseUrl: string,
  body: unknown,
  o: { claims?: Record<string, unknown>; userToken?: string | null } = {},
) {
  const fit = await fitFor(tg, o.claims);
  return post(`${baseUrl}/a2a/json-rpc`, body, {
    authorization: `Bearer ${fit}`,
    'a2a-version': '1.0',
    ...(o.userToken === null ? {} : { 'x-forge-oauth-user': o.userToken ?? USER_TOKEN }),
    'x-forge-oauth-system': SYSTEM_TOKEN,
  });
}

/** Deep-cloned SendMessage fixture body with an optional patch to the invocation data part. */
export function sendMessageBody(patch: (body: any) => void = () => {}): any {
  const body = structuredClone(loadFixture('SendMessage').body);
  patch(body);
  return body;
}
