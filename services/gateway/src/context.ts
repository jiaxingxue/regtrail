/**
 * The context object handed to `/api` route modules (WP5). See services/gateway/README.md.
 */
import type { RulesApi } from '@regtrail/contracts';
import type { Agent } from './a2a/agent.js';
import type { FitVerifier } from './auth/fit.js';
import type { GatewayConfig } from './config.js';
import type { ConfluenceClientFactory } from './confluence/client.js';
import type { Db } from './db/index.js';
import type { Repos } from './db/repos.js';
import type { Ids } from './ids.js';
import type { JiraClientFactory } from './jira/client.js';
import type { JobQueue } from './jobs/queue.js';
import type { Logger } from './log.js';
import type { RunnerRegistry } from './runner/registry.js';
import type { RunService } from './runs/service.js';

export interface GatewayContext {
  config: GatewayConfig;
  /** Raw better-sqlite3 handle (prefer `repos`; use `db.transaction` for multi-row writes). */
  db: Db;
  /** tenants, tasks, runners, registrationTokens, runs, jobs, decisions, ledger, jiraItems. */
  repos: Repos;
  /** @regtrail/rules (RulesApi from contracts). */
  rules: RulesApi;
  /** createRun, get/getForTenant, waitForRun, onCompleted, cancelRun. */
  runs: RunService;
  /** JobSource + sweeper (WP5 rarely needs it directly). */
  queue: JobQueue;
  /** createRegistrationToken, revokeRunner, keyFor. */
  runners: RunnerRegistry;
  /** A2A agent (WP5 normally doesn't need it). */
  agent: Agent;
  /** `jira(apiBaseUrl, token)` → JiraClient. Use forge.userToken for user-initiated calls, forge.systemToken for scheduled ones. */
  jira: JiraClientFactory;
  /** `confluence(cloudId, token)` → ConfluenceClient (base https://api.atlassian.com/ex/confluence/<cloudId>). */
  confluence: ConfluenceClientFactory;
  fitVerifier: FitVerifier;
  now: () => Date;
  ids: Ids;
  log: Logger;
  sleep: (ms: number) => Promise<void>;
  /** 'running' | 'stopped' (for /api/status, /healthz). */
  embeddedRunnerStatus: () => 'running' | 'stopped';
  /** Track a background promise so tests / shutdown can await it (errors are logged, never thrown). */
  background: (p: Promise<unknown>) => void;
  /** Resolves when tracked background work (agent tasks + `background`) has settled. */
  whenIdle: () => Promise<void>;
}
