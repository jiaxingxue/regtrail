# RegTrail architecture

**Test where the data lives. Decide with full context.**

RegTrail has three parts:
- a **Forge app** in Jira and Confluence: two agents, the Hub, the issue panel, the Admin page and scheduled triggers;
- a hosted **gateway** (Node 24, Express, SQLite on a Fly.io volume);
- portable **runners** that execute the rule packs where the data lives.

The rules engine `@regtrail/rules` is pure TypeScript. It has no Forge imports, no database driver and no network code, and the same package runs in every runner.

> Not legal advice: validate rule packs with your compliance team. All demo data is synthetic and fictional.

## 1. Components

```mermaid
flowchart LR
  subgraph ATL["Atlassian site (Jira + Confluence + Rovo)"]
    TR["RegTrail Test Runner<br/>rovo:agentConnector (A2A 1.0, push)"]
    AS["RegTrail Assistant<br/>rovo:agent + 8 actions + rovo:skill"]
    UI["UI Kit: Hub (jira:globalPage)<br/>Issue panel / Context Pack (jira:issuePanel)<br/>Admin (jira:adminPage)"]
    ST["scheduledTrigger<br/>monitor (day), radar (hour)<br/>install / uninstall triggers"]
    JIRA[("Jira work items<br/>space RT")]
    CONF[("Confluence pages<br/>space RT")]
  end

  subgraph GW["RegTrail gateway (Fly.io, regtrail-gw-chris)"]
    A2A["/a2a/json-rpc<br/>SendMessage, GetTask, CancelTask"]
    API["/api/*<br/>run, kris, radar, context-pack, decisions, runners, demo/load, monitor, radar-sweep"]
    FIT["FIT verification<br/>(Forge JWKS)"]
    Q["Job queue<br/>leases, heartbeats, retries"]
    RR["/runner/*<br/>HMAC-signed requests"]
    DB[("SQLite on /data<br/>tenants, tasks, runs, jobs, runners,<br/>decisions, hash-chained ledger")]
    EMB["Embedded demo runner<br/>(synthetic Ridgeline data, attestation: demo)"]
  end

  subgraph EDGE["Where the data lives"]
    BANK["Bank runner<br/>bank-executed"]
    PART["Partner runner (e.g. Kestrel laptop)<br/>partner-attested"]
    SRC[("CSV / Parquet (DuckDB)<br/>or Postgres (read-only)")]
  end

  TR -- "A2A JSON-RPC + FIT" --> A2A
  AS -- "invokeRemote + FIT" --> API
  UI -- "invokeRemote + FIT" --> API
  ST -- "endpoint + FIT" --> API
  A2A --> FIT
  API --> FIT
  A2A --> Q
  API --> Q
  Q --> DB
  Q <--> EMB
  RR <--> Q
  BANK -- "outbound poll" --> RR
  PART -- "outbound poll" --> RR
  BANK --- SRC
  PART --- SRC
  GW -- "comments, transitions, labels, issues (ADF)" --> JIRA
  GW -- "procedure pages, workpapers" --> CONF
```

| Component | Where | Code |
|---|---|---|
| Forge app (agents, actions, UI Kit, triggers) | Atlassian | `app/` |
| Gateway (A2A, `/api/*`, queue, registry, Jira and Confluence clients) | Fly.io, one always-on machine, volume at `/data` | `services/gateway/` |
| Runner CLI, connectors, signing, embedded mode | Bank or partner machines, and inside the gateway for the demo | `packages/runner/` |
| Rules engine: calendar, rule packs `regE-1005.11@v1` and `cfpb-complaints@v1`, sampling, KRIs, Deadline Radar, scope grammar, result hashing | Every runner | `packages/rules/` |
| Synthetic demo data (about 4 years of history plus a time-driven live feed, planted failures F1–F10) | Embedded runner | `packages/runner/demo/` |
| Shared contracts | — | `contracts/` |

## 2. Assignment sequence (RegTrail Test Runner)

What happens when someone assigns a Test Request to the RegTrail Test Runner:

