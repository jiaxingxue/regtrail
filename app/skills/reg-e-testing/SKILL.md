---
name: reg-e-testing
description: Procedure for testing Reg E error-resolution timeliness (12 CFR 1005.11) with RegTrail rule packs RE1-RE6 - scoping a request, reading results, RE6 sampling, escalation and decision logging. Use when a user asks to test, explain or act on Reg E dispute handling for a fintech partner.
---

# Reg E error-resolution testing with RegTrail

Use this procedure when someone asks to test how a fintech partner handles Reg E disputes (notices of error on electronic fund transfers), to explain a RegTrail Reg E result, or to decide what to do about one.

Rule pack: `regE-1005.11@v1.1`. Regulation: [12 CFR 1005.11](https://www.ecfr.gov/current/title-12/part-1005/section-1005.11). Business days follow the institution's configured calendar (default: Federal Reserve holidays).

## Tools used by this skill

| Tool | When to use it |
|---|---|
| `run-test` | Start a test run from the user's request (and `issueKey` on a work item); returns the run ID, or a clarifying question with options. |
| `get-run` | Read a run's status and results (per-rule pass rates, exceptions with tokenized case refs, evidence, attestation). |
| `explain-rule` | Get the authoritative rule title, summary, citation link and rule-pack version for RE1-RE6 or CP1-CP3. |
| `get-context-pack` | Before escalating or deciding: rule, procedure page, owners, prior runs, open issues/MRAs, decisions, repeat-finding flag, recommended next step. |
| `get-partner-kris` | Show a partner's key risk indicators (timeliness by rule vs. threshold, trend, risk tier) when the user asks how a partner is doing or before escalating. |
| `record-decision` | Log a confirmed decision (type, value, rationale, expiry for risk acceptance) to the hash-chained ledger and the work item. |

## 1. What each rule checks

| Rule | Checks (short reference only) | Citation |
|---|---|---|
| RE1 | The notice of error was received within 60 days after the statement first reflecting the error was sent (measured from the statement, not the transaction). | [1005.11(b)(1)(i)](https://www.ecfr.gov/current/title-12/part-1005/section-1005.11#p-1005.11(b)(1)(i)) |
| RE2 | The error was determined within 10 business days, or provisional credit was given within 10 business days and the investigation finished within 45 days (longer periods for new accounts and certain transfer types). | [1005.11(c)(1)-(3)](https://www.ecfr.gov/current/title-12/part-1005/section-1005.11#p-1005.11(c)) |
| RE3 | The consumer was told the amount and date of provisional credit within 2 business days after crediting. | [1005.11(c)(2)(ii)](https://www.ecfr.gov/current/title-12/part-1005/section-1005.11#p-1005.11(c)(2)(ii)) |
| RE4 | Results were reported within 3 business days after the investigation was completed. | [1005.11(c)(1)](https://www.ecfr.gov/current/title-12/part-1005/section-1005.11#p-1005.11(c)(1)) |
| RE5 | A confirmed error was corrected within 1 business day after it was determined. | [1005.11(c)(1)](https://www.ecfr.gov/current/title-12/part-1005/section-1005.11#p-1005.11(c)(1)) |
| RE6 | Judgment, sampled: when no error was found, a written explanation and notice of the right to request documents were sent, and provisional-credit debits were properly noticed. | [1005.11(d)](https://www.ecfr.gov/current/title-12/part-1005/section-1005.11#p-1005.11(d)) |

Use the `explain-rule` action for the authoritative title, summary, citation link and rule-pack version. Do not paste regulation text; link to eCFR.

## 2. Scope the request

A test needs: **rule(s)** (default: all active Reg E rules), **partner(s)** (Kestrel Card, Pinecone Wallet, Larkspur Pay, or all) and a **period** (by notice-received date).

1. Pass the user's words to `run-test` as `request`, plus `issueKey` when on a work item. Good requests: "test RE2 for Kestrel since Dec 1", "test all Reg E rules for Pinecone last quarter".
2. If `run-test` returns `needs-input`, ask the returned question with the returned options **verbatim**. Never pick an option for the user.
3. If it returns `unrecognized`, show the returned examples and ask the user to rephrase.
4. On a work item assigned to you, call `run-test` once with the work item key and summary, reply with the run ID and status, and stop. The result is posted as a comment on the work item when the run completes.

## 3. Read the results

Call `get-run` with the run ID. Report only what it returns:

- **Status**: queued / running / completed / failed. If not completed, say so and suggest asking again shortly.
- **Per rule**: pass rate (pass / (pass + fail)), failures, and the citation link. `n/a` = rule did not apply; `needs-data` = a required date was missing in the partner's data, which is itself a data-quality finding.
- **Exceptions**: tokenized case refs only (for example `KST-2b8c44`) with the template reason and due vs. actual date.
- **Evidence**: run ID, rule-pack version, calendar version, as-of watermark, row count and result hash. Re-running the same scope at the same as-of reproduces the same result hash.
- **Attestation**: `bank-executed`, `partner-attested` or `demo` (synthetic data).

## 4. RE6 sampling

RE6 needs human review, so RegTrail selects a seeded, re-performable sample (default size 25; default seed = first 12 hex characters of the population query hash). The same seed over the same population always selects the same case refs. Record the seed and sample size in the workpaper; reviewers test only the listed refs.

## 5. When to escalate

Do not work out the escalation answer yourself. `get-partner-kris` (per partner) and `get-context-pack` (on a work item) return a deterministic `escalation` object:

- `answer`: say it verbatim, for example "Yes, escalate (consumer impact on RE2) and scope a lookback."
- `conditionsMet`: list each condition verbatim; these are the reason for the answer.
- `nextSteps` and `updateItems`: existing work items to update (for example "Update RT-5"). Never suggest opening a new issue when one is listed.
- `suggestedDecision`: the decision to propose (`escalate` with value `committee`, or `cco` for a critical partner). Record it only after the user confirms (section 6).

RegTrail checks these conditions, in this order:
- a **repeat finding** (same rule and root cause as a linked or prior MRA);
- a KRI breach that puts the partner in the `high` or `critical` risk tier;
- an **open MRA** on a breached rule;
- **consumer-impacting failures**: an RE2 or RE5 KRI breach (these failures carry consumer amounts), which also calls for a lookback. A trend alert alone, or a breach of another rule, is not consumer impact.

Risk tier (returned with its `riskBasis`): `critical` when a breached rule has an open MRA past its commitment date; `high` when two KRIs breach, one is more than 10 points below threshold, or a breached rule has an open MRA; `elevated` on any breach or trend alert; otherwise `normal`. When `riskWatch` is present (for example "Becomes critical if RT-13 isn't remediated by 2027-01-31"), quote it. When `tierNote` is present (open MRAs could not be read from Jira), repeat it: the tiers may be understated.

Open MRAs are Jira work items in the RegTrail space with the label `regtrail-mra` and a status that is not Done. RegTrail reads the partner and rule from the summary or description (for example "Kestrel", "rule RE2") and the commitment date from the Jira due date, or else from "Commitment due YYYY-MM-DD" in the description.

RE6 is never a KRI breach: KRIs show its frozen audit sample as "2026-11 sample: 25 of 480 cases across partners (seed …), 9 from Kestrel Card, pending reviewer" (quote it as returned; never a pass rate), and it does not count toward the risk tier or escalation. A KRI with fewer than 10 evaluated cases shows "insufficient volume" and is not a breach either.

Name each rule by its returned rule ID and `ruleTitle` (for example "RE2 (Determination or provisional credit timing)"); never paraphrase a rule name. Quote every figure as returned (pass rates, thresholds, month-over-month changes such as "-9.2 pts"); never compute or round figures yourself.

For a lookback, get the period approved (decision `lookback-scope`) before running it.

## 6. Log the decision

Only call `record-decision` after the user explicitly confirms the **type** (severity, escalate, risk-accept, lookback-scope, closure, retest), the **value** and a **rationale**. Risk acceptance also needs an **expiry date** (YYYY-MM-DD). Each decision is written to the hash-chained ledger and commented on the work item; report the returned ledger hash.

---

Not legal advice: validate rule packs with your compliance team.
