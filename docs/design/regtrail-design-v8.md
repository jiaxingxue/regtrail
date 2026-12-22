# RegTrail — v8: Warehouse-Native, On-Demand and Real-Time Compliance Testing with an Assignable Remote Agent

**Version:** v8 · Sun Dec 13, 2026 (evening)
**Status:** **Source of truth for architecture, agents, work packages, schedule and coordinator prompt.** It replaces v6 §4, §6, §8–§10 and all of v7.
**Still valid from v6:** §1 (hackathon fit), §2 (workflow and failure paths), §3 (problems and evidence), §5 (rule packs RE1–RE6, CP1–CP3, citations), §7 (demo personas), §12–§13 (checklist and risks, plus the additions below).
**Deadline:** Tue Dec 22, 12:00 pm PT · **Target submit:** Mon Dec 21, 5:00 pm PT

---

## 0. What changed and why

| # | Your point | v8 decision |
|---|---|---|
| 1 | Testing shouldn't only be quarterly. Companies want to **test any time** and get **real-time insight** | Three ways to test: **On-demand** (anyone, any time, any scope, by assigning or @mentioning the agent, chatting, or filling in a Test Request), **Continuous monitoring** (scheduled full-population runs with KRI trends), and **Deadline Radar** (catches cases *before* they breach a Reg E or complaint deadline). The quarterly test still exists; it's just one scheduled run among many |
| 2 | Bank data stays in the **data warehouse**, even for current testing, not only lookbacks | **Warehouse-native testing is now the core.** The **RegTrail Test Runner** is a hosted remote agent that runs the rule packs where the data lives. Jira and Confluence hold the context: test definitions, results summaries, issues, MRAs, procedures, decisions. **No case-level consumer data is stored in Atlassian**; only aggregates and tokenized case references come back |
| 3 | The hackathon promotes **Forge Remote Agents** for the **Assignable Agents** bonus | The Test Runner is a **`rovo:agentConnector` (A2A 1.0) agent** you can assign or @mention in Jira and chat with in Rovo. It is the centerpiece of the **Best Agents (Rovo / Assignable)** entry. MCP stays as a secondary write-up. A submission can still win only **one** bonus |
| — | Keep it safe for judging | **Lite mode:** the v6 Forge-only engine (CSV in, rules in Forge) stays as a fallback, so the app works even if the remote service is unreachable. Both modes run the **same `@regtrail/rules` package**, so results are identical |

---

## 1. Real-world framing (what you'll say in the pitch)

> In a real bank, dispute and complaint data flows from fintech partners into the bank's **data warehouse** (Snowflake, BigQuery, Databricks, Postgres), not into a ticketing tool. Compliance testers then pull extracts into spreadsheets, quarterly. **RegTrail turns that around.** Its Test Runner agent runs cited, versioned rule packs **directly on warehouse data, whenever anyone asks**, and watches open cases continuously so deadline breaches are caught **before** they happen. Results land in Jira and Confluence, where the bank and its partners already coordinate the fix, together with the context: which procedure applies, what was decided last time, which exam commitment is at stake.

**How a bank would deploy this (be honest about it):** Atlassian's remote-agent guide expects a **hosted, multi-tenant service** and says it isn't suitable for on-premise apps behind customer firewalls. So production means a **vendor-hosted runner** reaching the bank's warehouse through a **read-only, least-privilege connection**: a Snowflake reader account or secure share, a private link, or a dedicated read-only role on a curated, tokenized view. The demo uses a synthetic warehouse; the design shows the production pattern.

---

## 2. Testing modes

