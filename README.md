# RegTrail

**Test where the data lives. Decide with full context.**

RegTrail is an Atlassian Forge app for **regulatory compliance testing and monitoring** in banking and fintech. A sponsor bank and its fintech partners run cited, versioned rule packs (Reg E error resolution, 12 CFR 1005.11; CFPB complaint timeliness) **on demand, continuously, and before deadlines are missed**, on data that never leaves its owner.

- **RegTrail Test Runner:** a remote agent you can assign or @mention on Jira work items (Forge `rovo:agentConnector`, A2A 1.0).
- **RegTrail Assistant:** a Rovo agent with actions for Rovo Chat.
- **Runners** execute the rules where the data lives (bank, fintech partner, testing firm, or the built-in demo runner) and return only aggregates, tokenized references and hashes.
- **Context Pack + decision log** in Jira: the rule and citation, procedure, owners, prior runs, open issues and MRAs, and what was already decided.

> Not legal advice: validate rule packs with your compliance team. All demo data is synthetic and fictional.

Built for **Codegeist 2026** (Apps for Specialized Industries — finance).

## Repo
| Path | What |
|---|---|
| `docs/BUILD-SPEC.md` | Build source of truth |
| `docs/COORDINATOR-PROMPT.md` | Prompt for the cloud coordinator agent |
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

## Known limitations

- **Provisional credit amount** (the full amount of the alleged error, including interest where applicable) is not checked; only its timing (RE2) and the credit notice (RE3).
- **1005.11(d)(2)** notice before debiting a provisional credit (date and amount; honoring items for 5 business days) is not tested.
- **New-account status without a first deposit date:** the first deposit can't precede account opening, so a transfer within 30 days after `accountOpenedDate` is a new account (certain) and a transfer before opening is not. A transfer more than 30 days after opening, or a case with neither date, gets RE2 **needs-data** ("First deposit date missing; cannot determine new-account status"). Standard timelines are never assumed.
- **Written confirmation:** an oral notice with `writtenConfirmationRequested` unknown (`null`) is treated as requiring provisional credit (no exception).
- **Reg Z, Reg DD and BSA** rule packs are on the roadmap.

The same list appears in every Confluence workpaper (`KNOWN_LIMITATIONS` in `@regtrail/rules`).

> Not legal advice: validate rule packs with your compliance team.
