# Domain review — PR #3 (packages/rules, regE-1005.11@v1, cfpb-complaints@v1, FRB calendar)

Reviewer: Chris (with Claude assist) · Dec 15, 2026 01:15 PT · Decision: **approve merge (option A)**, with the follow-up fixes below in a new PR labelled `needs-domain-review`.

## Verified correct
- RE1 coverage: 60 calendar days after the statement first reflecting the error was sent; "denied as untimely" while covered → fail. (1005.11(b)(1)(i))
- RE2 logic: determination ≤ N business days → pass; else provisional credit ≤ N business days and determination ≤ outer limit (calendar days from notice) → pass. 20 business days applies to both the determination and the provisional-credit window. (1005.11(c)(1)–(3))
- RE3: notice of provisional credit within 2 business days after crediting. (c)(2)(ii)
- RE4: results within 3 business days after completing the investigation. (c)(1), (c)(2)(iv)
- RE5: correction within 1 business day after determining an error occurred. (c)(1), (c)(2)(iii)
- RE6: no-error → written explanation + notice of the right to request documents. (d)(1)
- Outer limit 90 days for POS debit-card and not-initiated-within-a-state transfers. (c)(3)(ii)(A)–(B)
- FRB holiday calendar 2022–2027 checked date by date, including Sunday→Monday observance and Saturday holidays not observed (2026-07-04, 2027-06-19, 2027-12-25). Business days configurable per institution (1005.2(d)).
- CP1 15 calendar days / CP2 60 calendar days with "in progress" first response.

## Must fix (follow-up PR)
1. **New-account test uses the wrong anchors.** Reg E extends timelines when the notice of error involves an EFT that occurred **within 30 days after the first deposit to the account was made** — 20 business days (1005.11(c)(3)(i)) and 90 days (1005.11(c)(3)(ii)(C)). The code compares `accountOpenedDate` to `noticeReceivedDate`. Fix: add `firstDepositDate` to `DisputeCase` (contract change → coordinator), and set `newAccount = 0 ≤ (transactionDate − firstDepositDate) ≤ 30 calendar days`. Keep `accountOpenedDate` only as a fallback labelled "approximation" (or return `needs-data`). Update the F5 classification check, its message text, demo data and tests.
2. **Citation in the regE.ts header:** new-account rule cites 1005.11(c)(4) — should be (c)(3)(i) and (c)(3)(ii)(C). ((c)(4) is about the scope of the investigation.)

## Should fix / make configurable
3. **Non-business-day receipt convention.** Current: a notice received on a non-business day makes the next business day "day 0". A more conservative reading treats the next business day as day 1 (deadline one business day earlier). Make it a calendar/config option `nonBusinessDayReceipt: 'next-is-day-0' | 'next-is-day-1'`, default **'next-is-day-1'** (conservative for a testing tool), show the chosen convention in workpapers and agent replies.
4. **Written-confirmation exception (1005.11(c)(2)(i)(A)).** If the notice was oral and the institution requires written confirmation but doesn't receive it within 10 business days, provisional credit is not required (the extended investigation period still applies). Use `noticeChannel` + new fields `writtenConfirmationRequested`, `writtenConfirmationReceivedDate`; RE2 must not fail for missing provisional credit in that case. If time is short: document as a known limitation and exclude such cases as `needs-data`.
5. **CFPB clock start:** make sure `receivedDate` means the date the complaint was **sent to the company** through the Company Portal. Switch the citation URL to https://www.consumerfinance.gov/compliance/consumer-complaint-program/company-process/

## Known limitations (document in README / workpapers; don't build now)
- Provisional credit amount (full amount incl. interest where applicable) not checked.
- 1005.11(d)(2) notice before debiting a provisional credit (date/amount; honoring items for 5 business days) not tested.
- Reg Z, Reg DD and BSA rule packs are roadmap.

Not legal advice: validate rule packs with your compliance team.