| Mode | Who triggers it | How | Example | Output |
|---|---|---|---|---|
| **M1 On-demand (assign)** | Tester, CCO, partner manager | Create a **Test Request** work item (fields: rule pack, rules, partner(s), period, population filter) → assign it to **RegTrail Test Runner** | "Reg E provisional-credit timing, Kestrel, Dec 1–today" | Agent progress updates → result comment (pass rate, exceptions by rule, citations, run ID) → item moves to *In review* → human concludes |
| **M2 On-demand (mention / chat)** | Anyone | `@RegTrail Test Runner test RE2 for Pinecone last 7 business days`, or Rovo Chat | "How many Pinecone disputes are past day 8 without provisional credit right now?" | Same engine. If scope is ambiguous, the agent **pauses (INPUT_REQUIRED)** with explicit choices |
| **M3 Continuous monitoring** | Schedule | Forge **scheduled trigger** → `invokeRemote` to the runner → full-population run → Forge stores aggregates, updates KRIs and trends, opens or updates **deduplicated** issues on threshold breach | Daily 7:00 am Reg E + complaints run, all partners | Hub KRIs, trend charts, auto-issues with evidence |
| **M4 Deadline Radar (pre-breach)** | Schedule (e.g., every 30–60 min) and partner events | Runner computes **open cases approaching a deadline** (due within N business days, required action missing) | "6 Pinecone disputes reach day 10 tomorrow with no provisional credit" | One **Radar work item per partner per day**, updated in place, @mentioning partner ops in the JSM portal; **no consumer data**, only tokenized refs |
| **M5 Lookback** | Issue owner | Assign an **Issue** (e.g., ISS-7) to the runner | "Scope Sep 2022 – Nov 2026" | Affected cases by year and partner, amounts, tokenized CSV attachment |
| **M6 Quarterly program test** | Schedule or tester | An M1 run with sampling for judgment attributes (RE6) and a Confluence workpaper | "Q4 Reg E test" | Workpaper with population hash, seed, rule-pack version |

**Why the radar matters (the "proactive" story):** testing after the fact finds violations; the radar **prevents** them. It turns compliance monitoring into operational work the partner can act on today. Say it in one line in the video.

**Real-time, honestly scoped:** near real time means event-driven and minute-level freshness. Partner events (e.g., a Zendesk-style webhook when a dispute is opened or credited) go **into the warehouse feed**, which the runner reads. The demo simulates this with a **time-driven live feed** (section 5.3), so judges see cases arrive and clocks move.

---

## 3. Architecture

```
                     ATLASSIAN (context + coordination)                         OUTSIDE ATLASSIAN (data + compute)
 ┌─────────────────────────────────────────────────────────────┐      ┌───────────────────────────────────────────────┐
 │ Jira: Test Requests, Issues/MRAs, Radar items, COMPTEST     │      │ RegTrail Test Runner (hosted, multi-tenant)    │
 │ JSM portal: partner orgs (issue responses, evidence asks)   │      │  • A2A 1.0 JSON-RPC endpoint (agent)          │
 │ Confluence: procedures, workpapers, committee reports       │      │  • REST endpoints for Forge invokeRemote      │
 │ Rovo: chat, Teamwork Graph context                          │      │  • FIT (JWKS) verification, tenant registry   │
 │                                                             │      │  • @regtrail/rules  (same package as app)     │
 │ RegTrail Forge app                                          │      │  • Warehouse adapter interface                │
 │  • rovo:agentConnector "RegTrail Test Runner" ──A2A──────────────► │      ├─ DuckDB demo warehouse (synthetic,    │
 │  • rovo:agent "Compliance Assistant" + actions + rovo:skill │      │      │  4-yr history + live feed)            │
 │  • rovo:mcp (read-only tools)                               │      │      └─ Snowflake adapter (stretch)          │
 │  • scheduledTrigger → invokeRemote(/monitor, /radar) ───────────►  │  • Returns aggregates + tokenized refs only   │
 │  • Forge SQL: run records, aggregates, KRIs, ledger (hash)  │ ◄────│  • Calls Jira REST with user/app token for    │
 │  • UI: Hub, Radar, Test Run panel, Issue/MRA panel, Admin   │      │    comments, transitions, attachments         │
 │  • Lite mode: CSV ingest + rules in Forge (fallback)        │      └───────────────────────────────────────────────┘
 └─────────────────────────────────────────────────────────────┘                ▲ partner events (Zendesk-style webhook)
                                                                                 │ → warehouse feed (demo: simulator)
```

