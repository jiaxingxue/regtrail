# RegTrail — BUILD SPEC (v11)

**Status:** this is the coordinator's **primary document**. Where it differs from the design docs in `docs/design/`, **this file wins**.
**Date:** Mon Dec 14, 2026, 23:30 PT
**Deadline:** Tue Dec 22, 12:00 pm PT. **Feature freeze: Thu Dec 17, 12:00 pm PT.** Target submit: Mon Dec 21, 5:00 pm PT.
**Owner:** Chris (Jiaxing Xue), github.com/jiaxingxue

Domain and background (read as needed, don't re-derive):
- `docs/design/regtrail-design-v6.md` §2 (workflow, failure paths F1–F10), §3 (problems and evidence), **§5 (rule packs RE1–RE6, CP1–CP3 with citations)**, §7 (demo personas)
- `docs/design/regtrail-design-v8.md` §2 (testing modes M1–M6), §4 (surfaces)
- `docs/design/regtrail-design-v9.md` §2 (runners, self-hosted pattern), §3 (Context Pack, decision log)
- `docs/design/regtrail-design-v10.md` (principle, fallback ladder, data connectors)
- `docs/spikes.md` + `test/fixtures/a2a/*.json` (**verified platform behavior; build against these**)

---

## 1. Principle and one-paragraph product

**Test where the data lives. Decide with full context.**

RegTrail is a Forge app plus a hosted gateway and portable runners. It lets a sponsor bank and its fintech partners test regulatory compliance (Reg E error resolution, 12 CFR 1005.11; CFPB complaint timeliness) **on demand, continuously, and before deadlines are missed**, on data that never leaves its owner. People reach it in two ways:
- the **RegTrail Test Runner**, a remote agent (`rovo:agentConnector`, A2A 1.0) that you assign or @mention on Jira work items;
- the **RegTrail Assistant**, a built-in Rovo agent with actions, used from Rovo Chat.

Runners execute cited, versioned rule packs locally and return only aggregates, rule outcomes, tokenized case refs and hashes. At decision time Jira shows a **Context Pack**: rule and citation, procedure, owners, prior runs, open issues/MRAs, and the decision log. Results are deterministic and re-performable. All demo data is synthetic and fictional.

---

## 2. Verified platform facts (from spikes on Dec 14; don't contradict)

| Fact | Source |
|---|---|
| Forge CLI **16.1.0** and Node **≥ 24.22** are required (CLI 14.2 rejects `jsonRpcTransport.pushNotifications`) | spikes.md |
| Deploying with `rovo:agentConnector` needs `forge deploy --approve SYSTEM_USER_CHANGE_RULE` | spikes.md |
| **Assignment works**: the agent shows as "RegTrail Test Runner with <user>" in Assignee; the reply shows in the work item's **Agent sessions** panel, marked **"Only visible to you"** | spikes.md |
| ⇒ **Every result must also be posted as a Jira comment** (public) | spikes.md |
| SendMessage shape: see `test/fixtures/a2a/*-a2a-SendMessage.json`. `parts[0].text` (generic instruction); `parts[1].data` = `{userAccountId, agentAccountId, issue:{id, fields:{key, summary, description}}, invocationType}`; `parts[2].data.browsingContext {url, product}` | fixture |
| For `ISSUE_COMMENT_MENTION`, `parts[0].text` is generic ("You have been mentioned in a comment…"). **The user's comment body is in a data part**; parse scope from all data parts | spikes.md |
| `contextId: ""` and `taskId: ""` on new tasks; `configuration.returnImmediately: true`; `taskPushNotificationConfig.url` = `https://a2a.atlassian.com/v1/forge/callback/push/<cloudId>/<uuid>`, `authentication.scheme: ForgeToken` | fixture |
| Push callback: POST `{statusUpdate:{taskId, contextId, status:{state, timestamp}}}` with `Authorization: Bearer <x-forge-oauth-user token>` → **202** | spike gateway |
| Jira then calls **GetTask** (~2 s later). **Unwrapped** result (the Task object itself as `result`) works | spikes.md |
| Task states used: `TASK_STATE_WORKING`, `TASK_STATE_COMPLETED`, `TASK_STATE_CANCELED`; message `role: ROLE_AGENT`, parts `[{text}]`, artifacts `[{artifactId, name, parts}]` | spike gateway (accepted by Jira) |
| FIT: `iss forge/invocation-token`, `aud ari:cloud:ecosystem::app/574479d2-293a-4abd-9cfd-382118888bec`, JWKS `https://forge.cdn.prod.atlassian-dev.net/.well-known/jwks.json`; `app.apiBaseUrl` = `https://api.atlassian.com/ex/jira/<cloudId>`; `principal` = invoking accountId; `context.cloudId` | fixture |
| Headers: `x-forge-oauth-user`, `x-forge-oauth-system`, `a2a-version: 1.0` | fixture |
| Install event body: `{id(installationId), context: ari:cloud:jira::site/<cloudId>, installerAccountId, app{...}, environment{id}, permissions{scopes, external.fetch.backend}}` | fixture |
| `invokeRemote('gateway', {path})` from a Forge function: `path` is appended **directly** to `remotes[].baseUrl` (gateway received `/api/run`) | spikes.md |
| scheduledTrigger/trigger with `endpoint:` → POST to the endpoint's `route.path` | Forge docs + manifest |
| Default Rovo doesn't see app actions; users pick **RegTrail Assistant** in the agent switcher. Action input `issueKey` was auto-filled from context | spikes.md |
| Agents can't be assigned **JSM requests**; use Jira software/business work items | Atlassian JSDCLOUD-18577 |
| Fly **trial** stops machines after 5 min (fixed: card added). Deploys restart the machine and cut long-polls | spikes.md |
| ⇒ **The gateway must persist tasks, jobs, runs and decisions in SQLite on `/data`**; runners retry with backoff | spikes.md |

**Live environment (don't break it):**
- Demo site: `https://one-atlas-kcud.atlassian.net` (expires 2027-03-14). Jira space **RegTrail**, key **RT** (team-managed; work types Task/Story/Bug/Research Item; statuses To Do / In Progress / In Review / Done).
- Forge app ID: `ari:cloud:ecosystem::app/574479d2-293a-4abd-9cfd-382118888bec` (**reuse it**: `app/manifest.yml` must keep this `app.id`).
- Gateway: `https://regtrail-gw-chris.fly.dev` (Fly app `regtrail-gw-chris`, region sjc, volume `regtrail_data` at `/data`). Secrets already set: `FORGE_APP_ID`, `RUNNER_KEY`, `DEBUG_KEY`.
- `spike-kit/` is the working reference implementation. **Don't edit it**; build the real code beside it.

---

## 3. Scope

### P0 (must ship by Thu noon)
1. **`packages/rules`**: business-day calendar (institution-configurable; default FRB holidays 2026–2027); rule packs `regE-1005.11@v1` (RE1–RE5 automated; RE6 flagged as judgment/sampled) and `cfpb-complaints@v1` (CP1–CP2; CP3 linking P1). Each has citations, versions and effective dates. Plus population evaluation, seeded sampling (re-performable), KRIs, **Deadline Radar** computation (open cases due within N business days with the required action missing), **scope grammar** (deterministic parse of requests like "test RE2 for Kestrel since Dec 1"), and result hashing. Pure TypeScript; no Forge imports; table-driven tests including holiday edges (Thanksgiving Nov 26 2026, Christmas Dec 25 2026, year-end).
2. **`packages/runner`** (`@regtrail/runner`):
   - CLI `register` / `start`; outbound polling with backoff and jitter; tolerates 502 and resets.
   - Data connectors: **files** (CSV/Parquet via DuckDB) and **Postgres** (P0 interface + tests in CI with a service container), behind a generic interface + mapping file.
   - Results are signed (HMAC with the per-runner key), and the runner identity + attestation label (`bank-executed` / `partner-attested` / `demo`) is included.
   - **Embedded mode**, used inside the gateway for the demo.
3. **Synthetic data generator** (inside `packages/runner/demo`):
   - Deterministic and seeded.
   - Ridgeline Community Bank; partners Kestrel Card, Pinecone Wallet, Larkspur Pay.
   - About 4 years of history (≥ 50k cases total) plus a **time-driven live feed**: cases "arrive" as a pure function of the clock, so restarts are harmless and deadlines approach in real time.
   - Planted failures F1–F10 (v6 §2.4), including F1 around Thanksgiving.
   - Tokenized IDs only; no names or PANs.
4. **`services/gateway`** (replaces the spike gateway, same Fly app):
   - A2A 1.0 JSON-RPC (`SendMessage`, `GetTask`, `CancelTask`) per §2; FIT verification; push callbacks with retry on 429/502/503.
   - **SQLite persistence** (better-sqlite3) for tenants (install events), tasks, jobs, runs, decisions and the ledger.
   - Runner registry (registration tokens → per-runner keys), job queue with leases, timeouts and retries, routing by partner → runner, signed-result verification.
   - `/api/*` endpoints for `invokeRemote`: `run`, `run/:id`, `kris`, `radar`, `issues`, `context-pack`, `decisions`, `runners`, `demo/load`, `monitor`, `radar-sweep`.
   - Jira REST writes: comments (ADF), transitions, labels, issue creation.
   - **Embedded demo runner** started in-process.
   - Health check at `/healthz`. **No `/debug/*` endpoints** in production builds, unless `DEBUG_KEY` is set and `NODE_ENV !== 'production'`.
   - **Agent behavior per invocation:**
     - `ISSUE_ASSIGNMENT` on a work item labelled `regtrail-test-request` (or a summary starting "Test"): parse the scope from the summary + description, run it, post the result comment, transition to **In Review**, and @mention the requester.
     - `ISSUE_ASSIGNMENT` on a work item labelled `regtrail-issue`: run the **M5 lookback**. If the period is missing → `TASK_STATE_INPUT_REQUIRED` with explicit options.
     - `ISSUE_COMMENT_MENTION` / chat: parse the scope from the comment or message. If ambiguous → INPUT_REQUIRED (e.g., "Which partner? Kestrel / Pinecone / Larkspur / All").
     - Always: a private session reply **and** a public comment; cite rule IDs, citations, run ID, rule-pack version, result hash and the attestation label.
5. **`app/`** (Forge app, keeps `app.id`):
   - `rovo:agentConnector` "RegTrail Test Runner" (push notifications).
   - `rovo:agent` "RegTrail Assistant" with actions: `run-test`, `get-run`, `get-partner-kris`, `get-radar`, `list-open-issues`, `explain-rule`, `get-context-pack`, `record-decision`. Each calls the gateway via `invokeRemote` and **never invents results**.
   - `rovo:skill` (Reg E testing procedure, SKILL.md).
   - `scheduledTrigger` → endpoint `/api/monitor` (day) and `/api/radar-sweep` (hour).
   - Install trigger → `/atlassian/installed`.
   - UI (**UI Kit**):
     - `jira:globalPage` "RegTrail Hub": partner KRIs, trends, Deadline Radar, recent runs, "Run now", data freshness, runner status.
     - `jira:issuePanel` "RegTrail": the Context Pack, the latest run for this item, decision buttons (severity, escalate, risk-accept with expiry, approve lookback scope) → `record-decision`.
     - `jira:adminPage`: runners (create registration token, list, revoke), thresholds, calendar view, **Load demo scenario**, "Not legal advice" notice.
   - **Demo scenario loader** (in space RT): Test Request tasks, ISS-7 (labelled `regtrail-issue`, linked to MRA-3), MRA-3 (`regtrail-mra`), Radar items (`regtrail-radar`), and a procedure reference. Use labels, not custom work types.
6. **Context Pack + decision log** (v9 §3), served by the gateway `/api/context-pack`. Sources:
   - Jira (issue, links, labels, comments);
   - run history;
   - decisions;
   - rule metadata;
   - procedure link (a Confluence URL if configured, else the rule citation link).
7. **Docs:** README, judge guide (install → Load demo → assign RT Test Request to the Test Runner → Hub → Rovo), architecture diagram (Mermaid), Devpost draft, video script (v8 §11 adapted), "Not legal advice".
8. **CI** (GitHub Actions): lint, typecheck, tests; Postgres service container for connector tests; Docker build of the gateway. **Optional deploy-to-Fly job**, only when the `FLY_API_TOKEN` secret exists, on push to `main`.

### P1 (only after P0 is green; drop at freeze if not done)
- Confluence workpaper page per run (requires Confluence scopes; install on both apps).
- CP3 complaint ↔ dispute linking.
- Lite mode: `@regtrail/rules` inside Forge on a bundled synthetic sample (≤ 500 cases) when the gateway is unreachable. Otherwise a cached Hub snapshot in Forge KVS + a banner.
- `rovo:mcp` (read-only tools).

### P2 (roadmap only; mention in docs, don't build)
JSM partner portal, Teamwork Graph `graph:connector`, Snowflake/BigQuery/SQL Server connectors, LLM narrative.

**Cut order if late:** P1 items → decision buttons beyond severity/escalate → trends chart (keep table) → Postgres connector (keep files) → M5 lookback.
**Never cut:** gateway persistence, M1 assignment, M2 mention + INPUT_REQUIRED, M3 monitor, M4 radar, Hub, issue panel Context Pack, embedded demo runner, laptop runner CLI, public comment + session reply.

---

## 4. Repo layout and ownership (one subagent per work package)

```
regtrail/
  CLAUDE.md, README.md, PRIVACY.md
  docs/build-log/ (STATUS.md, NEEDS-CHRIS.md, NEEDS-AGENTS.md: build status, Chris's tasks, Chris's test findings)
  docs/ (BUILD-SPEC.md, COORDINATOR-PROMPT.md, design/, spikes.md, judge-guide.md, devpost.md, video-script.md, architecture.md)
  contracts/                     # COORDINATOR ONLY: types.ts, a2a.ts, job-protocol.md, api.md (gateway /api), sql-schema.sql, actions.json, rulepack.schema.json, population.schema.json
  packages/rules/                # WP1 calendar+rules+testing math+radar+grammar
  packages/runner/               # WP2 CLI, connectors, signing, embedded mode; WP3 demo generator (packages/runner/demo)
  services/gateway/              # WP4 A2A + persistence + jobs + runners + Jira client; WP5 /api endpoints + context pack + decisions
  app/                           # WP6 Forge app: manifest (COORDINATOR approves changes), functions/actions, UI Kit
  .github/workflows/             # WP7 CI/CD
  docs/*.md                      # WP8 docs, judge guide, Devpost, video script
  test/fixtures/a2a/             # recorded real payloads (read-only)
  spike-kit/                     # reference only (read-only)
```

| WP | Owner dirs | Depends on | Done when |
|---|---|---|---|
| WP1 Rules | packages/rules | contracts | All rules × pass/fail/n/a/needs-data tested; F1–F7 caught on fixtures; same seed → same sample; grammar tests (20+ phrasings) |
| WP2 Runner | packages/runner (not demo/) | WP1 | `register`/`start` against a local gateway; files + Postgres connectors pass; signed results verified; backoff test |
| WP3 Demo data | packages/runner/demo | WP1 | Deterministic; F1–F10 planted and caught; live feed advances with an injected clock |
| WP4 Gateway core | services/gateway (core) | contracts, WP1, WP2 | Contract tests replaying `test/fixtures/a2a/*` pass; SQLite persistence survives a restart test; INPUT_REQUIRED round-trip test; push retry test; FIT verification test (mock JWKS) |
| WP5 Gateway API | services/gateway/api | WP4 | Every `/api/*` route in `contracts/api.md` tested; context pack for ISS-7 matches the expected fixture |
| WP6 Forge app | app/ | contracts, WP5 API contract | `forge lint` clean; UI states (loading/empty/error/runner-offline/synthetic badge); actions return gateway data verbatim |
| WP7 CI/CD | .github | — | CI green on main; Docker build; optional Fly deploy gated on secret |
| WP8 Docs | docs | all | Judge can follow the guide on a fresh site in ≤ 10 min |

---

## 5. Schedule (compressed; we start Monday night)

| When (PT) | Cloud waves | Chris (local) |
|---|---|---|
| **Mon Dec 14 night** | **Wave 0:** CLAUDE.md, contracts, monorepo (npm workspaces, TypeScript, Vitest), CI. **Wave 1:** WP1, WP3, WP4 (core), WP2 in parallel | Push repo; start cloud project; K7 (3 min) |
| **Tue Dec 15** | **Wave 2:** WP5, WP6, finish WP2/WP4; integration tests M1–M5 on recorded payloads | AM: deploy new gateway (`fly deploy` from `services/gateway`) + `forge deploy` from `app/`; Load demo; test M1/M2/M4 in Jira; file NEEDS-AGENTS. PM: laptop runner as "Kestrel" |
| **Wed Dec 16** | **Wave 3:** hardening (restarts, retries, multi-tenant install/uninstall, permissions, idempotent callbacks, rate limits), P1 if green, docs draft | `forge deploy -e production`, Sharing link; install on a clean site as a non-contributor (K9); uptime monitor |
| **Thu Dec 17 (freeze 12:00)** | **Wave 4:** polish, copy, judge guide, Devpost draft, video script | Final production deploy; installation link test |
| Fri Dec 18 | Fix-only | Record video |
| Sat Dec 19 | Fix-only | Edit, upload (public), Devpost draft |
| Sun Dec 20 | — | Buffer, regression |
| **Mon Dec 21** | — | **Submit by 5 pm** |

---

## 6. Deployment notes (for agents writing docs and CI)

- Gateway: `services/gateway/Dockerfile` + `fly.toml`. Same app name (`regtrail-gw-chris`), mount `regtrail_data` → `/data`, `auto_stop_machines = 'off'`, `min_machines_running = 1`, health check `/healthz`, shared-cpu-1x. Memory 512 MB if DuckDB needs it (note it in NEEDS-CHRIS; it's a cost decision).
- Forge: `cd app`, `forge deploy --approve SYSTEM_USER_CHANGE_RULE`, `forge install --upgrade` (Jira). Production: `forge deploy -e production --approve SYSTEM_USER_CHANGE_RULE`.
- All commands in docs for Chris must be **PowerShell, one command per line**.
