/**
 * Repository modules over the SQLite schema (contracts/sql-schema.sql). Synchronous (better-sqlite3).
 * Never store tokens, runner keys or consumer data: JSON columns hold wire types only.
 */
import type {
  AttestationLabel,
  CalendarConfig,
  Decision,
  ErrorCode,
  JobSpec,
  LedgerEntry,
  PartnerId,
  RuleId,
  RunComputation,
  RunKind,
  RunRecord,
  RunStatus,
  RunTrigger,
  SignedRunnerResult,
  TestScope,
} from '@regtrail/contracts';
import type { Task, TaskState } from '@regtrail/contracts';
import type { Db } from './index.js';
import { canonicalJson, sha256Hex } from '../crypto.js';

const j = (v: unknown): string => JSON.stringify(v);
const pj = <T>(s: string | null | undefined): T | undefined => (s == null ? undefined : (JSON.parse(s) as T));

// ------------------------------------------------------------------------------------------------ tenants

export interface ProcedurePageRef {
  pageId: string;
  title: string;
  url: string;
}

export interface TenantSettings {
  spaceKey: string;
  /** Confluence space for procedure pages and workpapers (api.md §2 settings). */
  confluenceSpaceKey: string;
  /** Confluence procedure page per rule (set by POST /api/demo/load or the Admin page). */
  procedurePages?: Partial<Record<RuleId, ProcedurePageRef>>;
  /** https://<site>.atlassian.net — learned from A2A browsing URLs / Confluence links; used for browse links. */
  siteUrl?: string;
  timeZone: string;
  thresholds: Partial<Record<RuleId, number>>;
  radarWithinBusinessDays: number;
  demoRunnerEnabled: boolean;
  procedureUrl?: string;
  calendar?: CalendarConfig;
}

export const DEFAULT_SETTINGS: TenantSettings = {
  spaceKey: 'RT',
  confluenceSpaceKey: 'RT',
  timeZone: 'America/New_York',
  thresholds: {},
  radarWithinBusinessDays: 2,
  demoRunnerEnabled: true,
};

export interface TenantRow {
  tenantId: string;
  installationId: string;
  apiBaseUrl: string;
  installerAccount: string | null;
  environmentId: string | null;
  appVersion: string | null;
  status: 'installed' | 'uninstalled';
  settings: TenantSettings;
  installedAt: string;
  updatedAt: string;
}

interface TenantDbRow {
  tenant_id: string;
  installation_id: string;
  api_base_url: string;
  installer_account: string | null;
  environment_id: string | null;
  app_version: string | null;
  status: 'installed' | 'uninstalled';
  settings_json: string;
  installed_at: string;
  updated_at: string;
}

const toTenant = (r: TenantDbRow): TenantRow => ({
  tenantId: r.tenant_id,
  installationId: r.installation_id,
  apiBaseUrl: r.api_base_url,
  installerAccount: r.installer_account,
  environmentId: r.environment_id,
  appVersion: r.app_version,
  status: r.status,
  settings: { ...DEFAULT_SETTINGS, ...(pj<Partial<TenantSettings>>(r.settings_json) ?? {}) },
  installedAt: r.installed_at,
  updatedAt: r.updated_at,
});

export function tenantsRepo(db: Db) {
  const get = db.prepare<[string], TenantDbRow>(`SELECT * FROM tenants WHERE tenant_id = ?`);
  return {
    get(tenantId: string): TenantRow | undefined {
      const r = get.get(tenantId);
      return r ? toTenant(r) : undefined;
    },
    list(): TenantRow[] {
      return (db.prepare(`SELECT * FROM tenants ORDER BY installed_at`).all() as TenantDbRow[]).map(toTenant);
    },
    /** Install/upgrade: insert or update identity fields, keep settings; status back to installed. */
    upsertInstall(t: {
      tenantId: string;
      installationId: string;
      apiBaseUrl: string;
      installerAccount?: string | null;
      environmentId?: string | null;
      appVersion?: string | null;
      at: string;
    }): TenantRow {
      db.prepare(
        `INSERT INTO tenants (tenant_id, installation_id, api_base_url, installer_account, environment_id, app_version, status, settings_json, installed_at, updated_at)
         VALUES (@tenantId, @installationId, @apiBaseUrl, @installerAccount, @environmentId, @appVersion, 'installed', '{}', @at, @at)
         ON CONFLICT(tenant_id) DO UPDATE SET installation_id = excluded.installation_id, api_base_url = excluded.api_base_url,
           installer_account = COALESCE(excluded.installer_account, tenants.installer_account),
           environment_id = COALESCE(excluded.environment_id, tenants.environment_id),
           app_version = COALESCE(excluded.app_version, tenants.app_version), status = 'installed', updated_at = excluded.updated_at`,
      ).run({
        installerAccount: null,
        environmentId: null,
        appVersion: null,
        ...t,
      });
      return this.get(t.tenantId)!;
    },
    /** Create the tenant from FIT claims if the install event was missed. Returns the row. */
    ensure(t: { tenantId: string; installationId: string; apiBaseUrl: string; at: string }): TenantRow {
      db.prepare(
        `INSERT OR IGNORE INTO tenants (tenant_id, installation_id, api_base_url, status, settings_json, installed_at, updated_at)
         VALUES (?, ?, ?, 'installed', '{}', ?, ?)`,
      ).run(t.tenantId, t.installationId, t.apiBaseUrl, t.at, t.at);
      return this.get(t.tenantId)!;
    },
    setStatus(tenantId: string, status: 'installed' | 'uninstalled', at: string): void {
      db.prepare(`UPDATE tenants SET status = ?, updated_at = ? WHERE tenant_id = ?`).run(status, at, tenantId);
    },
    getSettings(tenantId: string): TenantSettings {
      return this.get(tenantId)?.settings ?? { ...DEFAULT_SETTINGS };
    },
    /** Partial update (shallow merge); returns the new settings. */
    updateSettings(tenantId: string, patch: Partial<TenantSettings>, at: string): TenantSettings {
      const cur = this.getSettings(tenantId);
      const next = { ...cur, ...patch };
      db.prepare(`UPDATE tenants SET settings_json = ?, updated_at = ? WHERE tenant_id = ?`).run(j(next), at, tenantId);
      return next;
    },
  };
}

