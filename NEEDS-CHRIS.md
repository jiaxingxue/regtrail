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

### D3. Cost: gateway memory 512 MB
`services/gateway/fly.toml` uses `shared-cpu-1x` with **512 MB** (DuckDB + ~54k in-memory synthetic cases). The spike used 256 MB. If you want 256 MB, tell me and I'll measure whether it fits.

## Domain reviews (PRs labelled `needs-domain-review`)
- **PR #3** (rules + FRB calendar): approved by you, merged.
- **PR #8** (your review follow-ups 1–5): https://github.com/jiaxingxue/regtrail/pull/8 — CI green, waiting for your approval. Please confirm 4 choices flagged in the PR body:
  1. When `firstDepositDate` is missing, the new-account test falls back to `accountOpenedDate`, labelled "(approximation: first deposit date missing)".
  2. The `next-is-day-1` convention applies to every business-day window anchor (notice, credit date, investigation date, radar), not only the notice date.
  3. Written-confirmation exception is implemented (10-business-day confirmation window, also for new accounts); an oral notice with `writtenConfirmationRequested` = null still requires provisional credit (documented limitation).
  4. Versions bump to `regE-1005.11@v1.1`, `cfpb-complaints@v1.1`, calendar `frb-2022-2027@v1.1`. Demo numbers are unchanged (F1 = 41 cases / $18,240.00; Kestrel Nov RE2 93.1%).
  Approve on GitHub or tell me in the thread, and I'll merge it before you deploy (or after: it's safe to deploy main first and redeploy).

## Your next steps (Tue Dec 15 morning), PowerShell, one command per line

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

### 2. Build and deploy the Forge app (scopes changed → you'll approve the new scopes once)
```powershell
npm ci
npm run build
cd app
forge lint
forge deploy --approve SYSTEM_USER_CHANGE_RULE
forge install --upgrade --product jira --site one-atlas-kcud.atlassian.net
forge install --product confluence --site one-atlas-kcud.atlassian.net
cd ..
```
If `forge lint` reports anything, paste it into NEEDS-AGENTS.md and I'll fix it.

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

### 6. CI deploy token (found 01:55 PT)
A `FLY_API_TOKEN` secret now exists in GitHub, but Fly rejects it ("Authenticate: token validation error"), so the CI deploy job fails on every push to main. Nothing was deployed. Either replace it with a deploy token for this app:
```powershell
fly tokens create deploy -a regtrail-gw-chris
gh secret set FLY_API_TOKEN --repo jiaxingxue/regtrail
```
(paste the token when `gh` prompts), or delete the secret to keep deploys manual: `gh secret delete FLY_API_TOKEN --repo jiaxingxue/regtrail`. Once it is valid, **every merge to main redeploys the gateway**, which interrupts in-flight agent tasks (U5), so during recording days manual deploys may be safer.

### 7. Optional
- Make the repo public before submission (the runner guide clones it), or tell me to change the clone instructions.
