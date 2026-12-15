# @regtrail/gateway

Hosted gateway for RegTrail: A2A 1.0 endpoint for the **RegTrail Test Runner** agent, `/api/*` for the Forge app,
runner job queue + registry, SQLite persistence, and the embedded demo runner. Contracts: `contracts/api.md`,
`contracts/job-protocol.md`, `contracts/a2a.ts`, `contracts/sql-schema.sql`.

**Not legal advice: validate rule packs with your compliance team.**

## Layout

| Path | What |
|---|---|
| `src/server.ts` | Production entry (`node services/gateway/dist/src/server.js`). Wires the real `@regtrail/rules`, `@regtrail/runner` `startRunner` and `@regtrail/runner/demo` `createDemoConnector`. |
| `src/app.ts` | `createGateway(config, deps) → { app, db, repos, queue, runs, agent, registry, ctx, sweep(), whenIdle(), close() }` |
| `src/config.ts` | `loadConfig(env)` — `PORT` (8080), `DATA_DIR` (`./data`), `FORGE_APP_ID`, `RUNNER_KEY` (ephemeral + warning if unset), `DEBUG_KEY`, `NODE_ENV`, `GATEWAY_PUBLIC_URL`, `EMBEDDED_RUNNER=off` |
| `src/db/` | `openDb(dataDir)` applies `contracts/sql-schema.sql` idempotently (WAL, foreign keys, busy timeout); `createRepos(db)` |
| `src/auth/fit.ts` | FIT verification (jose, Forge JWKS; tests inject a local JWKS) + `requireFit` middleware + `forgeOf(res)` |
| `src/a2a/` | JSON-RPC handler, agent behavior (`api.md` §3), text extraction, push callbacks |
| `src/runs/service.ts` | `createRun`, routing (`job-protocol.md` §4), completion → `mergeComputations` → ledger, `onCompleted`, `waitForRun` |
| `src/jobs/queue.ts` | Persistent queue implementing the contract `JobSource` (lease, heartbeat, verified submit, fail/retry, sweeper) |
| `src/runner/` | `/runner/*` HTTP routes (HMAC auth) and the registry (`createRegistrationToken`, `register`, `revokeRunner`) |
| `src/jira/` | `createJiraClient({ apiBaseUrl, token })` + ADF helpers |
| `src/templates.ts` | Deterministic reply templates (agent reply, Jira comment, `/api` `summaryText`) |
| `src/embedded.ts` | Embedded demo runner wiring |
| `src/api/` | Every `/api/*` route in `contracts/api.md` §2 (WP5): runs, KRIs, radar, issues, context pack, decisions, rules, runners, settings, status, monitor, radar sweep, demo load, workpaper |
| `src/confluence/` | `createConfluenceClient({ baseUrl, token })` — REST v2 pages/spaces + CQL, base `https://api.atlassian.com/ex/confluence/<cloudId>` |

## For WP5: `mountApi(router, ctx)`

`src/api/index.ts` exports `mountApi(router: express.Router, ctx: GatewayContext)`. `app.ts` mounts the router at
`/api` **after** FIT verification, `express.json({ limit: '1mb' })` and tenant auto-creation, so every handler can call
`forgeOf(res)` → `{ tenantId, apiBaseUrl, installationId, principal, userToken, systemToken, claims }`.

`GatewayContext` (`src/context.ts`):