// ------------------------------------------------------------------------------------------------ tasks

export interface TaskInput {
  /** Work-item / request text used for scope parsing (no tokens, no consumer data). */
  text: string;
  /** Issue summary + description (assignments). */
  issueText?: string;
  /** Replies received while INPUT_REQUIRED, in order. */
  replies?: string[];
  labels?: string[];
  route?: 'test' | 'lookback' | 'mention' | 'chat' | 'other';
  /** Canonical scope echo from the grammar (set once the scope parsed ok). */
  normalized?: string;
  /** Work item reporter (Atlassian account ID), the preferred @mention target for result comments. */
  reporterAccountId?: string;
}

export interface PendingQuestion {
  field: string;
  question: string;
  options: string[];
}

export interface TaskRow {
  taskId: string;
  tenantId: string;
  contextId: string;
  state: TaskState;
  invocationType: string | null;
  issueKey: string | null;
  issueId: string | null;
  userAccountId: string | null;
  input: TaskInput;
  partialScope: Partial<TestScope> | null;
  pendingQuestion: PendingQuestion | null;
  pushUrl: string | null;
  runId: string | null;
  task: Task;
  commentPosted: boolean;
  createdAt: string;
  updatedAt: string;
}

interface TaskDbRow {
  task_id: string;
  tenant_id: string;
  context_id: string;
  state: string;
  invocation_type: string | null;
  issue_key: string | null;
  issue_id: string | null;
  user_account_id: string | null;
  input_json: string;
  partial_scope_json: string | null;
  pending_question_json: string | null;
  push_url: string | null;
  run_id: string | null;
  task_json: string;
  comment_posted: number;
  created_at: string;
  updated_at: string;
}

