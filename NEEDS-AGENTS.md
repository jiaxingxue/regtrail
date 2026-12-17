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

## Dec 16, 17:00 PT — Run 2 re-checks (Forge 3.1.0 + gateway Run 2): P1 fixes PASS; findings 23–30 + 2 optional
### Results
- **Hub PASS:** #15 single heading; #12 one tier per partner + basis + Trend alert callouts (Kestrel RE2 −6.6, Pinecone RE2 −9.2); #11 trend ends 2026-11 ("complete months only"); #21 n per month; #20 Kestrel keeps 12 months; #13 "as of 2026-12-16 (America/New_York)" + "due today"; #14 radar sweeps in a separate list.
- **#10 PASS:** radar now fires once per hour (:09 only; the extra :54 sweep is gone). Correction to my Dec 15 note: the two run IDs per sweep/monitor are one per rule pack (Reg E rules=6, CFPB rules=2), not duplicates.
- **Issue panel PASS (RT-12):** #19 action buttons + Current state; #18 Who column; #16 one-line latest run; #17 exceptions by due date with Due/Amount; #8 lookback headline + By year table (6/43/48/75/77 = 249, $66,048.69 — totals verified), pass rate "context only".
- **#8/#9 PASS (RT-12 lookback re-run R-BYQZ3YTK):** comment "RegTrail lookback (remediation scope)…", By year line, rule pack v1.1, status → In Review.
- **#6/#9/#5 PASS (RT-19 @mention, unassigned):** one combined partner+period question; reply "Kestrel last month" → result, comment, In Review; provenance on its own paragraph.
- Test B (Assistant assignment) and C (Assistant chat + skill) in progress; addendum to follow.

### P1 (video)
30. **Session card shows "paused" after a chat reply.** RT-19: after replying `Kestrel last month` in chat, the work item's Agent sessions card showed **"RegTrail Test Runner is paused"** (red dot) live, and only "session complete" after a page refresh. On Dec 15 (RT-1, before Run 2) the same flow updated live to "active in Chat" and then complete. Please compare the A2A task states / status messages / push notifications the gateway sends after a follow-up SendMessage (input-required → working → completed) between then and now, and make the final state reach Jira live.

### P2
23. RT-12 Recommended box (before the re-run) said "Lookback scope approved (approved) on 2026-12-16; **no lookback run on record yet**", while R-W5ZPRKQ0 was listed below (it ran 02:01, before the 04:38 approval). Wording: "Scope approved 04:38; the last lookback (R-W5ZPRKQ0, 02:01) ran before approval — re-run under the approved scope." Drop the redundant "approved (approved)".
24. Issue panel "Set severity" button row overflows; "Set severity: Critical" is cut off at the right edge — wrap the row.
25. Issue panel "Last run 2026-12-16 06:10 UTC" is the monitor run but sits next to "Latest run for this item" — label it "Last monitor run".
26. **Scope drift:** approved lookback scope rationale says 2022-09-01 to **2026-12-15**; the re-run used 2022-09-01 to **2026-12-16**. For audit, a lookback after a `lookback-scope` decision should use the approved period (or say "extends approved scope by N days" and ask first).
27. Lookback comment headline repeats the period ("…2022-09-01 to 2026-12-16 · Lookback · RE2 · Kestrel Card · 2022-09-01 to 2026-12-16…") — drop the second copy.
28. After a lookback under an approved scope, the Recommended text still includes "scope a lookback of affected disputes". Next step should be e.g. "Escalate to Committee; plan remediation for 249 affected consumers ($66,048.69)".
29. The combined question is followed by a redundant second line ("Reply with one of: Kestrel · Last month / Pinecone…"). Keep one.

### Optional (Chris's call / later)
- Add a **Pack** column (Reg E / CFPB) to Recent runs and Latest radar sweeps so the paired run IDs don't look like duplicates.
- Risk tier: all three partners are "elevated" (correct under the stated rule). In bank practice a breach on a rule with an **open MRA** (Kestrel RE2 + RT-13) usually raises the partner to **high**; consider adding that condition to the tier basis.
- Gateway `/healthz` still reports version 1.0.0 — bump with the next gateway change (already requested).

## Dec 16, 17:35 PT — addendum: tests B (Assistant assignment) and C (Assistant chat + skill)
- **B PASS (RT-20, assign → RegTrail Assistant → Confirm):** card updated live "waiting for your input" → "has finished" (run R-VX1W7SME queued); after refresh: result comment with @mention and **In Review**. #9 now holds for the Assistant path too.
- **#30 narrowed:** "is paused" was seen **once** (RT-19 @mention follow-up, ~00:36 UTC Dec 17). Other Test Runner sessions (RT-9, RT-1, RT-12) and the Assistant (RT-20) updated live. Treat as intermittent: please check gateway logs for the RT-19 follow-up task (state sequence / push notification timing). Lower priority than first reported.
- **C works (Rovo chat → RegTrail Assistant: "How is Pinecone doing on Reg E, and should we escalate?"):** uses tools + skill; Elevated, RE2 89.8% vs 98.0%, links RT-5 (breach issue), RT-17/RT-7 (radar items), rule ref + citation + regE-1005.11@v1.1, not-legal-advice line, good follow-up suggestions. Two problems:
31. **(P1, demo credibility) Number mismatch:** Assistant says RE2 "dropped by **9.1** points"; Hub, trend alert and Context Pack say **−9.2**. It likely subtracted rounded values itself. Make get-partner-kris return the MoM delta (and alert text) and tell the agent in the prompt/skill to quote returned figures only, never compute them.
32. **(P1, domain) Wrong escalation answer:** it said "investigate and remediate before formal committee escalation … not yet a repeat finding". The skill's own rule list includes "consumer-impacting failures (RE2 or RE5 failures with amounts) that suggest a lookback is needed" → Pinecone RE2 (≈40 late provisional credits in Nov, −9.2 pts) meets it, so the answer should be **"Yes — escalate (consumer impact on RE2) and scope a lookback"**, citing which condition applies. Suggest: return an `escalation` object from get-context-pack / get-partner-kris (deterministic: conditions met + recommended decision), and have the agent state the met condition(s) verbatim rather than reason it out. Also it recommended "open a formal issue with Pinecone" while RT-5 already exists — say "update RT-5" instead.

