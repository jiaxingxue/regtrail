# RegTrail — v9: Context in Atlassian, Data at the Source

**Tagline:** *Test where the data lives. Decide with full context.*
**Version:** v9 · Sun Dec 13, 2026 (night)
**Status:** source of truth. Replaces v8 §0–§3, §5, §7–§10 and adds the context layer and submission readiness.
**Still valid:** v6 §2 (workflow, failure paths F1–F10), §3 (problems and evidence), §5 (rule packs RE1–RE6, CP1–CP3, citations), §7 (demo personas); v8 §2 (testing modes M1–M6), §4 (surfaces S1–S9), §11 (video), §12 (risks).
**Deadline:** Tue Dec 22, 12:00 pm PT · **Target submit:** Mon Dec 21, 5:00 pm PT

---

## 0. Answers to your five questions

| # | Question | Short answer |
|---|---|---|
| 1 | Is this built on Forge? | **Yes.** The app judges install is a Forge app. It holds every Atlassian-facing piece: Jira, JSM and Confluence UI, the Rovo agent, skill and MCP tools, the `rovo:agentConnector` registration, scheduled triggers, Forge SQL, and Lite mode. The Test Runner is reached through Forge's own remote-agent and remote-call features, which the organizers are promoting |
| 2 | How do we build with context and ship with confidence? Teamwork Graph? | **Yes, and we bring v6's context features back as a first-class layer.** Every run and decision gets a **Context Pack**: regulation, procedure, owner, partner, prior runs, open issues, MRA commitments, and the decision log. Rovo, grounded in Teamwork Graph, uses that context. A `graph:connector` **ingests RegTrail's compliance objects** (tests, runs, issues, MRAs, decisions, partners; never consumer data) into Teamwork Graph, if spike K5 passes |
| 3 | Does the design meet the submission requirement? | **Yes, with specific steps** (section 5): production deploy, Sharing on, select Jira **and** Confluence, tell judges to install on both, a multi-tenant hosted gateway kept up through judging, a demo data loader, Rovo setup steps, and Lite mode if the hosted part is unreachable |
| 4 | Replace "Warehouse-Native" | **Done.** The principle is now **"Data at the source"**: data stays with whoever owns it (bank, fintech partner, testing firm), in whatever store they use. Runners can be **bank-hosted, partner-hosted, testing-firm-hosted, or RegTrail-hosted** (section 2) |
| 5 | Cheaper or free hosting? | **Yes.** Recommended: the **Fly.io Free plan** (always-on small machine within the monthly credit) or **Render Starter ($7/mo, no spin-down)**. Google Cloud Run's free tier works but adds moving parts. Avoid free tiers that sleep. Comparison in section 6 |

**Your requirement ("keep the full function of the test runner"):** kept. All modes M1–M6 (on-demand by assignment, mention and chat, continuous monitoring, Deadline Radar, lookbacks, quarterly program tests) still work. They now run on **any registered runner, wherever the data lives**.

---

## 1. The principle: context in Atlassian, data at the source

| Lives in Atlassian (Forge app + Jira/JSM/Confluence + Rovo/Teamwork Graph) | Stays at the source (bank, fintech, testing firm) |
|---|---|
| Test requests, schedules, scopes | Case-level dispute, complaint and transaction data |
| Regulation citations, rule-pack versions | Whatever store the owner uses: data warehouse, core banking DB, operational DB, data lake, file drops, SaaS exports |
| Procedures, workpapers, committee reports (Confluence) | The runner process that executes the rules |
| Issues, MRAs, commitments, remediation (Jira/JSM) | |
| **Decision log** (who decided what, when, why) | |
| Run summaries, aggregates, tokenized case references, hashes | |

What flows **out of** Atlassian: test scope and parameters only.
What flows **in**: results (aggregates, rule outcomes, tokenized case refs, hashes).
**Consumer data never moves.**

---

## 2. Runners: test where the data lives

### 2.1 Deployment models (all supported by the same runner)

| Model | Who runs it | Real-world example | Data stays with |
|---|---|---|---|
| **Bank-hosted** | Sponsor bank's IT | Runner in the bank's cloud account next to its warehouse or core banking replica | Bank |
| **Partner-hosted** | Fintech partner | Kestrel runs a runner in its own cloud against its own case DB. The bank receives results, not data. This also fits sponsor-bank oversight, because partners self-test under the bank's rule packs | Fintech |
| **Testing-firm-hosted** | Consulting or independent testing firm | Independent testing for BSA/AML or consumer compliance, run on data the client grants them | Client (accessed in place by the firm) |
| **RegTrail-hosted (demo)** | You | Embedded runner with the synthetic data, for judges | Synthetic only |