```mermaid
sequenceDiagram
  autonumber
  actor U as Tester
  participant J as Jira / Rovo (A2A client)
  participant G as Gateway
  participant D as SQLite (/data)
  participant Q as Job queue
  participant R as Runner
  U->>J: Assign RT-n to RegTrail Test Runner
  J->>G: POST /a2a/json-rpc SendMessage (FIT, x-forge-oauth-user, push URL)
  G->>G: Verify FIT (JWKS, iss forge/invocation-token, aud = app ID)
  G->>D: Store task (WORKING) + parsed scope
  G-->>J: Task (TASK_STATE_WORKING), returnImmediately
  alt Scope ambiguous (e.g. no partner)
    G->>D: Task INPUT_REQUIRED + partial scope
    G->>J: Push callback (statusUpdate)
    J->>G: GetTask → question + options
    U->>J: Reply "Kestrel"
    J->>G: SendMessage (same taskId) → merge into partial scope
  end
  G->>Q: Create run + jobs (routed by partner → runner)
  R->>G: GET /runner/poll (outbound, HMAC-signed)
  G-->>R: Job (scope, population spec, rule-pack version)
  R->>R: Load population locally, evaluate rules
  R->>G: POST /runner/jobs/:id/result (HMAC-signed result)
  G->>G: Verify signature, scope, result hash, attestation
  G->>D: Run COMPLETED + ledger entry (hash-chained)
  G->>J: Jira REST: public ADF comment, transition to In Review, @mention requester
  G->>J: Push callback (TASK_STATE_COMPLETED) → 202
  J->>G: GetTask (~2 s later)
  G-->>J: Task with the reply (Agent sessions panel, "Only visible to you")
```

The **RegTrail Assistant** takes a shorter path. Rovo calls a Forge action (after the **Confirm** step for actions that change something), the action calls `invokeRemote('gateway', { path: '/api/run' })`, and the gateway creates the same run. The same job queue posts the comment when the run completes.

## 3. Data direction

```mermaid
flowchart LR
  subgraph OWNER["Data owner's environment (bank or partner)"]
    RAW[("Dispute and complaint data<br/>(tokenized view)")]
    PII{{"PII screen<br/>rejects identifier columns/values"}}
    RUN["Runner<br/>@regtrail/rules"]
    RAW --> PII --> RUN
  end
  subgraph GWY["Gateway"]
    RES["Signed result:<br/>aggregates, rule outcomes,<br/>tokenized refs, hashes"]
  end
  subgraph ATL2["Jira / Confluence / Rovo"]
    OUT["Comments, KRIs, Radar items,<br/>Context Pack, workpapers"]
  end
  RUN -- "outbound HTTPS only" --> RES --> OUT
  GWY -. "job: scope + rule-pack version<br/>(no data)" .-> RUN
```

What crosses each boundary:

| From → to | Allowed | Never |
|---|---|---|
| Data source → runner | Rows from a read-only, tokenized view or file | Rows with identifier-like columns or values: the PII screen stops the job and names the column and row, never the value |
| Runner → gateway | Aggregates, per-rule pass/fail/n/a/needs-data counts, tokenized case refs (`KST-2b8c44`), amounts, population query hash, result hash, signature, runner ID, attestation label | Consumer names, card numbers (PANs), account numbers, emails, raw rows, connection strings |
| Gateway → Jira, Confluence, Rovo, logs | The same aggregates and refs, rendered from templates, with citations | Tokens, keys, consumer data |
| Gateway → runner | Job scope and the population spec (partner, rules, period) | Credentials for the data source |

The runner connects **outbound only**, like a self-hosted CI runner, so the data owner opens no inbound ports. The Postgres connection URL is read from an environment variable on the runner and is never stored or sent anywhere.

## 4. Trust controls