### Design rules
1. **One rules package.** `packages/rules` (`@regtrail/rules`) holds the calendar, rule packs, testing math and sampling. It's used by the runner (warehouse mode) and the Forge app (Lite mode). Pure TypeScript, no Forge imports, table-driven tests.
2. **Deterministic verdicts.** Rules compute; nothing is generated. The Test Runner's text is templated from results, with rule IDs, citations, run IDs and query hashes. The RegTrail Assistant runs inside Rovo: Rovo's model chooses which RegTrail action to call and phrases the answer, but every figure, rule outcome and escalation decision comes from RegTrail's deterministic actions. Request parsing is a **deterministic grammar plus structured fields**; on ambiguity the agent asks (INPUT_REQUIRED) with explicit options. No LLM calls in RegTrail's own code in the MVP. If you add one later, use it only to parse requests, never for verdicts, with a per-tenant cap.
3. **Data minimization by direction.**
   - Atlassian → runner: work-item fields, the user's message, tenant/cloud ID.
   - Runner → Atlassian: aggregates, rule results, **tokenized** case refs.
   - The warehouse never sends names, PANs or account numbers.
   - Forge stores run summaries and aggregates only.
4. **Permissions.** Agent-initiated Jira reads and writes use the **invoking user's app token**, so the agent sees and does only what that user can. Scheduled monitoring uses the **app system token** and writes only to bank-only projects. Partners see only their own Radar and Issue items in the portal.
5. **Re-performable runs.** Each run stores: run ID, rule-pack version, calendar version, warehouse snapshot or watermark, query hash, population count, seed (if sampled), result hash. These go to Forge SQL, hash-chained.
6. **Graceful degradation.** If the runner is unreachable, the UI says so, offers Lite mode, and shows the last successful run's results with their timestamp.
7. **Runs on Atlassian:** not claimed. The write-up explains why data and compute live outside Atlassian (the warehouse) and why that's the realistic pattern.

### Forge manifest (lock after spikes K8 and K10)
- `rovo:agentConnector` (key `test-runner`, name ≤ 30 chars "RegTrail Test Runner", `productContexts: [jira]`, `protocols.agent2Agent.version: "1.0"`, `jsonRpcTransport` with `pushNotifications: true`, conversation starters)
- `endpoint`s: `a2a` (agent) and `api` (invokeRemote), both pointing to remote `runner`, with `auth.appUserToken` and `auth.appSystemToken` enabled as needed
- `remotes`: `runner` with baseUrl
- `trigger`: `avi:forge:installed:app` (+ uninstall handling) so the runner registers tenants
- `scheduledTrigger`s: monitor (daily) and radar (hourly)
- `rovo:agent` "Compliance Assistant" + `action`s + `rovo:skill` (Reg E testing procedure) + `rovo:mcp` (read-only)
- UI: `jira:globalPage` (Hub + Radar), `jira:issuePanel` (Test Run / Issue / Radar panels), `jira:adminPage`
- SQL storage; scopes: `read:jira-work`, `write:jira-work`, `read:app-user-token`, `read:app-system-token`, JSM and Confluence scopes from v6, `app.rovo` metadata
- Lite mode keeps attachment read scope

**Two agents, two jobs.** The **Test Runner** (remote, assignable) *does work* on warehouse data. The **Compliance Assistant** (native Rovo) answers questions from Atlassian-side context (procedures, prior MRAs, run history) and can hand off: "Want me to ask the Test Runner to run this now?" That gives a credible multi-agent story without extra hosting.

---

## 4. Surfaces (replaces v6 §4)