| Field | Use |
|---|---|
| `config` | `GatewayConfig` (publicUrl, leaseMs, jobTimeoutMs, …) |
| `db` | raw better-sqlite3 handle (`db.transaction(fn)` for multi-row writes) |
| `repos.tenants` | `get`, `list`, `ensure`, `upsertInstall`, `setStatus`, `getSettings(tenantId)`, `updateSettings(tenantId, patch, at)` — settings default `{ spaceKey: 'RT', timeZone: 'America/New_York', thresholds: {}, radarWithinBusinessDays: 2, demoRunnerEnabled: true }` |
| `repos.runs` | `get`, `getForTenant`, `list(tenantId, { issueKey, kind, status, limit })` (newest first), `latestCompleted(tenantId, kind)`, `update` |
| `repos.jobs` | `listByRun`, `get` |
| `repos.runners` | `listByTenant(tenantId, { includeRevoked })`, `listEmbedded()`, `get` — embedded runner: `runnerId 'embedded-demo'`, `tenantId '*'`, `embedded: true` |
| `repos.decisions` | `insert(Decision)`, `get`, `listByIssue`, `listByTenant` (store only; WP5 adds the routes) |
| `repos.ledger` | `append(tenantId, kind, refId, payload, at) → LedgerEntry` (hash-chained, atomic), `list`, `verifyChain(tenantId)` |
| `repos.jiraItems` | `get(tenantId, dedupeKey)`, `upsert(...)`, `list(tenantId, prefix)` — radar/monitor/demo dedupe |
| `repos.tasks` | A2A tasks (WP5 normally doesn't need it) |
| `rules` | `RulesApi` (`parseScope`, `getRule`, `listRulePacks`, `defaultCalendar`, `riskTier`, …) |
| `runs` | `createRun({ tenantId, scope, trigger, issueKey? }) → RunRecord` (returned `failed` with `RUNNER_OFFLINE` when unroutable), `waitForRun(runId, ms)`, `onCompleted(listener) → unsubscribe` (every terminal run: completed/failed/canceled), `cancelRun`, `getForTenant` |
| `queue` | `JobSource` + `sweep()` |
| `runners` | `createRegistrationToken({ tenantId, name, partners, attestation, createdBy }) → { registrationToken, expiresAt, command }`, `revokeRunner(tenantId, runnerId, actor?) → boolean` |
| `confluence(cloudId, token)` | `ConfluenceClient`: `getSpaceByKey`, `findPageByTitle`, `getPage`, `createPage`, `updatePage`, `searchCql`. Errors are `ConfluenceError` (`status`). |
| `jira(apiBaseUrl, token)` | `JiraClient`: `getIssue`, `addComment(ADF)`, `getTransitions`, `transition`, `transitionTo(name)`, `addLabels`, `createIssue`, `updateIssue`, `linkIssues`, `searchJql`. Errors are `JiraError` (`code: 'JIRA_ERROR'`, `status`). Use `forge.userToken` for user-initiated calls, `forge.systemToken` for scheduled ones (configured space only). |
| `now()`, `ids`, `log`, `sleep` | Injectable clock, id generator (`ids.runId()`, `ids.id(prefix)`, `ids.uuid()`), JSON logger (redacts secrets), sleep |
| `embeddedRunnerStatus()` | `'running' \| 'stopped'` |
| `background(promise)`, `whenIdle()` | Track background work (e.g. posting a comment when a run completes) so tests/shutdown can await it |

Templates for `/api`: `renderRunReply({ run, normalized?, thresholdFor?, mentionAccountId? })`,
`renderRunFailure(...)`, `renderHelp(...)` from `src/templates.ts` return `{ text, adf }`.

Tests: `test/helpers/harness.ts` (`createTestGateway`, `fitFor`, `listen`, `post`, fake fetch for Jira + push) and
`test/helpers/fake-rules.ts`.

## Design notes

- **Persistence:** tasks, runs, jobs, runners, registration tokens (sha256 only), decisions, ledger and Jira dedupe keys
  live in `$DATA_DIR/regtrail.db`. Tokens (FIT, `x-forge-oauth-*`) are held in memory only for the life of a task. After
  a restart, WORKING tasks resume: when the run completes the task becomes COMPLETED (GetTask works), but the comment
  and push are skipped because no token survived.
- **Embedded runner:** one global runner row `embedded-demo` (tenant `*`) serves every tenant's embedded jobs through
  the in-process `JobSource` (same leases, heartbeats and signature check with its derived key).
- **Routing:** per partner, the active registered runner covering it (priority, then most recently seen); otherwise
  `embedded-demo` if the tenant's `demoRunnerEnabled`. A routed runner not seen for 90 s, or a job not claimed within
  60 s, fails the run with `RUNNER_OFFLINE` ("Kestrel laptop offline since 3:02 pm PT").
- **Agent replies** are COMPLETED (not FAILED) even when the runner is offline, so Jira shows the text; the public
  comment is posted once (`tasks.comment_posted`).
- `/debug/*` is mounted only when `DEBUG_KEY` is set **and** `NODE_ENV !== 'production'` (header `x-debug-key`).

## Run locally

```powershell
npm ci
npx tsc -b
$env:FORGE_APP_ID = "ari:cloud:ecosystem::app/574479d2-293a-4abd-9cfd-382118888bec"
$env:DATA_DIR = ".\data"
node services/gateway/dist/src/server.js
```

## Deploy (Fly, from the repo root)

```powershell
fly deploy --config services/gateway/fly.toml --dockerfile services/gateway/Dockerfile .
```

The image is built from the repo root (npm workspaces), runs as the non-root `node` user (the entrypoint fixes the
ownership of the `/data` volume first) and needs 512 MB (DuckDB + in-memory synthetic demo data).