| Control | How |
|---|---|
| **Forge Invocation Token (FIT)** | Every inbound Forge request (A2A, `/api/*`, triggers, install events) is verified against the Forge JWKS: issuer `forge/invocation-token`, audience = the app ID, 10 s clock tolerance. The tenant is `context.cloudId`, and every read and write is scoped to it. |
| **Right token for each write** | User-initiated calls (agents, actions, UI) write to Jira with the invoking user's token (`x-forge-oauth-user`). Scheduled monitoring, the radar sweep and the demo loader use the app system token (`x-forge-oauth-system`) and write only to the configured RegTrail space. |
| **Tokens in memory only** | Forge tokens live in memory for the life of the work they authorize. They are never written to SQLite or logs, and the logger redacts secrets. After a restart, a resumed task still records its result, but it skips the comment and the push because no token survived. |
| **Per-runner HMAC keys** | An admin creates a single-use registration token (24 h expiry; the gateway stores only its SHA-256). On registration the runner receives a key derived from the gateway master secret and its runner ID. Every runner request is signed (method, path, timestamp, body hash) and rejected after 300 s of clock skew. Revoking a runner takes effect on its next request. |
| **Signed results** | The runner signs the canonical JSON of each result. The gateway checks the signature, that the result matches the job's scope, the recomputed result hash and the attestation label before it accepts the result. |
| **Attestation labels** | `bank-executed`, `partner-attested` or `demo`, fixed at registration and shown on every comment, reply and Hub row. |
| **Hash-chained ledger** | Each run records the rule-pack version, calendar version, as-of watermark, population query hash, row count, sample seed, result hash, runner ID and attestation label. These, together with decisions and installs, are appended to a per-tenant ledger in which every entry includes the previous entry's hash. A re-run with the same watermark gives the same result hash. **What the result hash covers:** sha256 of the canonical JSON of the whole computation except the run ID: rule-pack and calendar versions, the scope, the as-of watermark (`asOf`, a timestamp), the population query hash (which also covers the as-of), row count, per-rule counts, exceptions, KRIs, trend, radar, lookback and sample. Two runs of the same scope at different times therefore get different hashes even when the counts match, because the as-of differs and open cases can change outcome as days pass. Re-performing a run with the same as-of watermark and the same data reproduces its hash. |
| **Deterministic results** | RegTrail's own code makes no LLM calls. The RegTrail Assistant runs inside Rovo: Rovo's model chooses which RegTrail action to call and phrases the answer, but every figure, rule outcome and escalation decision comes from RegTrail's deterministic actions. The RegTrail Test Runner's replies, the public result comments and `summaryText` come from one deterministic template that cites rule IDs, eCFR links, the run ID, the rule-pack version and the result hash, and ends with "Not legal advice". When the scope is ambiguous, the Test Runner asks with explicit options (A2A input required) and never guesses. |
| **No debug surface** | The `/debug/*` routes were removed before submission; `DEBUG_KEY` is ignored. |

## 5. Persistence

The gateway keeps everything that matters in SQLite at `$DATA_DIR/regtrail.db` (`/data` on Fly, WAL mode):
- tenants (install events) and settings;
- A2A tasks, contexts and partial scopes;
- runs and jobs (with leases);
- runners and registration-token hashes;
- decisions;
- the ledger;
- Jira dedupe keys (Radar items, monitor issues, demo items).

Fly deploys restart the machine and cut long-polls. Nothing is lost:
- queued and leased jobs resume;
- runners retry with exponential backoff and full jitter (tolerating 502s and connection resets);
- a task that was `WORKING` completes when its run does, so Jira's `GetTask` still returns the result.

## 6. Degrading gracefully

| Failure | What users see |
|---|---|
| Gateway unreachable | The Hub and issue panel show a yellow "RegTrail gateway unavailable" banner with the last known results and their timestamp. Rovo actions answer in one sentence and never invent numbers. |
| Runner offline | Routing fails fast (runner not seen for 90 s, or a job not claimed within 60 s). The reply says, for example, "Kestrel laptop offline since 3:02 pm PT". The agent task still completes, so Jira shows the text. Routes with cached data return it marked `degraded`. |
| Jira or Confluence call fails | The run and its result stay in the gateway (Hub, issue panel). The procedure link falls back to the regulation citation (`procedure.source = 'citation'`). |
| Push callback rate-limited or failing | Retried on 429/502/503; Jira can also poll `GetTask`. |

## 7. Routing

For each partner in the scope, the gateway routes the job to the active registered runner that covers that partner (by priority, then the one seen most recently). If there is none, it falls back to the embedded demo runner, when the tenant has it enabled. There is one job per runner, and the run completes when all its jobs are done; the results are then merged. One run can therefore combine a `partner-attested` result for Kestrel with `demo` results for the other partners, and the run records the runner and attestation label of each job.
