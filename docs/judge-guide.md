# RegTrail judge guide (about 10 minutes)

**Test where the data lives. Decide with full context.** This guide takes you from a fresh Atlassian site to both RegTrail agents, the Hub and the Context Pack. Each step lists what to do and what you should see.

> Not legal advice: validate rule packs with your compliance team. All demo data is synthetic and fictional (Ridgeline Community Bank and its fintech partners Kestrel Card, Pinecone Wallet and Larkspur Pay). Numbers below come from the synthetic dataset.

## Requirements

- An Atlassian Cloud site with Jira and Confluence, and site-admin rights.
- **A site with Rovo agents active**, which you can tell by an **Ask Rovo** button in Jira.
  - On a new free site, Rovo agents come with the **Teamwork Collection**. A free trial is offered in **admin.atlassian.com → Apps → Add app**.
  - Without Rovo, the agents can't be assigned or chatted with, so steps 4–6 and 9–11 won't work. The Hub, Admin, the demo loader and the Context Pack still work (steps 1–3, 7 and 8).
- About 10 minutes. The demo runner is built in, so you don't install anything on your computer.

**Navigation tips**
- **RegTrail Admin** is under Jira's own **⚙ settings** (not the gear on Atlassian Home) **→ Apps** (or **Marketplace apps**) **→ RegTrail Admin**.
- **The issue panel** opens from the **Apps** (hexagon) button under the work item's title.
- **Rovo lists each RegTrail agent twice**, "(Jira)" and "(Confluence)", because the app is installed on both. Pick the **(Jira)** one.

## Step 1: Install (1 min)

