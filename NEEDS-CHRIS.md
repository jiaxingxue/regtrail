# NEEDS-CHRIS

_Things only Chris can do (deploys, secrets, Jira UI checks, domain reviews, decisions). Commands are PowerShell, one per line._

## Decisions recorded (Tue Dec 15)

### D1. Final Forge scopes (Chris chose "Add Confluence scopes now", Dec 15 00:27 PT; locked in `app/manifest.yml`)
- Jira: `read:jira-work`, `write:jira-work` (issues, ADF comments, transitions, labels, links, creation, JQL), `read:jira-user` (owner names in the Context Pack).
- Tokens: `read:app-user-token`, `read:app-system-token`.
- Forge storage: `storage:app` (P1 cached Hub snapshot).
- Confluence (granular, minimal): `read:page:confluence`, `write:page:confluence`, `read:space:confluence`, `search:confluence`. Used for: procedure page title/URL/last-updated in the Context Pack (P0), workpaper page per run (P1), demo loader seeding 3 procedure pages.
- Not requested: `write:space:confluence` — so the demo loader writes pages into an **existing** space (setting `confluenceSpaceKey`, default `RT`). Create a Confluence space with key `RT` (or tell me another key) before "Load demo scenario".
- Please confirm with `forge lint` before the first deploy, and install on **both Jira and Confluence** on the same site.

### D2. Manifest modules (Wave 0)
`rovo:agentConnector` (unchanged key `regtrail-test-runner`), `rovo:agent` `regtrail-assistant` with 8 actions, `rovo:skill`, `jira:globalPage` (Hub), `jira:issuePanel`, `jira:adminPage` (all UI Kit), `scheduledTrigger` monitor (day) + radar (hour), install/upgrade/uninstall triggers. Remote key `gateway`, baseUrl `https://regtrail-gw-chris.fly.dev`, `app.id` unchanged.
- Update 01:30 PT (K7 fix): each of the 8 actions now has its own Forge function (`run-test-fn` → `index.runTestAction`, …), actions return small structured objects (`{ status, runId, message, … }`), and the Assistant prompt has a work-item (assignment) mode: call run-test once, reply with the run ID, stop. The skill depends on run-test, get-run, explain-rule, get-context-pack, get-partner-kris, record-decision.
- The published `@forge/manifest` schema (13.10.0) does not yet know `productContexts` / `agent2Agent.version` / `pushNotifications` on `rovo:agentConnector`; your spike deployed them with CLI 16.1, so CI ignores schema errors in that one module. **`forge lint` on your machine is the real check.**

## Unverified platform behavior (please check in Jira when the new gateway is deployed)
- U1 (PASS Dec 15, M2). `TASK_STATE_INPUT_REQUIRED` with a `status.message`: does the Agent sessions panel show the question, and does your reply come back as a new `SendMessage` with the same `taskId`/`contextId`? (Test: comment "@RegTrail Test Runner test RE2" on RT-1 with no partner.)
- U2. `rovo:skill` module (Preview): does it deploy and appear in Studio/Rovo?
- U3 (PASS Dec 15: charts render natively). UI Kit `BarChart`/`LineChart` (`@forge/react` ≥ 11.2): the Hub falls back to tables if they don't render.
- U4. Uninstall event body shape (we assume it mirrors the install body).
- U5. Push callback and comment after a gateway restart: tokens are memory-only, so a task resumed after a restart records its result for GetTask but posts no comment or push. Avoid deploying while a demo task is running.

### D3. Cost: gateway memory 512 MB — APPROVED by Chris (Dec 15, 14:52 PT)
`services/gateway/fly.toml` uses `shared-cpu-1x` with **512 MB** (DuckDB + ~54k in-memory synthetic cases).