const toTask = (r: TaskDbRow): TaskRow => ({
  taskId: r.task_id,
  tenantId: r.tenant_id,
  contextId: r.context_id,
  state: r.state as TaskState,
  invocationType: r.invocation_type,
  issueKey: r.issue_key,
  issueId: r.issue_id,
  userAccountId: r.user_account_id,
  input: pj<TaskInput>(r.input_json) ?? { text: '' },
  partialScope: pj<Partial<TestScope>>(r.partial_scope_json) ?? null,
  pendingQuestion: pj<PendingQuestion>(r.pending_question_json) ?? null,
  pushUrl: r.push_url,
  runId: r.run_id,
  task: pj<Task>(r.task_json)!,
  commentPosted: r.comment_posted === 1,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

export function tasksRepo(db: Db) {
  const get = db.prepare<[string], TaskDbRow>(`SELECT * FROM tasks WHERE task_id = ?`);
  return {
    insert(t: TaskRow): void {
      db.prepare(
        `INSERT INTO tasks (task_id, tenant_id, context_id, state, invocation_type, issue_key, issue_id, user_account_id, input_json,
           partial_scope_json, pending_question_json, push_url, run_id, task_json, comment_posted, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        t.taskId,
        t.tenantId,
        t.contextId,
        t.state,
        t.invocationType,
        t.issueKey,
        t.issueId,
        t.userAccountId,
        j(t.input),
        t.partialScope ? j(t.partialScope) : null,
        t.pendingQuestion ? j(t.pendingQuestion) : null,
        t.pushUrl,
        t.runId,
        j(t.task),
        t.commentPosted ? 1 : 0,
        t.createdAt,
        t.updatedAt,
      );
    },
    get(taskId: string): TaskRow | undefined {
      const r = get.get(taskId);
      return r ? toTask(r) : undefined;
    },
    /** Persist the mutable fields of a task row. */
    save(t: TaskRow): void {
      db.prepare(
        `UPDATE tasks SET state = ?, issue_key = ?, issue_id = ?, user_account_id = ?, input_json = ?, partial_scope_json = ?,
           pending_question_json = ?, push_url = ?, run_id = ?, task_json = ?, comment_posted = ?, updated_at = ? WHERE task_id = ?`,
      ).run(
        t.task.status.state,
        t.issueKey,
        t.issueId,
        t.userAccountId,
        j(t.input),
        t.partialScope ? j(t.partialScope) : null,
        t.pendingQuestion ? j(t.pendingQuestion) : null,
        t.pushUrl,
        t.runId,
        j(t.task),
        t.commentPosted ? 1 : 0,
        t.updatedAt,
        t.taskId,
      );
      t.state = t.task.status.state;
    },
    /** Atomically claim the comment flag; returns true if this caller should post the comment. */
    claimComment(taskId: string): boolean {
      return (
        db.prepare(`UPDATE tasks SET comment_posted = 1 WHERE task_id = ? AND comment_posted = 0`).run(taskId)
          .changes === 1
      );
    },
    releaseComment(taskId: string): void {
      db.prepare(`UPDATE tasks SET comment_posted = 0 WHERE task_id = ?`).run(taskId);
    },
    latestInputRequiredByContext(tenantId: string, contextId: string): TaskRow | undefined {
      const r = db
        .prepare<[string, string], TaskDbRow>(
          `SELECT * FROM tasks WHERE tenant_id = ? AND context_id = ? AND state = 'TASK_STATE_INPUT_REQUIRED' ORDER BY created_at DESC LIMIT 1`,
        )
        .get(tenantId, contextId);
      return r ? toTask(r) : undefined;
    },
    listByState(state: TaskState): TaskRow[] {
      return (db.prepare(`SELECT * FROM tasks WHERE state = ? ORDER BY created_at`).all(state) as TaskDbRow[]).map(
        toTask,
      );
    },
    listByRun(runId: string): TaskRow[] {
      return (db.prepare(`SELECT * FROM tasks WHERE run_id = ?`).all(runId) as TaskDbRow[]).map(toTask);
    },
  };
}

// ------------------------------------------------------------------------------------------------ runners

export interface RunnerRow {
  runnerId: string;
  tenantId: string;
  name: string;
  attestation: AttestationLabel;
  partners: PartnerId[];
  connector: string | null;
  version: string | null;
  keyVersion: number;
  priority: number;
  embedded: boolean;
  status: 'active' | 'revoked';
  lastSeenAt: string | null;
  createdAt: string;
}

interface RunnerDbRow {
  runner_id: string;
  tenant_id: string;
  name: string;
  attestation: AttestationLabel;
  partners_json: string;
  connector: string | null;
  version: string | null;
  key_version: number;
  priority: number;
  embedded: number;
  status: 'active' | 'revoked';
  last_seen_at: string | null;
  created_at: string;
}

const toRunner = (r: RunnerDbRow): RunnerRow => ({
  runnerId: r.runner_id,
  tenantId: r.tenant_id,
  name: r.name,
  attestation: r.attestation,
  partners: pj<PartnerId[]>(r.partners_json) ?? [],
  connector: r.connector,
  version: r.version,
  keyVersion: r.key_version,
  priority: r.priority,
  embedded: r.embedded === 1,
  status: r.status,
  lastSeenAt: r.last_seen_at,
  createdAt: r.created_at,
});

export function runnersRepo(db: Db) {
  return {
    insert(r: RunnerRow): void {
      db.prepare(
        `INSERT INTO runners (runner_id, tenant_id, name, attestation, partners_json, connector, version, key_version, priority, embedded, status, last_seen_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        r.runnerId,
        r.tenantId,
        r.name,
        r.attestation,
        j(r.partners),
        r.connector,
        r.version,
        r.keyVersion,
        r.priority,
        r.embedded ? 1 : 0,
        r.status,
        r.lastSeenAt,
        r.createdAt,
      );
    },
    /** Insert or refresh an embedded runner row (keeps created_at). */
    upsertEmbedded(r: RunnerRow): void {
      db.prepare(
        `INSERT INTO runners (runner_id, tenant_id, name, attestation, partners_json, connector, version, key_version, priority, embedded, status, last_seen_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'active', ?, ?)
         ON CONFLICT(runner_id) DO UPDATE SET name = excluded.name, partners_json = excluded.partners_json, version = excluded.version,
           status = 'active', embedded = 1`,
      ).run(
        r.runnerId,
        r.tenantId,
        r.name,
        r.attestation,
        j(r.partners),
        r.connector,
        r.version,
        r.keyVersion,
        r.priority,
        r.lastSeenAt,
        r.createdAt,
      );
    },
    get(runnerId: string): RunnerRow | undefined {
      const r = db.prepare<[string], RunnerDbRow>(`SELECT * FROM runners WHERE runner_id = ?`).get(runnerId);
      return r ? toRunner(r) : undefined;
    },
    /** Runners of a tenant (excluding the global embedded runner unless includeEmbedded). */
    listByTenant(tenantId: string, opts: { includeRevoked?: boolean } = {}): RunnerRow[] {
      const rows = db
        .prepare(
          `SELECT * FROM runners WHERE tenant_id = ? ${opts.includeRevoked ? '' : `AND status = 'active'`} ORDER BY created_at`,
        )
        .all(tenantId) as RunnerDbRow[];
      return rows.map(toRunner);
    },
    listEmbedded(): RunnerRow[] {
      return (db.prepare(`SELECT * FROM runners WHERE embedded = 1`).all() as RunnerDbRow[]).map(toRunner);
    },
    touch(runnerId: string, at: string, version?: string): void {
      db.prepare(`UPDATE runners SET last_seen_at = ?, version = COALESCE(?, version) WHERE runner_id = ?`).run(
        at,
        version ?? null,
        runnerId,
      );
    },
    revoke(tenantId: string, runnerId: string): boolean {
      return (
        db
          .prepare(`UPDATE runners SET status = 'revoked' WHERE tenant_id = ? AND runner_id = ? AND embedded = 0`)
          .run(tenantId, runnerId).changes === 1
      );
    },
    revokeTenant(tenantId: string): number {
      return db.prepare(`UPDATE runners SET status = 'revoked' WHERE tenant_id = ? AND embedded = 0`).run(tenantId)
        .changes;
    },
  };
}

// ------------------------------------------------------------------------------------------------ registration tokens

export interface RegistrationTokenRow {
  tokenHash: string;
  tenantId: string;
  name: string;
  attestation: AttestationLabel;
  partners: PartnerId[];
  createdBy: string | null;
  expiresAt: string;
  usedAt: string | null;
  runnerId: string | null;
}

export function registrationTokensRepo(db: Db) {
  return {
    insert(t: Omit<RegistrationTokenRow, 'usedAt' | 'runnerId'>): void {
      db.prepare(
        `INSERT INTO registration_tokens (token_hash, tenant_id, name, attestation, partners_json, created_by, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).run(t.tokenHash, t.tenantId, t.name, t.attestation, j(t.partners), t.createdBy, t.expiresAt);
    },
    get(tokenHash: string): RegistrationTokenRow | undefined {
      const r = db.prepare(`SELECT * FROM registration_tokens WHERE token_hash = ?`).get(tokenHash) as
        | {
            token_hash: string;
            tenant_id: string;
            name: string;
            attestation: AttestationLabel;
            partners_json: string;
            created_by: string | null;
            expires_at: string;
            used_at: string | null;
            runner_id: string | null;
          }
        | undefined;
      if (!r) return undefined;
      return {
        tokenHash: r.token_hash,
        tenantId: r.tenant_id,
        name: r.name,
        attestation: r.attestation,
        partners: pj<PartnerId[]>(r.partners_json) ?? [],
        createdBy: r.created_by,
        expiresAt: r.expires_at,
        usedAt: r.used_at,
        runnerId: r.runner_id,
      };
    },
    /** Single use: returns false if already used. */
    markUsed(tokenHash: string, runnerId: string, at: string): boolean {
      return (
        db
          .prepare(`UPDATE registration_tokens SET used_at = ?, runner_id = ? WHERE token_hash = ? AND used_at IS NULL`)
          .run(at, runnerId, tokenHash).changes === 1
      );
    },
  };
}

// ------------------------------------------------------------------------------------------------ runs

interface RunDbRow {
  run_id: string;
  tenant_id: string;
  status: RunStatus;
  kind: RunKind;
  scope_json: string;
  trigger_json: string;
  issue_key: string | null;
  result_json: string | null;
  runners_json: string | null;
  result_hash: string | null;
  error_json: string | null;
  ledger_hash: string | null;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
}

export type RunRow = RunRecord & { issueKey: string | null; completedAt: string | null };

const toRun = (r: RunDbRow): RunRow => {
  const rec: RunRow = {
    runId: r.run_id,
    tenantId: r.tenant_id,
    status: r.status,
    kind: r.kind,
    scope: pj<TestScope>(r.scope_json)!,
    trigger: pj<RunTrigger>(r.trigger_json)!,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    issueKey: r.issue_key,
    completedAt: r.completed_at,
  };
  const result = pj<RunComputation>(r.result_json);
  if (result) rec.result = result;
  const runners = pj<RunRecord['runners']>(r.runners_json);
  if (runners) rec.runners = runners;
  const error = pj<{ code: ErrorCode; message: string }>(r.error_json);
  if (error) rec.error = error;
  if (r.ledger_hash) rec.ledgerHash = r.ledger_hash;
  return rec;
};

export function runsRepo(db: Db) {
  return {
    insert(r: RunRow): void {
      db.prepare(
        `INSERT INTO runs (run_id, tenant_id, status, kind, scope_json, trigger_json, issue_key, result_json, runners_json, result_hash, error_json,
           ledger_hash, created_at, updated_at, completed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        r.runId,
        r.tenantId,
        r.status,
        r.kind,
        j(r.scope),
        j(r.trigger),
        r.issueKey,
        r.result ? j(r.result) : null,
        r.runners ? j(r.runners) : null,
        r.result?.resultHash ?? null,
        r.error ? j(r.error) : null,
        r.ledgerHash ?? null,
        r.createdAt,
        r.updatedAt,
        r.completedAt,
      );
    },
    get(runId: string): RunRow | undefined {
      const r = db.prepare<[string], RunDbRow>(`SELECT * FROM runs WHERE run_id = ?`).get(runId);
      return r ? toRun(r) : undefined;
    },
    getForTenant(tenantId: string, runId: string): RunRow | undefined {
      const r = this.get(runId);
      return r && r.tenantId === tenantId ? r : undefined;
    },
    update(
      runId: string,
      patch: {
        status?: RunStatus;
        result?: RunComputation;
        runners?: RunRecord['runners'];
        error?: { code: ErrorCode; message: string } | null;
        ledgerHash?: string;
        completedAt?: string;
      },
      at: string,
    ): void {
      const sets: string[] = ['updated_at = @at'];
      const p: Record<string, unknown> = { runId, at };
      if (patch.status) {
        sets.push('status = @status');
        p.status = patch.status;
      }
      if (patch.result) {
        sets.push('result_json = @result', 'result_hash = @hash');
        p.result = j(patch.result);
        p.hash = patch.result.resultHash;
      }
      if (patch.runners) {
        sets.push('runners_json = @runners');
        p.runners = j(patch.runners);
      }
      if (patch.error !== undefined) {
        sets.push('error_json = @error');
        p.error = patch.error ? j(patch.error) : null;
      }
      if (patch.ledgerHash) {
        sets.push('ledger_hash = @ledgerHash');
        p.ledgerHash = patch.ledgerHash;
      }
      if (patch.completedAt) {
        sets.push('completed_at = @completedAt');
        p.completedAt = patch.completedAt;
      }
      db.prepare(`UPDATE runs SET ${sets.join(', ')} WHERE run_id = @runId`).run(p);
    },
    list(
      tenantId: string,
      opts: { issueKey?: string; kind?: RunKind; kinds?: RunKind[]; status?: RunStatus; limit?: number } = {},
    ): RunRow[] {
      const where = ['tenant_id = @tenantId'];
      const p: Record<string, unknown> = { tenantId, limit: Math.min(Math.max(opts.limit ?? 20, 1), 500) };
      if (opts.issueKey) {
        where.push('issue_key = @issueKey');
        p.issueKey = opts.issueKey;
      }
      if (opts.kind) {
        where.push('kind = @kind');
        p.kind = opts.kind;
      }
      if (opts.kinds?.length) {
        where.push(`kind IN (${opts.kinds.map((_, i) => `@kind${i}`).join(', ')})`);
        opts.kinds.forEach((k, i) => (p[`kind${i}`] = k));
      }
      if (opts.status) {
        where.push('status = @status');
        p.status = opts.status;
      }
      return (
        db
          .prepare(`SELECT * FROM runs WHERE ${where.join(' AND ')} ORDER BY created_at DESC, rowid DESC LIMIT @limit`)
          .all(p) as RunDbRow[]
      ).map(toRun);
    },
    latestCompleted(tenantId: string, kind: RunKind): RunRow | undefined {
      const r = db
        .prepare<[string, string], RunDbRow>(
          `SELECT * FROM runs WHERE tenant_id = ? AND kind = ? AND status = 'completed' ORDER BY completed_at DESC LIMIT 1`,
        )
        .get(tenantId, kind);
      return r ? toRun(r) : undefined;
    },
    listByStatus(statuses: RunStatus[]): RunRow[] {
      return (
        db
          .prepare(`SELECT * FROM runs WHERE status IN (${statuses.map(() => '?').join(',')})`)
          .all(...statuses) as RunDbRow[]
      ).map(toRun);
    },
  };
}

// ------------------------------------------------------------------------------------------------ jobs

export type JobStatus = 'queued' | 'leased' | 'done' | 'failed' | 'canceled';

export interface JobRow {
  jobId: string;
  runId: string;
  tenantId: string;
  runnerId: string;
  partners: PartnerId[];
  spec: JobSpec;
  status: JobStatus;
  attempt: number;
  maxAttempts: number;
  leaseId: string | null;
  leaseExpiresAt: string | null;
  result: SignedRunnerResult | null;
  error: { code: string; message: string } | null;
  issuedAt: string;
  updatedAt: string;
}

interface JobDbRow {
  job_id: string;
  run_id: string;
  tenant_id: string;
  runner_id: string;
  partners_json: string;
  spec_json: string;
  status: JobStatus;
  attempt: number;
  max_attempts: number;
  lease_id: string | null;
  lease_expires_at: string | null;
  result_json: string | null;
  error_json: string | null;
  issued_at: string;
  updated_at: string;
}

const toJob = (r: JobDbRow): JobRow => ({
  jobId: r.job_id,
  runId: r.run_id,
  tenantId: r.tenant_id,
  runnerId: r.runner_id,
  partners: pj<PartnerId[]>(r.partners_json) ?? [],
  spec: pj<JobSpec>(r.spec_json)!,
  status: r.status,
  attempt: r.attempt,
  maxAttempts: r.max_attempts,
  leaseId: r.lease_id,
  leaseExpiresAt: r.lease_expires_at,
  result: pj<SignedRunnerResult>(r.result_json) ?? null,
  error: pj<{ code: string; message: string }>(r.error_json) ?? null,
  issuedAt: r.issued_at,
  updatedAt: r.updated_at,
});

export function jobsRepo(db: Db) {
  return {
    insert(jr: JobRow): void {
      db.prepare(
        `INSERT INTO jobs (job_id, run_id, tenant_id, runner_id, partners_json, spec_json, status, attempt, max_attempts, lease_id, lease_expires_at,
           result_json, error_json, issued_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        jr.jobId,
        jr.runId,
        jr.tenantId,
        jr.runnerId,
        j(jr.partners),
        j(jr.spec),
        jr.status,
        jr.attempt,
        jr.maxAttempts,
        jr.leaseId,
        jr.leaseExpiresAt,
        jr.result ? j(jr.result) : null,
        jr.error ? j(jr.error) : null,
        jr.issuedAt,
        jr.updatedAt,
      );
    },
    get(jobId: string): JobRow | undefined {
      const r = db.prepare<[string], JobDbRow>(`SELECT * FROM jobs WHERE job_id = ?`).get(jobId);
      return r ? toJob(r) : undefined;
    },
    listByRun(runId: string): JobRow[] {
      return (db.prepare(`SELECT * FROM jobs WHERE run_id = ? ORDER BY job_id`).all(runId) as JobDbRow[]).map(toJob);
    },
    listByStatus(statuses: JobStatus[]): JobRow[] {
      return (
        db
          .prepare(`SELECT * FROM jobs WHERE status IN (${statuses.map(() => '?').join(',')}) ORDER BY issued_at`)
          .all(...statuses) as JobDbRow[]
      ).map(toJob);
    },
    /** Oldest queued jobs for this runner (tenant-restricted unless tenantId is null = embedded/global runner). */
    queuedFor(runnerId: string, tenantId: string | null, limit = 20): JobRow[] {
      const rows = (
        tenantId === null
          ? db
              .prepare(
                `SELECT * FROM jobs WHERE runner_id = ? AND status = 'queued' ORDER BY issued_at, job_id LIMIT ?`,
              )
              .all(runnerId, limit)
          : db
              .prepare(
                `SELECT * FROM jobs WHERE runner_id = ? AND tenant_id = ? AND status = 'queued' ORDER BY issued_at, job_id LIMIT ?`,
              )
              .all(runnerId, tenantId, limit)
      ) as JobDbRow[];
      return rows.map(toJob);
    },
    /** Compare-and-set lease: queued -> leased. Returns false if someone else got it. */
    lease(jobId: string, leaseId: string, leaseExpiresAt: string, spec: JobSpec, attempt: number, at: string): boolean {
      return (
        db
          .prepare(
            `UPDATE jobs SET status = 'leased', lease_id = ?, lease_expires_at = ?, spec_json = ?, attempt = ?, updated_at = ?
             WHERE job_id = ? AND status = 'queued'`,
          )
          .run(leaseId, leaseExpiresAt, j(spec), attempt, at, jobId).changes === 1
      );
    },
    extendLease(jobId: string, leaseId: string, leaseExpiresAt: string, at: string): boolean {
      return (
        db
          .prepare(
            `UPDATE jobs SET lease_expires_at = ?, updated_at = ? WHERE job_id = ? AND lease_id = ? AND status = 'leased'`,
          )
          .run(leaseExpiresAt, at, jobId, leaseId).changes === 1
      );
    },
    setStatus(
      jobId: string,
      status: JobStatus,
      at: string,
      extra: {
        result?: SignedRunnerResult;
        error?: { code: string; message: string } | null;
        clearLease?: boolean;
      } = {},
    ): void {
      const sets = ['status = @status', 'updated_at = @at'];
      const p: Record<string, unknown> = { jobId, status, at };
      if (extra.result) {
        sets.push('result_json = @result');
        p.result = j(extra.result);
      }
      if (extra.error !== undefined) {
        sets.push('error_json = @error');
        p.error = extra.error ? j(extra.error) : null;
      }
      if (extra.clearLease) sets.push('lease_id = NULL', 'lease_expires_at = NULL');
      db.prepare(`UPDATE jobs SET ${sets.join(', ')} WHERE job_id = @jobId`).run(p);
    },
  };
}

// ------------------------------------------------------------------------------------------------ decisions (store only; WP5 adds routes)

export function decisionsRepo(db: Db) {
  interface DRow {
    id: string;
    tenant_id: string;
    issue_key: string;
    type: Decision['type'];
    value: string;
    rationale: string;
    actor_account_id: string;
    expires_at: string | null;
    linked_run_id: string | null;
    ledger_hash: string;
    created_at: string;
  }
  const toDecision = (r: DRow): Decision => ({
    id: r.id,
    tenantId: r.tenant_id,
    issueKey: r.issue_key,
    type: r.type,
    value: r.value,
    rationale: r.rationale,
    actorAccountId: r.actor_account_id,
    createdAt: r.created_at,
    ...(r.expires_at ? { expiresAt: r.expires_at } : {}),
    ...(r.linked_run_id ? { linkedRunId: r.linked_run_id } : {}),
    ledgerHash: r.ledger_hash,
  });
  return {
    insert(d: Decision): void {
      db.prepare(
        `INSERT INTO decisions (id, tenant_id, issue_key, type, value, rationale, actor_account_id, expires_at, linked_run_id, ledger_hash, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        d.id,
        d.tenantId,
        d.issueKey,
        d.type,
        d.value,
        d.rationale,
        d.actorAccountId,
        d.expiresAt ?? null,
        d.linkedRunId ?? null,
        d.ledgerHash,
        d.createdAt,
      );
    },
    get(tenantId: string, id: string): Decision | undefined {
      const r = db.prepare(`SELECT * FROM decisions WHERE tenant_id = ? AND id = ?`).get(tenantId, id) as
        DRow | undefined;
      return r ? toDecision(r) : undefined;
    },
    listByIssue(tenantId: string, issueKey: string): Decision[] {
      return (
        db
          .prepare(`SELECT * FROM decisions WHERE tenant_id = ? AND issue_key = ? ORDER BY created_at, rowid`)
          .all(tenantId, issueKey) as DRow[]
      ).map(toDecision);
    },
    listByTenant(tenantId: string): Decision[] {
      return (
        db.prepare(`SELECT * FROM decisions WHERE tenant_id = ? ORDER BY created_at, rowid`).all(tenantId) as DRow[]
      ).map(toDecision);
    },
  };
}

// ------------------------------------------------------------------------------------------------ ledger

export const GENESIS_HASH = '0'.repeat(64);

export function ledgerEntryHash(
  prevHash: string,
  payloadHash: string,
  kind: string,
  refId: string,
  at: string,
): string {
  return sha256Hex(prevHash + payloadHash + kind + refId + at);
}

export function ledgerRepo(db: Db) {
  interface LRow {
    seq: number;
    tenant_id: string;
    kind: LedgerEntry['kind'];
    ref_id: string;
    payload_json: string;
    payload_hash: string;
    prev_hash: string;
    hash: string;
    at: string;
  }
  const toEntry = (r: LRow): LedgerEntry & { payload: unknown } => ({
    seq: r.seq,
    tenantId: r.tenant_id,
    kind: r.kind,
    refId: r.ref_id,
    payloadHash: r.payload_hash,
    prevHash: r.prev_hash,
    hash: r.hash,
    at: r.at,
    payload: JSON.parse(r.payload_json) as unknown,
  });
  const last = db.prepare<[string], { hash: string }>(
    `SELECT hash FROM ledger WHERE tenant_id = ? ORDER BY seq DESC LIMIT 1`,
  );
  const ins = db.prepare(
    `INSERT INTO ledger (tenant_id, kind, ref_id, payload_json, payload_hash, prev_hash, hash, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const appendTx = db.transaction(
    (tenantId: string, kind: LedgerEntry['kind'], refId: string, payload: unknown, at: string) => {
      const prevHash = last.get(tenantId)?.hash ?? GENESIS_HASH;
      const payloadJson = canonicalJson(payload);
      const payloadHash = sha256Hex(payloadJson);
      const hash = ledgerEntryHash(prevHash, payloadHash, kind, refId, at);
      const info = ins.run(tenantId, kind, refId, payloadJson, payloadHash, prevHash, hash, at);
      return {
        seq: Number(info.lastInsertRowid),
        tenantId,
        kind,
        refId,
        payloadHash,
        prevHash,
        hash,
        at,
      } satisfies LedgerEntry;
    },
  );
  return {
    /** Append a hash-chained entry (atomic). */
    append(tenantId: string, kind: LedgerEntry['kind'], refId: string, payload: unknown, at: string): LedgerEntry {
      return appendTx(tenantId, kind, refId, payload, at);
    },
    list(
      tenantId: string,
      opts: { kind?: LedgerEntry['kind']; refId?: string } = {},
    ): (LedgerEntry & { payload: unknown })[] {
      const where = ['tenant_id = @tenantId'];
      if (opts.kind) where.push('kind = @kind');
      if (opts.refId) where.push('ref_id = @refId');
      return (
        db
          .prepare(`SELECT * FROM ledger WHERE ${where.join(' AND ')} ORDER BY seq`)
          .all({ tenantId, ...opts }) as LRow[]
      ).map(toEntry);
    },
    /** Recompute the chain for a tenant. */
    verifyChain(tenantId: string): { ok: boolean; length: number; brokenAtSeq?: number } {
      const rows = db.prepare(`SELECT * FROM ledger WHERE tenant_id = ? ORDER BY seq`).all(tenantId) as LRow[];
      let prev = GENESIS_HASH;
      for (const r of rows) {
        const payloadHash = sha256Hex(r.payload_json);
        if (
          r.prev_hash !== prev ||
          r.payload_hash !== payloadHash ||
          r.hash !== ledgerEntryHash(r.prev_hash, r.payload_hash, r.kind, r.ref_id, r.at)
        ) {
          return { ok: false, length: rows.length, brokenAtSeq: r.seq };
        }
        prev = r.hash;
      }
      return { ok: true, length: rows.length };
    },
  };
}

// ------------------------------------------------------------------------------------------------ jira_items

export function jiraItemsRepo(db: Db) {
  return {
    get(
      tenantId: string,
      dedupeKey: string,
    ): { issueKey: string; issueId: string | null; updatedAt: string } | undefined {
      const r = db
        .prepare(`SELECT issue_key, issue_id, updated_at FROM jira_items WHERE tenant_id = ? AND dedupe_key = ?`)
        .get(tenantId, dedupeKey) as { issue_key: string; issue_id: string | null; updated_at: string } | undefined;
      return r ? { issueKey: r.issue_key, issueId: r.issue_id, updatedAt: r.updated_at } : undefined;
    },
    upsert(tenantId: string, dedupeKey: string, issueKey: string, issueId: string | null, at: string): void {
      db.prepare(
        `INSERT INTO jira_items (tenant_id, dedupe_key, issue_key, issue_id, updated_at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(tenant_id, dedupe_key) DO UPDATE SET issue_key = excluded.issue_key, issue_id = excluded.issue_id, updated_at = excluded.updated_at`,
      ).run(tenantId, dedupeKey, issueKey, issueId, at);
    },
    list(
      tenantId: string,
      prefix = '',
    ): { dedupeKey: string; issueKey: string; issueId: string | null; updatedAt: string }[] {
      return (
        db
          .prepare(
            `SELECT dedupe_key, issue_key, issue_id, updated_at FROM jira_items WHERE tenant_id = ? AND dedupe_key LIKE ? ORDER BY dedupe_key`,
          )
          .all(tenantId, `${prefix}%`) as {
          dedupe_key: string;
          issue_key: string;
          issue_id: string | null;
          updated_at: string;
        }[]
      ).map((r) => ({ dedupeKey: r.dedupe_key, issueKey: r.issue_key, issueId: r.issue_id, updatedAt: r.updated_at }));
    },
  };
}

// ------------------------------------------------------------------------------------------------ sweep_slots

export function sweepSlotsRepo(db: Db) {
  return {
    /** Claims (tenant, kind, slot) once. Returns null when claimed, or the run IDs of the call that claimed it first. */
    claim(tenantId: string, kind: string, slot: string, at: string): { existingRunIds: string[] } | null {
      const r = db
        .prepare(
          `INSERT INTO sweep_slots (tenant_id, kind, slot, run_ids_json, claimed_at) VALUES (?, ?, ?, '[]', ?)
           ON CONFLICT(tenant_id, kind, slot) DO NOTHING`,
        )
        .run(tenantId, kind, slot, at);
      if (r.changes > 0) return null;
      const row = db
        .prepare(`SELECT run_ids_json FROM sweep_slots WHERE tenant_id = ? AND kind = ? AND slot = ?`)
        .get(tenantId, kind, slot) as { run_ids_json: string } | undefined;
      return { existingRunIds: row ? (JSON.parse(row.run_ids_json) as string[]) : [] };
    },
    setRunIds(tenantId: string, kind: string, slot: string, runIds: string[]): void {
      db.prepare(`UPDATE sweep_slots SET run_ids_json = ? WHERE tenant_id = ? AND kind = ? AND slot = ?`).run(
        JSON.stringify(runIds),
        tenantId,
        kind,
        slot,
      );
    },
    /** Frees a slot whose runs could not start, so the other installation's call (or the next fire) can retry. */
    release(tenantId: string, kind: string, slot: string): void {
      db.prepare(`DELETE FROM sweep_slots WHERE tenant_id = ? AND kind = ? AND slot = ?`).run(tenantId, kind, slot);
    },
  };
}

// ------------------------------------------------------------------------------------------------ samples (#37)

export interface StoredSample {
  rulePackId: string;
  month: string;
  seed: string;
  size: number;
  populationSize: number;
  populationHash: string;
  refs: string[];
  runId: string;
  drawnAt: string;
}

export function samplesRepo(db: Db) {
  return {
    get(tenantId: string, rulePackId: string, month: string): StoredSample | undefined {
      const r = db
        .prepare(
          `SELECT rule_pack_id, month, seed, size, population_size, population_hash, refs_json, run_id, drawn_at
           FROM samples WHERE tenant_id = ? AND rule_pack_id = ? AND month = ?`,
        )
        .get(tenantId, rulePackId, month) as
        | {
            rule_pack_id: string;
            month: string;
            seed: string;
            size: number;
            population_size: number;
            population_hash: string;
            refs_json: string;
            run_id: string;
            drawn_at: string;
          }
        | undefined;
      return r
        ? {
            rulePackId: r.rule_pack_id,
            month: r.month,
            seed: r.seed,
            size: r.size,
            populationSize: r.population_size,
            populationHash: r.population_hash,
            refs: JSON.parse(r.refs_json) as string[],
            runId: r.run_id,
            drawnAt: r.drawn_at,
          }
        : undefined;
    },
    /** First draw wins: a later run for the same month never replaces a stored sample. */
    insertIfAbsent(tenantId: string, s: StoredSample): boolean {
      const r = db
        .prepare(
          `INSERT INTO samples (tenant_id, rule_pack_id, month, seed, size, population_size, population_hash, refs_json, run_id, drawn_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(tenant_id, rule_pack_id, month) DO NOTHING`,
        )
        .run(
          tenantId,
          s.rulePackId,
          s.month,
          s.seed,
          s.size,
          s.populationSize,
          s.populationHash,
          JSON.stringify(s.refs),
          s.runId,
          s.drawnAt,
        );
      return r.changes > 0;
    },
  };
}

// ------------------------------------------------------------------------------------------------ kri_months

export interface KriMonthRow {
  partnerId: string;
  ruleId: string;
  month: string;
  passRate: number | null;
  evaluated: number;
  runId: string;
  asOf: string;
}

export function kriMonthsRepo(db: Db) {
  const upsert = db.prepare(
    `INSERT INTO kri_months (tenant_id, partner_id, rule_id, month, pass_rate, evaluated, run_id, as_of)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(tenant_id, partner_id, rule_id, month) DO UPDATE SET
       pass_rate = excluded.pass_rate, evaluated = excluded.evaluated, run_id = excluded.run_id, as_of = excluded.as_of
     WHERE excluded.as_of >= kri_months.as_of`,
  );
  return {
    /** Newer as-of wins per (partner, rule, month); an older run replayed later never overwrites a newer month. */
    upsertMany(tenantId: string, rows: KriMonthRow[]): void {
      db.transaction(() => {
        for (const r of rows)
          upsert.run(tenantId, r.partnerId, r.ruleId, r.month, r.passRate, r.evaluated, r.runId, r.asOf);
      })();
    },
    list(tenantId: string, fromMonth = '0000-00'): KriMonthRow[] {
      return (
        db
          .prepare(
            `SELECT partner_id, rule_id, month, pass_rate, evaluated, run_id, as_of FROM kri_months
             WHERE tenant_id = ? AND month >= ? ORDER BY month, partner_id, rule_id`,
          )
          .all(tenantId, fromMonth) as {
          partner_id: string;
          rule_id: string;
          month: string;
          pass_rate: number | null;
          evaluated: number;
          run_id: string;
          as_of: string;
        }[]
      ).map((r) => ({
        partnerId: r.partner_id,
        ruleId: r.rule_id,
        month: r.month,
        passRate: r.pass_rate,
        evaluated: r.evaluated,
        runId: r.run_id,
        asOf: r.as_of,
      }));
    },
    count(tenantId: string): number {
      return (db.prepare(`SELECT COUNT(*) AS n FROM kri_months WHERE tenant_id = ?`).get(tenantId) as { n: number }).n;
    },
  };
}

// ------------------------------------------------------------------------------------------------ all repos

export function createRepos(db: Db) {
  return {
    tenants: tenantsRepo(db),
    tasks: tasksRepo(db),
    runners: runnersRepo(db),
    registrationTokens: registrationTokensRepo(db),
    runs: runsRepo(db),
    jobs: jobsRepo(db),
    decisions: decisionsRepo(db),
    ledger: ledgerRepo(db),
    jiraItems: jiraItemsRepo(db),
    sweepSlots: sweepSlotsRepo(db),
    kriMonths: kriMonthsRepo(db),
    samples: samplesRepo(db),
  };
}
export type Repos = ReturnType<typeof createRepos>;