### 2.2 How it works: the self-hosted runner pattern
It's the same pattern as **GitHub Actions self-hosted runners**: runners make **outbound-only** connections, so they work **behind firewalls** with no inbound ports opened.

```
Jira ──A2A 1.0──► RegTrail Gateway (hosted, multi-tenant; registered via rovo:agentConnector)
Forge app ─invokeRemote─►      │  job queue per tenant + runner registry
                               │
        ┌──────────────────────┼─────────────────────────┐
        ▼ (runner polls OUT)   ▼                         ▼
 Bank runner              Kestrel runner            Testing-firm runner        Embedded demo runner
 (bank warehouse/DB)      (Kestrel case DB)         (client data, in place)   (synthetic DuckDB)
        │ executes @regtrail/rules locally, returns aggregates + tokenized refs + hashes
        └──────────────────────► Gateway ──► Jira comments/transitions (user token) ──► Forge SQL summaries
```

- **Why a gateway.** A Forge manifest has a fixed remote `baseUrl`, and Atlassian's guide expects a hosted multi-tenant service. The gateway is that service. **Runners can live anywhere** because they dial out.
- **Runner registration.** In RegTrail Admin, a bank admin creates a runner (name, owner organization, partners covered, data source type) and gets a **one-time registration token**. On the runner host: `npx @regtrail/runner register --token …`, then `npx @regtrail/runner start`. Tokens can be revoked; each runner is scoped to its tenant and partner(s).
- **Routing.** A test scope (partner, rule pack) resolves to the runner registered for that partner. If several match, the admin sets a priority. If the runner is offline, the agent says so ("Kestrel runner offline since 3:02 pm") and offers Lite mode or a retry.
- **Data connectors (runner adapters):**
  - MVP: **files** (CSV/Parquet via DuckDB) and **Postgres**.
  - P1: **Snowflake**.
  - P2: BigQuery, SQL Server, Databricks.
  - Each adapter maps the source to the **canonical population schema** through a mapping file. Adding a source means writing a mapping, not changing code.
- **Trust controls on runners:**
  - The runner signs results (an HMAC with a registration-derived key).
  - Results include the rule-pack version, query hash, row count, as-of watermark and result hash.
  - The gateway rejects results for scopes it didn't issue.
  - Partner-hosted results are labelled **"partner-attested"**; bank-hosted results are labelled **"bank-executed"**. This distinction matters to examiners.

### 2.3 Full Test Runner function preserved
M1 assign · M2 mention/chat with INPUT_REQUIRED · M3 continuous monitoring (Forge scheduled trigger → `invokeRemote` → gateway → runner) · M4 Deadline Radar · M5 lookback · M6 quarterly test with sampling and workpaper. Same agent identity in Jira ("RegTrail Test Runner"). The gateway hands the job to the right runner behind the scenes.

**Demo for judges:**
- The **embedded runner** (inside the gateway container, synthetic data) serves everything by default.
- **Optional live moment in the video:** start a second runner on your laptop as "Kestrel's runner" against a local CSV folder, then show the result labelled *partner-attested*, while the data never leaves the laptop.

---

## 3. The context layer ("build with context")

### 3.1 Context Pack (assembled in Atlassian for every run, issue and decision)

| Context | Source | Example |
|---|---|---|
| Regulation and rule | Rule pack metadata | RE2 · 12 CFR 1005.11(c)(2)(i) · rule-pack regE@v1.2 |
| Procedure | Confluence page linked to the rule | "Reg E Dispute Procedure §4.2", last reviewed 2026-09-30 |
| Owners | Jira/JSM fields + Teamwork Graph (people) | Partner ops owner (Kestrel), bank testing owner, CCO |
| Partner status | Hub KRIs, risk tier | Kestrel: tier elevated since Nov 18 |
| Prior runs and conclusions | Forge SQL run history + workpapers | Q3 test: 2 exceptions; concluded "needs improvement" |
| Open issues and MRAs | Jira ISSUES project | ISS-7 open; MRA-3 commitment due Jan 31 |
| **Decision log** | RegTrail decision records | "Lookback scope approved by CCO, Dec 10", "Severity set High", "Risk accepted until Jan 15 (reason)" |
| Upstream signals | Complaints linked to disputes (CP3) | 3 CFPB complaints mention unresolved Kestrel disputes |

The Context Pack appears in the **Test Run panel**, the **Issue/MRA panel** and the **Radar**. It is cited in every agent reply ("Based on Procedure §4.2 and MRA-3, this breach is a repeat; recommended next step: escalate to committee"). The **recommendation is deterministic**: rule outcome + context → playbook step. The human decides, and the **decision is logged**.

