# NEEDS-AGENTS

_Chris adds findings from manual testing here. Coordinator processes these first on each run._

## Dec 15, 00:40 PT — K7 result (built-in agent assignable): PASS with one bug
- Studio → Agents → RegTrail Assistant → Surfaces → **Work items** toggle is ON (Rovo Chat, Editor, Automation also activated). This is a Studio setting, not in the manifest → **add this step to the judge guide**.
- Created RT-2 "Test RE2 provisional credit for Kestrel since Dec 1", assigned to **RegTrail Assistant** → agent session asked to confirm action "Run compliance test" (Work item key: RT-2, Request: the summary) → Confirm → action ran: forge logs `gateway response {"ok":true,"runId":"R-6457","receivedPath":"/api/run","comment":{"status":201},"apiBaseUrlSeen":true}`; public comment posted by app user "RegTrail".
- **BUG to fix in WP6:** after the action succeeded, the agent session ended as **"RegTrail Assistant is paused — I couldn't finish working because of a technical problem on my end."** No error in forge logs. Likely cause: spike action returned a plain string; make actions return a small structured object (e.g., `{ runId, status, message }`), keep payloads small, and give the agent prompt explicit instructions for the work-item (assignment) mode: call run-test once with the work item key + summary, then reply with the run ID and stop. Re-test on a fresh work item.
- Also: Rovo shows a built-in Confirm/Cancel step for TRIGGER actions → keep (human-in-the-loop), mention it in the demo.

## Dec 15, 22:15 PT — Step 4/5 UI checks on v3.0.0 (one-atlas-kcud): all core flows PASS; 21 findings
Setup done: forge deploy 3.0.0 (needs `--approve MAJOR_VERSION_RULE` too), installed on Jira + Confluence, Confluence space RT, Studio Work items ON, Load demo scenario OK (RT-9..RT-14, 3 Confluence pages).

### Results
- **M1 PASS** (RT-9 assign → Test Runner): session result 37/534 failed (93.1% vs 98%); public comment + @mention + In Review (comment appears after page refresh — normal Jira behavior for API comments, no action).
- **M2/U1 PASS** (RT-1 `@RegTrail Test Runner test RE2`): input-required shows in Agent sessions; reply in the session box returns to the same task (moves to Rovo chat "active in Chat"); asked partner, then period; result correct, comment posted.
- **M5 PASS with domain issue** (RT-12 assign → asks lookback period → "Since 2022-09-01"): 24,887 rows, 249 affected, $66,048.69, affected refs hash.
- **K7 PASS** (RT-15 assign → RegTrail Assistant → Confirm → "has finished", run ID, no "paused"); comment posted.
- **Hub PASS**, U3 charts render natively. **Issue panel PASS** (Context Pack: repeat vs RT-13, trend alert, MRA commitment due, procedure link). **Decisions PASS** (rationale required; log + ledger hash + comment).
- **Step 5 PASS**: Admin token → laptop runner "Kestrel laptop" bank-executed online; Hub Run now R-1E8YMV09 claimed in ~2 s, 497 pass/37 fail/6 n/a, attestation bank-executed. Revoked afterwards; demo runner restored.
- U2 (skill in Studio) not yet checked.

### P1 — fix before feature freeze
10. **Duplicate scheduled runs.** Every radar sweep and monitor run fires twice in the same second (Hub Recent runs: 03:54×2, 03:09×2…; laptop runner log 05:54:06–07: 2 radar + 2 monitor jobs). Likely one scheduledTrigger per installation (Jira + Confluence). De-duplicate in the gateway with an idempotency key per cloudId + kind + time slot (or only schedule from the Jira installation).
9. **Post-run actions differ by path.** Assign → Test Runner single-turn (RT-9): comment + @mention + In Review. After input-required (RT-1 mention, RT-12 lookback): comment only, stays To Do. Assign → Assistant (RT-15): comment, no @mention, stays To Do. Apply the same post-run step (comment, mention, transition) for every path, or document which flows transition and why.
8. **Lookback labelled PASS.** RT-12 headline says "PASS (99% vs 98%)" while 249 consumers were affected. For kind=lookback do not show PASS/FAIL vs KRI threshold; lead with "Lookback (remediation scope): 249 affected cases · $66,048.69 · 2022-09-01 to 2026-12-15"; pass rate as context only. Sort exceptions by date (or amount); add a by-year count (supports the repeat-finding story vs MRA-3). Same in the issue panel "Latest run" block.
20. **Trend rebuilt from the latest monitor population only.** With the laptop runner (Nov-only file) the Kestrel lines collapsed to a single Nov point. Store monthly results per partner/rule and build the trend across runs, so a runner with a narrower data window cannot erase history.
11. **Current partial month shows 100%.** December = 100.0% for all partners (cases not yet due), so the chart jumps back to 100 and hides the November breach. Exclude the incomplete month or label it "Dec (MTD, partial)" and count only cases already due. (Pinecone RE6 already shows no Dec point — make all series consistent.)
19. **Decision buttons read as states.** "approved" / "accepted" look like the item is already approved. Use action labels ("Approve lookback scope", "Accept risk", "Escalate to Committee/CCO", "Set severity: High") and show current state above them, e.g. "Current: severity High (Jiaxing Xue, 04:27 UTC) · lookback scope Approved (04:38 UTC)".