## Dec 16, 21:20 PT — Run 3 + Run 4 re-checks (gateway 1.2.0, Forge 3.3.0): all PASS; findings 33–35 (small)
### Results
- **Hub PASS:** Kestrel **high** (basis "breached RE2 has open MRA RT-13 (due 2027-01-31)" + "Becomes critical if RT-13 isn't remediated by 2027-01-31"); Larkspur, Pinecone elevated; four-tier sentence; Pack column; radar once per hour; no "tiers may be understated" warning. Note: Pinecone RE2 MoM now −9.1 (new monitor run 23:54) — consistent with the table (98.9 → 89.8).
- **#31/#32 PASS (Assistant chat):** Pinecone −9.1 (matches Hub), "Yes, escalate (consumer impact on RE2) and scope a lookback.", Update RT-5, escalate: committee. Kestrel: high + watch line, −6.6, "Yes, escalate (high risk tier; open MRA RT-13 on RE2; consumer impact on RE2)…", Update RT-3 / RT-13, committee.
- **RT-12 PASS:** Escalation box (4 conditions, "lookback … is on record"), critical-watch alert, tier basis, #24 buttons wrap, #23/#28 Recommended "Escalate to Committee; plan remediation for 249 affected cases ($66,048.69)". **#26:** re-assign ran R-E9P1CYRZ with no question, "Under the approved lookback scope 2022-09-01 to 2026-12-15 (approved 2026-12-16 04:38 UTC, based on run R-W5ZPRKQ0)", 24,887 rows, 249 / $66,048.69; card complete live. **#27** period once in comment.
- **#29/#30 PASS (RT-21 @mention):** one-line question; reply in Chat → card went to "active in Chat" live (no "paused"), result in chat, after refresh "session complete" + comment with @mention + In Review. (I clicked "Refine in Chat" once instead of ➤, which restarted from the mention and re-asked — Jira behavior, docs note only.)

### Small findings (before freeze if cheap, else after)
33. **Partner-level escalation ignores lookbacks on other items.** Assistant chat for Kestrel says "…and scope a lookback … assign RT-3 to RegTrail Test Runner", but a completed RE2 lookback under an approved scope exists on RT-12 (R-E9P1CYRZ). `lookbackOnRecord` should also check completed lookback runs for the same partner + rule on any work item → "…; lookback R-E9P1CYRZ (RT-12) is on record" and no new-lookback step. (Work-item level on RT-12 is already correct.)
34. Panel footer "Last monitor run 2026-12-17 04:48 UTC" shows the time of the latest run of any kind (04:48 = lookback R-E9P1CYRZ; earlier 01:05 = test R-VX1W7SME). Use the latest **monitor** run time.
35. Agent session card text: the "Lookback …" and "By year …" lines are glued to the last exception bullet (same issue as #5 had for "Run R-…"). Add a paragraph break. Comment formatting is fine.

### Docs (judge guide / video notes)
- Answer agent questions with the ➤ in the session box or Enter; "Refine in Chat" restarts the conversation without sending the typed text.
- Comments and some card states need a page refresh.

## Dec 16, 22:55 PT — PR 17/18 re-check (gateway 1.2.0 + PR 17/18, Forge 3.4.0)
- **#33 PASS:** Kestrel chat answer: "…lookback R-E9P1CYRZ (RT-12) is on record", no new-lookback step.
- **#36 PASS:** rule titles quoted ("RE2 (Determination or provisional credit timing)", "RE6 (No-error explanation and document rights (sampled))").
- #34/#35: to re-check tomorrow morning.

### 37. (P1 domain, before freeze) Sampled RE6 auto-breaches the KRI
Monitor run **R-1RS8407Y** (2026-12-17 05:54 UTC) flipped **Kestrel RE6 from 100.0% to 88.9% → Breach**, MoM "—". Kestrel's tier basis now says "RE6 88.9% vs 98.0% threshold · 2 KRIs breached", and the Assistant reports two breaches. Problems:
- RE6 is the **judgment, sampled** rule: the skill says reviewers test a seeded sample by hand. An automatic KRI breach (and tier/escalation input) on it overstates certainty; examiners would ask who reviewed the sample.
- 88.9% suggests a tiny evaluable n (e.g. 8 of 9). The trend chart already hides months with n < 10, but KRI breaches don't apply that minimum.
- It changed overnight with no visible cause (seed = population hash, so a new as-of re-draws the sample?). That makes the KRI non-reproducible day to day.
**Suggested fix (Chris's domain call):** (a) exclude RE6 from automatic KRI breach, risk tier and escalation conditions — show it as "sample review: N cases selected (seed …), pending reviewer" instead of a pass rate; and (b) apply the same n ≥ 10 minimum to every KRI breach (show "insufficient volume (n=…)" instead of Breach). Please also say in one line why RE6 changed between the Dec 16 and Dec 17 monitor runs.
