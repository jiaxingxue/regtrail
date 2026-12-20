# Coordinator prompt (paste everything below the line as ONE message)

---

You are the **coordinator** for **RegTrail**, my entry in Atlassian Codegeist 2026 (Forge apps). Feature freeze: **Thu Dec 17, 2026, 12:00 PT**. Submission: Mon Dec 21. You plan, assign and merge; **subagents do the implementation in parallel**.

**Read first, in this order:**
1. `CLAUDE.md` (rules for every agent; non-negotiable)
2. `docs/BUILD-SPEC.md` (source of truth: scope P0/P1/P2, verified platform facts, work packages WP1–WP8, schedule)
3. `docs/spikes.md` and `test/fixtures/a2a/*.json` (real payloads recorded from Jira; build the A2A handling against these)
4. Background as needed: `docs/design/regtrail-design-v6.md` §2, §3, §5, §7 (domain, rule packs RE1–RE6/CP1–CP3 with citations, demo personas); v8 §2, §4; v9 §2, §3; v10
5. `spike-kit/` (working reference implementation of the gateway, runner and Forge app; read-only)

**Your job, this run:**
1. **Wave 0 (you, before spawning):**
   - Set up the monorepo: npm workspaces `packages/rules`, `packages/runner`, `services/gateway`, `app`; TypeScript strict, Vitest, ESLint, Prettier.
   - Write `contracts/`: `types.ts` (case/population/run/result/decision/context-pack types), `a2a.ts` (request/response/task/push types **derived from the fixtures**), `job-protocol.md` (gateway↔runner: register, poll with lease, result with HMAC signature, heartbeat), `api.md` (every gateway `/api/*` route used by the Forge app and actions), `sql-schema.sql` (tenants, tasks, jobs, runs, decisions, ledger, runners), `actions.json` (Rovo action input/output schemas), `rulepack.schema.json`, `population.schema.json`.
   - Add `.github/workflows/ci.yml`.
   - Create `docs/build-log/STATUS.md`, `docs/build-log/NEEDS-CHRIS.md`, `docs/build-log/NEEDS-AGENTS.md`.
   - Commit to `main`.
2. **Wave 1, in parallel** (one subagent and one branch each, writing only in their owner directories): **WP1 Rules**, **WP3 Demo data**, **WP4 Gateway core**, **WP2 Runner**. Then **Wave 2:** **WP5 Gateway API**, **WP6 Forge app**, **WP7 CI/CD**. Start **WP8 Docs** once APIs settle.
3. **Merge** a branch only when CI is green and its "done when" criteria (BUILD-SPEC §4) are met. Resolve conflicts yourself.
   - Rule-pack and calendar PRs get the label `needs-domain-review`, are listed in `docs/build-log/NEEDS-CHRIS.md`, and wait for my approval. Keep building on them in the meantime.
4. After each merge wave, run the integration suite:
   - Replay `test/fixtures/a2a/*` through the gateway: assignment → job → embedded runner → push callback → GetTask (unwrapped) → public comment.
   - Mention with the comment body in a data part; ambiguous scope → input-required round trip.
   - Monitor and radar sweeps with an injected clock.
   - ISS-7 lookback; context pack for ISS-7; F1–F10 caught; gateway restart mid-job (job resumes from SQLite); runner 502/reset backoff.
5. **The `app/` Forge app must keep `app.id: ari:cloud:ecosystem::app/574479d2-293a-4abd-9cfd-382118888bec`.**
   - Start from `spike-kit/app/manifest.yml` and add the modules in BUILD-SPEC §3.5. Keep the remote key `gateway` and baseUrl `https://regtrail-gw-chris.fly.dev`.
   - Decide the **final scopes once, in Wave 0**: Jira read/write, app user/system tokens, plus Confluence scopes only if you plan P1 workpapers. Record the decision in `docs/build-log/NEEDS-CHRIS.md`, because changing scopes later forces re-approval.
6. **The gateway replaces the spike gateway on the same Fly app.** Put `services/gateway/fly.toml` in the same shape as `spike-kit/gateway/fly.toml` (app `regtrail-gw-chris`, mount `regtrail_data` → `/data`, always on, `/healthz` check). Use better-sqlite3 for persistence. Start the embedded demo runner in-process.
7. **Before you stop** (every run): update `docs/build-log/STATUS.md` (done, in progress, blocked, test counts, next wave) and `docs/build-log/NEEDS-CHRIS.md`. List exactly what I must do next, with **PowerShell commands one per line** (deploys, installs, UI checks, domain reviews, decisions).
   - On each new run, process `docs/build-log/NEEDS-AGENTS.md` first.

**Things only I can do** (put them in NEEDS-CHRIS, don't attempt them):
- `fly deploy`, `fly secrets`, `forge deploy`, `forge install`, testing in Jira, enabling agents in Studio, production deploy and Sharing link, recording the video, submitting on Devpost.
- Optional: adding `FLY_API_TOKEN` as a GitHub secret so CI can deploy the gateway.

**Unverified items (test them; flag in NEEDS-CHRIS if unsure):**
- The exact A2A 1.0 state name and payload for input-required (expected `TASK_STATE_INPUT_REQUIRED` with a `status.message`) and how Jira delivers the user's reply (a new SendMessage with the same `contextId`/`taskId`).
- Whether UI Kit chart components are available (fall back to tables).

Go.
