# Gateway HTTP API (v1)

COORDINATOR-OWNED. Base URL: `https://regtrail-gw-chris.fly.dev` (Forge remote key `gateway`). Types: `contracts/types.ts`, `contracts/a2a.ts`, action I/O: `contracts/actions.json`.

## 0. Conventions

- **Auth.** Every route below except `/healthz` and `/runner/*` requires a valid **Forge Invocation Token** (`Authorization: Bearer <FIT>`): JWKS `https://forge.cdn.prod.atlassian-dev.net/.well-known/jwks.json`, `iss = forge/invocation-token`, `aud = FORGE_APP_ID`, 10 s clock tolerance. `401 UNAUTHENTICATED` otherwise. In tests, inject a local JWKS (never a skip flag in production).
- **Tenant** = `fit.context.cloudId`. Every read/write is scoped to it. `apiBaseUrl` = `fit.app.apiBaseUrl`.
- **Tokens.** `x-forge-oauth-user` (user-initiated: actions, UI resolvers, agent) and `x-forge-oauth-system` (scheduled triggers, install). Held in memory only for the life of the work they authorize; never persisted, never logged. Jira writes from user-initiated calls use the **user** token; `/api/monitor`, `/api/radar-sweep` and `/api/demo/load` use the **system** token and write only to the configured space (default `RT`).
- **invokeRemote path**: the Forge app passes `path` exactly as listed (it is appended directly to the remote baseUrl — verified). Query strings are allowed. Methods as listed.
- **Errors**: `{ "error": { "code": ErrorCode, "message": string }, "lastKnown"?: { "asOf": IsoDateTime, ...same shape as success } }`. When a runner or Jira is down, routes that have cached data return `200` with `"degraded": { "reason": string, "since": IsoDateTime }` plus the last known data (CLAUDE.md #9).
- **Confluence**: base `https://api.atlassian.com/ex/confluence/<cloudId>` (FIT `apiBaseUrl` is Jira-specific), REST v2 (`/wiki/api/v2/pages`, `/wiki/api/v2/spaces`) and CQL search (`/wiki/rest/api/search`). Same token rules as Jira. Scopes: `read:page:confluence`, `write:page:confluence`, `read:space:confluence`, `search:confluence`. Requires the app to be installed on Confluence on the same site; if Confluence calls fail (403/404), fall back to the citation link and say so (`procedure.source = 'citation'`).
- **Every success body** that reports results includes `disclaimer: "Not legal advice: validate rule packs with your compliance team."`
- JSON only; max body 1 MB. No consumer data in any response (tokenized refs only).

## 1. Platform routes

| Method | Path | Auth | Body / query | Response |
|---|---|---|---|---|
| GET | `/healthz` | none | — | `{ ok: true, version, time, db: 'ok', embeddedRunner: 'running'|'stopped' }` |
| POST | `/a2a/json-rpc` | FIT (module `rovo:agentConnector`) | JSON-RPC `SendMessage` / `GetTask` / `CancelTask` (`contracts/a2a.ts`) | see §3 |
| POST | `/atlassian/installed` | FIT | `InstalledEvent` | `200 { ok: true }` — upserts tenant (installationId, cloudId, apiBaseUrl, installer); ledger `install` |
| POST | `/atlassian/uninstalled` | FIT | `UninstalledEvent` | `200 { ok: true }` — marks tenant uninstalled; revokes its runners; data kept 30 days |
| * | `/runner/*` | runner HMAC | see `job-protocol.md` | |
| GET | `/debug/*` | `DEBUG_KEY` **and** `NODE_ENV !== 'production'` | — | not mounted otherwise |

## 2. `/api/*` routes (Forge `invokeRemote`, actions, UI resolvers, scheduled triggers)

### `POST /api/run`
Body `{ text?: string, scope?: TestScope, issueKey?: string, source?: RunTrigger['source'] }` (one of `text` / `scope` required). `scope.sample` with seed `''` or size `0` = default (first 12 hex of the population query hash, size 25).
- `text` is parsed with `rules.parseScope` (today = tenant TZ).
- → `202 { runId, status: 'queued', normalized: string, runners: [{runnerId, runnerName, attestation, partners}] }`
- → `200 { status: 'needs-input', question, options: string[], partial }` when ambiguous (no run created).
- → `400 SCOPE_UNRECOGNIZED { examples }`.
- If `issueKey` is set, the result comment is posted to it on completion (user token).

### `GET /api/run/:runId`
→ `{ run: RunRecord, summaryText: string, disclaimer }` (`summaryText` = the same template as the agent reply). `404` unknown run in this tenant.

### `GET /api/runs?issueKey=&kind=&limit=20`
`kind` (optional) is a comma list of `test`, `lookback`, `monitor`, `radar` (`400` if none is valid).
→ `{ runs: (RunRecord without result.rules[].exceptions)[] }` newest first.

### `GET /api/kris?partner=`
Latest completed **monitor** run per partner. KRIs (automated rules) are reported for the **last full month** before the as-of month. `trend` is read from the stored monthly history (`kri_months`, kept across monitor runs, newest as-of wins per partner + rule + month): the 13 complete months before the as-of month. The partial current month is never included. Each point carries `evaluated` (n).
→ `{ asOf, lastRunId, partners: [{ partnerId, name, riskTier, riskBasis: string[], riskWatch: string | null, openMras: OpenMra[], escalation: Escalation, kris: Kri[], trend: KriMonthPoint[] }], freshness: { lastRunAt, stale: boolean /* > 26 h */ }, degraded?, disclaimer }`
Run 4: `riskTier` comes from `RulesApi.riskAssessment` with the tenant's open MRAs (JQL `labels = regtrail-mra AND statusCategory != Done` in the RegTrail space, user token, 4 s budget; on failure the last known MRAs and `degraded`). `escalation` is `RulesApi.escalation` with the partner's existing monitor breach items (`jira_items`, e.g. RE2 → RT-5).

### `GET /api/radar?partner=&within=2`
Latest radar sweep (or a fresh one if none in the last 70 min).
→ `{ asOf, asOfLocalDate, timeZone, lastRunId, withinBusinessDays, counts: [{ partnerId, ruleId, count }], items: RadarItem[] /* max 200 */, disclaimer }`
`asOfLocalDate` is the bank-local evaluation date (`timeZone`, tenant setting): `businessDaysRemaining` counts from it, so 0 = due today. `asOf` is the UTC instant.

### `GET /api/issues?partner=&includeMras=true`
Open Jira items labelled `regtrail-issue` / `regtrail-mra` / `regtrail-radar` (JQL, user token).
→ `{ issues: JiraItemRef[], mras: JiraItemRef[], radar: JiraItemRef[] }`

### `GET /api/context-pack?issueKey=RT-7`
→ `ContextPack` (`contracts/types.ts`), including the optional `latestLookback` (latest completed lookback for the issue or its rule + partner), `escalation` (Run 4, deterministic; also uses the repeat finding, an `escalate` decision already on record and the latest lookback), `partner.riskBasis` / `partner.riskWatch` (the watch line is also an alert) and `degraded` (when Jira was unavailable). Sources: Jira issue + links + labels + comments (user token), run history, decisions, rule metadata, procedure link (configured Confluence URL, else rule citation link). Recommendation is deterministic (rule outcome + repeat flag + decisions → playbook step).

### `GET /api/decisions?issueKey=`
→ `{ decisions: Decision[] }`

### `POST /api/decisions`
Body `{ issueKey, type: DecisionType, value, rationale, expiresAt?, linkedRunId? }` (actor = `fit.principal`; `400` if no principal or `risk-accept` without `expiresAt`).
→ `201 { decision: Decision }`; also posts a short ADF comment on the issue ("Decision recorded: …", user token) and appends to the ledger.

### `GET /api/rules` · `GET /api/rules/:ruleId`
→ `{ rulePacks: RulePackMeta[] }` · `{ rule: RuleMeta, rulePackVersion, calendarVersion }` (for `explain-rule`).

### `GET /api/runners`
→ `{ runners: [{ runnerId, name, attestation, partners, connector, status: 'online'|'offline'|'revoked', lastSeenAt, version, embedded: boolean }] }`

### `POST /api/runners`
Body `{ name, partners: PartnerId[], attestation: 'bank-executed'|'partner-attested' }` (admin UI).
→ `201 { registrationToken, expiresAt, command: 'node packages/runner/dist/src/cli.js register --gateway <url> --token <token> --name "<name>"' }` — the token is shown once.

### `DELETE /api/runners/:runnerId`
→ `200 { runnerId, status: 'revoked' }`

### `POST /api/run/:runId/workpaper` (P1)
Creates (idempotently) a Confluence workpaper page for a completed run in `confluenceSpaceKey`: scope, population query hash, row count, seed, rule-pack/calendar versions, per-rule results, tokenized exceptions, citations, ledger hash, "Not legal advice". User token. → `201 { pageId, url }`.

### `GET /api/settings` · `PUT /api/settings`
`{ spaceKey: 'RT', confluenceSpaceKey: 'RT', siteUrl?: string /* https origin of the Atlassian site, for browse links */, procedurePages?: Partial<Record<RuleId, { pageId: string; title: string; url: string }>>, timeZone: 'America/New_York', thresholds: Partial<Record<RuleId, number>>, radarWithinBusinessDays: 2, demoRunnerEnabled: true, procedureUrl?: string, calendar: CalendarConfig /* incl. nonBusinessDayReceipt: 'next-is-day-0' | 'next-is-day-1', default 'next-is-day-1' */ }` (`PUT` = partial update; admin page). `GET` also returns `calendarPreview: { date, name }[]` for the next 12 months.

### `GET /api/status`
For Hub/Admin banners. → `{ gateway: { version, time }, runners: {online, offline}, lastMonitorAt, lastRadarAt, tenant: { installed: true, spaceKey } }`

### `POST /api/demo/load`
Creates (idempotently, by label + summary) in the configured space: 3 Test Request tasks (`regtrail-test-request`), ISS-7 "Late provisional credit – Kestrel" (`regtrail-issue`, linked "relates to" MRA-3), MRA-3 (`regtrail-mra`), a procedure reference item (`regtrail-procedure`), **3 Confluence procedure pages** in `confluenceSpaceKey` ("Reg E Dispute Procedure", "Complaint Handling Procedure", "Partner Oversight Policy"; synthetic content, idempotent by title; page ids stored in settings.procedurePages; skipped with a warning if Confluence is not installed or the space is missing), and triggers one monitor run + one radar sweep. System token.
→ `200 { created: JiraItemRef[], existing: JiraItemRef[], confluencePages: { title, url, status: 'created'|'existing'|'skipped' }[], monitorRunId, radarRunId }`

### `POST /api/monitor` (scheduledTrigger, daily)
Body: Forge scheduled-trigger event (ignored except for logging the module key). Runs `kind: 'monitor'` over all partners, both packs, period = trailing 13 months. On KRI breach opens or updates **one deduplicated** item per partner+rule (`regtrail-issue`, `regtrail-monitor`) with a comment; system token.
→ `200 { runId, runIds: string[], status }` — one run per rule pack; `runId` = `runIds[0]` (returns once queued; Forge triggers time out at 55 s).

### `POST /api/radar-sweep` (scheduledTrigger, hourly)
Runs `kind: 'radar'` (open cases, within `radarWithinBusinessDays`). Creates/updates **one Radar item per partner per day** (`regtrail-radar`, summary "Deadline Radar – Kestrel Card – 2026-12-15") in place, tokenized refs only; system token.
→ `200 { runId, runIds: string[], status }` — one run per rule pack; `runId` = `runIds[0]`.

## 3. Agent behavior (`/a2a/json-rpc`)

`SendMessage` → immediately `{ task }` with `TASK_STATE_WORKING` (spike-verified). Then asynchronously:

| Invocation | Condition | Action |
|---|---|---|
| `ISSUE_ASSIGNMENT` | item labelled `regtrail-test-request` **or** summary starts with "Test" | parse scope from summary + description (+ labels via REST); run; post result comment; transition to **In Review**; @mention the requester |
| `ISSUE_ASSIGNMENT` | item labelled `regtrail-issue` | **M5 lookback** (rule + partner from the issue; period from description). Period missing → `TASK_STATE_INPUT_REQUIRED` with options e.g. `Last 12 months / Since 2023-01-01 / Since 2022-09-01 (4-year lookback)` |
| `ISSUE_COMMENT_MENTION` / chat | — | parse scope from the comment text found in **any data part** (and text parts beyond the generic first one). Ambiguous → `TASK_STATE_INPUT_REQUIRED` with the grammar's question + options |
| continuation | SendMessage with `message.taskId` = a task in `INPUT_REQUIRED` | merge the reply (exact option or free text through the grammar) into the stored partial scope; continue |
| other | unrecognized scope | `TASK_STATE_COMPLETED` with a help message listing example requests (never guess) |

Always, on completion: status message (private session reply) **and** a public Jira ADF comment, both from the same template, citing rule IDs, citations (eCFR links), run ID, rule-pack version, result hash, runner + attestation label, and ending with the "Not legal advice" footer. Push callback after every state change (`WORKING` → `INPUT_REQUIRED` | `COMPLETED` | `FAILED`). Tasks, contexts and partial scopes are persisted in SQLite; tokens are held in memory only, so after a restart a resumed task records its result for GetTask but cannot post a comment or push (the run is still visible in the Hub and issue panel).