| # | Surface | Module | What's new in v8 |
|---|---|---|---|
| S1 | **Partner Oversight Hub** | `jira:globalPage` | Live KRIs from the latest monitor run, trend charts, "Run now" button (M1 without a work item), freshness indicator ("data as of 4:52 pm") |
| S2 | **Deadline Radar** | `jira:globalPage` tab + Radar work items | At-risk counts by partner, rule and due date; per-case tokenized drill-down fetched on demand from the runner (not stored in Forge) |
| S3 | **Test Run panel** | `jira:issuePanel` on Test Request / COMPTEST items | Request scope form, run history, results, exceptions, citations, re-run with same parameters (re-performance) |
| S4 | **Issue & MRA panel** | `jira:issuePanel` on ISSUES items | Lookback (M5) results, repeat-finding links, MRA commitments, remediation tasks |
| S5 | **Partner portal** | JSM | Radar and issue notifications for that partner; evidence requests; responses |
| S6 | **Workpapers and committee report** | Confluence via REST | Per-run workpaper on demand; quarterly report summarizing all runs |
| S7 | **Admin** | `jira:adminPage` | Runner connection status, tenant registration, warehouse mode vs. Lite mode, schedules, thresholds, calendar, rule-pack versions, "Load demo scenario" |
| S8 | **Agents** | `rovo:agentConnector` + `rovo:agent` | Test Runner (assignable, mentionable, chat); Compliance Assistant (chat, actions, skill) |
| S9 | **MCP** | `rovo:mcp` | Read-only: `get_partner_kris`, `get_radar`, `get_run`, `list_open_issues` |

---

## 5. Runner service design (WP12 + WP13)

### 5.1 Endpoints
- `POST /a2a`: JSON-RPC 2.0, A2A 1.0
  - `SendMessage` → create task, return `working`, process asynchronously, push callbacks
  - `GetTask`, `CancelTask`
  - Invocation types handled: `ISSUE_ASSIGNMENT`, `ISSUE_COMMENT_MENTION`, `ISSUE_WORKFLOW_ASSIGNMENT`, `ISSUE_MANUAL_TRIGGER`, `AUTOMATION`, chat
- `POST /api/monitor`, `POST /api/radar`, `POST /api/run`, `GET /api/case/:token/clock`: called by Forge through `invokeRemote` (FIT-verified)
- `POST /lifecycle/installed`, `POST /lifecycle/uninstalled`
- `GET /healthz`

### 5.2 Task flow (assignment)
1. Verify FIT with JWKS → resolve tenant.
2. Return Task (`working`).
3. Read the work item through REST using the user token: type, fields, description.
4. Parse scope: structured fields first, then the grammar. Missing or ambiguous → `INPUT_REQUIRED` with options ("Which partner? Kestrel / Pinecone / Larkspur / All").
5. Query the warehouse adapter → run `@regtrail/rules` → results.
6. Post progress and the final comment; optionally transition to *In review*; attach a tokenized exceptions CSV; push the final callback.
7. Call Forge to record the run summary and the ledger entry. *Option:* the runner returns results and a Forge resolver writes them. Decide in K10.

### 5.3 Demo warehouse (WP13)
- **DuckDB** inside the runner container, built at startup from a **deterministic synthetic generator** (seeded): 3 partners, 4 years of history (~50–100k cases), plus Nov–Dec 2026 detail matching v6's planted failures F1–F10.
- **Time-driven live feed:** the generator also produces cases "arriving" as a pure function of the current clock (seeded), so new disputes appear every few minutes and deadlines approach in real time. **No external database is needed, and restarts are harmless** (the state is recomputed).
- **Warehouse adapter interface:** `query(populationSpec, asOf) → rows`. Implementations: `duckdb-demo` (MVP), `snowflake` (stretch: read-only role on a tokenized view, with SQL kept identical where possible), `postgres` (optional).
- Each run records the **as-of watermark**, so a re-run reproduces the same population.

### 5.4 Hosting
- One small container on **Google Cloud Run** (or Fly.io) with **min-instances 1**, a health check and an uptime alert.
- Keep it running **through Feb 15, 2027** (judging Jan 5 – Feb 3; winners around Feb 15). Cost should be modest; check your provider's pricing for an always-on minimum instance.
- **Secrets:** none needed for the demo warehouse. Snowflake credentials (if used) go in the provider's secret manager, never in the repo.

---

## 6. Spikes: tonight (Sun Dec 13, local, ≈3–4 h)

Run in this order. K8 and K10 decide the manifest.

