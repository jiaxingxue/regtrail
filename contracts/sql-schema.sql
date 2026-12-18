-- RegTrail gateway SQLite schema (v1). COORDINATOR-OWNED.
-- File: $DATA_DIR/regtrail.db (better-sqlite3, WAL mode, foreign_keys=ON, busy_timeout=5000).
-- Never store tokens (FIT, x-forge-oauth-*), runner keys or consumer data. JSON columns hold wire types only.
-- Migrations: services/gateway applies this file idempotently, then numbered migrations; version in schema_meta.

PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS schema_meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- One row per Atlassian site install (tenantId = cloudId).
CREATE TABLE IF NOT EXISTS tenants (
  tenant_id          TEXT PRIMARY KEY,           -- cloudId
  installation_id    TEXT NOT NULL,
  api_base_url       TEXT NOT NULL,              -- https://api.atlassian.com/ex/jira/<cloudId>
  installer_account  TEXT,
  environment_id     TEXT,
  app_version        TEXT,
  status             TEXT NOT NULL DEFAULT 'installed' CHECK (status IN ('installed','uninstalled')),
  settings_json      TEXT NOT NULL DEFAULT '{}', -- spaceKey, timeZone, thresholds, calendar, demoRunnerEnabled, procedureUrl
  installed_at       TEXT NOT NULL,
  updated_at         TEXT NOT NULL
);