### 3.2 Decision log ("what's already been decided")
- Structured decisions with type (severity, risk acceptance, lookback scope, escalation, closure, retest), actor, timestamp, rationale, linked objects and expiry.
- Captured from UI buttons and agent confirmations (the agent proposes, the human confirms).
- Hash-chained in the ledger.
- Surfaced whenever related work comes up: "Risk acceptance for RE3 at Larkspur **expires in 5 days**."

### 3.3 Teamwork Graph
- **Consume.** The native Rovo agent "Compliance Assistant" is grounded in Teamwork Graph (people, Jira, Confluence). The gateway reads Jira and Confluence context through REST with the invoking user's token.
- **Ingest (spike K5).** A `graph:connector` publishes RegTrail objects (Partner, Test, Run summary, Issue, MRA commitment, Decision, Radar alert) with relationships to Jira work items, Confluence pages and people. Then Rovo search, chat and **other agents** can answer "Who decided the Kestrel lookback scope, and why?" from the graph itself. That's the challenge's "associative memory" idea applied to compliance.
- **Never** ingest consumer-level data into the graph.
- If K5 fails, the Context Pack still works from Forge SQL and REST, and the bonus write-up stays Best Agents.

---

## 4. Forge app contents (answers Question 1)

| Forge module / capability | Purpose |
|---|---|
| `jira:globalPage` (Custom UI) | Partner Oversight Hub, Deadline Radar |
| `jira:issuePanel` | Test Run panel, Issue/MRA panel (Context Pack, decisions) |
| `jira:adminPage` | Runners, rule packs, calendar, thresholds, Lite mode, demo loader |
| JSM request types + portal (partner orgs) | Partner notifications, evidence requests, responses |
| Confluence (REST from Forge) | Procedures (linked), workpapers, committee reports |
| `rovo:agentConnector` (A2A 1.0, push) | **RegTrail Test Runner**: assignable, mentionable, chat |
| `rovo:agent` + `action` + `rovo:skill` | Compliance Assistant (context Q&A, hand-off to the Test Runner) |
| `rovo:mcp` | Read-only tools for external AI clients |
| `graph:connector` (if K5) | Teamwork Graph ingest of compliance objects |
| `scheduledTrigger` + `invokeRemote` | Continuous monitoring and radar |
| Forge SQL | Run summaries, aggregates, decision log, hash-chained ledger |
| Lite mode | All-Forge path (CSV + same rules package) |

---

## 5. Submission readiness (answers Question 3)

| Requirement | How RegTrail meets it |
|---|---|
| Installation link (Sharing) | `forge deploy -e production` → Developer Console → Distribution → Edit → **Sharing** → select **Jira and Confluence** → copy link |
| "Install on both apps" | The judge guide's **first line**: install on Jira and Confluence on the same site |
| Works for judges | Production environment (avoids the non-contributor problem); test on a clean site as a different user (K9) |
| Hosted part available | Gateway is multi-tenant, handles install and uninstall events, and stays up **through Feb 15, 2027** with an uptime check |
| Agents usable | Judge guide: Rovo site (a `forge site provision` demo site has Rovo Enterprise); Studio → Agents → Surfaces → **Work items** on; assign on COMPTEST/ISSUES items |
| Data to test with | Admin → **Load demo scenario** (Jira projects, Confluence procedures, partner orgs, prior MRA, decisions) + embedded runner with synthetic data |
| If the hosted part fails | Status banner + **Lite mode** (all-Forge) so Stage 1 never fails |
| Permissions transparency | The install screen shows the remote; the guide explains what flows where (section 1) |
| Video, description, tech explanation | Per v8 §11, plus the runner models and the Context Pack |

**Before you submit:** open the installation link in a private browser window, install on a fresh site as a non-contributor, load the demo, assign a Test Request, and confirm the result comment appears. Do this on Thu Dec 17 and again on Sun Dec 20.

---

## 6. Hosting the gateway (answers Question 5)

Only the **gateway** needs public hosting. Runners live wherever the data is (the demo runner is embedded in the gateway container).