| # | Spike | Pass condition | If it fails |
|---|---|---|---|
| **K8** | Remote **echo agent**: tiny A2A 1.0 service on Cloud Run + `rovo:agentConnector` with push notifications | Assign a Jira work item → progress and final comment appear | Retry once using the starter app from the Dec 3 "Explore Forge Remote Agents" session (watch the recording). Still failing by **Mon noon** → fall back to v6 (Forge-only + native assignable agent) |
| **K10** | **`invokeRemote`** from a Forge scheduled trigger and from a resolver to the same service; the service verifies the FIT and gets an app system token | Logs show a verified call; the service posts a test comment with the system token | Run monitoring from a Jira Automation rule that assigns a daily "Monitor" item to the agent (uses Rovo credits) |
| **K7** | Native `rovo:agent` with Work items surface is assignable | Assignment invokes an action | Native agent stays chat-only |
| **K9** | Agent works for a non-contributor on a **production** deployment | Second account succeeds | Document; judges use the production link |
| **K2** | JSM partner organizations are isolated | Customer A can't see B | Single-partner portal demo |

Deploy the echo service (one command per line):

```bash
gcloud auth login
gcloud config set project YOUR_PROJECT_ID
gcloud run deploy regtrail-runner --source . --region us-west1 --allow-unauthenticated --min-instances 1
```

Jira calls the endpoint directly, so it can't sit behind cloud IAM. The service rejects any request without a valid Forge Invocation Token. Put the URL in `remotes.baseUrl`, then:

```bash
forge deploy
forge install --demo-site
```

Record results in `docs/spikes.md`, then lock the manifest.

---

## 7. Work packages (replaces v6 §9.4)

| WP | Deliverable | Priority | Done when |
|---|---|---|---|
| WP1 Calendar | Business-day math, configurable institution calendar | P0 | Weekend, holiday, year-end and time-zone tests |
| WP2 Rule packs | `packages/rules`: RE1–RE6, CP1–CP3 with citations and versions | P0 | All rule × outcome tests; F1–F7 caught |
| WP4 Testing math | Population specs, full-population evaluation, seeded sampling, KRIs, trends, **radar computation** (due-within-N, missing action) | P0 | Same seed → same sample; radar fixtures pass |
| **WP12 Runner (A2A + API)** | A2A 1.0 handler, push callbacks, INPUT_REQUIRED, FIT/JWKS, tenant registry, Jira REST client, `/api/*`, lifecycle, health; Dockerfile | **P0** | Contract tests with recorded payloads; bad FIT → 401; end-to-end against the echo setup |
| **WP13 Warehouse + generator** | DuckDB adapter, deterministic synthetic history + time-driven live feed, warehouse adapter interface; Snowflake adapter (P2) | **P0** (Snowflake P2) | Planted F1–F10 present; live feed advances with the clock; same as-of → same rows |
| WP5 Issues | Exception grouping, dedup auto-issues on KRI breach, lookback (M5), repeat detection vs. MRAs | P0 | ISS-7 and the repeat MRA-3 flag reproduce |
| WP6 Ledger | Forge SQL run records + aggregates, hash chain, retention | P0 | Tamper test |
| WP7 Forge backend | Scheduled monitor/radar via `invokeRemote`, Radar work-item upsert, resolvers, Confluence workpaper/report, Lite-mode ingest (CSV) | P0 (Lite mode P1) | Monitor + radar run on schedule against the deployed runner |
| WP8 UI | S1 Hub, S2 Radar, S3 Test Run panel, S4 Issue/MRA panel, S7 Admin (runner status) | P0 | All states, including "runner unreachable" |
| WP9 Native agent + MCP | Compliance Assistant prompt, actions (`get-partner-kris`, `get-radar`, `get-run`, `list-open-issues`, `explain-rule`, `request-test-run`), `rovo:skill`, MCP read-only | P1 | Hand-off to Test Runner documented; cites IDs |
| WP10 Demo (Atlassian side) | Seeder for projects, issue types (Test Request, Issue, MRA, Radar), Confluence procedures, prior MRA-3, partner orgs | P0 | One click on a fresh site |
| WP11 Docs/CI | README, judge guide (incl. Studio Work-items toggle, runner status, Lite-mode fallback), architecture diagram, Devpost draft, video script, CI | P0 | Judge reaches the radar, an on-demand run and ISS-7 in 5 minutes |

