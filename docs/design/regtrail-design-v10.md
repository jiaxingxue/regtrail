# RegTrail — v10: Principle, Fallback Ladder, Data Connectors (update to v9)

**Version:** v10 · Sun Dec 13, 2026 (late night)
**How to use:** v9 stays the source of truth. v10 **overrides** v9 §0 (rows 4–5 wording), §1, §8's fallback rule, §7 (WP13 connector priorities) and the coordinator prompt's "Principle" paragraph. Give the coordinator both files and tell it v10 wins where they differ.

---

## 1. The principle

> **Test where the data lives. Decide with full context.**

Delete every use of "Context in Atlassian, data at the source."

### What the principle means
- **Test where the data lives.** Rules run on the data owner's own infrastructure (bank, fintech partner, or testing firm) through a runner they control. Consumer data never moves.
- **Decide with full context.** At the moment of a decision (approve a lookback, set severity, escalate, accept a risk), RegTrail **assembles** the relevant context from wherever it lives and shows it next to the decision. The context isn't kept in one place: RegTrail stores **references, summaries and hashes**, not copies.

### Revised v9 §1 table: where things live

| Kind of information | Where it lives (system of record) | What RegTrail keeps |
|---|---|---|
| Case-level dispute, complaint and transaction data | Data owner's systems (warehouse, core or operational DBs, data lake, file drops) | Nothing. Only tokenized refs and aggregates from runs |
| Policies and procedures | Wherever the bank keeps them: Confluence in the demo; SharePoint or a GRC tool in many banks | Link + section + last-reviewed date |
| Issues, MRAs, commitments | Bank's issue tracker or GRC tool: Jira/JSM in the demo | Link + status + due date |
| Decisions | Wherever the decision is recorded: RegTrail decision records in the demo | Decision record (actor, time, rationale, expiry) + hash |
| Test results | Runner output | Run summary, outcomes, hashes, attestation type |
| People and ownership | Identity directory / Atlassian Teamwork Graph | Owner references |

**Pitch line:** "Jira, JSM and Confluence are where the bank and its partners **coordinate the work and make decisions**. RegTrail brings the right context to that moment, and the data never moves."

**Context sources are pluggable.** The Context Pack is built from **context providers**: Confluence, Jira/JSM, runner history, decision log, Teamwork Graph. A non-Atlassian provider such as SharePoint or a GRC export is a **roadmap item**: designed as an interface, not built for the hackathon.

---

## 2. Fallback ladder: v9 stays; no reverting to v6

The earlier rule ("fall back to v6") is **replaced**. v9 is kept at every level, and only the *entry point* to the runner changes.

| Level | What works | How the Test Runner is reached | Assignable in Jira? | Data at the source? |
|---|---|---|---|---|
| **L1 Full** (target) | K8 (remote agent) + K10 (`invokeRemote`) pass | **Remote agent** "RegTrail Test Runner" (`rovo:agentConnector`, A2A) → gateway → runner | Yes (remote agent) | Yes |
| **L2 Native agent** | K8 fails, K10 passes | **Built-in Rovo agent** "RegTrail Test Runner" (`rovo:agent`) whose actions call the gateway through `invokeRemote` → same runners | Yes, **if K7 passes** (Work items surface); otherwise chat, buttons and automation | Yes |
| **L3 Lite** | Gateway unreachable or hosting fails | Built-in agent + buttons run `@regtrail/rules` **inside Forge** on synthetic demo data | Same as L2 | Demo only (synthetic data inside Forge) |

### Notes
- **The embedded demo runner stays in the gateway** at L1 and L2. It's the default runner for judges and needs no company access. The optional "second runner on your laptop as Kestrel" stays a video moment.
- **Build L2 regardless of K8.** The native agent is already planned (Compliance Assistant). Give it a `run-test` action that calls the gateway. Then L2 is ready if L1 fails, and at L1 it gives a "chat → run" path that uses no remote-agent invocation.
- **Long runs from a native action.** Forge actions have a short runtime limit, so `run-test` **queues** the job and returns a run ID right away ("Run R-1042 started"). The gateway posts the result as a Jira comment using the app system token when it's done, and the Hub updates.
- **L3 is a safety net, not a plan.** It exists so a judge always sees a working app.

### Decision points
- **Mon Dec 14, noon:** is K8 green? Yes → L1. No → L2 (no other change to the plan or schedule).
- **Wed Dec 16:** gateway healthy on a production install? No → fix or prepare L3 for the video, and keep L1/L2 in the write-up as architecture.

### Video and write-up wording by level
- **L1:** "Assign work to the RegTrail Test Runner remote agent (A2A)."
- **L2:** "Assign work to the RegTrail Test Runner Rovo agent; it dispatches to runners where the data lives."
- Either level qualifies for the **Best Agents (Rovo / Assignable)** write-up.

---

## 3. Data connectors: do you need Snowflake?

**No. You can cancel the Snowflake subscription.** The project doesn't need any real data source.

### Why
- Judges test with the **demo scenario**: synthetic data in the embedded runner. That data is read through the **files connector** (CSV/Parquet via DuckDB), which is a genuine connector and the same one a partner would use for file drops.
- Real-world readiness is shown by the **connector interface + mapping files**, not by a live enterprise database.

### Connector scope (replaces v9 WP13 priorities)

| Connector | Priority | How it's tested | Needs a paid account? |
|---|---|---|---|
| **Files (CSV/Parquet via DuckDB)** | P0 | Unit + integration tests; embedded demo runner | No |
| **Postgres** | P0 | GitHub Actions service container (free) and local Docker; the "Kestrel's runner" video demo can use a local Postgres | No |
| **Generic SQL interface + mapping file** | P0 | The contract every connector implements; documented in `docs/connectors.md` | No |
| **Snowflake** | **Roadmap (not built)** | — | — |
| BigQuery, SQL Server, Databricks | Roadmap | — | — |

### Wording for the write-up
"Connectors: files (CSV/Parquet) and Postgres today. Any SQL source plugs in through the same interface and mapping file; Snowflake, BigQuery, SQL Server and Databricks are on the roadmap."

Don't claim connectors you haven't run against a real instance. An adapter that's never been executed against a real Snowflake account shouldn't be presented as working.

If you later want a Snowflake demo for interviews, build it then, against whatever account you have at that time. Nothing in RegTrail's design blocks it.

---

## 4. Coordinator prompt: replace the "Principle" paragraph in v9 §9 with

> **Principle:** *Test where the data lives. Decide with full context.*
> - **Runners** execute `@regtrail/rules` on the data owner's infrastructure (bank, fintech partner, testing firm, or the embedded demo runner with synthetic data) and return only aggregates, rule outcomes, tokenized refs and hashes. Consumer data never moves.
> - At decision time, RegTrail **assembles a Context Pack from context providers** (Confluence, Jira/JSM, runner history, decision log, Teamwork Graph), storing references, summaries and hashes, not copies.
> - **Entry points to the runner by level:**
>   - L1: remote agent (`rovo:agentConnector`).
>   - L2: built-in `rovo:agent` "RegTrail Test Runner" with a `run-test` action that queues a job through `invokeRemote` and returns a run ID; the gateway posts results asynchronously.
>   - L3: Lite mode, rules inside Forge on synthetic data.
> - **Build L2 regardless of spike K8.**
> - **Connectors in scope:** files (DuckDB) and Postgres behind a generic interface with mapping files. Snowflake and other warehouses are roadmap only; don't implement or claim them.

---

## 5. Schedule impact

None. L2 work fits into WP9 (native agent) on Tue Dec 15. The Postgres connector replaces the Snowflake work in WP13, with no net change.
