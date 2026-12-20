# RegTrail Forge app: manual test plan (WP6)

For Chris, on `https://one-atlas-kcud.atlassian.net`, after the WP5 gateway and this app version are deployed.
Each step lists what to do and what you should see. If a step fails, add a note to `docs/build-log/NEEDS-AGENTS.md` with the step
number, what you saw and the `forge logs` lines.

## 0. Deploy (PowerShell, one command per line)

```powershell
cd regtrail
git pull
npm ci
npm run build
cd app
forge lint
forge deploy --approve SYSTEM_USER_CHANGE_RULE --approve MAJOR_VERSION_RULE
forge install --upgrade -p Jira -s one-atlas-kcud.atlassian.net -e development
forge install -p Confluence -s one-atlas-kcud.atlassian.net -e development
```

- `npm run build` builds `contracts/dist`, which the app's TypeScript imports types from.
- `forge lint` should report no errors. Paste any warnings into `docs/build-log/NEEDS-AGENTS.md`.
- The Confluence install is only needed once.
- In Rovo Studio, open Agents, then RegTrail Assistant, then Surfaces, and check that **Work items** is ON. This is a Studio setting, not a manifest setting.

Keep logs open in a second PowerShell window:

```powershell
cd regtrail\app
forge logs --tail
```

## 1. K7 re-check: built-in Assistant assigned to a fresh work item (the paused-session bug)

1. In space RT, create a new Task with the summary `Test RE2 provisional credit for Kestrel since Dec 1`. Don't reuse RT-2.
2. Assign it to **RegTrail Assistant**.
   - **Expected:** the agent session asks you to confirm **Run compliance test**, showing the work item key (the new key) and the summary as the request.
3. Click **Confirm**.
   - **Expected (forge logs):** `action dispatch key=run-test moduleKey=… inputs=request,issueKey` and then `gateway POST /api/run -> 202`.
   - **Write down the `moduleKey=` value.** If it shows the action key (`run-test`), the shared `action-fn` dispatch is reliable. If it shows anything else, tell the coordinator.
4. **Expected (agent session):** one or two lines, for example `Run R-… queued: RE2 · Kestrel Card · 2026-12-01 to …. The result will be posted as a comment on RT-…`. The session ends normally.
   - **FAIL** if the session says "RegTrail Assistant is paused — I couldn't finish working because of a technical problem on my end".
   - **FAIL** if the agent calls get-run or any other action.
5. Within about a minute, a public comment from "RegTrail" appears on the work item. It shows the run ID, rule IDs, the eCFR citation link, the rule-pack version, the result hash, the attestation label and the "Not legal advice" footer.
6. Repeat with an ambiguous summary, for example `Test RE2 since Dec 1` (no partner).
   - **Expected:** the agent asks "Which partner? …" and lists the options exactly as given.
   - **Expected:** no run is created until you answer.

## 2. Rovo Chat with RegTrail Assistant

Open Rovo Chat and pick **RegTrail Assistant** in the agent switcher.

1. Ask `Test RE2 for Kestrel since Dec 1`, then Confirm.
   - **Expected:** a reply with the run ID and the queued status.
2. Ask `What's the result of <run ID>?`
   - **Expected:** status `completed`, per-rule pass rates with citations, up to 5 tokenized exception refs (KST-…), the result hash, the rule-pack version and the "Not legal advice" footer.
   - **Expected:** no names or account numbers anywhere.
3. Ask `Which partners breached a KRI this month?`
   - **Expected:** one line per partner, giving the risk tier and each breached rule with its value, threshold and month-over-month change exactly as the Hub shows them, plus the as-of time and each partner's escalation answer.
4. Ask `What is due on the Deadline Radar?`
   - **Expected:** a count by partner and rule, and tokenized refs with their due dates.
5. Ask `Explain RE3`.
   - **Expected:** the title, summary, citation `12 CFR 1005.11(c)(2)(ii)` with its eCFR link, and the rule-pack version.
6. Ask `Show the context pack for ISS-7`.
   - **Expected:** the rule, procedure page, risk tier, repeat finding (MRA-3) and the recommended next step.
7. Ask `Record severity high on ISS-7` without giving a rationale.
   - **Expected:** the agent asks for a rationale and does not record anything yet.
   - After you give a rationale and Confirm, **expected:** "Decision recorded …" with the ledger hash, plus a comment on ISS-7.
8. Gateway down (optional): run `fly machine list -a regtrail-gw-chris`, then `fly machine stop <id> -a regtrail-gw-chris`, then ask about partner KRIs.
   - **Expected:** "RegTrail gateway unavailable (…)" in one sentence. No crash and no invented numbers.
   - Restart the gateway with `fly machine start <id> -a regtrail-gw-chris`.

## 3. RegTrail Hub (Apps, then RegTrail Hub)

