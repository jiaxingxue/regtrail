/**
 * Embedded demo runner (job-protocol.md §6). ONE global embedded runner row (`embedded-demo`, tenant_id '*')
 * serves every tenant's embedded jobs: the in-process JobSource is the queue itself, so leases, heartbeats,
 * signature checks (with its derived key) and restarts behave exactly as for remote runners.
 * Disabled with EMBEDDED_RUNNER=off.
 */
import { DEMO_PARTNERS, type DataConnector, type JobSource, type RulesApi } from '@regtrail/contracts';
import type { GatewayConfig } from './config.js';
import { deriveRunnerKey } from './crypto.js';
import type { Repos } from './db/repos.js';
import type { Logger } from './log.js';
import { EMBEDDED_RUNNER_ID, EMBEDDED_RUNNER_NAME, EMBEDDED_TENANT } from './runs/service.js';

/** Mirrors the agreed @regtrail/runner API (RunnerHandle / startRunner). */
export interface RunnerHandle {
  stop(): Promise<void>;
  readonly running: boolean;
  readonly jobsCompleted: number;
}

export interface StartRunnerOptions {
  source: JobSource;
  connector: DataConnector;
  identity: { runnerId: string; runnerName: string; attestation: 'demo'; version: string };
  runnerKey: string;
  evaluate: RulesApi['evaluate'];
  logger?: Logger;
  pollWaitMs?: number;
  heartbeatMs?: number;
  now?: () => Date;
}

export type StartRunnerFn = (opts: StartRunnerOptions) => RunnerHandle;

export interface EmbeddedRunnerDeps {
  startRunner: StartRunnerFn;
  createConnector: () => DataConnector;
  /** Runner package version (RUNNER_VERSION). */
  version: string;
  pollWaitMs?: number;
}

export interface EmbeddedRunner {
  status(): 'running' | 'stopped';
  stop(): Promise<void>;
}

export function ensureEmbeddedRunnerRow(repos: Repos, at: string, version: string | null = null): void {
  repos.runners.upsertEmbedded({
    runnerId: EMBEDDED_RUNNER_ID,
    tenantId: EMBEDDED_TENANT,
    name: EMBEDDED_RUNNER_NAME,
    attestation: 'demo',
    partners: DEMO_PARTNERS.map((p) => p.id),
    connector: 'demo',
    version,
    keyVersion: 1,
    priority: -1,
    embedded: true,
    status: 'active',
    lastSeenAt: null,
    createdAt: at,
  });
}

export function startEmbeddedRunner(deps: {
  repos: Repos;
  source: JobSource;
  config: GatewayConfig;
  rules: RulesApi;
  now: () => Date;
  log: Logger;
  runner: EmbeddedRunnerDeps;
}): EmbeddedRunner {
  ensureEmbeddedRunnerRow(deps.repos, deps.now().toISOString(), deps.runner.version);
  const row = deps.repos.runners.get(EMBEDDED_RUNNER_ID)!;
  const handle = deps.runner.startRunner({
    source: deps.source,
    connector: deps.runner.createConnector(),
    identity: {
      runnerId: EMBEDDED_RUNNER_ID,
      runnerName: EMBEDDED_RUNNER_NAME,
      attestation: 'demo',
      version: deps.runner.version,
    },
    runnerKey: deriveRunnerKey(deps.config.runnerKey, EMBEDDED_RUNNER_ID, row.keyVersion),
    evaluate: deps.rules.evaluate,
    logger: deps.log,
    pollWaitMs: deps.runner.pollWaitMs ?? 20_000,
    now: deps.now,
  });
  deps.log.info('embedded demo runner started', { runnerId: EMBEDDED_RUNNER_ID, version: deps.runner.version });
  return {
    status: () => (handle.running ? 'running' : 'stopped'),
    stop: () => handle.stop(),
  };
}