### P2 — polish (video quality)
4. Result/decision comments are authored as the user (Jiaxing Xue) and @mention the same user. Prefer the app identity (system token worked in K10) if feasible; otherwise mention the reporter/assignee rather than the actor.
6. Two sequential questions (partner, then period) feel slow. Ask for all missing parameters in one question, or default period to "Last month" and say so.
7. Result hash differs for identical data/results (RT-9 62e56f45… vs RT-1 d550d24f…, both Kestrel RE2 Nov, 37/534). If the hash covers the as-of timestamp, consider a content hash over inputs + results (timestamp kept separately) so identical runs reproduce the same hash; document what the hash covers.
12. Risk tier was "elevated" for every row at first; after a later monitor run it varied (Kestrel high, Larkspur elevated, Pinecone high). Show one tier per partner (not per rule row) and explain the basis; add an explicit "Pinecone trend alert" callout (currently only ⚠ in MoM).
13. Deadline Radar: cases due 2026-12-16 with as-of 2026-12-16 show "1 business day left" — should be "due today" (0). Check off-by-one.
14. Hub Recent runs is dominated by radar sweeps; add a Kind filter or a separate small radar list so test/lookback runs stay visible.
15. Duplicate headings: "RegTrail Hub" and "RegTrail Admin" appear twice (Jira page title + in-app heading). Drop the in-app heading, keep the "Synthetic demo data" badge.
16. Issue panel "Latest run for this item" is a flattened markdown blob (" - KST…" inline). Render formatted or drop (the table below shows the same).
17. Issue panel exceptions table sorted by case ref; sort by date for lookbacks.
18. Decision log table has no "Who" column (comment shows author). Add it; consider linking ledger hash to a chain-verify view.
21. Low-volume months create dramatic dips (Pinecone RE6 ≈67% in 2026-06). Show n (case count) in table/tooltip; grey out months with n < 10.
5. Agent session panel: provenance line ("Run R-… · rule pack …") is glued to the last exception bullet; add a paragraph break (comment rendering is fine).

### Docs (NEEDS-CHRIS / judge guide)
1. Admin page path is **Jira settings ⚙ → Marketplace apps → RegTrail Admin** (not "Jira → Apps").
2. Issue panel is opened via the **Apps (hexagon) button** under the work item title → RegTrail.
3. Step 2: deploy needs `--approve SYSTEM_USER_CHANGE_RULE --approve MAJOR_VERSION_RULE`; Confluence install command printed by the CLI is `forge install -p Confluence -s one-atlas-kcud.atlassian.net -e development`.
- Note in runner guide: answer agent questions with the paper-plane in the session box ("Refine in Chat" opens Rovo instead); comments need a page refresh.
- Runner guide: `npm run build` before `register` (dist was older than src after PR #9). Read the token with `Read-Host` into `REGTRAIL_REGISTRATION_TOKEN` to keep it out of shell history. While a laptop runner is registered for a partner, all that partner's jobs (incl. monitor/radar) go to it — revoke afterwards.

## Dec 15, 22:50 PT — U2 (rovo:skill) and two notes
- **U2 partial.** Studio → Skills → Connected apps → RegTrail lists **"Reg E Testing (Development)"** (`/regtrail-reg-e-testing-dev`) with description, all 6 tools and the full instructions. But Rovo chat's `/` menu does not list it (typing `/reg` finds nothing; typing the name as text → "isn't an available command in this session"). Please check current Atlassian docs: are Forge `rovo:skill` skills invocable from Rovo chat, only usable by agents (e.g. attached to an agent in Studio / referenced by our `rovo:agent`), or hidden for development environments? Update the judge guide accordingly (show the skill in Studio; demo the flow via RegTrail Assistant).
- **Finding 7 → docs only.** The skill already says re-running the same scope *at the same as-of* reproduces the same hash; our runs differed in as-of. No code change; state in the judge guide what the result hash covers.
- **22 (P2).** SKILL.md has hard-wrapped lines that Studio renders as line breaks mid-sentence ("notices of error on / electronic fund transfers", "Do not paste / regulation text", "Re-running the / same scope…", "first 12 / hex characters"). Unwrap paragraphs in `app/skills/reg-e-testing/SKILL.md`.