-- A2A tasks (Jira agent sessions).
CREATE TABLE IF NOT EXISTS tasks (
  task_id            TEXT PRIMARY KEY,
  tenant_id          TEXT NOT NULL REFERENCES tenants(tenant_id),
  context_id         TEXT NOT NULL,
  state              TEXT NOT NULL,              -- TaskState
  invocation_type    TEXT,
  issue_key          TEXT,
  issue_id           TEXT,
  user_account_id    TEXT,                       -- invoking user (from data part / FIT principal)
  input_json         TEXT NOT NULL,              -- { text, dataParts } (work-item text only; no tokens)
  partial_scope_json TEXT,                       -- for INPUT_REQUIRED continuations
  pending_question_json TEXT,                    -- { field, question, options }
  push_url           TEXT,                       -- a2a.atlassian.com callback URL (not a secret)
  run_id             TEXT,
  task_json          TEXT NOT NULL,              -- public Task object returned by GetTask
  comment_posted     INTEGER NOT NULL DEFAULT 0, -- idempotency for the public comment
  created_at         TEXT NOT NULL,
  updated_at         TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_tasks_tenant ON tasks(tenant_id, created_at);
CREATE INDEX IF NOT EXISTS idx_tasks_context ON tasks(context_id);

-- Registered runners. The runner key is DERIVED (job-protocol.md §1), never stored.
CREATE TABLE IF NOT EXISTS runners (
  runner_id          TEXT PRIMARY KEY,
  tenant_id          TEXT NOT NULL,
  name               TEXT NOT NULL,
  attestation        TEXT NOT NULL CHECK (attestation IN ('bank-executed','partner-attested','demo')),
  partners_json      TEXT NOT NULL,              -- PartnerId[]
  connector          TEXT,
  version            TEXT,
  key_version        INTEGER NOT NULL DEFAULT 1,
  priority           INTEGER NOT NULL DEFAULT 0,
  embedded           INTEGER NOT NULL DEFAULT 0,
  status             TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','revoked')),
  last_seen_at       TEXT,
  created_at         TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_runners_tenant ON runners(tenant_id, status);

CREATE TABLE IF NOT EXISTS registration_tokens (
  token_hash         TEXT PRIMARY KEY,           -- sha256(token)
  tenant_id          TEXT NOT NULL,
  name               TEXT NOT NULL,
  attestation        TEXT NOT NULL,
  partners_json      TEXT NOT NULL,
  created_by         TEXT,
  expires_at         TEXT NOT NULL,
  used_at            TEXT,
  runner_id          TEXT
);

-- Runs (one per request; N jobs per run, one per runner).
CREATE TABLE IF NOT EXISTS runs (
  run_id             TEXT PRIMARY KEY,           -- 'R-' + 8 chars base32
  tenant_id          TEXT NOT NULL,
  status             TEXT NOT NULL CHECK (status IN ('queued','running','completed','failed','needs-input','canceled')),
  kind               TEXT NOT NULL CHECK (kind IN ('test','monitor','radar','lookback')),
  scope_json         TEXT NOT NULL,
  trigger_json       TEXT NOT NULL,
  issue_key          TEXT,
  result_json        TEXT,                       -- merged RunComputation (aggregates + tokenized refs only)
  runners_json       TEXT,
  result_hash        TEXT,
  error_json         TEXT,
  ledger_hash        TEXT,
  created_at         TEXT NOT NULL,
  updated_at         TEXT NOT NULL,
  completed_at       TEXT
);
CREATE INDEX IF NOT EXISTS idx_runs_tenant ON runs(tenant_id, created_at);
CREATE INDEX IF NOT EXISTS idx_runs_issue ON runs(tenant_id, issue_key);
CREATE INDEX IF NOT EXISTS idx_runs_kind ON runs(tenant_id, kind, status, completed_at);

CREATE TABLE IF NOT EXISTS jobs (
  job_id             TEXT PRIMARY KEY,
  run_id             TEXT NOT NULL REFERENCES runs(run_id),
  tenant_id          TEXT NOT NULL,
  runner_id          TEXT NOT NULL,              -- routed runner ('embedded-demo' for the demo)
  partners_json      TEXT NOT NULL,
  spec_json          TEXT NOT NULL,              -- JobSpec
  status             TEXT NOT NULL CHECK (status IN ('queued','leased','done','failed','canceled')),
  attempt            INTEGER NOT NULL DEFAULT 0,
  max_attempts       INTEGER NOT NULL DEFAULT 3,
  lease_id           TEXT,
  lease_expires_at   TEXT,
  result_json        TEXT,                       -- SignedRunnerResult (verified)
  error_json         TEXT,
  issued_at          TEXT NOT NULL,
  updated_at         TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_jobs_claim ON jobs(runner_id, status, issued_at);
CREATE INDEX IF NOT EXISTS idx_jobs_run ON jobs(run_id);

CREATE TABLE IF NOT EXISTS decisions (
  id                 TEXT PRIMARY KEY,
  tenant_id          TEXT NOT NULL,
  issue_key          TEXT NOT NULL,
  type               TEXT NOT NULL CHECK (type IN ('severity','escalate','risk-accept','lookback-scope','closure','retest')),
  value              TEXT NOT NULL,
  rationale          TEXT NOT NULL,
  actor_account_id   TEXT NOT NULL,
  expires_at         TEXT,
  linked_run_id      TEXT,
  ledger_hash        TEXT NOT NULL,
  created_at         TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_decisions_issue ON decisions(tenant_id, issue_key, created_at);

-- Append-only, hash-chained per tenant (CLAUDE.md #7). Never UPDATE or DELETE.
CREATE TABLE IF NOT EXISTS ledger (
  seq                INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id          TEXT NOT NULL,
  kind               TEXT NOT NULL CHECK (kind IN ('run','decision','runner','install')),
  ref_id             TEXT NOT NULL,
  payload_json       TEXT NOT NULL,              -- run: {runId, rulePackVersion, calendarVersion, asOf, populationQueryHash, rowCount, sampleSeed, resultHash, runnerId, attestation}
  payload_hash       TEXT NOT NULL,
  prev_hash          TEXT NOT NULL,
  hash               TEXT NOT NULL,
  at                 TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ledger_tenant ON ledger(tenant_id, seq);
CREATE TRIGGER IF NOT EXISTS ledger_no_update BEFORE UPDATE ON ledger BEGIN SELECT RAISE(ABORT, 'ledger is append-only'); END;
CREATE TRIGGER IF NOT EXISTS ledger_no_delete BEFORE DELETE ON ledger BEGIN SELECT RAISE(ABORT, 'ledger is append-only'); END;

-- Jira items the gateway created/updates in place (radar per partner per day, monitor dedupe, demo scenario).
CREATE TABLE IF NOT EXISTS jira_items (
  tenant_id          TEXT NOT NULL,
  dedupe_key         TEXT NOT NULL,              -- e.g. 'radar:kestrel:2026-12-15', 'monitor:kestrel:RE2', 'demo:ISS-7'
  issue_key          TEXT NOT NULL,
  issue_id           TEXT,
  updated_at         TEXT NOT NULL,
  PRIMARY KEY (tenant_id, dedupe_key)
);

-- Scheduled-trigger idempotency (NEEDS-AGENTS #10): Forge fires one scheduledTrigger per installation, so a site with
-- RegTrail on Jira and Confluence calls /api/monitor and /api/radar-sweep twice. The first call claims the slot.
CREATE TABLE IF NOT EXISTS sweep_slots (
  tenant_id          TEXT NOT NULL,
  kind               TEXT NOT NULL,              -- 'monitor' | 'radar'
  slot               TEXT NOT NULL,              -- monitor: tenant-local date 'YYYY-MM-DD'; radar: UTC hour 'YYYY-MM-DDTHH'
  run_ids_json       TEXT NOT NULL,
  claimed_at         TEXT NOT NULL,
  PRIMARY KEY (tenant_id, kind, slot)
);

-- Monthly KRI results per partner and rule, kept across monitor runs (NEEDS-AGENTS #20), so a runner with a narrower
-- data window cannot erase history. Only complete months (before the run's as-of month) with evaluated > 0.
CREATE TABLE IF NOT EXISTS kri_months (
  tenant_id          TEXT NOT NULL,
  partner_id         TEXT NOT NULL,
  rule_id            TEXT NOT NULL,
  month              TEXT NOT NULL,              -- 'YYYY-MM'
  pass_rate          REAL,
  evaluated          INTEGER NOT NULL,
  run_id             TEXT NOT NULL,
  as_of              TEXT NOT NULL,
  PRIMARY KEY (tenant_id, partner_id, rule_id, month)
);

-- Audit samples for judgment rules (#37): the RE6 sample for a closed month is drawn once from that month's
-- population and stored; later monitor runs reuse these refs instead of re-drawing. Tokenized case refs only.
CREATE TABLE IF NOT EXISTS samples (
  tenant_id          TEXT NOT NULL,
  rule_pack_id       TEXT NOT NULL,
  month              TEXT NOT NULL,              -- closed month the population was taken from, 'YYYY-MM'
  seed               TEXT NOT NULL,
  size               INTEGER NOT NULL,
  population_size    INTEGER NOT NULL,
  population_hash    TEXT NOT NULL,
  refs_json          TEXT NOT NULL,
  run_id             TEXT NOT NULL,              -- the run that drew it
  drawn_at           TEXT NOT NULL,
  PRIMARY KEY (tenant_id, rule_pack_id, month)
);
