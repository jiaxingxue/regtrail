1. Install RegTrail on **both Jira and Confluence** on the same Atlassian site with this installation link: `<SHARING LINK>`.

# RegTrail judge guide (about 10 minutes)

**Test where the data lives. Decide with full context.** This guide takes you from a fresh Atlassian site to both RegTrail agents, the Hub and the Context Pack. Each step lists what to do and what you should see.

> Not legal advice: validate rule packs with your compliance team. All demo data is synthetic and fictional (Ridgeline Community Bank and its fintech partners Kestrel Card, Pinecone Wallet and Larkspur Pay). Numbers below come from the synthetic dataset.

**You need:** an Atlassian Cloud site with Jira and Confluence, site-admin rights, and Rovo enabled. Allow about 10 minutes. The demo runner is built in, so you don't install anything on your computer.

## Step 1: Install (1 min)

1. Open the installation link `<SHARING LINK>`, pick your site and install on **Jira**.
2. Open the same link again and install on **Confluence** on the same site. Confluence is used for procedure pages in the Context Pack; without it RegTrail falls back to regulation citation links.
3. Approve the requested permissions.

**Expected:** "RegTrail Hub" appears under **Apps** in Jira, and "RegTrail Admin" under **Jira settings → Apps**.

## Step 2: Create the spaces (1 min)

1. In Jira, create a **team-managed** software space named `RegTrail` with the key **RT**. The defaults (To Do / In Progress / In Review / Done) are what RegTrail expects.
2. In Confluence, create a space with the key **RT** (any name, for example `RegTrail`).

**Expected:** both spaces exist with the key `RT`. RegTrail writes only to these spaces.

## Step 3: Load the demo scenario (1 min)

1. Go to **Jira settings → Apps → RegTrail Admin**.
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

Jira assigns its own keys (RT-1, RT-2, …). This guide uses the demo names ISS-7 and MRA-3; the Admin table shows which RT key each one got.

## Step 4: Assign a Test Request to the RegTrail Test Runner (1 min)

1. Open the Test Request **"Test RE2 provisional credit – Kestrel – Nov 2026"**.
2. In **Assignee**, pick **RegTrail Test Runner**.

**Expected (within about 30 seconds):**
- Assignee shows "RegTrail Test Runner with *you*".
- The **Agent sessions** panel shows the session working, then complete. This reply is marked "Only visible to you", so RegTrail also posts the result publicly.
- A public comment from **RegTrail** that @mentions you: rows tested, RE2 pass rate (about **93%** for Kestrel in November, below the 98% threshold, so **FAIL**), the citation 12 CFR 1005.11(c) linked to eCFR, up to 5 tokenized exception refs (`KST-…`), run ID, rule-pack version `regE-1005.11@v1`, result hash, runner and attestation label `demo`, and the "Not legal advice" footer.
- The work item moves to **In Review**.
- No names, card numbers or account numbers anywhere.

## Step 5: @mention without a partner: the agent asks (1 min)

1. On any Test Request, add the comment `@RegTrail Test Runner test RE2 since Dec 1` (no partner).
2. Open the **Agent sessions** panel.

**Expected:** the agent pauses (input required) and asks "Which partner? Kestrel / Pinecone / Larkspur / All", with those options. No run is created yet.

3. Reply **Kestrel** in the agent session.

**Expected:** the agent continues and posts the result for RE2 · Kestrel Card · since Dec 1, in the session and as a public comment.

If your reply box doesn't appear in the session, comment `@RegTrail Test Runner test RE2 for Kestrel since Dec 1` instead; the result is the same.

## Step 6: Assign ISS-7: the lookback asks for a period (1 min)

1. Open **ISS-7** "Late provisional credit – Kestrel" and assign it to **RegTrail Test Runner**.

**Expected:** the agent asks "Which lookback period? Last 12 months / Since 2023-01-01 / Since 2022-09-01 (4-year lookback)".

2. Reply **Since 2022-09-01 (4-year lookback)**.

**Expected:** a lookback result for RE2 at Kestrel: affected cases by year with totals and tokenized refs. The synthetic data plants 41 late provisional credits ($18,240) around the Sep–Nov 2026 holidays, including Thanksgiving, and the same failure around the 2025 holidays that led to MRA-3; both show up in the yearly breakdown (exact totals can be higher because the history also contains ordinary late cases).

## Step 7: Context Pack and a decision on ISS-7 (1.5 min)

1. On ISS-7, open the **RegTrail** issue panel.

**Expected:**
- **Context Pack:** rule RE2 with its eCFR link; the procedure link to the Confluence page "Reg E Dispute Procedure" with its last-updated date; owners; Kestrel Card with its risk tier and KRIs; a **Repeat finding** lozenge pointing to the open **MRA-3** (same rule, same root cause `HOLIDAY-CALC`); prior runs; the decision log; a "Recommended: …" box.
- **Latest run for this item:** the lookback from step 6 (summary, rules table, tokenized refs, result hash).

