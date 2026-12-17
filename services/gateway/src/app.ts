/**
 * createGateway(config, deps) → { app, db, queue, close() } — the RegTrail hosted gateway (contracts/api.md).
 */
import express, { type NextFunction, type Request, type Response } from 'express';
import crypto from 'node:crypto';
import type { JWTVerifyGetKey } from 'jose';
import type { RulesApi } from '@regtrail/contracts';
import { createAgent, ensureTenant, type Agent } from './a2a/agent.js';
import { createA2ARouter } from './a2a/handler.js';
import { mountApi } from './api/index.js';
import { createFitVerifier, forgeOf, requireFit, type FitVerifier } from './auth/fit.js';
import type { GatewayConfig } from './config.js';
import type { GatewayContext } from './context.js';
import { openDb, type Db } from './db/index.js';
import { createRepos, type Repos } from './db/repos.js';
import {
  ensureEmbeddedRunnerRow,
  startEmbeddedRunner,
  type EmbeddedRunner,
  type EmbeddedRunnerDeps,
} from './embedded.js';
import { defaultIds, type Ids } from './ids.js';
import { confluenceBaseUrl, createConfluenceClient, type ConfluenceClientFactory } from './confluence/client.js';
import { createJiraClient, type JiraClientFactory } from './jira/client.js';
import type { JobQueue } from './jobs/queue.js';
import { createLifecycleRouter } from './lifecycle.js';
import { createLogger, errFields, type Logger } from './log.js';
import { createRunnerRegistry, type RunnerRegistry } from './runner/registry.js';
import { createRunnerRouter } from './runner/routes.js';
import { createRunService, type RunService } from './runs/service.js';

export const GATEWAY_VERSION = '1.3.0';

export interface GatewayDeps {
  /** @regtrail/rules implementation (tests inject a fake). */
  rules: RulesApi;
  /** Local JWKS / key resolver for FIT verification (tests). Production uses the Forge JWKS URL. */
  jwks?: JWTVerifyGetKey;
  /** Full override of FIT verification (tests only; there is no skip flag). */
  fitVerifier?: FitVerifier;
  /** fetch for Jira REST + push callbacks. */
  fetchImpl?: typeof fetch;
  now?: () => Date;
  ids?: Ids;
  sleep?: (ms: number) => Promise<void>;
  log?: Logger;
  /** Embedded demo runner wiring; null/undefined = no embedded runner. Also off when config.embeddedRunner is false. */
  embedded?: EmbeddedRunnerDeps | null;
  /** Start the 5 s sweeper interval (default true). Tests call gateway.sweep() instead. */
  startTimers?: boolean;
  /** Base delay for push retries (default 1000 ms). */
  pushBaseDelayMs?: number;
}

