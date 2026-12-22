# RegTrail: Devpost submission draft

**Tagline:** Test where the data lives. Decide with full context.

**Video demo** (Devpost field): https://youtu.be/yn98Gru6jOQ

**Category:** Apps for Specialized Industries (finance). **Bonus:** Best Agents (Rovo / Assignable).

**Links:** [installation link](https://developer.atlassian.com/console/install/574479d2-293a-4abd-9cfd-382118888bec?signature=AYABeM8LsCxHmsXw%2Fpd9eEXpsBIAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBYVa1ryogM6dM2yq8BFnzfwAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDKh3LHdd%2F02rDfd9vQIBEIA7pP0bw%2BGWk3Ut1yN0hBeBo7iwendyA9HyVovajKd63jT3jwTjRzAas9cVLAU5tpVfMtXyaCvMk%2FyaZBkAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgG7ztgJHaw1ZCzzLZzE1jT6AAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQM5S%2FnECwv0Plc8v5LAgEQgDtLR%2Fa5nyFn9AqTgho1PqTcQtHHnpV7c8EaTx5uWpsaKPLZEYKRnZrbtk2r64HE%2BaCdvuOise%2FozQ92LAAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAZUNZCgb65UuJspc87NEh4EAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAzsHFeElcMVtthPqv4CARCAO4BSXVR7FWwPul2Z5smwMPBKgRR6cvULTj6Qi51Fkabi%2BrQb3AZYoeu9ydaYK9E864%2BZa32oKAplWv9rAgAAAAAMAAAQAAAAAAAAAAAAAAAAAIELn6Ad7KMhQNrEa9xcIbv%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADIn2uGWYSqzJEMTM%2BS3OgSGex2YuTzYzDdUtK5Hd3qI7c9JMTM2Tv87qs8EH%2BkjD0zlAfz%2FP%2FEUpy0xG5008oTxpN0%3D&product=confluence&product=jira) · [video demo](https://youtu.be/yn98Gru6jOQ) · repo `https://github.com/jiaxingxue/regtrail` · judge guide [`docs/judge-guide.md`](judge-guide.md)

> Not legal advice: validate rule packs with your compliance team. All demo data is synthetic and fictional (Ridgeline Community Bank and its partners Kestrel Card, Pinecone Wallet and Larkspur Pay). Numbers marked *(synthetic)* come from the demo dataset.

▶ **Watch the 4:45 demo:** [https://youtu.be/yn98Gru6jOQ](https://youtu.be/yn98Gru6jOQ)

## Inspiration

When a consumer disputes a $480 debit-card charge, Regulation E gives the bank **10 business days** to resolve it or give provisional credit (12 CFR 1005.11(c)). It's easy to miscount around Thanksgiving. In banking-as-a-service, the dispute is handled by a fintech partner's tools, but the **sponsor bank** holding the charter is responsible. In 2024, US banking regulators issued a series of consent orders against banking-as-a-service sponsor banks over weak oversight of their fintech partners. One FDIC order (February 2024, FDIC-23-0038b) required a **4-year lookback** of the bank's handling of Regulation E disputes.

Meanwhile, compliance testing still runs on quarterly spreadsheet extracts and small samples. Violations are found months after the consumer was harmed. The issue, the exam commitment it repeats, the procedure and what was decided last time live in different tools.

We wanted testing that runs **where the data lives, whenever someone asks**, catches deadlines **before** they are missed, and lands in the Jira and Confluence workspace that the bank and its partners already share, **with full context at decision time**.

## What it does

RegTrail is a Forge app plus a hosted gateway and portable runners.

- **Two assignable agents.**
  - **RegTrail Test Runner** is a remote agent (`rovo:agentConnector`, A2A 1.0). Assign it a Test Request such as "Test RE2 provisional credit – Kestrel – Nov 2026" and it:
    - runs the cited rule pack on the full population;
    - replies in the Agent sessions panel;
    - posts a public comment with pass rates, citations, tokenized exceptions, run ID, rule-pack version and result hash;
    - moves the item to In Review.

    @mention it with an ambiguous request and it **asks** ("Which partner? Kestrel / Pinecone / Larkspur / All") instead of guessing. Assign it an issue and it scopes a **lookback** after asking for the period.
  - **RegTrail Assistant** is a built-in Rovo agent with 8 actions (run a test, get a run, partner KRIs, Deadline Radar, open issues, explain a rule, Context Pack, record a decision). Use it in Rovo Chat or assign it a work item. Rovo shows a **Confirm** step before it runs a test or records a decision.
- **Deadline Radar (prevention, not just detection).** Every hour, RegTrail finds open cases due within N business days with the required action still missing. It keeps one Radar work item per partner per day, with tokenized refs only, so the partner can act **before** the deadline passes.
- **Continuous monitoring.** A daily full-population run updates partner KRIs and trends and opens deduplicated issues on threshold breaches. For example, Kestrel provisional-credit timeliness in November is **93.1% vs. a 98% threshold** *(synthetic)*, and Pinecone drops from about 99% to about 90% month over month *(synthetic)*.
- **Context Pack + decision log** in the Jira issue panel:
  - the rule and its eCFR citation;
  - the Confluence procedure page;
  - owners;
  - the partner's risk tier and KRIs;
  - **repeat finding** detection (ISS-7 repeats prior-year MRA-3: same rule, same root cause);
  - prior runs and decisions;
  - a deterministic recommendation.

  Decisions (severity, escalate, risk-accept with expiry, approve lookback scope) go to a hash-chained ledger.
- **Runners where the data lives.** The bank, a partner or a testing firm runs the runner on its own machine. It connects outbound only and reads CSV/Parquet (DuckDB) or Postgres through a PII screen. It returns a signed result labelled `bank-executed`, `partner-attested` or `demo`.
- **Cited, versioned rule packs:**
  - `regE-1005.11@v1` (RE1 coverage, RE2 determination / provisional credit, RE3 credit notice, RE4 results notice, RE5 correction, RE6 written explanation as a sampled judgment attribute);
  - `cfpb-complaints@v1` (CP1 first response in 15 days, CP2 final response in 60 days).

  Both use an institution-configurable business-day calendar (Federal Reserve holidays by default).

## How we built it

- **Forge app** (UI Kit):
  - `rovo:agentConnector` with A2A 1.0 push notifications;
  - `rovo:agent` with 8 actions and a `rovo:skill` holding the Reg E testing procedure;
  - `jira:globalPage` (Hub), `jira:issuePanel` (Context Pack) and `jira:adminPage`;
  - `scheduledTrigger`s for daily monitoring and the hourly radar;
  - install and uninstall triggers.

  Everything reaches the gateway via `invokeRemote` or A2A with a Forge Invocation Token.
- **Gateway** (Node 24, Express 5, better-sqlite3 on a Fly.io volume):
  - A2A JSON-RPC (`SendMessage`, `GetTask`, `CancelTask`) and FIT verification against the Forge JWKS;
  - push callbacks with retry;
  - a persistent job queue with leases and heartbeats;
  - a runner registry with per-runner HMAC keys and signed-result verification;
  - Jira and Confluence REST clients;
  - an embedded demo runner.

  Tasks, runs, jobs, decisions and the ledger persist in SQLite, so restarts and deploys lose nothing.
- **`@regtrail/rules`:** a pure TypeScript engine with no Forge, database or network imports. It covers the calendar, rule packs, seeded (re-performable) sampling, KRIs, the Deadline Radar, a deterministic scope grammar ("test RE2 for Kestrel since Dec 1") and result hashing.
- **`@regtrail/runner`:** a CLI (`register`, `start`), files and Postgres connectors with mapping files, a PII screen, HMAC signing, and backoff with jitter.
- **Synthetic data generator:** deterministic and seeded. It produces about 4 years of history for Ridgeline Community Bank and three partners (50k+ cases), plus a **time-driven live feed** in which cases arrive as a pure function of the clock, so deadlines approach in real time. Planted failures F1–F10 include late provisional credit around Thanksgiving 2026, repeating the root cause of a prior-year MRA.
- **No LLM calls in RegTrail's own code.** The Test Runner's replies are templates filled from computed results; the Assistant's wording comes from Rovo, but its figures and decisions come from RegTrail's deterministic actions. Every number is re-performable.
- We verified the platform behavior first with recorded payloads (spikes on day 1) and wrote contract tests that replay real A2A requests. Rules are tested table-driven, including holiday edge cases.

## Challenges we ran into

- **Agent session replies are private.** The reply to an assigned agent shows "Only visible to you", so every result is also posted as a public Jira comment from the same template.
- **Comment mentions.** For a comment @mention, the A2A text part is a generic instruction. The user's actual words arrive in a data part, so the scope parser reads all parts.
- **Restarts.** Hosting restarts and deploys cut long-polls and in-memory state. We moved every task, job and run into SQLite and made runners retry with backoff and jitter.
- **Business days are subtle.** We needed holiday observance rules (a Sunday holiday is observed on Monday; a Saturday holiday is not moved), what happens when a notice arrives on a non-business day, and new-account extended timelines. A domain review with a compliance practitioner caught details we turned into configurable options and documented limitations.
- **Assistant in assignment mode.** Making the built-in Assistant behave well when assigned a work item meant returning small structured action results and giving the agent explicit instructions: call the action once, reply with the run ID, stop.

## Accomplishments that we're proud of

- **Both agent types are assignable on Jira work items**, and they share one deterministic engine. The remote Test Runner is reached over A2A; the built-in Assistant uses Rovo actions with a human Confirm step.
- A **laptop runner** run by the bank or a partner produces a bank-executed or partner-attested result in Jira, while the consumer data never leaves that machine.
- Every result is re-performable: same watermark and seed give the same result hash, recorded in a hash-chained ledger with rule-pack and calendar versions.
- The Context Pack connects a test exception to the exam finding it repeats, the procedure that applies and what was already decided, at the moment someone has to decide.

## What we learned

- The A2A 1.0 agent connector is a clean way to put an existing service into Jira as an assignable teammate. Push notifications plus `GetTask` keep long-running work responsive.
- Asking with explicit options beats guessing. Input-required turns an ambiguous request into a one-click answer and keeps results defensible.
- In regulated work, **provenance is the product**. Users trust the result hash, citation, runner and attestation label on every comment more than any summary.

## What's next

- **JSM partner portal:** partners see Radar items, answer issues and upload evidence in a Jira Service Management portal with partner-isolated organizations.
- **Teamwork Graph connector** (`graph:connector`): runs, KRIs and decisions become searchable context for Rovo across the site.
- **Warehouse connectors:** Snowflake, BigQuery and SQL Server, through read-only roles on tokenized views.
- **More rule packs:** Reg Z (billing errors), Reg DD (truth in savings) and BSA/AML monitoring checks.
- **Rule refinements from domain review:** provisional-credit amount checks and the notice before debiting a provisional credit.

## Best Agents (Rovo / Assignable)

RegTrail ships **two** agents, and **both can be assigned Jira work items**:

| | RegTrail Test Runner | RegTrail Assistant |
|---|---|---|
| Forge module | `rovo:agentConnector` (remote agent, A2A 1.0, push notifications) | `rovo:agent` + 8 actions + `rovo:skill` |
| Assign | Assign a Test Request or an issue → it runs the test or the lookback, replies in Agent sessions, comments publicly, moves the item to In Review | Assign a work item (Studio → Agents → RegTrail Assistant → Surfaces → Work items) → Confirm "Run compliance test" → run ID and a public result comment |
| Mention / chat | @mention in a comment → parses the scope; asks with options when ambiguous (A2A input required) | Rovo Chat → KRIs, Radar, explain a rule, Context Pack, record a decision |
| Human in the loop | Input required with explicit options, never guesses | Rovo **Confirm** step before running a test or recording a decision |
| Grounding | Deterministic templates: rule IDs, eCFR citations, run ID, rule-pack version, result hash, attestation label, "Not legal advice" | Actions return gateway data verbatim; no invented results |

## AI-use disclosure

- **RegTrail's own code makes no LLM calls.** The RegTrail Test Runner's replies are deterministic templates filled from computed results. The RegTrail Assistant runs inside Rovo: Rovo's model chooses which RegTrail action to call and phrases the answer, but every figure, rule outcome and escalation decision comes from RegTrail's deterministic actions, so every number is re-performable.
- **Built with Claude.** A solo developer directed a Claude coordinator and parallel Claude subagents that wrote the code, tests and docs under the developer's spec, domain review and manual re-checks (see "How this was built" in the README).
- **Video narration.** The demo video's voice-over uses an **ElevenLabs AI voice** reading the developer's script. The screen recordings are of the real app on the production site; all data shown is synthetic and fictional.

## Built with

Atlassian Forge (UI Kit, Rovo agents, `rovo:agentConnector`, `invokeRemote`, scheduled triggers), A2A 1.0, TypeScript, Node.js 24, Express, SQLite (better-sqlite3), DuckDB, PostgreSQL, jose, Vitest, Fly.io, GitHub Actions.

Not legal advice: validate rule packs with your compliance team.