2. Click **Set severity**, choose **high**, type a rationale (for example `Repeat of MRA-3`) and click **Record**.

**Expected:** a green "Decision recorded … (ledger …)" message; the decision log updates; a "Decision recorded" comment appears on ISS-7. The record button stays disabled until you type a rationale, and "Accept risk" also requires an expiry date.

## Step 8: RegTrail Hub (1 min)

Go to **Apps → RegTrail Hub**.

**Expected:**
- A **Synthetic demo data** lozenge next to the title.
- **Partner KRIs:** Kestrel RE2 (provisional credit timeliness) in November about **93.1% vs. the 98% threshold → Breach**, with its risk tier; Pinecone with a **trend alert** (RE2 drops from about 99% in October to about 90% in November).
- **Trend (monthly pass rate):** chart plus the same data as a table.
- **Deadline Radar:** counts by partner and rule of open cases due within 2 business days with the required action missing, and their tokenized refs with due dates. This is the "prevention" view: these cases are not late yet.
- **Recent runs** (status, run ID, short result hash, attestation) and "Data as of … · monitor run R-…".

Optional: type `test RE3 for Pinecone since Dec 1` in **Run now** and click **Run**. **Expected:** "Run R-… queued"; after **Refresh** it appears in Recent runs.

## Step 9: Rovo Chat with the RegTrail Assistant (1 min)

1. Open **Rovo Chat** and pick **RegTrail Assistant** in the agent switcher ("Rovo ⌄"). The default Rovo agent doesn't see app actions.
2. Try:
   - `Which partners breached a KRI this month?` → one line per partner with the risk tier, breached rules, values vs. thresholds and the as-of time.
   - `What is due on the Deadline Radar?` → counts by partner and rule, tokenized refs and due dates.
   - `Explain RE3` → title, summary, citation 12 CFR 1005.11(c)(2)(ii) with its eCFR link, rule-pack version.
   - `Show the context pack for <ISS-7 key>` → rule, procedure, risk tier, repeat finding (MRA-3), recommended next step.
   - `Test RE2 for Kestrel since Dec 1` → Rovo shows a **Confirm** step (human in the loop) → Confirm → run ID and queued status. Then `What's the result of <run ID>?` → pass rates with citations, tokenized refs, result hash, "Not legal advice".

**Expected:** every number matches the Hub; the Assistant says so when the gateway has no data instead of inventing an answer.

## Step 10: Assign a work item to the RegTrail Assistant (1 min)

1. In Rovo **Studio → Agents → RegTrail Assistant → Surfaces**, turn **Work items** ON. This is a site setting, not part of the app.
2. In space RT, create a Task with the summary `Test RE2 provisional credit for Kestrel since Dec 1`.
3. Assign it to **RegTrail Assistant**.

**Expected:** the agent session asks you to **Confirm** the action "Run compliance test" (work item key + the summary as the request). After **Confirm**, the session replies with the run ID, and within about a minute a public **RegTrail** comment with the result appears on the work item.

Both agents are now assignable: the remote **RegTrail Test Runner** (A2A) and the built-in **RegTrail Assistant** (Rovo actions).

## Troubleshooting

| Symptom | Cause and fix |
|---|---|
| Yellow banner "RegTrail gateway unavailable" in the Hub or panel | The hosted gateway is restarting or unreachable. The page keeps showing the last known results with their timestamp. Wait a minute and click **Refresh**. The Assistant answers "RegTrail gateway unavailable (…)" instead of guessing. |
| Yellow banner "No runner online", or a reply like "Kestrel laptop offline since …" | No runner covers that partner. In Admin → Runners, check that the embedded demo runner is `online` (Demo runner on), or revoke a stale partner runner so routing falls back to the demo runner. |
| RegTrail Test Runner isn't offered in Assignee | Use a Jira software or business work item. Agents can't be assigned Jira Service Management requests. Make sure the app is installed on this site's Jira. |
| RegTrail Assistant isn't offered in Assignee | Turn on **Studio → Agents → RegTrail Assistant → Surfaces → Work items** (step 10). |
| Agent session reply is visible but no public comment | The session reply is private ("Only visible to you"); the comment follows within about a minute. If the gateway restarted mid-run, the result is still in the Hub and the issue panel. |
| Procedure shows "Regulation citation" instead of a Confluence page | The app isn't installed on Confluence, or there is no Confluence space with key RT. Fix it and click **Load demo scenario** again. |
| Rovo Chat doesn't call RegTrail actions | Pick **RegTrail Assistant** in the agent switcher; the default Rovo agent doesn't see app actions. |

Not legal advice: validate rule packs with your compliance team.