export interface Gateway {
  app: express.Express;
  db: Db;
  repos: Repos;
  queue: JobQueue;
  runs: RunService;
  agent: Agent;
  registry: RunnerRegistry;
  ctx: GatewayContext;
  /** Run the lease/timeout sweeper once (also runs every 5 s and at startup). */
  sweep(): string[];
  whenIdle(): Promise<void>;
  close(): Promise<void>;
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export function createGateway(config: GatewayConfig, deps: GatewayDeps): Gateway {
  const log = deps.log ?? createLogger();
  const now = deps.now ?? (() => new Date());
  const ids = deps.ids ?? defaultIds;
  const sleep = deps.sleep ?? defaultSleep;
  const fetchImpl = deps.fetchImpl ?? fetch;
  const rules = deps.rules;

  if (config.runnerKeyEphemeral)
    log.warn('RUNNER_KEY not set: using an ephemeral master key; runners must re-register after restart');
  if (!config.forgeAppId) log.warn('FORGE_APP_ID not set: every Forge request will be rejected');

  const db = openDb(config.dataDir);
  const repos = createRepos(db);
  ensureEmbeddedRunnerRow(repos, now().toISOString());
  const runs = createRunService({ db, repos, rules, config, now, ids, log });
  const queue = runs.queue;
  const registry = createRunnerRegistry({ repos, config, now, ids, log });
  const jira: JiraClientFactory = (apiBaseUrl, token) => createJiraClient({ apiBaseUrl, token, fetchImpl, sleep });
  const confluence: ConfluenceClientFactory = (cloudId, token) =>
    createConfluenceClient({ baseUrl: confluenceBaseUrl(cloudId), token, fetchImpl, sleep });
  const agent = createAgent({
    repos,
    rules,
    runs,
    jira,
    fetchImpl,
    sleep,
    now,
    ids,
    log,
    config,
    ...(deps.pushBaseDelayMs !== undefined ? { pushBaseDelayMs: deps.pushBaseDelayMs } : {}),
  });
  const fitVerifier =
    deps.fitVerifier ?? createFitVerifier({ appId: config.forgeAppId, ...(deps.jwks ? { jwks: deps.jwks, now } : {}) });

  const background = new Set<Promise<unknown>>();
  let embedded: EmbeddedRunner | null = null;

  const ctx: GatewayContext = {
    config,
    db,
    repos,
    rules,
    runs,
    queue,
    runners: registry,
    agent,
    jira,
    confluence,
    fitVerifier,
    now,
    ids,
    log,
    sleep,
    embeddedRunnerStatus: () => embedded?.status() ?? 'stopped',
    background(p) {
      const w = p.catch((e) => log.error('background task failed', errFields(e)));
      background.add(w);
      void w.finally(() => background.delete(w));
    },
    async whenIdle() {
      for (;;) {
        await agent.whenIdle();
        if (!background.size) break;
        await Promise.allSettled([...background]);
      }
    },
  };

  // ------------------------------------------------------------------ HTTP
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', true);

  app.get('/healthz', (_req, res) => {
    let dbOk = 'ok';
    try {
      db.prepare('SELECT 1').get();
    } catch {
      dbOk = 'error';
    }
    res.json({
      ok: dbOk === 'ok',
      version: GATEWAY_VERSION,
      time: now().toISOString(),
      db: dbOk,
      embeddedRunner: ctx.embeddedRunnerStatus(),
    });
  });

  const fit = requireFit(fitVerifier, log);
  app.use('/a2a', fit, createA2ARouter({ agent, log }));
  app.use('/atlassian', fit, createLifecycleRouter({ repos, now, log }));
  app.use('/runner', createRunnerRouter({ repos, queue, registry, config, now, log }));

  const api = express.Router();
  api.use(fit);
  api.use(express.json({ limit: '1mb' }));
  api.use((_req, res, next) => {
    ensureTenant(repos, forgeOf(res), now().toISOString());
    next();
  });
  mountApi(api, ctx);
  app.use('/api', api);

  if (config.debugKey && config.nodeEnv !== 'production') {
    const debug = express.Router();
    debug.use((req, res, next) => {
      const given = String(req.headers['x-debug-key'] ?? '');
      const a = crypto.createHash('sha256').update(given).digest();
      const b = crypto.createHash('sha256').update(config.debugKey).digest();
      if (!given || !crypto.timingSafeEqual(a, b))
        return void res.status(401).json({ error: { code: 'UNAUTHENTICATED', message: 'debug key required' } });
      next();
    });
    debug.get('/tasks/:id', (req, res) => {
      const t = repos.tasks.get(req.params.id);
      if (!t) return void res.status(404).end();
      res.json({ ...t, input: { route: t.input.route, labels: t.input.labels } });
    });
    debug.get('/runs/:id', (req, res) => {
      const r = repos.runs.get(req.params.id);
      if (!r) return void res.status(404).end();
      res.json({
        run: r,
        jobs: repos.jobs
          .listByRun(r.runId)
          .map((j) => ({ ...j, result: j.result ? { signature: '<omitted>' } : null })),
      });
    });
    debug.get('/ledger/:tenantId/verify', (req, res) => res.json(repos.ledger.verifyChain(req.params.tenantId)));
    debug.post('/sweep', (_req, res) => res.json({ affectedRuns: queue.sweep() }));
    app.use('/debug', debug);
    log.warn('/debug routes mounted (DEBUG_KEY set, NODE_ENV != production)');
  }

  app.use((req, res) => {
    res.status(404).json({ error: { code: 'NOT_FOUND', message: `no route for ${req.method} ${req.path}` } });
  });
  app.use((e: unknown, req: Request, res: Response, _next: NextFunction) => {
    const status = (e as { status?: number }).status ?? (e as { statusCode?: number }).statusCode ?? 500;
    if (status >= 500) log.error('request failed', { path: req.path, ...errFields(e) });
    if (res.headersSent) return;
    res.status(status).json({
      error: {
        code: status === 413 || status === 400 ? 'BAD_REQUEST' : 'INTERNAL',
        message: status < 500 ? 'bad request' : 'internal error',
      },
    });
  });

  // ------------------------------------------------------------------ startup
  const safeSweep = () => {
    try {
      return queue.sweep();
    } catch (e) {
      log.error('sweep failed', errFields(e));
      return [];
    }
  };
  safeSweep();
  runs.settleAll();
  agent.resume();
  const timer = deps.startTimers === false ? null : setInterval(safeSweep, config.sweepIntervalMs);
  timer?.unref();

  if (config.embeddedRunner && deps.embedded) {
    try {
      embedded = startEmbeddedRunner({ repos, source: queue, config, rules, now, log, runner: deps.embedded });
    } catch (e) {
      log.error('embedded runner failed to start', errFields(e));
    }
  }

  let closed = false;
  return {
    app,
    db,
    repos,
    queue,
    runs,
    agent,
    registry,
    ctx,
    sweep: safeSweep,
    whenIdle: ctx.whenIdle,
    async close() {
      if (closed) return;
      closed = true;
      if (timer) clearInterval(timer);
      agent.close();
      runs.close();
      if (embedded) {
        try {
          await embedded.stop();
        } catch (e) {
          log.warn('embedded runner stop failed', errFields(e));
        }
      }
      await ctx.whenIdle();
      db.close();
    },
  };
}