| Option | Cost | Always-on? | Fit | Notes |
|---|---|---|---|---|
| **Fly.io Free plan** (announced Nov 23, 2026) | $5 of usage included per month; a small shared-CPU machine running all month fits | Yes (no sleeping) | **Recommended** | Check eligibility and card requirement at signup. Attach a small volume for SQLite (runner registry, job queue). Over $5 → pay-as-you-go, not shut off |
| **Render Starter** | $7/month per service | Yes (paid plans don't spin down) | **Recommended fallback** | Simple Git deploys. Don't use the Free plan: it spins down after 15 min idle and takes about a minute to wake |
| **Google Cloud Run** (request-billed, min instances 0) | Free tier: 180k vCPU-seconds, 360k GiB-seconds, 2M requests/month | Scales to zero (cold start) | OK with changes | Needs external state (e.g., Firestore), short-polling runners, and care with min instances (idle time is billed). More moving parts |
| **Oracle Cloud Always Free VM** | Free | Yes | Possible, more ops | Arm allowance was halved in 2026 (now 2 OCPU / 12 GB); capacity can be scarce; accounts idle 30+ days can be reclaimed; you manage TLS and the OS |
| **Small VPS** (Hetzner, DigitalOcean, etc.) | ~$4–6/month | Yes | Possible, more ops | Full control; you manage TLS, updates, monitoring |

**Recommendation:** Fly.io Free plan, one machine plus a 1 GB volume. Fallback: Render Starter. Budget ≤ ~$20 total through Feb 15. Add a free uptime monitor on `/healthz`, and keep it to monitoring only; don't use it as a keep-alive.

Deploy on Fly.io (one command per line):

```bash
fly auth signup
fly launch --no-deploy
fly volumes create regtrail_data --size 1
fly deploy
fly status
```

Then set the gateway URL as the manifest's `remotes.baseUrl` and run:

```bash
forge deploy
forge install --demo-site
```

---

## 7. Work packages (replaces v8 §7)

| WP | Deliverable | Priority |
|---|---|---|
| WP1 Calendar · WP2 Rule packs · WP4 Testing math | `packages/rules` (as v8) | P0 |
| **WP12 Gateway** | A2A 1.0 handler (push), FIT/JWKS, tenant lifecycle, `/api/*` for `invokeRemote`, **runner registry + job queue (SQLite)**, routing, result verification, Jira REST writes, health | P0 |
| **WP13 Runner** | `@regtrail/runner` CLI: register / start (outbound long-poll or short-poll), adapters (DuckDB files, Postgres; Snowflake P1), mapping files, result signing, embedded mode for the demo, synthetic generator + time-driven live feed | P0 (Snowflake P1) |
| **WP14 Context layer** | Context Pack assembly (Confluence procedure links, owners, prior runs, issues/MRAs, decisions, complaints), decision log + expiry alerts, deterministic playbook recommendations | P0 |
| **WP15 Teamwork Graph connector** | `graph:connector` objects and relationships (no consumer data) | P1 (only if K5 passes) |
| WP5 Issues · WP6 Ledger · WP7 Forge backend · WP8 UI · WP9 native agent + MCP · WP10 demo seed · WP11 docs/CI | As v8, plus UI for Runners admin, Context Pack panels, decision buttons, attestation labels | P0/P1 as v8 |

**Cut order if late:** Snowflake adapter → MCP → WP15 → committee report → partner-hosted live demo (keep the embedded runner) → M5 lookback. **Never cut:** gateway + embedded runner, M1/M2/M3/M4, Context Pack, decision log, Lite mode.

---

## 8. Spikes tonight (replaces v8 §6)

| # | Spike | Pass condition |
|---|---|---|
| K8 | Gateway echo on Fly.io (or Render) registered with `rovo:agentConnector` | Assigning a Jira work item produces a reply comment. **Save the A2A payloads** to `test/fixtures/a2a/` |
| K10 | `invokeRemote` from a scheduled trigger to the gateway | Verified FIT; app system token works |
| K11 | Outbound runner loop: a local script polls the gateway for a job and posts a result that becomes a Jira comment | End to end in under 10 s |
| K5 | `graph:connector` with one object type (Decision) linked to a Jira work item shows in Rovo | Visible in Rovo search or chat |
| K7, K9, K2 | As v8 (native agent assignable; non-contributor production; partner org isolation) | — |

**Fallback rule:** if K8 isn't green by **Mon Dec 14 noon**, ship v6 (Forge-only) plus the native assignable agent, and keep the runner architecture as "what's next."

---

## 9. Coordinator prompt (paste as one message; replaces v8 §10)

> You are the coordinator for **RegTrail**, a Forge app + hosted gateway + portable runner for Codegeist 2026 (deadline Tue Dec 22, 12:00 pm PT; feature freeze Thu Dec 17 noon PT). Read `docs/regtrail-design-v9.md` (source of truth), plus v8 §2, §4, §11, §12 and v6 §2, §3, §5, §7 where v9 refers to them. Read `docs/spikes.md`.
>
> **Principle:** *Context in Atlassian, data at the source.* The Forge app holds test requests, rule citations, procedures, issues, MRAs, the **decision log**, run summaries and the **Context Pack**. Consumer-level data never leaves its owner. The **RegTrail Test Runner** agent (`rovo:agentConnector`, A2A 1.0, push notifications) is served by a hosted multi-tenant **gateway**. The gateway dispatches jobs to **runners** that connect outbound from wherever the data lives (bank, fintech partner, testing firm, or the embedded demo runner) and return only aggregates, rule outcomes, tokenized refs and hashes. All testing modes M1–M6 must work. Lite mode (all-Forge, same rules package) is the fallback.
>
> **Repo:** `packages/rules`, `services/gateway`, `packages/runner` (CLI + adapters + embedded mode + synthetic generator), `app/` (Forge), `contracts/`, `docs/`, `test/`.
>
> **Your job:**
> 1. First run: `CLAUDE.md`, `contracts/` (A2A shapes from `test/fixtures/a2a/`, gateway↔runner job protocol, result signature format, population schema, mapping-file schema, Context Pack and Decision schemas, SQL schema, action schemas), monorepo, test harnesses, CI.
> 2. Assign WP1, WP2, WP4, WP12, WP13, WP14 first; then WP5, WP6, WP7, WP8, WP9, WP10, WP11; WP15 only if K5 passed. One branch per WP, directory ownership, cut order per v9 §7.
> 3. Merge on green CI with "done when" met. Rule-pack and calendar PRs get `needs-domain-review` and wait for Chris.
> 4. After each wave, integration-test: M1–M6 through gateway → embedded runner; a second runner via the CLI against a local CSV folder (partner-attested label); runner offline → clear message + Lite mode; Context Pack contents for ISS-7 and the Q4 test; decision expiry alert; F1–F10; parity between runner and Lite mode.
> 5. Update `STATUS.md` and `NEEDS-CHRIS.md`; process `NEEDS-AGENTS.md` first on each run.
>
> **Rules (`CLAUDE.md`):**
> - No manifest scope, remote or module changes without a `NEEDS-CHRIS.md` request.
> - No secrets in the repo or logs; never log tokens, FITs or runner keys.
> - FIT-verify every Jira/Forge request to the gateway. Authenticate runners with registration-derived keys. Sign and verify results. Scope every job to tenant + partner.
> - Consumer data never leaves the runner. Only aggregates, rule outcomes, tokenized refs and hashes flow back. Nothing consumer-level goes into Forge storage or Teamwork Graph.
> - Deterministic results and recommendations; no LLM calls in RegTrail's own code. The Test Runner's text is templated, citing rule IDs, procedure sections, run IDs and decisions. The RegTrail Assistant runs inside Rovo: Rovo's model chooses which RegTrail action to call and phrases the answer, but every figure, rule outcome and escalation decision comes from RegTrail's deterministic actions. Ask (INPUT_REQUIRED) on ambiguity.
> - Every run records rule-pack version, calendar version, as-of watermark, query hash, row count, seed, result hash and runner identity + attestation type, hash-chained.
> - Synthetic fictional data only; show "Not legal advice: validate rule packs with your compliance team."
> - Degrade gracefully when the gateway or a runner is unavailable.

---

## 10. Wording changes across docs

- "Warehouse-native" → **"Data at the source"** / **"Test where the data lives"**.
- "Bank's data warehouse" → **"the data owner's systems (warehouse, core or operational databases, data lake, file drops)"**.
- "Warehouse adapter" → **"data connector (runner adapter)"**.
- "Runner hosted next to the warehouse" → **"runner deployed wherever the data lives: bank, fintech partner, testing firm, or RegTrail-hosted for the demo."**

---

## Sources (new for v9)

- Forge, Distribute your apps (Start sharing your app): https://developer.atlassian.com/platform/forge/distribute-your-apps/
- Forge `rovo:agentConnector` / Integrate remote agents with Jira: https://developer.atlassian.com/platform/forge/remote-agents-in-jira/
- Fly.io, Introducing the Free plan (Nov 23, 2026): https://fly.io/changelog/introducing-the-free-plan.md
- Render, Do Render apps sleep or have cold starts?: https://render.com/articles/do-render-apps-sleep-or-have-cold-starts
- Google Cloud Run pricing: https://goo.gle/3Inc1KA
- Oracle Cloud Always Free resources: https://docs.oracle.com/en-us/iaas/Content/FreeTier/resourceref.htm
- FreeTierWatch on Oracle's halved A1 allowance: https://buttondown.com/freetierwatch/archive/oracle-quietly-halved-its-famous-free-tier-and/