### D4. Deploys stay manual — Chris removed `FLY_API_TOKEN` (Dec 15, 14:52 PT)
The CI "Deploy gateway to Fly (optional)" job skips itself when the secret is absent (verified: it reports skipped on PR #8). Deploy with `fly deploy` yourself.

## Domain reviews (PRs labelled `needs-domain-review`)
- **PR #3** (rules + FRB calendar): approved by you, merged.
- **PR #8** (review follow-ups 1–5): approved by you on Dec 15 14:52 PT with the change to choice 1, which is applied: without `firstDepositDate`, a transfer within 30 days after account opening is a new account (certain), before opening is not new, and more than 30 days after opening (or no dates) gives RE2 **needs-data** "First deposit date missing; cannot determine new-account status" (tests for each branch). Merged. Versions: `regE-1005.11@v1.1`, `cfpb-complaints@v1.1`, calendar `frb-2022-2027@v1.1`; demo numbers unchanged.

## Run 6 (#37): approved and merged (PR 19 + wording follow-up); deploy gateway and Forge, then re-check #34, #35, #37

**Why RE6 changed overnight:** a monitor run with no explicit sample seed uses the first 12 hex characters of its population query hash. The monitor's window ends at each run's as-of date, so every daily run gets a new hash and seed and redraws the 25-case RE6 sample across all partners. The Dec 17 run (R-1RS8407Y) drew a Kestrel subset with one failure; 88.9% is consistent with 8 of 9. A run at the same as-of still reproduces the same sample.

**Your call, implemented:**
1. RE6 (judgment, sampled) is excluded from automatic KRI breach, trend alert, risk tier and escalation. The Hub, the panel and the Assistant show it as a sample, never a pass rate, with status "Sample review" (wording in item 4).
2. Every KRI needs n ≥ 10 evaluated cases in its month to count as a breach or trend alert. Below that it shows "88.9% (n=9, insufficient volume)", with status "Insufficient volume" and "(not a breach)" in the Assistant.
3. The Hub's tier sentence, the README and the skill say so. The monitor's breach work items already skipped RE6. Version 1.3.0.

4. **Frozen audit sample (your PR 19 review, Dec 17 15:12 PT):** a monitor run draws the RE6 sample only from the **closed previous month's** population (Nov 2026 today). The first draw uses a **random 12-hex seed** recorded once at draw time. The gateway stores the selected refs, seed, population hash and population size in a new `samples` table (created at boot), keyed by site, rule pack and month. Every later monitor run reuses them instead of re-drawing, so the sample never changes after it is drawn, even if late data restates the month. The current month has no sample until it closes. Display: "2026-11 sample: 25 of 480 cases across partners (seed 3f9c1a7be204), 9 from Kestrel Card, pending reviewer · 2026-12 sample drawn when the month closes". `selected` is the sample size and the population size is shown separately (the earlier figure summed evaluated cases: fixed). Explicit test or lookback scopes keep their own seed or the default.

After the wording PR merges (I merge it on green CI):
```powershell
cd regtrail
git pull
fly deploy --config services/gateway/fly.toml --dockerfile services/gateway/Dockerfile .
curl.exe https://regtrail-gw-chris.fly.dev/healthz
npm ci
npm run build
cd app
forge deploy
cd ..
```
| Re-check | Expected |
|---|---|
| `/healthz` | `"version":"1.3.0"` |
| Admin → **Load demo scenario** twice (each load starts one monitor run; or wait for the daily run) | The Hub's RE6 line reads "2026-11 sample: 25 of N cases across partners (seed <12 hex>), K from Kestrel Card, pending reviewer · 2026-12 sample drawn when the month closes", with the **same** seed and counts both times. The first run after the deploy draws the November sample; that seed is new (random) and then stays. |
| Hub → Partner KRIs | Kestrel high, basis "RE2 93.1% vs 98.0% threshold · breached RE2 has open MRA RT-13 …" with **no** RE6 and no "2 KRIs breached". The KRI table shows RE6 as "2026-11 sample: 25 of N cases across partners (seed …), K from Kestrel Card, pending reviewer", status Sample review. |
| Assistant: `How is Kestrel doing on Reg E?` | RE6 is described as a pending sample review with the same "2026-11 sample: 25 of N cases across partners" figures, not a breach; one breached KRI (RE2). |
| #34 / #35 (Run 5) | Issue panel "Last monitor run" shows the monitor run; reply text has paragraph breaks before Lookback, By year, Radar and Sample. |

## After the freeze (Thu Dec 17 noon PT → Mon Dec 21): production, Sharing link, video, Devpost

Run 5's small fixes (#33 citing the approved-scope lookback, #34, #35) touch the **gateway only**. If you haven't redeployed since PR 16, one `fly deploy` covers them:
```powershell
cd regtrail
git pull
fly deploy --config services/gateway/fly.toml --dockerfile services/gateway/Dockerfile .
curl.exe https://regtrail-gw-chris.fly.dev/healthz
```

### P1. Production deploy of the Forge app
The gateway is shared by every Forge environment. It checks the same `app.id` audience and keys tenants by site (cloudId), so no gateway change is needed.
```powershell
npm ci
npm run build
cd app
forge lint
forge deploy -e production --approve SYSTEM_USER_CHANGE_RULE --approve MAJOR_VERSION_RULE
forge install -p Jira -s one-atlas-kcud.atlassian.net -e production
forge install -p Confluence -s one-atlas-kcud.atlassian.net -e production
cd ..
```
If `forge install` reports that the app is already installed on the site in development, either uninstall the development installation first (`forge uninstall -e development`, then pick the site and product) or install production on a second, clean site. The second site is also the K9 test below. RegTrail data is kept per site, so reinstalling on the same site keeps the runs, decisions and ledger.
After installing: in **Studio → Agents → RegTrail Assistant → Surfaces → Work items**, turn work items on again for the production app. Then open **RegTrail Admin** and confirm the space, the runners and the "Demo runner on" setting. Click **Load demo scenario** only on a new site.

### P2. Sharing link (distribution)
1. In the Atlassian developer console, open RegTrail → **Distribution** and turn on sharing for the production environment. Copy the installation link.
2. K9: open the link as a user who is **not** a contributor to the app, on a clean site, and install it on Jira and Confluence. Then follow `docs/judge-guide.md` steps 1–3: the Hub shows data after **Load demo scenario**.
3. Put the link in `docs/devpost.md` and the Devpost form.

### P3. Video (`docs/video-script.md`, under 5 minutes)
- Record on production, with the demo scenario loaded and a fresh monitor run (Admin → Load demo scenario, which starts one monitor run, or wait for the daily run).
- Answer agent questions with ➤ in the session box (or Enter). "Refine in Chat" starts over without sending your text.
- Refresh the work item after a run: comments and some card states only appear after a refresh.
- Show: Test Runner assignment, the @mention question, the ISS-7 lookback and Context Pack (Kestrel **high** with the critical watch line, the Escalation box), the Hub tiers, and the Assistant answering "should we escalate Pinecone?" with "Yes, escalate (consumer impact on RE2) and scope a lookback."

### P4. Devpost (deadline Mon Dec 21)
- Copy `docs/devpost.md`, then add the Sharing link, the video URL, the repo link (make the repo public or add the judges) and screenshots of the Hub, the issue panel and the Assistant answer.
- Category: Best Agents (Rovo / Assignable). Keep the "Not legal advice: validate rule packs with your compliance team." line.

## Run 4 (Thu Dec 17, before the noon freeze): review the PR, merge, ONE redeploy of both, then re-check (PowerShell, one command per line)

Findings #31 and #32 and your risk-tier decision are in **one PR labelled `needs-domain-review`** (version 1.2.0). Please review it, and merge it yourself if you approve: I haven't merged it. It also adds the optional **critical** tier. The manifest changed only in the agent prompt and two action descriptions, with no scopes or modules, so no approvals or installs are needed.

**Domain points to confirm in review:**
1. Tier rule: **critical** when a breached rule has an open MRA past its commitment date; **high** when two KRIs breach, one is more than 10 points below threshold, or a breached rule has an open MRA; **elevated** on any breach or trend alert; otherwise **normal**. "Open" means label `regtrail-mra` and status not Done. A commitment due today is not overdue yet.
2. Escalation conditions, checked in this order: repeat finding; high or critical tier; open MRA on a breached rule; RE2 or RE5 breach ("consumer impact", which also adds "and scope a lookback"). A trend alert alone or a breach of RE1, RE3, RE4, CP1 or CP2 alone does not escalate. The suggested decision is `escalate: committee`, or `escalate: cco` when the tier is critical.
3. Existing items: the answer says "Update RT-5" (the monitor's open KRI-breach item for that partner and rule) and "Update RT-13" (the open MRA) instead of opening a new issue.

After the merge:
```powershell
cd regtrail
git pull
fly deploy --config services/gateway/fly.toml --dockerfile services/gateway/Dockerfile .
curl.exe https://regtrail-gw-chris.fly.dev/healthz
npm ci
npm run build
cd app
forge deploy
cd ..
```
`/healthz` should report `"version":"1.2.0"`.

| # | What changed | Re-check |
|---|---|---|
| 31 | `get-partner-kris` now returns every figure as text in the Hub's format (`value` "89.8%", `threshold` "98.0%", `monthOverMonth` "-9.2 pts"), plus each trend-alert sentence the Hub shows. It no longer returns raw decimals. The prompt and the skill say: quote returned figures, never compute or round them. | Rovo Chat → RegTrail Assistant: `How is Pinecone doing on Reg E, and should we escalate?` The MoM change should be **-9.2 pts**, as in the Hub. |
| 32 | `get-partner-kris` and `get-context-pack` return an `escalation` object with the answer, the conditions met, the items to update, the next steps and the suggested decision. The agent gives the answer verbatim and lists the conditions. | Same question: **"Yes, escalate (consumer impact on RE2) and scope a lookback."**, the consumer-impact condition, and "Update RT-5 …" (not "open a formal issue"). |
| Tier | A breach on a rule with an open MRA raises the partner to **high**. The Hub basis lists the reason and the watch line. | Hub → Partner KRIs: Kestrel **high** ("RE2 93.1% vs 98.0% threshold · breached RE2 has open MRA RT-13 (due 2027-01-31) · Becomes critical if RT-13 isn't remediated by 2027-01-31"). Pinecone and Larkspur stay **elevated**. The basis sentence under the table names all four tiers. |
| Critical (optional, done) | The **critical** tier applies when that MRA's commitment date has passed. The Context Pack shows the watch line as an alert and has a new **Escalation** box. | Panel on the ISS-7 item (RT-12 or your ISS-7 key): Kestrel **high** with "Tier basis: …", an alert "Becomes critical if RT-13 isn't remediated by 2027-01-31", and the Escalation box. Optional: set RT-13's due date to yesterday, refresh the Hub, and Kestrel should show **critical**. Then set it back to 2027-01-31. |
| #33 | Partner-level escalation now checks for a completed lookback for the same partner covering the breached RE2/RE5 rule, on **any** work item (before, it only looked at the current item). The answer becomes "…; lookback R-BYQZ3YTK (RT-12) is on record." with no "scope a lookback" step. Gateway only, so after its merge redeploy only the gateway (`fly deploy …` above); Forge is unchanged. | Assistant: `Should we escalate Kestrel?` |
| #33 (Run 5) | The partner-level answer now cites the latest completed lookback **under an approved scope** (its work item has a `lookback-scope: approved` decision made before the run), and otherwise the latest completed one. Kestrel should cite R-E9P1CYRZ (RT-12), not R-BYQZ3YTK. Gateway only. | Assistant: `Should we escalate Kestrel?` |
| #34 (Run 5) | The panel's "Last monitor run" now shows the monitor run's time, not the latest run of any kind. Gateway only. | RT-12 panel footer: the time of the latest monitor run (as in the Hub), not 04:48 UTC (the lookback). |
| #35 (Run 5) | The completed-run reply has blank lines before "Lookback …", "By year …", "Deadline Radar …" and "Sample …", so the session card shows them as their own paragraphs. Gateway only. | Re-assign RT-12 to the Test Runner: on the card, Lookback and By year are separate paragraphs. |
| #36 (Run 5) | `get-partner-kris` returns each KRI's `ruleTitle` from the rule pack, and the prompt and skill say to name rules by ID plus the returned title. The judge guide says to pick **RegTrail Assistant (Jira)**. **Gateway and Forge** (prompt change): `fly deploy …`, then `npm run build`, `cd app`, `forge deploy`. | Assistant: `How is Pinecone doing on Reg E?` names RE2 "Determination or provisional credit timing". |
| #30 | No change in Run 4. Please confirm the Run 3 fix with the RT-19 flow (see Run 3 below). | — |

If Jira can't be read for the MRA lookup, `/api/kris` uses the last known MRAs and shows "Degraded … Jira unavailable for open MRAs". The tier never drops silently.

**PR 14 merged** (Chris approved Dec 16, 18:44 PT). Your three review notes are in a follow-up PR on `main`, which is covered by the same deploy above:
1. The judge guide, README and skill say that consumer impact counts only when RE2 or RE5 is breached.
2. If open MRAs can't be read and none were read before, the Hub shows a warning, "Risk tiers may be understated", and `get-partner-kris` adds a `tierNote` that the Assistant repeats. The Context Pack has the same alert when its Jira search fails. If an earlier read exists, the note says which read is used and when.
3. The MRA format is documented in the README and the skill: label `regtrail-mra`, status not Done, partner and rule in the text, and the due date field or "Commitment due YYYY-MM-DD".

## Run 3 (Thu Dec 17, before the noon freeze): redeploy both, then re-check (PowerShell, one command per line)

Findings 23–30 from NEEDS-AGENTS (Dec 16 17:00 PT) are on `main` (PR #13), with the 1.1.0 version bump. Redeploy **both** the gateway and the Forge app. There are no manifest changes, so no approvals or installs are needed.
```powershell
cd regtrail
git pull
fly deploy --config services/gateway/fly.toml --dockerfile services/gateway/Dockerfile .
curl.exe https://regtrail-gw-chris.fly.dev/healthz
npm ci
npm run build
cd app
forge deploy
cd ..
```
`/healthz` should now report `"version":"1.1.0"`. Rebuild the laptop runner (`npm run build`) only if you use it again; it then reports 1.1.0 too.

| # | What changed | Re-check |
|---|---|---|
| 30 | **Cause (most likely):** a reply typed in Rovo Chat arrives as a new SendMessage with Chat's own push URL. The gateway kept only the newest URL, so the final COMPLETED push went to Chat and never to the work item's session card, which stayed on its last live state until a refresh. On Dec 15 the reply came from the session box, with the same URL. **Fix:** every push URL Jira gives for a task is kept, and each state goes to all of them. The final state is now pushed **before** the comment and the In Review transition, which are slower Jira writes. This is not verified in Jira yet: the gateway logs only show push status codes. | RT-19 flow: `@RegTrail Test Runner test RE2`, reply in Chat `Kestrel last month`, then watch the work item card **without refreshing**. It should go to complete live. In `fly logs`, look for two "push callback … TASK_STATE_COMPLETED … 202" lines. |
| 23 | Recommended box: "Scope approved <date time> UTC; the last lookback (R-…, <time>) ran before approval" with step "Re-run the lookback under the approved scope". Without a lookback: "Scope approved …; no lookback run yet". The "approved (approved)" duplicate is gone. | RT-12 panel |
| 24 | Decision buttons wrap. | RT-12 panel, narrow window |
| 25 | "Last monitor run …" | panel footer line |
| 26 | A lookback on a work item uses exactly the period of the approved scope, taken from the run linked to the latest `lookback-scope: approved` decision. The panel links the latest run automatically. The reply says "Under the approved lookback scope … (approved …, based on run R-…)". This covers both the Test Runner and the Assistant `run-test`. If the latest scope decision isn't an approval or has no linked lookback run, nothing is forced. | Re-assign RT-12: the period ends 2026-12-15, not today |
| 27 | Lookback headline shows the period once. | comment |
| 28 | After a lookback under the approved scope, the step is "Escalate to Committee; plan remediation for N affected cases ($…)", or "Plan remediation …" once an escalation is recorded. | RT-12 panel after the re-run |
| 29 | Questions are one line; the options are already in the question and in the data part. | any input-required |
| Optional | Hub Recent runs and radar sweeps have a **Pack** column (Reg E / CFPB). | Hub |
| Optional, your call | Risk tier "high" when a breached rule has an open MRA: approved by Chris and done in Run 4 (above). | — |

## Run 2 (Wed Dec 16): redeploy, then re-check (PowerShell, one command per line)

All P1 and P2 findings from NEEDS-AGENTS (Dec 15 22:15 PT) and the docs fixes are on `main`. Both the **gateway** and the **Forge app** need a redeploy. The manifest (scopes, modules) did not change, so no new approvals or installs are needed.

### R1. Redeploy the gateway (adds two SQLite tables at boot; existing data is kept)
```powershell
cd regtrail
git pull
fly deploy --config services/gateway/fly.toml --dockerfile services/gateway/Dockerfile .
curl.exe https://regtrail-gw-chris.fly.dev/healthz
```

### R2. Redeploy the Forge app (UI and resolver changes only)
```powershell
npm ci
npm run build
cd app
forge lint
forge deploy
cd ..
```
If `forge deploy` asks for an approval, add `--approve SYSTEM_USER_CHANGE_RULE` as before.

### R3. Rebuild the laptop runner only if you use it again (optional)
```powershell
npm run build
```
Older runner builds still work with the new gateway.

### R4. Re-checks in Jira (one-atlas-kcud), by finding
| # | What changed | How to re-check |
|---|---|---|
| 10 | Scheduled monitor/radar run once per site per slot (day for monitor, UTC hour for radar). The second installation's call returns `status: duplicate` with the first call's run IDs. | After the next hourly fire, Hub → **Latest radar sweeps** shows one sweep per hour (two run IDs = one per rule pack), not two. `fly logs -a regtrail-gw-chris` shows "radar trigger skipped (already ran in this slot)". |
| 9 | Same post-run step on every path: comment + @mention + **In Review** whenever a run completes on a work item (assign, @mention after input-required, lookback, Assistant). | Repeat RT-1-style mention with a question, an ISS-7 lookback, and an Assistant assignment: each ends with a comment and In Review. |
| 4 | The comment @mentions the work item's **reporter** (falls back to the actor). It is still authored with your user token (CLAUDE.md #5: agent-initiated calls use the invoking user's token). | Create a work item as user A, assign it as user B: the comment mentions A. |
| 8 | Lookback headline: "RegTrail lookback (remediation scope): N affected cases · $… · from to"; no PASS/FAIL; pass rate "context only"; "By year" line; exceptions by due date. Same in the issue panel. | Re-run the RT-12 lookback. |
| 20 | KRI trend kept across monitor runs (new `kri_months` table, newest as-of wins per partner/rule/month; backfilled once from existing runs). | After a laptop-runner monitor run with the Nov-only file, Kestrel still has 12 months in the Hub trend. |
| 11 | Partial current month never charted (Dec no longer shows 100%). | Hub trend ends at Nov 2026 for every partner. |
| 19 | Decision buttons are actions (Set severity: High, Escalate to Committee/CCO, Accept risk, Approve lookback scope) with **Current** state above them. | Issue panel on RT-12. |
| 6 | Missing partner **and** period → one question ("Which partner and period? … Reply with both, e.g. Kestrel last month"). Never guessed (CLAUDE.md #3). | `@RegTrail Test Runner test RE2` → reply `Kestrel last month`. |
| 7 | Not changed: the result hash covers the as-of watermark, so identical counts at different times give different hashes. Now documented in `docs/architecture.md`. Making it a pure content hash would change the runner protocol and needs every runner rebuilt; I suggest leaving it after the freeze. | Nothing to check. |
| 12 | One risk tier per partner with its basis, plus a "Trend alert" callout (Pinecone). | Hub → Partner KRIs. |
| 13 | Not an off-by-one: at 03:54 UTC Dec 16 the bank date (America/New_York) was still Dec 15, so a Dec 16 due date had 1 business day left. Radar now shows the bank-local as-of date and "due today" for 0. | Hub → Deadline Radar header. |
| 14 | Recent runs = tests, lookbacks, monitor; radar sweeps in a small separate list. | Hub. |
| 15 | In-app "RegTrail Hub"/"RegTrail Admin" headings removed; badge kept. | Hub, Admin. |
| 16, 17, 18 | Panel latest run shows one headline line, exceptions sorted by due date with Due and Amount, decision log has a **Who** column. | Issue panel. |
| 21 | Trend table shows n per month; months with n < 10 are listed but not charted. | Hub → Trend. |
| 5 | Blank line before the provenance line in the agent session text. | Any agent session reply. |
| Docs | Admin path (Jira settings ⚙ → Marketplace apps), issue panel via the Apps (hexagon) button, paper-plane reply, page refresh for comments, laptop runner takes all its partner's jobs (revoke afterwards): judge guide, runner guide, TEST-PLAN, README. | Read `docs/judge-guide.md` once more on a clean site (K9 timing). |

### R5. Addendum (Dec 15 22:50 PT findings): one more Forge deploy, no gateway deploy
- **#22:** `app/skills/reg-e-testing/SKILL.md` paragraphs are unwrapped (no hard line breaks), and the rule pack now reads `regE-1005.11@v1.1`. This is a Forge-side file, so it needs `forge deploy` again. If you haven't run R2 yet, one deploy covers both. The gateway is unchanged, so R1 stands as is.
```powershell
git pull
npm run build
cd app
forge lint
forge deploy
cd ..
```
Re-check: Studio → Skills → Connected apps → RegTrail → Reg E Testing. The text has no mid-sentence line breaks.
- **Finding 7:** docs only. The judge guide step 4 now says what the result hash covers.
- **U2 (partial):** the judge guide has a new step 11 that shows the skill in Studio and demos the flow through the RegTrail Assistant. It says the skill isn't in Chat's `/` menu while `rovo:skill` is in Preview.
  - **Resolved (Chris checked the docs, Dec 15 23:09 PT):** `rovo:agent` has an optional `skills` list, and a skill is reached only through it (no invocation by name in Preview). `regtrail-assistant` now lists `regtrail-rege-procedure` (PR #12). Run `forge lint` before `forge deploy`; CI's npm schema doesn't know `skills` yet, so only `forge lint` validates it. Re-check: Studio → RegTrail Assistant shows the skill; in Rovo Chat with the Assistant, `How do I test Reg E for Kestrel?` follows the procedure.

U2: resolved by docs; re-check after the deploy (R5).

## Earlier steps (Tue Dec 15): all done
Steps 1 (gateway deploy), 1b (line endings), 2 (Forge deploy 3.0.0), 3 (site setup), 4 (UI checks) and 5 (laptop runner) are done; results are in NEEDS-AGENTS.md. Commands as they worked for the first Forge deploy after the scope change:
```powershell
forge deploy --approve SYSTEM_USER_CHANGE_RULE --approve MAJOR_VERSION_RULE
forge install --upgrade -p Jira -s one-atlas-kcud.atlassian.net -e development
forge install -p Confluence -s one-atlas-kcud.atlassian.net -e development
```

### Optional
- Make the repo public before submission (the runner guide clones it), or tell me to change the clone instructions.
