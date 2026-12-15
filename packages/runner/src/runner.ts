import type {
  AttestationLabel,
  DataConnector,
  JobLease,
  JobSource,
  PopulationSpec,
  RulesApi,
  RunComputation,
  RunnerResult,
} from '@regtrail/contracts';
import { backoffDelay } from './backoff.js';
import { canonicalJson, sha256Hex } from './canonical.js';
import {
  GatewayHttpError,
  LeaseLostError,
  RunnerAuthError,
  SafeRunnerError,
  networkErrorCode,
  safeErrorMessage,
} from './errors.js';
import { signResult } from './signing.js';

export interface RunnerIdentity {
  runnerId: string;
  runnerName: string;
  attestation: AttestationLabel;
  version: string;
}

export type RunnerStopReason = { reason: 'stopped' } | { reason: 'auth-error'; error: RunnerAuthError };

export interface RunnerHandle {
  stop(): Promise<void>;
  readonly running: boolean;
  readonly jobsCompleted: number;
  /** Resolves when the poll loop has exited (after `stop()` or on a 401). Never rejects. */
  readonly done: Promise<RunnerStopReason>;
}

export interface RunnerLogger {
  info(msg: string, f?: Record<string, unknown>): void;
  warn(msg: string, f?: Record<string, unknown>): void;
  error(msg: string, f?: Record<string, unknown>): void;
}

export interface StartRunnerOptions {
  source: JobSource;
  connector: DataConnector;
  identity: RunnerIdentity;
  runnerKey: string;
  evaluate: RulesApi['evaluate'];
  logger?: RunnerLogger;
  /** Long-poll wait passed to `source.claim` (default 20000). */
  pollWaitMs?: number;
  /** Heartbeat interval while a job runs (default 20000 = leaseMs / 3). */
  heartbeatMs?: number;
  now?: () => Date;
  random?: () => number;
  /** Injectable sleep for tests (must resolve early when `signal` aborts). */
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  /** Minimum time between two empty polls, so a gateway that answers 204 immediately is not hammered (default 1000). */
  idleDelayMs?: number;
  /** Retries for posting a result after network/5xx errors (default 5). */
  submitRetries?: number;
}

/** populationQueryHash = sha256(canonicalJson({connector, sourceId, mappingHash, population})) — never row data. */
export function populationQueryHash(o: {
  connector: string;
  sourceId: string;
  mappingHash: string;
  population: PopulationSpec;
}): string {
  return sha256Hex(
    canonicalJson({
      connector: o.connector,
      sourceId: o.sourceId,
      mappingHash: o.mappingHash,
      population: o.population,
    }),
  );
}

const noopLogger: RunnerLogger = { info() {}, warn() {}, error() {} };

function defaultSleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted || ms <= 0) return resolve();
    const t = setTimeout(done, ms);
    function done() {
      clearTimeout(t);
      signal.removeEventListener('abort', done);
      resolve();
    }
    signal.addEventListener('abort', done, { once: true });
  });
}

function summaryCounts(c: RunComputation): Record<string, number> {
  let pass = 0;
  let fail = 0;
  let na = 0;
  let needsData = 0;
  for (const r of c.rules) {
    pass += r.pass;
    fail += r.fail;
    na += r.na;
    needsData += r.needsData;
  }
  return { rules: c.rules.length, pass, fail, na, needsData };
}

/**
 * Poll loop: claim -> heartbeat (every heartbeatMs) -> connector.load(job.population) -> evaluate -> sign -> submit
 * (or fail). Exponential backoff with full jitter on network errors and 5xx; reset after any successful poll.
 * Stops on 401 (RunnerAuthError). Logs IDs and counts only — never rows, keys or tokens.
 */