**Cut order if late:** Snowflake adapter → MCP → Lite-mode ingest UI (keep the engine) → committee report → native agent hand-off → M5 lookback → JSM portal notifications. **Never cut:** on-demand assignment (M1), radar (M4), monitor (M3), Hub.

---

## 8. Cloud vs. local split (replaces v6 §9.1)

| Cloud (coordinator + subagents) | Local / manual (you) |
|---|---|
| All code in `packages/`, `services/runner`, Forge app, tests, fixtures, generator, docs | Tonight: spikes K8, K10, K7, K9, K2; manifest lock |
| Contract tests for A2A using recorded payloads from your K8 spike (commit them to `test/fixtures/a2a/`) | Create the Google Cloud project, enable billing, deploy the runner (or set up GitHub Actions → Cloud Run with a deploy key **you** add as a repo secret) |
| Nightly `STATUS.md`, `NEEDS-CHRIS.md`; PRs labelled `needs-domain-review` for rules and calendar | Domain review of rule-pack PRs (≈30–60 min/day) |
| Judge guide, Devpost draft, video script | Studio: turn on Work items for agents; Rovo Chat checks; MCP enablement |
| | Production deploy, Sharing, installation link on a clean site; uptime monitoring through Feb 15 |
| | Video, YouTube, Devpost submission |

**Overnight deploys (optional):** a GitHub Actions workflow deploys `services/runner` to Cloud Run on merges to `main`, using a deploy credential you add as a repo secret. Forge deploys stay manual each morning (or a separate workflow with Forge credentials you add). Agents never see or handle credentials.

---

## 9. Schedule (replaces v6 §9.3)

| Date | Cloud wave | Your local block |
|---|---|---|
| **Sun Dec 13 (tonight)** | **Wave 0:** `CLAUDE.md`, `contracts/` (incl. A2A payload types from your recorded fixtures), monorepo layout, CI; start WP1, WP2, WP4, WP13 | Spikes K8 → K10 → K7 → K9 → K2; record A2A payloads; manifest lock; start Wave 0 |
| **Mon Dec 14** | **Wave 1:** WP12 runner on top of the echo; WP13 generator + live feed; WP5, WP6 | Morning: deploy the runner; assign a Test Request; review rules. **Noon checkpoint:** K8 must be green or fall back to v6 |
| **Tue Dec 15** | **Wave 2:** WP7 scheduled monitor + radar + workpapers; WP8 UI; WP9 native agent | Walk through M1–M4 as tester, CCO and partner; INPUT_REQUIRED flow; radar updates over an hour |
| **Wed Dec 16** | **Wave 3, hardening:** multi-tenant install/uninstall, runner unreachable → Lite-mode fallback, retries, idempotent callbacks, rate limits, token handling, partner isolation | Production install on a clean site as a non-contributor (K9); uptime alert set |
| **Thu Dec 17** | **Wave 4, polish + docs** (feature freeze noon) | Final production deploy; installation link test |
| **Fri Dec 18** | Fix-only | **Record the video** (do the live radar segment in the late afternoon so clocks are moving) |
| **Sat Dec 19** | Fix-only | Edit, captions, public YouTube upload; Devpost draft |
| **Sun Dec 20** | Buffer | Regression; confirm the runner is healthy |
| **Mon Dec 21** | — | **Submit by 5 pm PT** |
| Through **Feb 15, 2027** | — | Keep the runner up; check the uptime alert weekly |

---

## 10. Coordinator prompt (paste as one message; replaces v6 §10 and v7 §6.7)

