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

### In progress / waiting
- Waiting on Chris's deploy and Jira/Confluence UI checks (NEEDS-CHRIS steps 1–5).

### Blocked on Chris
- Gateway `fly deploy`, `forge deploy` + install on Jira **and** Confluence, Confluence space RT, Studio "Work items" toggle, Jira UI checks (U1–U3, K7 re-check). See NEEDS-CHRIS.md.

### Next wave (Wave 3, Wed Dec 16): hardening
Process NEEDS-AGENTS findings from Chris's deploy; multi-tenant install/uninstall, permissions, idempotent callbacks, rate limits; P1 (Lite mode / cached Hub snapshot in KVS, rovo:mcp) only if P0 is green in Jira; judge-guide timing on a clean site (K9).
