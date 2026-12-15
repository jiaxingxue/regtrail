/**
 * /runner/* HTTP routes (contracts/job-protocol.md §2–§3). Request bodies are read raw so the HMAC covers the
 * exact bytes. Result bodies are never logged beyond counts.
 */
import express, { type Request, type Response, type Router } from 'express';
import type { SignedRunnerResult } from '@regtrail/contracts';
import type { GatewayConfig } from '../config.js';
import { verifyRequestSignature } from '../crypto.js';
import type { Repos, RunnerRow } from '../db/repos.js';
import { JobError, type JobQueue } from '../jobs/queue.js';
import { errFields, type Logger } from '../log.js';
import { RegistryError, type RunnerRegistry } from './registry.js';

export const RUNNER_HEADERS = {
  runner: 'x-regtrail-runner',
  timestamp: 'x-regtrail-timestamp',
  signature: 'x-regtrail-signature',
} as const;

interface Deps {
  repos: Repos;
  queue: JobQueue;
  registry: RunnerRegistry;
  config: GatewayConfig;
  now: () => Date;
  log: Logger;
}

const err = (res: Response, status: number, code: string, message: string) =>
  res.status(status).json({ error: { code, message } });

function rawBody(req: Request): string {
  return typeof req.body === 'string' ? req.body : '';
}

function parseJson(req: Request): Record<string, unknown> | null {
  const raw = rawBody(req);
  if (!raw) return {};
  try {
    const v = JSON.parse(raw) as unknown;
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function h(req: Request, name: string): string {
  const v = req.headers[name];
  return (Array.isArray(v) ? v[0] : v) ?? '';
}

export function createRunnerRouter(deps: Deps): Router {
  const { repos, queue, registry, log } = deps;
  const router = express.Router();
  router.use(express.text({ type: () => true, limit: '5mb' }));

  /** HMAC request auth; 401 for unknown/revoked runner, bad signature or skew > 300 s. */
  function authenticate(req: Request, res: Response): RunnerRow | null {
    const runnerId = h(req, RUNNER_HEADERS.runner);
    const ts = Number(h(req, RUNNER_HEADERS.timestamp));
    const signature = h(req, RUNNER_HEADERS.signature);
    const runner = runnerId ? repos.runners.get(runnerId) : undefined;
    const ok =
      !!runner &&
      runner.status === 'active' &&
      verifyRequestSignature({
        method: req.method,
        pathWithQuery: req.originalUrl,
        timestamp: ts,
        body: rawBody(req),
        runnerKey: registry.keyFor(runner),
        signature,
        nowSeconds: Math.floor(deps.now().getTime() / 1000),
        maxSkewSeconds: 300,
      });
    if (!ok) {
      log.warn('runner auth failed', { path: req.path, runnerId: runnerId || null, known: !!runner });
      err(res, 401, 'UNAUTHENTICATED', 'runner authentication failed; re-register this runner');
      return null;
    }
    return runner!;
  }

  function sendJobError(res: Response, e: unknown, ctx: Record<string, unknown>) {
    if (e instanceof JobError) {
      log.warn('runner request rejected', { ...ctx, status: e.status, code: e.code });
      return err(res, e.status, e.code, e.message);
    }
    log.error('runner route error', { ...ctx, ...errFields(e) });
    return err(res, 500, 'INTERNAL', 'internal error');
  }

  router.post('/register', (req, res) => {
    const body = parseJson(req);
    if (!body) return err(res, 400, 'BAD_REQUEST', 'invalid JSON');
    try {
      const out = registry.register({
        registrationToken: String(body.registrationToken ?? ''),
        name: typeof body.name === 'string' ? body.name : '',
        version: typeof body.version === 'string' ? body.version : '',
        attestation: body.attestation as never,
        connector: typeof body.connector === 'string' ? body.connector : '',
      });
      return res.status(200).json(out);
    } catch (e) {
      if (e instanceof RegistryError) return err(res, e.status, e.code, e.message);
      log.error('register failed', errFields(e));
      return err(res, 500, 'INTERNAL', 'internal error');
    }
  });

  router.get('/poll', async (req, res) => {
    const runner = authenticate(req, res);
    if (!runner) return;
    const waitS = Math.min(Math.max(Number(req.query.wait ?? 20) || 0, 0), deps.config.maxPollWaitSeconds);
    try {
      const lease = await queue.claim(runner.runnerId, waitS * 1000);
      if (!lease) return res.status(204).end();
      if (res.writableEnded || req.socket.destroyed) {
        // Client went away: the lease simply expires and the job is re-offered.
        log.warn('poller disconnected after claim', { jobId: lease.job.jobId, runnerId: runner.runnerId });
        return;
      }
      return res.status(200).json(lease);
    } catch (e) {
      return sendJobError(res, e, { route: 'poll', runnerId: runner.runnerId });
    }
  });

  router.post('/jobs/:jobId/heartbeat', async (req, res) => {
    const runner = authenticate(req, res);
    if (!runner) return;
    const body = parseJson(req);
    if (!body) return err(res, 400, 'BAD_REQUEST', 'invalid JSON');
    try {
      return res.json(await queue.heartbeatAs(runner.runnerId, req.params.jobId, String(body.leaseId ?? '')));
    } catch (e) {
      return sendJobError(res, e, { route: 'heartbeat', jobId: req.params.jobId });
    }
  });

  router.post('/jobs/:jobId/result', async (req, res) => {
    const runner = authenticate(req, res);
    if (!runner) return;
    const body = parseJson(req);
    if (!body) return err(res, 400, 'BAD_REQUEST', 'invalid JSON');
    const signed: SignedRunnerResult = {
      result: body.result as SignedRunnerResult['result'],
      signature: String(body.signature ?? ''),
    };
    try {
      return res.json(await queue.submitAs(runner.runnerId, req.params.jobId, String(body.leaseId ?? ''), signed));
    } catch (e) {
      return sendJobError(res, e, { route: 'result', jobId: req.params.jobId });
    }
  });

  router.post('/jobs/:jobId/fail', async (req, res) => {
    const runner = authenticate(req, res);
    if (!runner) return;
    const body = parseJson(req);
    if (!body) return err(res, 400, 'BAD_REQUEST', 'invalid JSON');
    try {
      await queue.failAs(
        runner.runnerId,
        req.params.jobId,
        String(body.leaseId ?? ''),
        String(body.code ?? 'RUNNER_ERROR'),
        String(body.message ?? ''),
      );
      return res.json({ ok: true });
    } catch (e) {
      return sendJobError(res, e, { route: 'fail', jobId: req.params.jobId });
    }
  });

  return router;
}
