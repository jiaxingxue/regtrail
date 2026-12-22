# STATUS

_Coordinator updates this at the end of every run._

## Run 1 — Tue Dec 15, 00:00–02:30 PT

### Done (all merged to `main`, CI green)
- **Wave 0:** npm-workspace monorepo (TS strict, Vitest, ESLint, Prettier), `contracts/` (types, A2A from fixtures, job protocol, gateway API, SQL schema, action schemas, rule-pack/population schemas), CI (lint, typecheck, tests with Postgres service, manifest/contract checks, gateway Docker build, optional Fly deploy gated on `FLY_API_TOKEN`), final `app/manifest.yml`.
- **Decisions:** Confluence scopes added (Chris, option B). Rule pack PR #3 approved by Chris.
- **WP1 Rules** (#3): FRB calendar 2022–2027, `regE-1005.11@v1` RE1–RE6, `cfpb-complaints@v1` CP1–CP3, evaluation, KRIs/trend, radar, lookback, seeded sampling, merge, hashing, scope grammar (49 grammar tests).
- **WP3 Demo data** (#2): deterministic Ridgeline generator, 53,583 disputes + 1,346 complaints over 4 years, F1–F10 planted (F1 = 41 Kestrel cases / $18,240.00), time-driven live feed, DemoConnector, DEMO_SCENARIO, Kestrel CSV sample.
- **WP2 Runner** (via #4; #1 closed as included): CLI register/start, HttpJobSource with backoff+jitter, files (CSV/Parquet via DuckDB) and Postgres connectors, PII screen, HMAC signing.
- **WP4 Gateway core** (#4): A2A SendMessage/GetTask(unwrapped)/CancelTask, FIT verification, push with retry, INPUT_REQUIRED round trip, SQLite persistence, job queue with leases, runner registry, Jira client, reply templates, embedded demo runner, Dockerfile + fly.toml (512 MB).
- **WP5 Gateway API** (#6): every `/api/*` route, Confluence client, demo loader (Jira items + Confluence pages), monitor/radar sweeps with dedupe, context pack (ISS-7 fixture), decisions, workpaper (P1), degraded mode.
- **WP6 Forge app** (#5): 8 actions (one function each, small structured outputs: K7 fix), Hub / issue panel / admin in UI Kit with loading/empty/error/offline/synthetic states, SKILL.md, `app/TEST-PLAN.md`.
- **WP7 CI/CD:** done in Wave 0 (workflow above).
- **WP8 Docs** (#7): README, judge guide, architecture (Mermaid), runner guide, Devpost draft, video script.
- **Integration suite** (gateway `test/integration`): A2A replay → job → embedded runner → push → GetTask → comment/transition/@mention; mention + INPUT_REQUIRED; monitor + radar sweeps with injected clock; ISS-7 lookback; ISS-7 context pack; F1–F10 caught; restart mid-job; external runner with 502/reset backoff. All green.
- **NEEDS-AGENTS processed:** K7 (Dec 15 00:40) → fixed in #5, docs in #7, re-check in NEEDS-CHRIS step 4.

### Test counts (main @ merge of #7)
466 passed, 6 skipped (Postgres connector tests skip locally without `REGTRAIL_TEST_PG_URL`; they run in CI).

### Update — Tue Dec 15, 15:20 PT
- **PR #8** merged after Chris's review: exact new-account rule without `firstDepositDate` (needs-data after 30 days from opening), receipt convention `next-is-day-1`, written-confirmation exception, CFPB company-process clock; packs v1.1. App test fixtures updated for v1.1.
- D3 (512 MB) approved; `FLY_API_TOKEN` removed by Chris, CI deploy job skips (manual deploys).
- Tests on main: 504 passed, 6 skipped (Postgres, CI-only).
- NEEDS-AGENTS: no new findings since K7.

### Update — Tue Dec 15, 15:35 PT
- Chris deployed the new gateway (`/healthz` ok). His CRLF entrypoint fix (69c1677) is on main.
- PR #9 merged: Windows portability audit (`.gitattributes` LF for all text, `fileURLToPath`/`pathToFileURL` in scripts and gateway, runner CLI hints). Tests: 504 passed, 6 skipped.

### Update — Tue Dec 15, 16:20 PT
- Chris deployed the Forge app (v3.0.0; `forge lint` clean) and installed it on Jira + Confluence. His fixes (b574679: app tsconfig emit, `app.rovo`, skill name, tools table) are on main.
- CI was red on b574679 only because the npm `@forge/manifest` 13.10 schema rejects `app.rovo`; `check:manifest` now allows it (forge lint passes). Deploy commands updated in NEEDS-CHRIS, TEST-PLAN, README.

## Demo video recorded — Mon Dec 21 (docs only)
- **Video published** (public, 4:45): https://youtu.be/yn98Gru6jOQ. Linked in `docs/devpost.md` (Video demo field and the top of the story) and near the top of the README. `docs/video-script.md` now matches the final cut: a spoken intro on the title card ("RegTrail. Test where the data lives, and decide with full context."), then segments 1–11; segment 8 uses the runner **Bank laptop – Kestrel** (bank-executed). The Devpost AI-use disclosure says the narration uses an ElevenLabs AI voice.
- **What the recording changed on the production site one-atlas-kcud** (Chris, Dec 21):
  - New Test Request **RT-35** (Kestrel RE2), assigned to RegTrail Test Runner (segment 4).
  - New Test Request **RT-36** (Pinecone RE2), run by **RegTrail Assistant** (segment 9).
  - **RT-12** (ISS-7) reassigned to RegTrail Test Runner: a fresh lookback run with the same result as before, **249 affected cases / $66,048.69** (approved scope 2022-09-01 to 2026-12-15). **Escalate to Committee** was recorded in the hash-chained ledger (segment 7).
  - Laptop runner **Bank laptop – Kestrel** (bank-executed) was registered for segment 8, then **revoked**.
  - So the site now has extra runs and ledger entries from the recording; judges installing on their own site are not affected (data is kept per site).
- No code changes; tests not re-run (docs only; last count 537 passed, 6 skipped).
- **S7 done:** Chris submitted on Devpost on Mon Dec 21, 5:37 PM PT.
- After the submission, `docs/devpost.md` was corrected (docs only, tests not re-run): "No LLM calls" now refers to RegTrail's own code, because the Assistant's wording comes from Rovo, and the laptop runner line covers both bank-executed and partner-attested runs. The README, `docs/architecture.md` and the v8 and v9 design docs now make the same distinction. The live Devpost page already has the corrected lines (Chris).
- In progress: none. Blocked: none. **Next:** no open submission steps.

## Run 6 — Wed Dec 16, 23:10 PT (#37, PR 19 approved by Chris and merged Dec 17)
- NEEDS-AGENTS Dec 16 22:55 PT: #33 and #36 PASS. New P1 #37: monitor R-1RS8407Y flipped Kestrel RE6 (sampled) to 88.9%, a breach, which gave "2 KRIs breached".
- Cause: the default seed is the population hash, and the monitor window moves daily, so the RE6 sample is redrawn each day.
- Fix (Chris's call): RE6 is shown as "sample review … pending reviewer" with no breach, tier or escalation input. Every KRI breach or trend alert needs n ≥ 10 ("insufficient volume" otherwise). Version 1.3.0. Tests: 535 passed, 6 skipped.
- Dec 17, 14:54 PT: Chris put quality ahead of the noon freeze and chose to review and merge PR 19 before production.
- Dec 17, 15:12 PT, Chris's PR 19 review (logic approved, two changes): fixed `sampleReview.selected` (now the sample size, with the population size separately: "25 of 480 selected (seed …), pending reviewer"), and froze the sample: drawn once from the closed previous month with a random seed recorded at draw time, stored in a new `samples` table (refs, seed, population hash and size), and reused by every later monitor run. The current month shows "sample drawn when the month closes". Tests: 537 passed, 6 skipped.
- Dec 17, 17:40 PT: Chris approved PR 19; merged. Follow-up PR: his RE6 wording ("2026-11 sample: 25 of 480 cases across partners (seed …), 9 from Kestrel Card, pending reviewer · 2026-12 sample drawn when the month closes").
- Dec 17, 21:02 PT: Chris's Run 6 re-check passed: #37 (seed b867b20a0eba was the same across two Load demo scenario runs), #34 and #35. Feature work is done.
- Dec 17, 21:30 PT: #38 (RE6 threshold "—" in the Hub, the panel and get-partner-kris). The `/debug` routes were removed from the code. Version 1.3.1. A history secret scan found nothing. NEEDS-CHRIS has an ordered submission checklist (S0–S7: deploy 1.3.1, key rotation, production, Sharing link plus K9, public repo, video, Devpost), with each step marked [Chris] or [Claude]. Tests: 537 passed, 6 skipped.
- Dec 19, 00:28 PT: Chris finished S1 (1.3.1 deployed, Forge dev 3.6.0, `/debug` 404) and S2 (DEBUG_KEY removed, RUNNER_KEY rotated, demo runner OK). **Devpost deadline: Tue Dec 22, 12:00 PT**; Chris plans to submit Mon Dec 21. Kestrel RE5 98.3% → 97.9%: KST-55d77a (Nov 30 notice) had an error determination on Dec 16 and was corrected Dec 18, a day after its Dec 17 deadline; the judge guide now says last-month KRIs can change while cases mature.
- Dec 19, 20:59 PT: production 2.0.0 is installed on one-atlas-kcud and the dev installs are removed; Studio Work items ON; Distribution is "Sharing with anyone", with PRIVACY.md (PR 25). K9 PASS on a fresh site with a non-contributor account (install, demo loader, Hub). The agents were untested there because Rovo isn't active on a free site without the Teamwork Collection. The judge guide and README now cover the Rovo requirement, one link for Jira + Confluence, KAN → RT, the Studio path, navigation and the item mapping. Old branches deleted.
- Dec 19, 22:06 PT: STATUS.md, NEEDS-CHRIS.md and NEEDS-AGENTS.md moved to `docs/build-log/` (Chris). README has a "How this was built" section. PRIVACY.md, the Sharing link (judge guide, README, devpost.md) and the spike-kit path fix are merged.
- **Next:** Chris works through S1–S7. I fill in the Sharing link and the video URL in docs/devpost.md and the README when he sends them.

## Run 5 — Wed Dec 16, 21:40 PT (before the freeze)
- NEEDS-AGENTS Dec 16 21:20 PT: the Run 3 and Run 4 re-checks all PASS (Hub tiers and watch line, #31/#32 in chat, RT-12 escalation box, approved-scope lookback #26, #29/#30 on RT-21).
- **#33:** the partner escalation cites the latest completed lookback under an approved scope, and otherwise the latest completed one (R-E9P1CYRZ (RT-12)). **#34:** the panel's "Last monitor run" uses the monitor run only. **#35:** paragraph breaks before the Lookback, By year, Radar and Sample lines in the reply text. Docs: ➤ vs "Refine in Chat", and refresh for comments and card states (judge guide troubleshooting).
- **#36:** `get-partner-kris` returns rule titles (`ruleTitle`) and the agent names rules by ID plus title. The judge guide says to pick "RegTrail Assistant (Jira)", since Rovo lists the Assistant twice. Needs a gateway and Forge deploy.
- NEEDS-CHRIS has an "After the freeze" checklist: gateway deploy for Run 5, Forge production deploy and install, Sharing link plus the K9 non-contributor install, video, Devpost.
- Tests: 530 passed, 6 skipped.

## Run 4 — Wed Dec 16, 18:00 PT (PR for Chris's domain review; not merged)
- NEEDS-AGENTS Dec 16 17:35 PT addendum: test B passes; #30 seen once (Chris re-checks the Run 3 fix); new P1 #31 and #32 from test C.
- **#31:** `get-partner-kris` returns figures as text in the Hub's format (value, threshold, `monthOverMonth` "-9.2 pts", trend-alert sentences) instead of raw decimals. The prompt and the skill say to quote figures as returned and never compute them. The Hub and the action share one formatter.
- **#32:** deterministic `escalation` (answer, conditions met, items to update such as RT-5, next steps, suggested decision) from `@regtrail/rules`, returned by `/api/kris` → `get-partner-kris` and by the Context Pack → `get-context-pack` and the issue panel ("Escalation" box). The prompt and the skill say to state the answer and conditions verbatim.
- **Risk tier (Chris approved):** high also when a breached rule has an open MRA. **Critical** (optional, done) when that MRA's commitment date has passed. Watch line: "Becomes critical if RT-13 isn't remediated by 2027-01-31". Open MRAs come from Jira (user token, 4 s budget, last known on failure). The Hub basis sentence is updated.
- Version 1.2.0 (gateway, runner, rules package). Docs updated: README, api.md, judge guide, TEST-PLAN, NEEDS-CHRIS Run 4.
- Tests: 526 passed, 6 skipped. Lint, typecheck, prettier and check:manifest are clean.
- **PR 14 merged** after Chris's domain review (Dec 16, 18:44 PT). His non-blocking notes are in a follow-up PR: consumer impact counts only on an RE2/RE5 breach (docs), a "tier may be understated" note when open MRAs can't be read (Hub, Assistant, Context Pack), and the MRA format (README, skill). Tests: 528 passed, 6 skipped.
- **#33** (Chris's Run 4 re-check, Dec 16 20:32 PT): `lookbackOnRecord` now uses any completed lookback for the partner covering a breached RE2/RE5 rule, on any work item, and names the item ("R-… (RT-12)"). Gateway-only follow-up PR.
- **Waiting on Chris:** one redeploy of both the gateway and Forge (NEEDS-CHRIS Run 4), then the Run 3 and Run 4 re-checks.
- **Next:** Chris's re-checks (#31, #32, tier, #30 from Run 3), then the feature freeze at noon PT.

## Run 3 — Wed Dec 16, 17:05 PT (PR #13)
- NEEDS-AGENTS Dec 16 17:00 PT: Run 2 P1 fixes all PASS in Jira (Chris).
- **#30 (P1, video):** final A2A state pushed to every push URL Jira gave for the task (session card + Chat), before the comment/transition. Likely cause: the Chat reply's own push URL replaced the card's. To confirm live in Jira.
- **P2 #23–#29:** recommendation wording before/after an approved lookback, approved-scope period enforced for lookbacks (agent + `/api/run`), headline period once, one-line questions, wrapping decision buttons, "Last monitor run".
- **Optional:** Pack column in Hub run lists; version 1.1.0 (gateway + runner). MRA-based "high" tier left to Chris (domain rule).
- Tests: 512 passed, 6 skipped. Redeploy both (NEEDS-CHRIS Run 3).

## Run 2 — Tue Dec 15, 22:20 PT (Wed Dec 16 UTC)

### Done (NEEDS-AGENTS, Dec 15 22:15 PT findings)
- **P1 #10** duplicate scheduled runs: `sweep_slots` table; first call per site (cloudId) + kind + slot starts the sweep, the second installation's call returns `duplicate`; slot freed when nothing started (runner offline).
- **P1 #9** same post-run step on every path (assignment, mention after input-required, lookback, Assistant `/api/run`): comment + @mention + In Review on completed runs. **P2 #4:** the mention goes to the work item's reporter (fallback: actor); comments still use the user token (CLAUDE.md #5).
- **P1 #8** lookbacks lead with "remediation scope: N affected cases · $ · period", no PASS/FAIL, pass rate as context, by-year line; same in the panel. Exceptions sorted by due date in the engine (P2 #17).
- **P1 #20** `kri_months` table: monthly results per partner/rule kept across monitor runs (newest as-of wins; one-time backfill). **P1 #11** the partial current month is never in the trend.
- **P1 #19** decision buttons are actions with a "Current" state line; decision log has a Who column (P2 #18).
- **P2** #5 (paragraph before provenance), #6 (partner + period in one question; never guessed), #12 (one tier per partner + basis, trend-alert callout), #13 (bank-local radar date, "due today"; not an off-by-one), #14 (`/api/runs?kind=`, radar sweeps listed separately), #15 (duplicate headings removed), #16 (panel headline line), #21 (n per month, n < 10 not charted). #7 documented (hash covers the as-of watermark), not changed.
- **Docs:** Admin path, issue-panel Apps button, paper-plane reply, comment refresh, laptop runner routing; judge guide, runner guide, TEST-PLAN, README, api.md.

### Addendum (Dec 15, 23:10 PT; Chris's NEEDS-AGENTS 22:50 PT)
- #22 SKILL.md unwrapped (+ `@v1.1`); finding 7 in the judge guide; U2: judge guide step 11 (skill in Studio, flow via the Assistant). Open question in NEEDS-CHRIS R5: does `rovo:agent` take a `skills` list (docs host blocked here)? Needs one more `forge deploy`, no gateway deploy.

### Test counts (branch before merge)
511 passed, 6 skipped (Postgres connector tests, CI-only). Typecheck, lint, format, manifest and contract checks clean.

### In progress / waiting
- Chris: redeploy gateway + Forge app and the re-checks in NEEDS-CHRIS "Run 2" (R1–R4).

### Next
- Process Chris's re-check findings first. Then Wave 3 hardening (multi-tenant install/uninstall, permissions, idempotent callbacks, rate limits), U2 skill check, judge-guide timing on a clean site (K9). Feature freeze Thu Dec 17 12:00 PT.

## Run 1 status (kept for history)

### In progress / waiting
- Waiting on Chris's deploy and Jira/Confluence UI checks (NEEDS-CHRIS steps 1–5).

### Blocked on Chris
- Gateway `fly deploy`, `forge deploy` + install on Jira **and** Confluence, Confluence space RT, Studio "Work items" toggle, Jira UI checks (U1–U3, K7 re-check). See NEEDS-CHRIS.md.

### Next wave (Wave 3, Wed Dec 16): hardening
Process NEEDS-AGENTS findings from Chris's deploy; multi-tenant install/uninstall, permissions, idempotent callbacks, rate limits; P1 (Lite mode / cached Hub snapshot in KVS, rovo:mcp) only if P0 is green in Jira; judge-guide timing on a clean site (K9).
