# RegTrail spike kit (tonight: K8, K10, K11, K7)

Goal: prove the plumbing and **record the real messages Jira sends**, so the cloud agents can build the full gateway against real fixtures.

| Folder | What it is |
|---|---|
| `gateway/` | Hosted gateway (Node + Express): A2A 1.0 JSON-RPC endpoint for the remote agent, `invokeRemote` endpoints, install webhook, runner job queue, fixture capture |
| `runner/` | Laptop runner: connects **out** to the gateway, runs a tiny RE2 check on a local synthetic CSV, returns only a summary |
| `app/` | Forge app: `rovo:agentConnector` (Test Runner), built-in `rovo:agent` + `run-test` action (invokeRemote), hourly scheduled trigger, install trigger |
| `docs/spikes.md` | Fill in as you go |

Tested locally (Dec 14, 00:10): SendMessage → task WORKING → runner picks up the job → GetTask returns COMPLETED with the runner's summary.

All commands below are for **PowerShell**, one command per line. Replace values in `<angle brackets>`.

---

## 0. Prerequisites (skip what you already have)

```powershell
node --version
npm install -g @forge/cli
forge --version
forge login
forge site provision
iwr https://fly.io/install.ps1 -useb | iex
```

`forge site provision` keeps running in the background; run it again later to see the site URL. Check that Jira, Confluence (`/wiki`) and Rovo Chat load.

---

## 1. Deploy the gateway to Fly.io (≈15 min)

```powershell
cd C:\Xue\A_Xue_Workspace\Hackathon\Codegeist_2026\regtrail\spike-kit\gateway
fly auth signup
fly launch --no-deploy --copy-config --name regtrail-gw-<yourname>
fly volumes create regtrail_data --size 1 --region sjc
[guid]::NewGuid().ToString("N")
[guid]::NewGuid().ToString("N")
```

The two GUID lines print two random strings. Use the first as `RUNNER_KEY` and the second as `DEBUG_KEY`. Keep them in a password manager, not in the repo.

```powershell
fly secrets set RUNNER_KEY=<first-guid>
fly secrets set DEBUG_KEY=<second-guid>
fly deploy
curl.exe https://regtrail-gw-<yourname>.fly.dev/healthz
```

Expect `{"ok":true,...,"appIdConfigured":false}`. `FORGE_APP_ID` is set in step 2.

If `fly launch` asks about the app name or region, accept `regtrail-gw-<yourname>` and `sjc`. If it overwrites `fly.toml`, re-check that `auto_stop_machines = "off"`, `min_machines_running = 1` and the `[[mounts]]` block are still there.

---

## 2. Register and deploy the Forge app (≈15 min)

```powershell
cd ..\app
npm install
forge register
```

Name it **RegTrail**. `forge register` writes the real `app.id` into `manifest.yml`.

1. Open `manifest.yml` and replace `https://regtrail-gw-CHANGEME.fly.dev` with your gateway URL.
2. Copy the `app.id` value. It looks like `ari:cloud:ecosystem::app/1234…`.

```powershell
cd ..\gateway
fly secrets set FORGE_APP_ID=<paste the full app.id value>
cd ..\app
forge lint
forge deploy
forge install --demo-site
```

- `forge deploy` will warn that adding the agent connector **changes the app's system user**. Approve it.
- If `forge lint` reports a schema problem in a module (the action, agent or connector), fix what it says and rerun. Note it in `docs/spikes.md`.
- If `--demo-site` isn't accepted, use `forge install` and pick your demo site and **Jira**.

Check the gateway now sees the app ID:

```powershell
curl.exe https://regtrail-gw-<yourname>.fly.dev/healthz
```

---

## 3. K8 — remote agent end to end

1. In Jira on the demo site, create a work item (any project), e.g. `SCRUM-1`.
2. Set **Assignee → RegTrail Test Runner**. If it isn't listed, try @mentioning it in a comment, or open Rovo Chat and pick it from Agents.
3. Expect within seconds:
   - the agent's reply in the work item's agent panel, and/or
   - a comment: "RegTrail spike OK — received ISSUE_ASSIGNMENT for SCRUM-1 …"

Watch the gateway logs while you do this:

```powershell
cd ..\gateway
fly logs
```

**Download the recorded payloads** (the most important output tonight):

```powershell
curl.exe "https://regtrail-gw-<yourname>.fly.dev/debug/fixtures?key=<DEBUG_KEY>"
curl.exe -o ..\fixtures\<file-name-from-list>.json "https://regtrail-gw-<yourname>.fly.dev/debug/fixtures/<file-name-from-list>?key=<DEBUG_KEY>"
```

Run the second line once per file (create the `fixtures` folder first with `mkdir ..\fixtures`). Tokens are already redacted in the files.

**If the reply never shows in Jira** but `fly logs` shows `SendMessage` then `push callback attempt 1: 2xx`, try the other GetTask shape:

```powershell
fly secrets set GETTASK_WRAP=true
```

Then assign again. Note which shape worked.

---

## 4. K11 — laptop runner ("Kestrel's runner"; data stays on your laptop)

```powershell
cd ..\runner
Copy-Item runner.config.example.json runner.config.json
notepad runner.config.json
node runner.js
```

In `runner.config.json`, set `gatewayUrl` and `runnerKey` (your `RUNNER_KEY`). Keep the window open.

In Jira, add a comment on the work item: **`@RegTrail Test Runner run the runner test`**.

Expect a reply or comment: "RegTrail runner result (Kestrel runner (laptop), partner-attested): 8 synthetic cases scanned locally; 3 with provisional credit later than 10 business days (RE2) …"

Stop the runner with Ctrl+C when done.

---

## 5. K10 — invokeRemote from Forge (built-in agent path, L2)

1. Open **Rovo Chat** → Agents → **RegTrail Assistant**.
2. Ask: "Start a test run for Kestrel on SCRUM-1".
3. Expect "Run R-xxxx queued …" in chat and a comment on SCRUM-1 written with the **app system token**.

Also check `forge logs` (in the `app` folder). The hourly **scheduled trigger** will hit `/api/monitor`; look for it in `fly logs` within the hour.

---

## 6. K7 — make the built-in agent assignable

**Studio** (app switcher) → **Agents** → **RegTrail Assistant** → **Surfaces** → turn on **Work items**. Then assign a work item to RegTrail Assistant. Record whether it appears and what happens.

---

## 7. Record results

Fill in `docs/spikes.md` and commit everything except `runner.config.json` and `node_modules`.

## Safety notes
- The debug endpoints are protected by `DEBUG_KEY`; remove them before submission (the full gateway won't have them).
- `RUNNER_KEY` is a single shared key for the spike only. The full design uses per-runner registration keys and signed results.
- Never commit `runner.config.json`, tokens or keys.