1. Open the **[RegTrail installation link](https://developer.atlassian.com/console/install/574479d2-293a-4abd-9cfd-382118888bec?signature=AYABeM8LsCxHmsXw%2Fpd9eEXpsBIAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBYVa1ryogM6dM2yq8BFnzfwAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDKh3LHdd%2F02rDfd9vQIBEIA7pP0bw%2BGWk3Ut1yN0hBeBo7iwendyA9HyVovajKd63jT3jwTjRzAas9cVLAU5tpVfMtXyaCvMk%2FyaZBkAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgG7ztgJHaw1ZCzzLZzE1jT6AAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQM5S%2FnECwv0Plc8v5LAgEQgDtLR%2Fa5nyFn9AqTgho1PqTcQtHHnpV7c8EaTx5uWpsaKPLZEYKRnZrbtk2r64HE%2BaCdvuOise%2FozQ92LAAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAZUNZCgb65UuJspc87NEh4EAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAzsHFeElcMVtthPqv4CARCAO4BSXVR7FWwPul2Z5smwMPBKgRR6cvULTj6Qi51Fkabi%2BrQb3AZYoeu9ydaYK9E864%2BZa32oKAplWv9rAgAAAAAMAAAQAAAAAAAAAAAAAAAAAIELn6Ad7KMhQNrEa9xcIbv%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADIn2uGWYSqzJEMTM%2BS3OgSGex2YuTzYzDdUtK5Hd3qI7c9JMTM2Tv87qs8EH%2BkjD0zlAfz%2FP%2FEUpy0xG5008oTxpN0%3D&product=confluence&product=jira)**, pick your site and approve the requested permissions. **One link installs both Jira and Confluence** in a single step, so you don't need to open it twice. Confluence holds the procedure pages for the Context Pack. Without it, RegTrail falls back to regulation citation links.
2. To assign work items to the RegTrail Assistant (step 10), open Rovo **Studio → Agents → RegTrail Assistant (Jira) → ⋯ → Edit agent → Surfaces** and turn **Work items** ON. This is a site setting, not part of the app.

**Expected:** "RegTrail Hub" appears under **Apps** in Jira, and "RegTrail Admin" under Jira's **⚙ → Apps** (or **Marketplace apps**).

## Step 2: Create the spaces (1 min)

1. In Jira, you need a **team-managed** software space named `RegTrail` with the key **RT**. Its default columns (To Do / In Progress / In Review / Done) are what RegTrail expects.
   - On a new site, the welcome flow creates **"My Kanban Space"** (key **KAN**) for you. Rename it in **⋯ → Space settings** to the name `RegTrail` and key **RT**.
   - Or create a new team-managed space with the key **RT**.
2. In Confluence, create a space with the key **RT** (any name, for example `RegTrail`). In the **Create space** dialog, the key is under **Customize space key**.

**Expected:** both spaces exist with the key `RT`. RegTrail writes only to these spaces.

## Step 3: Load the demo scenario (1 min)

1. Go to Jira's **⚙ → Apps** (or **Marketplace apps**) **→ RegTrail Admin**.
2. Check the yellow notice at the top: "Not legal advice: validate rule packs with your compliance team."
3. Click **Load demo scenario**.

**Expected:**
- A green message and a table listing what was created in space RT, with each Jira key:
  - 3 Test Requests (label `regtrail-test-request`), for example "Test RE2 provisional credit – Kestrel – Nov 2026";
  - **ISS-7** "Late provisional credit – Kestrel" (label `regtrail-issue`), linked to **MRA-3** "Prior-year MRA: Reg E provisional credit timing (Kestrel)" (label `regtrail-mra`);
  - a procedure reference item;
  - 3 Confluence pages in space RT: "Reg E Dispute Procedure", "Complaint Handling Procedure", "Partner Oversight Policy";
  - a monitor run ID and a radar sweep ID (both `R-…`).
- Under **Runners**, the embedded demo runner is `online` with attestation `demo`.
- Clicking the button again lists everything as `existing` (it is idempotent).

Jira assigns its own keys (RT-1, RT-2, …), in creation order. This guide uses the demo names ISS-7 and MRA-3. On a fresh site, **ISS-7 = RT-4** and **MRA-3 = RT-5**, and the Admin table shows the mapping for your site.

## Step 4: Assign a Test Request to the RegTrail Test Runner (1 min)

1. Open the Test Request **"Test RE2 provisional credit – Kestrel – Nov 2026"**.
2. In **Assignee**, pick **RegTrail Test Runner**.

**Expected (within about 30 seconds):**
- Assignee shows "RegTrail Test Runner with *you*".
- The **Agent sessions** panel shows the session working, then complete. This reply is marked "Only visible to you", so RegTrail also posts the result publicly.
- A public comment that @mentions the work item's reporter (you, if you created it): rows tested, RE2 pass rate (about **93%** for Kestrel in November, below the 98% threshold, so **FAIL**), the citation 12 CFR 1005.11(c) linked to eCFR, up to 5 tokenized exception refs (`KST-…`), run ID, rule-pack version `regE-1005.11@v1.1`, result hash, runner and attestation label `demo`, and the "Not legal advice" footer.
- The work item moves to **In Review**.
- No names, card numbers or account numbers anywhere.

**About the result hash:** it covers the whole computation except the run ID, including the as-of watermark (a timestamp). Re-running the same scope at the same as-of over the same data reproduces it; two runs at different times get different hashes even when the counts match, because open cases can change outcome as days pass.

Comments added through the Jira API appear after a page refresh.

## Step 5: @mention without a partner: the agent asks (1 min)

1. On any Test Request, add the comment `@RegTrail Test Runner test RE2 since Dec 1` (no partner).
2. Open the **Agent sessions** panel.

**Expected:** the agent pauses (input required) and asks "Which partner? Kestrel / Pinecone / Larkspur / All", with those options. No run is created yet.

3. Reply **Kestrel** in the agent session, using the **paper-plane** button in its reply box ("Refine in Chat" opens Rovo Chat instead).

**Expected:** the agent continues and posts the result for RE2 · Kestrel Card · since Dec 1, in the session and as a public comment with the same @mention, and the work item moves to **In Review**, exactly as in step 4.

If both the partner and the period are missing (for example `@RegTrail Test Runner test RE2`), the agent asks for both in one question: "Which partner and period? …". Reply with both, for example `Kestrel last month`.

If your reply box doesn't appear in the session, comment `@RegTrail Test Runner test RE2 for Kestrel since Dec 1` instead; the result is the same.

## Step 6: Assign ISS-7: the lookback asks for a period (1 min)

1. Open **ISS-7** "Late provisional credit – Kestrel" and assign it to **RegTrail Test Runner**.

**Expected:** the agent asks "Which lookback period? Last 12 months / Since 2023-01-01 / Since 2022-09-01 (4-year lookback)".

2. Reply **Since 2022-09-01 (4-year lookback)**.

**Expected:** a lookback result for RE2 at Kestrel that leads with the remediation scope, for example "RegTrail lookback (remediation scope): N affected cases · $… · 2022-09-01 to <today>", then affected cases by year and tokenized refs. A lookback has no PASS/FAIL against the KRI threshold; pass rates are shown as context only. The comment @mentions the reporter and ISS-7 moves to **In Review**. The synthetic data plants 41 late provisional credits ($18,240) around the Sep–Nov 2026 holidays, including Thanksgiving, and the same failure around the 2025 holidays that led to MRA-3; both show up in the yearly breakdown (exact totals can be higher because the history also contains ordinary late cases).

## Step 7: Context Pack and a decision on ISS-7 (1.5 min)

1. On ISS-7, click the **Apps** (hexagon) button under the work item title and choose **RegTrail** to open the issue panel.

**Expected:**
- **Context Pack:** rule RE2 with its eCFR link; the procedure link to the Confluence page "Reg E Dispute Procedure" with its last-updated date; owners; Kestrel Card with its risk tier (**high**: breached RE2 with open MRA-3) and KRIs; an **Escalation** box ("Yes, escalate (repeat finding of MRA-3; high risk tier; open MRA … on RE2; consumer impact on RE2) …" with the conditions listed); an alert "Becomes critical if <MRA-3 key> isn't remediated by 2027-01-31"; a **Repeat finding** lozenge pointing to the open **MRA-3** (same rule, same root cause `HOLIDAY-CALC`); prior runs; the decision log; a "Recommended: …" box.
- **Latest run for this item:** the lookback from step 6: "Lookback (remediation scope): …", affected cases by year, the rules table (pass rate as context), exceptions sorted by due date, result hash.

2. Under **Record a decision**, click **Set severity: High**, type a rationale (for example `Repeat of MRA-3`) and click **Record decision**.

**Expected:** a green "Recorded: Set severity: High (ledger …)" message; **Current** above the buttons shows "severity High · <you> · <time>"; the decision log (with a **Who** column) updates; a "Decision recorded" comment appears on ISS-7. The record button stays disabled until you type a rationale, and **Accept risk** also requires an expiry date. The other buttons are **Escalate to Committee**, **Escalate to CCO** and **Approve lookback scope**.

Optional: click **Approve lookback scope** (it links the decision to the latest run, the step 6 lookback). The Recommended box then says to re-run under the approved scope. Assign ISS-7 to the Test Runner again: the re-run uses exactly the approved period (its reply says "Under the approved lookback scope …"), and the Recommended box moves on to "Escalate to Committee; plan remediation for N affected cases ($…)".

## Step 8: RegTrail Hub (1 min)

Go to **Apps → RegTrail Hub**.

**Expected:**
- A **Synthetic demo data** lozenge at the top.
- **Partner KRIs:** one risk tier per partner with its basis: Kestrel Card **high** ("RE2 93.1% vs 98.0% threshold · breached RE2 has open MRA <MRA-3 key> (due 2027-01-31) · Becomes critical if <MRA-3 key> isn't remediated by 2027-01-31"), Pinecone Wallet and Larkspur Pay **elevated**; a **Trend alert** callout for Pinecone (RE2 drops from about 99% in October to about 90% in November); then the KRI table: Kestrel RE2 (provisional credit timeliness) in November about **93.1% vs. the 98% threshold → Breach**.
- **KRIs for the last closed month can still change while its cases mature.** A November dispute can still be investigated, corrected or miss a deadline in December, and the synthetic live feed plays those events out in real time. For example, from Dec 18 Kestrel RE5 shows about 97.9% (a correction made one business day late), so Kestrel lists two breached KRIs and stays **high**.
- **Trend (monthly pass rate):** complete months only (the current month is left out until it closes), chart plus the same data as a table with the case count (n) per month. Months with fewer than 10 cases are listed but not charted.
- **Deadline Radar:** counts by partner and rule of open cases due within 2 business days with the required action missing, and their tokenized refs with due dates ("due today" for 0). The as-of date is the bank's local date. This is the "prevention" view: these cases are not late yet.
- **Recent runs** (tests, lookbacks and monitor runs: status, run ID, short result hash, attestation), the latest radar sweeps in a separate small list, and "Data as of … · monitor run R-…".

Optional: type `test RE3 for Pinecone since Dec 1` in **Run now** and click **Run**. **Expected:** "Run R-… queued"; after **Refresh** it appears in Recent runs.

## Step 9: Rovo Chat with the RegTrail Assistant (1 min)

1. Open **Rovo Chat** and pick **RegTrail Assistant (Jira)** in the agent switcher ("Rovo ⌄"). Rovo lists the Assistant twice, once for the Jira install and once for the Confluence install; use the Jira one. The default Rovo agent doesn't see app actions.
2. Try:
   - `Which partners breached a KRI this month?` → one line per partner with the risk tier, breached rules, values vs. thresholds and the as-of time.
   - `How is Pinecone doing on Reg E, and should we escalate?` → RE2 89.8% vs 98.0%, "-9.2 pts month over month" (the Hub's figure), then **"Yes, escalate (consumer impact on RE2) and scope a lookback."** with the condition met and "Update <Pinecone breach item>" rather than opening a new issue. Consumer impact counts only when RE2 or RE5 is **breached** (below threshold); a trend alert alone, or a breach of another rule, does not escalate on that ground.
   - `What is due on the Deadline Radar?` → counts by partner and rule, tokenized refs and due dates.
   - `Explain RE3` → title, summary, citation 12 CFR 1005.11(c)(2)(ii) with its eCFR link, rule-pack version.
   - `Show the context pack for <ISS-7 key>` → rule, procedure, risk tier (high, with the critical watch line), repeat finding (MRA-3), escalation answer and conditions, recommended next step.
   - `Test RE2 for Kestrel since Dec 1` → Rovo shows a **Confirm** step (human in the loop) → Confirm → run ID and queued status. Then `What's the result of <run ID>?` → pass rates with citations, tokenized refs, result hash, "Not legal advice".

**Expected:** every number matches the Hub; the Assistant says so when the gateway has no data instead of inventing an answer.

## Step 10: Assign a work item to the RegTrail Assistant (1 min)

1. Check that **Work items** is ON in Rovo **Studio → Agents → RegTrail Assistant (Jira) → ⋯ → Edit agent → Surfaces** (step 1).
2. In space RT, create a Task with the summary `Test RE2 provisional credit for Kestrel since Dec 1`.
3. Assign it to **RegTrail Assistant**.

**Expected:** the agent session asks you to **Confirm** the action "Run compliance test" (work item key + the summary as the request). After **Confirm**, the session replies with the run ID, and within about a minute a public comment with the result appears on the work item. It @mentions the reporter and moves the work item to **In Review**, the same post-run step as the Test Runner.

Both agents are now assignable: the remote **RegTrail Test Runner** (A2A) and the built-in **RegTrail Assistant** (Rovo actions).

## Step 11: The Reg E testing skill (30 s)

Open Rovo **Studio → Skills → Connected apps → RegTrail**. **Expected:** **Reg E Testing** is listed with its description, its six tools (`run-test`, `get-run`, `explain-rule`, `get-context-pack`, `get-partner-kris`, `record-decision`) and the procedure text (scoping, reading results, RE6 sampling, when to escalate, decisions).

The RegTrail Assistant uses this skill automatically: it is attached to the agent, and the agent picks it up for Reg E testing requests. While `rovo:skill` is in Preview, a skill is not invoked from Rovo Chat's `/` menu or by name, so steps 9 and 10 (Assistant in Chat and on a work item) are how you see it at work.

## Troubleshooting

| Symptom | Cause and fix |
|---|---|
| Yellow banner "RegTrail gateway unavailable" in the Hub or panel | The hosted gateway is restarting or unreachable. The page keeps showing the last known results with their timestamp. Wait a minute and click **Refresh**. The Assistant answers "RegTrail gateway unavailable (…)" instead of guessing. |
| Yellow banner "No runner online", or a reply like "Kestrel laptop offline since …" | No runner covers that partner. In Admin → Runners, check that the embedded demo runner is `online` (Demo runner on), or revoke a stale partner runner so routing falls back to the demo runner. |
| RegTrail Test Runner isn't offered in Assignee | Use a Jira software or business work item. Agents can't be assigned Jira Service Management requests. Make sure the app is installed on this site's Jira. |
| RegTrail Assistant isn't offered in Assignee | Turn on **Studio → Agents → RegTrail Assistant (Jira) → ⋯ → Edit agent → Surfaces → Work items** (step 1). |
| No Ask Rovo button, and no agents in Assignee or Chat | Rovo agents aren't active on the site. On a free site, start the Teamwork Collection trial in admin.atlassian.com → Apps → Add app (see Requirements). |
| Agent session reply is visible but no public comment | The session reply is private ("Only visible to you"); the comment follows within about a minute. If the gateway restarted mid-run, the result is still in the Hub and the issue panel. |
| Procedure shows "Regulation citation" instead of a Confluence page | The app isn't installed on Confluence, or there is no Confluence space with key RT. Fix it and click **Load demo scenario** again. |
| Typed reply to the agent seems lost, or the agent asks again | Send replies with the ➤ (paper-plane) button in the session box, or press Enter. **Refine in Chat** opens Rovo Chat and starts over from the mention without sending your text. |
| A comment or the session card's final state is missing | Refresh the work item: comments added through the Jira API, and some card states, only appear after a page refresh. |
| Rovo Chat doesn't call RegTrail actions | Pick **RegTrail Assistant (Jira)** in the agent switcher (it is listed twice, for the Jira and Confluence installs); the default Rovo agent doesn't see app actions. |

Not legal advice: validate rule packs with your compliance team.
