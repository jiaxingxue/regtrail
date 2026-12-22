# RegTrail

**Test where the data lives. Decide with full context.**

▶ **Demo video (4:45):** [https://youtu.be/yn98Gru6jOQ](https://youtu.be/yn98Gru6jOQ)

RegTrail is an Atlassian Forge app for **regulatory compliance testing and monitoring** in banking and fintech. A sponsor bank and its fintech partners run cited, versioned rule packs (Reg E error resolution, [12 CFR 1005.11](https://www.ecfr.gov/current/title-12/chapter-X/part-1005/subpart-A/section-1005.11); CFPB complaint timeliness) **on demand, continuously, and before deadlines are missed**, on data that never leaves its owner. Results land in Jira, beside the context needed to decide what to do about them.

- **RegTrail Test Runner:** a remote agent (Forge `rovo:agentConnector`, A2A 1.0) that you **assign** or **@mention** on Jira work items.
- **RegTrail Assistant:** a built-in Rovo agent (`rovo:agent`) with 8 actions, used from Rovo Chat and also **assignable** on Jira work items.
- **Runners** execute the rules where the data lives (bank, fintech partner, testing firm, or the built-in demo runner) and return only aggregates, tokenized references and hashes.
- **Context Pack + decision log** in Jira: the rule and citation, procedure, owners, prior runs, open issues and MRAs, and what was already decided.

> Not legal advice: validate rule packs with your compliance team. All demo data is synthetic and fictional.

Built for **Codegeist 2026** (Apps for Specialized Industries — finance).

**Requirements:** a site with **Rovo agents active**, which you can tell by an **Ask Rovo** button in Jira.
- On a new free site, Rovo agents come with the **Teamwork Collection**. A free trial is offered in admin.atlassian.com → Apps → Add app.
- Without Rovo, the agents can't be assigned or chatted with. The Hub, Admin, demo loader and Context Pack still work.
- **Install:** [RegTrail installation link](https://developer.atlassian.com/console/install/574479d2-293a-4abd-9cfd-382118888bec?signature=AYABeM8LsCxHmsXw%2Fpd9eEXpsBIAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBYVa1ryogM6dM2yq8BFnzfwAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDKh3LHdd%2F02rDfd9vQIBEIA7pP0bw%2BGWk3Ut1yN0hBeBo7iwendyA9HyVovajKd63jT3jwTjRzAas9cVLAU5tpVfMtXyaCvMk%2FyaZBkAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgG7ztgJHaw1ZCzzLZzE1jT6AAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQM5S%2FnECwv0Plc8v5LAgEQgDtLR%2Fa5nyFn9AqTgho1PqTcQtHHnpV7c8EaTx5uWpsaKPLZEYKRnZrbtk2r64HE%2BaCdvuOise%2FozQ92LAAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAZUNZCgb65UuJspc87NEh4EAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAzsHFeElcMVtthPqv4CARCAO4BSXVR7FWwPul2Z5smwMPBKgRR6cvULTj6Qi51Fkabi%2BrQb3AZYoeu9ydaYK9E864%2BZa32oKAplWv9rAgAAAAAMAAAQAAAAAAAAAAAAAAAAAIELn6Ad7KMhQNrEa9xcIbv%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADIn2uGWYSqzJEMTM%2BS3OgSGex2YuTzYzDdUtK5Hd3qI7c9JMTM2Tv87qs8EH%2BkjD0zlAfz%2FP%2FEUpy0xG5008oTxpN0%3D&product=confluence&product=jira) (production; one link installs both Jira and Confluence). Then follow [docs/judge-guide.md](docs/judge-guide.md).

## Two agents, both assignable

| Agent | Forge module | How you use it | What it does |
|---|---|---|---|
| **RegTrail Test Runner** | `rovo:agentConnector` (remote agent, A2A 1.0 with push notifications) | Assign a Jira work item to it, or @mention it in a comment | Parses the scope from the work item or comment, runs the rule pack on a runner, replies in the **Agent sessions** panel, posts a public comment with citations, run ID, rule-pack version and result hash, and moves Test Requests to **In Review**. If the scope is ambiguous, it asks (input required) with explicit options and never guesses. Assigning an issue (ISS-7) runs a **lookback** and asks for the period. |
| **RegTrail Assistant** | `rovo:agent` + 8 actions + a `rovo:skill` (Reg E testing procedure) | Rovo Chat (pick it in the agent switcher; the skill is attached to the Assistant and used automatically; it is listed in Studio → Skills → Connected apps, not in Chat's `/` menu while `rovo:skill` is in Preview), or assign a work item to it once **Studio → Agents → RegTrail Assistant → Surfaces → Work items** is ON | Actions: `run-test`, `get-run`, `get-partner-kris`, `get-radar`, `list-open-issues`, `explain-rule`, `get-context-pack`, `record-decision`. Every action calls the gateway and returns its data verbatim; the agent never invents results. Rovo shows a **Confirm** step before actions that change something (human in the loop). |

Agents can be assigned Jira software and business work items, not Jira Service Management requests.

## Surfaces

| Surface | Forge module | What it shows |
|---|---|---|
| **RegTrail Hub** (Apps → RegTrail Hub) | `jira:globalPage` | Partner KRIs with thresholds and risk tiers, monthly trends, **Deadline Radar** (open cases due within N business days with the required action missing), recent runs, "Run now", data freshness and runner status |
| **RegTrail** issue panel | `jira:issuePanel` | The **Context Pack** (rule + eCFR citation, procedure page, owners, partner KRIs, repeat finding vs. prior MRA, prior runs, decision log, a deterministic recommendation), the latest run for the item, and decision buttons (severity, escalate, risk-accept with expiry, approve lookback scope) |
| **RegTrail Admin** (Jira settings ⚙ → Marketplace apps → RegTrail Admin) | `jira:adminPage` | Runners (create registration token, list, revoke), thresholds, business-day calendar, **Load demo scenario**, the "Not legal advice" notice |
| Scheduled monitoring | `scheduledTrigger` | Daily full-population monitor (KRIs, deduplicated issues on breach) and an hourly Deadline Radar sweep (one Radar item per partner per day) |

## Runners and attestation labels

A runner is a small Node process that connects **outbound only** to the gateway (like a self-hosted CI runner), reads the population from a local source (CSV/Parquet files via DuckDB, or Postgres), runs `@regtrail/rules` on that machine and returns a **signed** result. Each result carries the runner identity and an attestation label:

| Label | Meaning |
|---|---|
| `bank-executed` | Run by the sponsor bank on its own data |
| `partner-attested` | Run by the fintech partner on its own data (for example a laptop or server at Kestrel Card) |
| `demo` | The gateway's embedded runner on the synthetic Ridgeline dataset |

See [docs/runner-guide.md](docs/runner-guide.md).

## Data-direction guarantees

- **Consumer data never leaves the runner.** Only aggregates, rule outcomes, tokenized case refs (for example `KST-2b8c44`) and hashes reach the gateway, Jira, Confluence or logs. No names, card numbers, account numbers or emails.
- The runner's connector refuses sources with columns or values that look like consumer identifiers (PII screen).
- Results are deterministic and re-performable: every run records the rule-pack version, calendar version, as-of watermark, population query hash, row count, sample seed, result hash, runner ID and attestation label in a hash-chained ledger.
- RegTrail's own code makes no LLM calls. The RegTrail Test Runner's replies are deterministic templates filled from computed results. The RegTrail Assistant runs inside Rovo: Rovo's model chooses which RegTrail action to call and phrases the answer, but every figure, rule outcome and escalation decision comes from RegTrail's deterministic actions.
- Forge tokens are held in memory only for the work they authorize; they are never stored or logged.

Details and diagrams: [docs/architecture.md](docs/architecture.md).

## Developer quick start

Requires Node 24 (Forge CLI 16.1.0 needs Node 24.22 or later). PowerShell, from the repo root:

```powershell
npm ci
npm run build
npm test
```

Other checks CI runs: `npm run typecheck`, `npm run lint`, `npm run format:check`, `npm run check:manifest`, `npm run check:contracts`. The Postgres connector tests run when `REGTRAIL_TEST_PG_URL` is set.

Run the gateway locally: see [services/gateway/README.md](services/gateway/README.md).

## Deploy (summary)

- **Gateway** (Fly.io, SQLite on a `/data` volume): `fly deploy --config services/gateway/fly.toml --dockerfile services/gateway/Dockerfile .` from the repo root. See [services/gateway/README.md](services/gateway/README.md).
- **Forge app** (`app/`): `npm run build` at the root, then `forge deploy --approve SYSTEM_USER_CHANGE_RULE` (first deploy after a scope change also needs `--approve MAJOR_VERSION_RULE`), then install on **both Jira and Confluence** on the same site (`forge install -p Jira ...` and `forge install -p Confluence ...`).
- **Trying it as a judge or evaluator:** follow [docs/judge-guide.md](docs/judge-guide.md) (about 10 minutes on a fresh site).

## Docs

| Doc | What |
|---|---|
| [docs/judge-guide.md](docs/judge-guide.md) | Install, load the demo, and try both agents, the Hub and the Context Pack |
| [docs/architecture.md](docs/architecture.md) | Components, assignment sequence, data direction, trust controls |
| [docs/runner-guide.md](docs/runner-guide.md) | Run a partner runner on a laptop or server |
| [docs/devpost.md](docs/devpost.md) | Devpost submission draft |
| [docs/video-script.md](docs/video-script.md) | Demo video script (final cut, 4:45) |

## Repo
| Path | What |
|---|---|
| `docs/BUILD-SPEC.md` | Build source of truth |
| `docs/judge-guide.md`, `docs/architecture.md`, `docs/runner-guide.md` | Judge guide, architecture, runner guide |
| `docs/devpost.md`, `docs/video-script.md` | Submission drafts |
| `contracts/` | Shared types, A2A types, gateway API, job protocol, SQL schema |
| `docs/COORDINATOR-PROMPT.md` | Prompt for the cloud coordinator agent |
| `docs/build-log/` | Build log: `STATUS.md` (per run), `NEEDS-CHRIS.md` (decisions, deploys, re-checks), `NEEDS-AGENTS.md` (manual test findings) |
| `docs/design/` | Design history (v6–v10) |
| `docs/spikes.md`, `test/fixtures/a2a/` | Verified platform behavior and real recorded payloads |
| `packages/rules` | Calendar, rule packs, testing math, radar, scope grammar |
| `packages/runner` | Runner CLI, data connectors, demo data generator |
| `services/gateway` | Hosted gateway (A2A endpoint, job queue, persistence) |
| `app/` | Forge app |
| `spike-kit/` | Dec 14 spike (reference only) |

## Rule-pack conventions (v1.1)

Rule packs `regE-1005.11@v1.1` and `cfpb-complaints@v1.1`, calendar `frb-2022-2027@v1.1` (domain review: [`docs/reviews/rules-review-2026-12-15.md`](docs/reviews/rules-review-2026-12-15.md)).

- **New account** (RE2): the disputed transfer occurred within 30 calendar days after the first deposit to the account (`0 <= transactionDate − firstDepositDate <= 30`) → 20 business days / 90-day outer limit ([12 CFR 1005.11(c)(3)(i)](https://www.ecfr.gov/current/title-12/chapter-X/part-1005/subpart-A/section-1005.11#p-1005.11(c)(3)(i)), [(c)(3)(ii)(C)](https://www.ecfr.gov/current/title-12/chapter-X/part-1005/subpart-A/section-1005.11#p-1005.11(c)(3)(ii)(C))).
- **Non-business-day receipt**: `CalendarConfig.nonBusinessDayReceipt` = `'next-is-day-1'` (default, conservative: when a window's anchor date is not a business day, the next business day is day 1) or `'next-is-day-0'`. The convention applies to every business-day window anchor and is recorded in each run (`receiptConvention`), the agent reply facts line and the workpaper.
- **Written-confirmation exception** ([12 CFR 1005.11(c)(2)(i)(A)](https://www.ecfr.gov/current/title-12/chapter-X/part-1005/subpart-A/section-1005.11#p-1005.11(c)(2)(i)(A))): oral notice, written confirmation requested (`writtenConfirmationRequested`) and not received within 10 business days (`writtenConfirmationReceivedDate`) → RE2 does not require provisional credit; the 45/90-day outer limit still applies.
- **CFPB clock** (CP1/CP2): `receivedDate` is the date the CFPB sent the complaint to the company through the Company Portal ([company complaint process](https://www.consumerfinance.gov/compliance/consumer-complaint-program/company-process/)).

## Risk tier and escalation (deterministic)

- **Risk tier** per partner: **critical** when a breached rule has an open MRA past its commitment date; **high** when two KRIs breach, one is more than 10 points below threshold, or a breached rule has an open MRA; **elevated** on any breach or trend alert; otherwise **normal**. Open MRAs are Jira items labelled `regtrail-mra` (status not Done) in the RegTrail space, parsed for partner, rule and commitment date. While a partner is high because of an open MRA, the Hub and Context Pack say when it would become critical (for example "Becomes critical if RT-13 isn't remediated by 2027-01-31").
- **What counts as a KRI breach:** a pass rate below threshold for the last full month, with at least **10** evaluated cases (fewer shows "insufficient volume"). **RE6** (judgment, sampled) never auto-breaches. It shows "2026-11 sample: 25 of 480 cases across partners (seed …), 9 from Kestrel Card, pending reviewer", because a reviewer tests the sample by hand. Monitor runs draw the sample once from the closed previous month's population with a random seed recorded at draw time, store the selected refs, seed, population hash and size, and reuse them on every later run, so the sample never changes after it is drawn. The current month shows "sample drawn when the month closes".
- **Escalation answer** (`get-partner-kris`, `get-context-pack`): RegTrail checks the procedure's conditions (repeat finding; high or critical tier; open MRA on a breached rule; consumer-impacting RE2/RE5 breach, which also calls for a lookback) and returns the answer, the conditions met, the existing items to update (for example the open KRI-breach item) and the decision to propose (`escalate: committee`, or `cco` when critical). The agent quotes it; it never reasons its own answer or computes figures. Consumer impact counts only when RE2 or RE5 is breached.
- **MRA format:** a Jira work item in the RegTrail space with the label `regtrail-mra`, open (status not Done), naming the partner (for example "Kestrel") and the rule (for example "rule RE2") in the summary or description. The commitment date is the Jira **due date**, or else "Commitment due YYYY-MM-DD" in the description. An MRA without a date can make a partner high but never critical.
- **If Jira can't be read** for open MRAs, the Hub shows "Risk tiers may be understated" and the Assistant repeats the note (`tierNote`). If the MRAs were read earlier, the last read is used and its time is shown.

## Known limitations

- **Provisional credit amount** (the full amount of the alleged error, including interest where applicable) is not checked; only its timing (RE2) and the credit notice (RE3).
- **1005.11(d)(2)** notice before debiting a provisional credit (date and amount; honoring items for 5 business days) is not tested.
- **New-account status without a first deposit date:** the first deposit can't precede account opening, so a transfer within 30 days after `accountOpenedDate` is a new account (certain) and a transfer before opening is not. A transfer more than 30 days after opening, or a case with neither date, gets RE2 **needs-data** ("First deposit date missing; cannot determine new-account status"). Standard timelines are never assumed.
- **Written confirmation:** an oral notice with `writtenConfirmationRequested` unknown (`null`) is treated as requiring provisional credit (no exception).
- **Reg Z, Reg DD and BSA** rule packs are on the roadmap.
- **Personal data reporting:** the gateway stores Atlassian account IDs and the text of agent requests with the work-item key, as [PRIVACY.md](PRIVACY.md) states. It stores no display names; names are read from Jira when shown. Support for Atlassian's personal data reporting API (closed or deleted accounts) is future work.

The same list appears in every Confluence workpaper (`KNOWN_LIMITATIONS` in `@regtrail/rules`).

## How this was built
RegTrail was built by a **solo developer with banking compliance experience**, who directed a **Claude coordinator** and **parallel Claude subagents**, one per work package (rules, runner, demo data, gateway, Forge app, docs).
- **Specs and contracts:** the developer set the build spec and made the product and domain decisions. The coordinator kept the contracts and the manifest, and merged small PRs on green CI.
- **Domain review:** every rule-pack, calendar and risk-logic change went through the developer's domain review (PRs labelled `needs-domain-review`).
- **Manual re-checks:** the developer did every deploy and re-checked each fix by hand in Jira and Confluence. Findings went back to the agents as numbered items (#1–#38) for the next run.

The full trail is in [docs/build-log/](docs/build-log/): per-run status, decisions, deploy steps, re-check tables and test findings.

## Privacy
What RegTrail stores outside Atlassian, for how long, and how to ask for deletion: [PRIVACY.md](PRIVACY.md).

> Not legal advice: validate rule packs with your compliance team.