> You are the coordinator for **RegTrail**, an Atlassian Forge app plus a hosted remote agent for Codegeist 2026 (deadline Tue Dec 22, 12:00 pm PT; feature freeze Thu Dec 17 noon PT). Read `docs/regtrail-design-v8.md` (source of truth) and, for rule-pack details, demo personas and evidence, `docs/regtrail-design-v6.md` §2, §3, §5, §7. Read `docs/spikes.md` for what's verified.
>
> **Product:** RegTrail runs cited, versioned compliance rule packs (Reg E 12 CFR 1005.11 RE1–RE6; CFPB complaint timeliness CP1–CP3) **on warehouse data, on demand and continuously**. The **RegTrail Test Runner** is a remote agent (`rovo:agentConnector`, A2A 1.0, push notifications) that users can assign Jira work items to, @mention, or chat with. It also exposes REST endpoints that the Forge app calls with `invokeRemote` for scheduled monitoring and a pre-breach **Deadline Radar**. Jira, JSM and Confluence hold context and coordination (test requests, results summaries, issues, MRAs, radar items, workpapers). Only aggregates and tokenized case refs enter Atlassian. A Forge-only **Lite mode** (CSV ingest, same rules package) is the fallback. A native `rovo:agent` "Compliance Assistant" with actions, a `rovo:skill` and read-only `rovo:mcp` tools complement the runner.
>
> **Repo layout:** `packages/rules` (`@regtrail/rules`: calendar, rule packs, testing math, sampling, radar; pure TS), `services/runner` (A2A + API + warehouse adapters + DuckDB demo warehouse + deterministic generator with time-driven live feed), `app/` (Forge app: manifest, resolvers, triggers, UI, SQL), `contracts/`, `docs/`, `test/`.
>
> **Your job:**
> 1. First run: create `CLAUDE.md` (rules below), `contracts/` (types incl. A2A 1.0 request/response shapes from `test/fixtures/a2a/` recorded by Chris, SQL schema, action schemas, runner API schema, population spec, rule-pack schema), the monorepo and workspace setup, Jest harnesses (Forge mocks; runner contract tests), and CI.
> 2. Assign work packages per v8 §7 to parallel subagents, one branch each, each owning its directories. Start WP1, WP2, WP4, WP13, then WP12, WP5, WP6, then WP7, WP8, WP9, WP10, WP11. Respect the priorities and the cut order.
> 3. Merge only on green CI with "done when" met. PRs touching `packages/rules/src/rules/**` or `packages/rules/src/calendar/**` get the label `needs-domain-review`, are listed in `NEEDS-CHRIS.md`, and wait for Chris's approval.
> 4. After each merge wave run integration tests: M1 assignment flow (recorded A2A payloads), M2 INPUT_REQUIRED flow, M3 monitor, M4 radar (with a frozen clock), M5 lookback, Lite-mode parity (same rows → identical results in runner and app), F1–F10.
> 5. Before stopping: update `STATUS.md` and `NEEDS-CHRIS.md`. On each new run, process `NEEDS-AGENTS.md` first.
>
> **Rules for every agent (`CLAUDE.md`):**
> - Don't change `app/manifest.yml` scopes, remotes or modules without a `NEEDS-CHRIS.md` request. No secrets in the repo, logs or prompts; never log tokens or FITs.
> - Every runner request must be FIT-verified (JWKS). Use the invoking user's app token for agent-initiated Jira calls and the app system token only for scheduled monitoring writes to bank-only projects.
> - Data minimization: no consumer names, PANs or account numbers anywhere. Only tokenized case refs and aggregates leave the runner. Forge stores run summaries and aggregates only.
> - Deterministic results only; no LLM calls in RegTrail's own code. The Test Runner's messages are templates filled from results, with rule IDs, citations, run IDs and query hashes. The RegTrail Assistant runs inside Rovo: Rovo's model chooses which RegTrail action to call and phrases the answer, but every figure, rule outcome and escalation decision comes from RegTrail's deterministic actions. On ambiguous scope, ask with explicit options (INPUT_REQUIRED); never guess.
> - Every run records rule-pack version, calendar version, as-of watermark, query hash, population count, seed and result hash, written to the hash-chained ledger.
> - `packages/rules` must not import `@forge/*` or any warehouse driver.
> - Demo data is synthetic and fictional (Ridgeline Community Bank; Kestrel Card, Pinecone Wallet, Larkspur Pay). Show "Not legal advice: validate rule packs with your compliance team" in Admin, workpapers and the README.
> - If the runner is unreachable, the app must degrade gracefully (status banner, last results, Lite mode).
> - Small PRs stating what changed and how it was tested.