1. **Expected:** the page shows a spinner first. Then you see:
   - a risk-tier table with one tier per partner and its basis, a "Trend alert" callout for each trend-alerted KRI, then the Partner KRIs table (Breach/OK lozenges, no per-row tier);
   - a "Trend (monthly pass rate)" chart and the same data in a table below it (the table must always appear), complete months only (no current month), each cell with its case count `(n=…)`; months with n < 10 are marked "low volume, not charted";
   - the Deadline Radar counts and items (tokenized refs only), as of the bank-local date, with "due today" for 0 days left;
   - Recent runs (tests, lookbacks, monitor runs) and a separate "Latest radar sweeps" list;
   - "Data as of … · monitor run R-…".
2. **Expected:** a **Synthetic demo data** lozenge at the top while the embedded demo runner is active, and no second "RegTrail Hub" heading inside the page.
3. Type `test RE2 for Kestrel since Dec 1` in Run now and click Run.
   - **Expected:** a green "Run R-… queued" message.
   - After you click **Refresh**, the run appears in Recent runs.
4. Type `test RE2 since Dec 1` (no partner) in Run now. (`test RE2` with neither partner nor period asks for both in one question.)
   - **Expected:** a blue box with the question and one button per option.
   - Click **Kestrel**. **Expected:** the run is queued.
5. Stop the gateway and click **Refresh**.
   - **Expected:** a yellow "RegTrail gateway unavailable" banner. The page doesn't crash.
6. If you can stop the demo runner (Admin, then Demo runner off) and leave no other runner online:
   - **Expected:** a yellow "No runner online" banner.
7. If the LineChart doesn't render (U3 in NEEDS-CHRIS), note it.
   - **Expected:** the trend table still appears.

## 4. Issue panel on ISS-7

Open ISS-7 ("Late provisional credit – Kestrel"), click the **Apps** (hexagon) button under the title and choose **RegTrail**.

1. **Expected:**
   - Context Pack: the rule RE2 with an eCFR link, and the procedure link (Confluence "Reg E Dispute Procedure" with its last-updated date, or "Regulation citation" if Confluence isn't set up);
   - owners;
   - Kestrel Card with its risk-tier lozenge and KRIs;
   - a Repeat finding lozenge (MRA-3) and the open MRA-3 link;
   - prior runs, the decision log and a "Recommended: …" box; the freshness line reads "Last monitor run …".
2. **Expected (Latest run for this item):** one headline line (no flattened bullet text), a rules table, exceptions sorted by due date (Due, Case ref, Rule, Amount, Reason) and the result hash. For a lookback: "Lookback (remediation scope): N affected cases · $… · from to", a by-year table and "Pass rates below are context only". Or the text "No runs for this work item yet".
3. **Expected:** above the buttons, **Current** shows the latest decision per type (for example "severity High · <user> · <time>"), or "Current: no decisions recorded yet". Buttons read as actions: Set severity: Low/Medium/High/Critical, Escalate to Committee, Escalate to CCO, Accept risk, Approve lookback scope.
4. Click **Set severity: High**. Leave the rationale empty.
   - **Expected:** the Record button is disabled and a "rationale is required" message shows.
   - Type a rationale and click Record decision. **Expected:** a green "Recorded: Set severity: High (ledger …)" message, Current and the decision log (with a Who column) refresh, and a comment appears on ISS-7.
5. Click **Accept risk** and type a rationale without an expiry date.
   - **Expected:** the button stays disabled with an expiry message.
   - Pick a date in the future and click Record decision. **Expected:** the decision is recorded with that expiry date.
6. Click **Escalate to Committee**, then **Approve lookback scope**.
   - **Expected:** both are recorded the same way, and Current lists them.

## 5. Admin page (Jira settings ⚙, then Marketplace apps, then RegTrail Admin)

1. **Expected:** no second "RegTrail Admin" heading inside the page; a yellow "Not legal advice: validate rule packs with your compliance team." notice is visible at the top.
2. Click **Load demo scenario**.
   - **Expected:** a green message and a table listing the created or existing items (Test Requests, ISS-7, MRA-3, procedure reference, 3 Confluence pages), plus the monitor run and radar sweep IDs.
   - Click it a second time. **Expected:** everything shows as `existing`.
3. Under Runners:
   - **Expected:** the embedded demo runner shows as `online` with attestation `demo`, and it has no Revoke button.
   - Create a runner `Kestrel laptop` for Kestrel, `partner-attested`. **Expected:** the register command shows once.
   - Run that command on the laptop and click **Refresh**. **Expected:** the runner shows as online.
   - Click **Revoke**. **Expected:** the runner status becomes revoked.
4. Change the RE2 threshold to `97.5` and click **Save settings**.
   - **Expected:** "Settings saved."
   - Reload the page. **Expected:** the field shows `97.5`.
   - Enter `150`. **Expected:** a validation error.
5. **Expected (calendar table):** the holidays in the next 12 months, for example 2026-12-25 Christmas Day.

Not legal advice: validate rule packs with your compliance team.