export function startRunner(opts: StartRunnerOptions): RunnerHandle {
  const {
    source,
    connector,
    identity,
    runnerKey,
    evaluate,
    logger = noopLogger,
    pollWaitMs = 20000,
    heartbeatMs = 20000,
    now = () => new Date(),
    random = Math.random,
    sleep = defaultSleep,
    idleDelayMs = 1000,
    submitRetries = 5,
  } = opts;

  const abort = new AbortController();
  let running = true;
  let jobsCompleted = 0;
  let stopReason: RunnerStopReason = { reason: 'stopped' };

  // Resolves when stop() is called, so an in-flight long-poll can be abandoned.
  let signalStop: () => void = () => {};
  const stopped = new Promise<'stop'>((resolve) => {
    signalStop = () => resolve('stop');
  });

  async function processJob(lease: JobLease): Promise<void> {
    const { job, leaseId } = lease;
    const ids = { jobId: job.jobId, runId: job.runId, attempt: job.attempt };
    logger.info('job claimed', { ...ids, kind: job.kind, partners: job.population.partners.length });
    const startedAt = now().toISOString();
    let leaseLost = false;
    let authError: RunnerAuthError | undefined;
    let heartbeatInFlight = false;

    const timer = setInterval(() => {
      if (heartbeatInFlight || leaseLost) return;
      heartbeatInFlight = true;
      source
        .heartbeat(job.jobId, leaseId)
        .then(() => logger.info('heartbeat', { jobId: job.jobId }))
        .catch((err: unknown) => {
          if (err instanceof LeaseLostError) {
            leaseLost = true;
            logger.warn('lease lost; abandoning job', { jobId: job.jobId });
          } else if (err instanceof RunnerAuthError) {
            authError = err;
            leaseLost = true;
          } else {
            logger.warn('heartbeat failed', { jobId: job.jobId, error: networkErrorCode(err) });
          }
        })
        .finally(() => {
          heartbeatInFlight = false;
        });
    }, heartbeatMs);

    const runJob = async (): Promise<void> => {
      let computation: RunComputation;
      try {
        const desc = await connector.describe();
        const pqh = populationQueryHash({
          connector: connector.kind,
          sourceId: desc.sourceId,
          mappingHash: desc.mappingHash,
          population: job.population,
        });
        const data = await connector.load(job.population);
        logger.info('population loaded', {
          jobId: job.jobId,
          disputes: data.disputes.length,
          complaints: data.complaints.length,
        });
        if (leaseLost) return;
        try {
          computation = evaluate(
            job,
            { disputes: data.disputes, complaints: data.complaints, populationQueryHash: pqh },
            { now: now().toISOString() },
          );
        } catch (err) {
          throw new SafeRunnerError('EVALUATE_ERROR', safeErrorMessage(err, 'Rule evaluation failed'));
        }
      } catch (err) {
        if (err instanceof RunnerAuthError) throw err;
        const code = err instanceof SafeRunnerError ? err.code : 'CONNECTOR_ERROR';
        const message = safeErrorMessage(err, 'Connector failed to load the population');
        logger.error('job failed', { jobId: job.jobId, code, message });
        if (!leaseLost) {
          await source.fail(job.jobId, leaseId, code, message).catch((e: unknown) => {
            if (e instanceof RunnerAuthError) throw e;
            logger.warn('could not report failure', { jobId: job.jobId, error: networkErrorCode(e) });
          });
        }
        return;
      }

      if (leaseLost) return;
      const result: RunnerResult = {
        jobId: job.jobId,
        runnerId: identity.runnerId,
        runnerName: identity.runnerName,
        attestation: identity.attestation,
        runnerVersion: identity.version,
        connector: connector.kind,
        startedAt,
        completedAt: now().toISOString(),
        computation,
      };
      const signed = signResult(result, runnerKey);

      for (let attempt = 0; ; attempt++) {
        try {
          const ack = await source.submit(job.jobId, leaseId, signed);
          jobsCompleted++;
          logger.info('result accepted', {
            jobId: job.jobId,
            runId: ack.runId,
            rowCount: computation.rowCount,
            resultHash: computation.resultHash,
            ...summaryCounts(computation),
          });
          return;
        } catch (err) {
          if (err instanceof RunnerAuthError) throw err;
          if (err instanceof LeaseLostError) {
            logger.warn('lease lost before the result was accepted', { jobId: job.jobId });
            return;
          }
          const retryable = !(err instanceof GatewayHttpError) || err.retryable;
          if (!retryable || attempt >= submitRetries || abort.signal.aborted) {
            logger.error('result rejected', { jobId: job.jobId, error: networkErrorCode(err) });
            if (err instanceof GatewayHttpError && !err.retryable) {
              await source
                .fail(job.jobId, leaseId, 'RESULT_REJECTED', `Gateway rejected the result (HTTP ${err.status})`)
                .catch(() => undefined);
            }
            return;
          }
          const delay = backoffDelay(attempt, random);
          logger.warn('result post failed; retrying', {
            jobId: job.jobId,
            error: networkErrorCode(err),
            delayMs: delay,
          });
          await sleep(delay, abort.signal);
        }
      }
    };
    try {
      await runJob();
    } finally {
      clearInterval(timer);
    }
    if (authError) throw authError;
  }

  async function loop(): Promise<void> {
    let attempt = 0;
    while (running) {
      try {
        const t0 = now().getTime();
        const claimed = await Promise.race([source.claim(identity.runnerId, pollWaitMs), stopped]);
        if (claimed === 'stop') break;
        attempt = 0;
        if (claimed === null) {
          const elapsed = now().getTime() - t0;
          if (elapsed < idleDelayMs) await sleep(idleDelayMs - Math.max(0, elapsed), abort.signal);
          continue;
        }
        if (!running) {
          // Stopped while the poll was answering; the lease expires and the job is re-offered.
          logger.warn('stopping; leaving claimed job to lease expiry', { jobId: claimed.job.jobId });
          break;
        }
        await processJob(claimed);
      } catch (err) {
        if (err instanceof RunnerAuthError) {
          logger.error('gateway rejected this runner (401): re-register this runner', {
            runnerId: identity.runnerId,
          });
          stopReason = { reason: 'auth-error', error: err };
          break;
        }
        const delay = backoffDelay(attempt, random);
        attempt++;
        logger.warn('poll failed; backing off', { error: networkErrorCode(err), attempt, delayMs: delay });
        await sleep(delay, abort.signal);
      }
    }
    running = false;
  }

  const done: Promise<RunnerStopReason> = loop().then(
    () => stopReason,
    (err: unknown) => {
      running = false;
      logger.error('runner loop crashed', { error: safeErrorMessage(err, 'unexpected error') });
      return stopReason;
    },
  );

  logger.info('runner started', { runnerId: identity.runnerId, attestation: identity.attestation });

  return {
    async stop() {
      running = false;
      abort.abort();
      signalStop();
      await done;
    },
    get running() {
      return running;
    },
    get jobsCompleted() {
      return jobsCompleted;
    },
    done,
  };
}