---

## 11. Video (≤ 4:30; replaces v6 §11)

| Time | Segment |
|---|---|
| 0:00–0:25 | **Hook:** Maya's $480 dispute; the bank has 10 business days; the bank holding the charter can't see the fintech's tools; consent orders and lookbacks |
| 0:25–0:45 | The real setup: partner data flows into the bank's **warehouse**; testers export to spreadsheets quarterly; RegTrail tests **where the data lives, any time** |
| 0:45–1:25 | **Deadline Radar (live):** "6 Pinecone disputes hit day 10 tomorrow with no provisional credit." The partner sees it in the JSM portal. Refresh: a new case arrives. **Prevention, not just detection** |
| 1:25–2:15 | **On-demand assignment:** create a Test Request ("RE2 provisional credit, Kestrel, Dec 1–today") → **assign to RegTrail Test Runner** → progress → results with citations → In review. Then **@mention** with an ambiguous ask → the agent asks "Which partner?" → reply → result |
| 2:15–2:50 | **Continuous monitoring:** Hub KRIs and trend; threshold breach auto-opens ISS-7 (deduplicated); repeat of MRA-3 flagged |
| 2:50–3:20 | **Lookback:** assign ISS-7 to the runner → "Confirm Sep 2022 – Nov 2026?" → 4-year affected population by year, totals, tokenized CSV |
| 3:20–3:45 | **Compliance Assistant (native Rovo) + MCP:** "What did we commit to examiners for MRA-3?" → hands off "run it now" to the Test Runner; the same read-only tools from Claude Desktop |
| 3:45–4:10 | **Trust:** re-run with the same watermark → identical result hash; Confluence workpaper; data minimization by direction |
| 4:10–4:30 | **How it's built:** `rovo:agentConnector` (A2A 1.0, push), `invokeRemote` scheduled monitoring, shared rules package, Forge SQL ledger, Lite-mode fallback. Name the modules and the **Best Agents (Rovo / Assignable)** bonus |

---

## 12. Risk register additions (to v6 §13)

| Risk | Mitigation |
|---|---|
| Remote agent is now critical path | K8 tonight; **Mon noon** fallback to v6; Lite mode always works; the echo service becomes the runner skeleton |
| Runner downtime during judging (Jan 5 – Feb 15) | Min instance 1, health check, uptime alert, weekly check; judge guide explains the Lite-mode fallback |
| Judges' sites trigger installs to an unprepared runner | Lifecycle handlers + tenant registry tested on a clean site (Wed); unknown tenant → clear error, not a crash |
| Agents in Jira availability (beta) or Studio toggle on judges' sites | Judge guide steps; Rovo Chat and @mention paths; `forge site provision` demo sites have Rovo |
| Rovo credits used per agent invocation | Scheduled monitoring uses `invokeRemote` (not agent invocations); mention credit usage in the judge guide |
| "Real-time" overclaim | Say "near real time" and show the data freshness timestamp |
| Synthetic generator realism | Planted failures documented; distributions in README; no claim that the data is real |
| A2A spec details | Build from your recorded K8 payloads and Atlassian's guide; contract tests; don't hand-roll beyond what Jira sends |

---

## Sources (new or re-used for v8)

- Forge `rovo:agentConnector` module reference: https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-agent-connector/
- Integrate remote agents with Jira (A2A 1.0): https://developer.atlassian.com/platform/forge/remote-agents-in-jira/
- Collaborate on work items with AI agents (Rovo credits; assigning third-party agents): https://support.atlassian.com/jira-software-cloud/docs/collaborate-on-work-items-with-ai-agents/
- JSDCLOUD-18577 (agents not assignable on JSM requests): https://jira.atlassian.com/browse/JSDCLOUD-18577
- Codegeist 2026 Devpost (build session "Explore Forge Remote Agents… Assignable Agents bonus category", per your screenshot): https://codegeist2026.devpost.com/
- v6 sources for Reg E, CFPB timelines, BaaS consent orders and testing practice
