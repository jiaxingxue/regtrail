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
- U1. `TASK_STATE_INPUT_REQUIRED` with a `status.message`: does the Agent sessions panel show the question, and does your reply come back as a new `SendMessage` with the same `taskId`/`contextId`? (Test: comment "@RegTrail Test Runner test RE2" on RT-1 with no partner.)
- U2. `rovo:skill` module (Preview): does it deploy and appear in Studio/Rovo?
- U3. UI Kit `BarChart`/`LineChart` (`@forge/react` ≥ 11.2): the Hub falls back to tables if they don't render.
- U4. Uninstall event body shape (we assume it mirrors the install body).
- U5. Push callback and comment after a gateway restart: tokens are memory-only, so a task resumed after a restart records its result for GetTask but posts no comment or push. Avoid deploying while a demo task is running.

### D3. Cost: gateway memory 512 MB — APPROVED by Chris (Dec 15, 14:52 PT)
`services/gateway/fly.toml` uses `shared-cpu-1x` with **512 MB** (DuckDB + ~54k in-memory synthetic cases).

### D4. Deploys stay manual — Chris removed `FLY_API_TOKEN` (Dec 15, 14:52 PT)
The CI "Deploy gateway to Fly (optional)" job skips itself when the secret is absent (verified: it reports skipped on PR #8). Deploy with `fly deploy` yourself.

## Domain reviews (PRs labelled `needs-domain-review`)
- **PR #3** (rules + FRB calendar): approved by you, merged.
- **PR #8** (review follow-ups 1–5): approved by you on Dec 15 14:52 PT with the change to choice 1, which is applied: without `firstDepositDate`, a transfer within 30 days after account opening is a new account (certain), before opening is not new, and more than 30 days after opening (or no dates) gives RE2 **needs-data** "First deposit date missing; cannot determine new-account status" (tests for each branch). Merged. Versions: `regE-1005.11@v1.1`, `cfpb-complaints@v1.1`, calendar `frb-2022-2027@v1.1`; demo numbers unchanged.

## Your next steps (Tue Dec 15 morning), PowerShell, one command per line

Main now includes PR #8, so deploy (or redeploy) from current `main`.

### 1. Deploy the new gateway (replaces the spike gateway on the same Fly app; secrets FORGE_APP_ID, RUNNER_KEY, DEBUG_KEY stay)
```powershell
cd regtrail
git pull
fly scale memory 512 -a regtrail-gw-chris
fly deploy --config services/gateway/fly.toml --dockerfile services/gateway/Dockerfile .
curl.exe https://regtrail-gw-chris.fly.dev/healthz
fly logs -a regtrail-gw-chris
```
Expected `/healthz`: `{"ok":true,...,"db":"ok","embeddedRunner":"running"}`. `/debug/*` is not mounted in production.

### 1b. Refresh line endings in your Windows checkout (once, after `git pull`; PR #9 added `* text=auto eol=lf`)
Commit or stash any local changes first: `git reset --hard` discards uncommitted edits (git-ignored files such as `runner.config.json` are not touched).
```powershell
git pull
git rm -r --cached -q .
git reset --hard
git status
```
`git status` should show a clean tree. Without this, files checked out earlier keep CRLF until they next change.

### 2. Build and deploy the Forge app — DONE by Chris Dec 15 16:10 PT (version 3.0.0, `forge lint` 0 errors / 0 warnings, installed on Jira + Confluence)
Commands as they worked for you (`MAJOR_VERSION_RULE` is needed because the scopes changed; the Confluence install is once only). For later redeploys, `forge deploy --approve SYSTEM_USER_CHANGE_RULE` and the Jira upgrade line are usually enough.
```powershell
npm ci
npm run build
cd app
forge lint
forge deploy --approve SYSTEM_USER_CHANGE_RULE --approve MAJOR_VERSION_RULE
forge install --upgrade -p Jira -s one-atlas-kcud.atlassian.net -e development
forge install -p Confluence -s one-atlas-kcud.atlassian.net -e development
cd ..
```
Your fixes from b574679 are kept: `app/tsconfig.json` emits (Forge's ts-loader needs it; root `typecheck` uses `tsc -p app --noEmit`), the `app.rovo` block (tag, description, keywords) required by `rovo:skill`, skill frontmatter `name: reg-e-testing` matching its folder, and the "Tools used by this skill" table. CI's manifest check now allows `app.rovo` (the npm `@forge/manifest` 13.10 schema doesn't know it yet; `forge lint` is the real check).

### 3. One-time site setup
- Confluence: create a space with key **RT** (the demo loader writes 3 procedure pages there; `write:space` was deliberately not requested).
- Studio → Agents → RegTrail Assistant → Surfaces → **Work items** ON (K7).
- Jira → Apps → RegTrail Admin → **Load demo scenario**. Expect 6 RT items (3 Test Requests, ISS-7, MRA-3, procedure ref), 3 Confluence pages, one monitor run and one radar sweep.

### 4. UI checks (full steps with expected results: `app/TEST-PLAN.md` and `docs/judge-guide.md`)
- M1: assign a Test Request to **RegTrail Test Runner** → Agent sessions reply + public comment + In Review + @mention.
- M2 / U1: comment `@RegTrail Test Runner test RE2` (no partner) → it should ask "Which partner?" → reply `Kestrel`.
- M5: assign ISS-7 to the Test Runner → asks for the period → choose `Since 2022-09-01 (4-year lookback)`.
- K7 re-check: create a fresh work item, assign it to **RegTrail Assistant**, Confirm → one-line reply with the run ID, no "paused" message. Note the `moduleKey=` value in `forge logs`.
- Hub (KRIs: Kestrel RE2 Nov ≈ 93.1% vs 98%; Pinecone trend alert; Deadline Radar), ISS-7 issue panel (Context Pack: repeat vs MRA-3, Confluence procedure link; record a severity decision), Admin (create a runner token).
- U2/U3: does the skill appear in Studio; do the Hub charts render (tables are the fallback).
Write findings in NEEDS-AGENTS.md and push; I process them first next run.

### 5. Afternoon: laptop runner as "Kestrel" (`docs/runner-guide.md`)
Admin → create a runner token for partner Kestrel (partner-attested), then:
```powershell
node packages/runner/dist/src/cli.js register --gateway https://regtrail-gw-chris.fly.dev --token <token> --name "Kestrel runner (laptop)" --attestation partner-attested --connector files
node packages/runner/dist/src/cli.js start --connector files --disputes packages\runner\demo\data\kestrel-disputes-nov2026.csv --mapping packages\runner\demo\data\mapping.example.json
```
While it's registered, Kestrel jobs route to your laptop; stop it and revoke it in Admin to return Kestrel to the demo runner (otherwise Kestrel runs report "offline").

### 6. Optional
- Make the repo public before submission (the runner guide clones it), or tell me to change the clone instructions.
