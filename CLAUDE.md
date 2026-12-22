# CLAUDE.md — rules for every agent working on RegTrail

Read `docs/BUILD-SPEC.md` first. It is the source of truth; the design docs in `docs/design/` are background.

## Non-negotiables
1. **No secrets anywhere.** Never commit, print or log tokens, FITs, `x-forge-oauth-*` headers, runner keys, `RUNNER_KEY`, `DEBUG_KEY`, `FLY_API_TOKEN` or Atlassian API tokens. Redact them in any captured payload.
2. **Consumer data never leaves the runner.** Only aggregates, rule outcomes, tokenized case refs (e.g., `KST-2b8c44`) and hashes flow to the gateway, Jira or logs. No names, PANs, account numbers or emails of consumers. All demo data is synthetic and fictional (Ridgeline Community Bank; Kestrel Card, Pinecone Wallet, Larkspur Pay).
3. **Deterministic results.** No LLM calls in RegTrail's own code (rules, gateway, runner, app). Agent replies from the Test Runner are deterministic templates; the RegTrail Assistant's wording comes from Rovo, but every figure and decision must come from RegTrail's deterministic actions. Replies cite rule IDs, regulation citations (link to eCFR; don't paste regulation text beyond a short reference), run ID, rule-pack version and result hash. On ambiguous scope, ask (A2A input-required) with explicit options; never guess.
4. **Verify every inbound Forge request** (FIT via JWKS, issuer `forge/invocation-token`, audience = `FORGE_APP_ID`). Authenticate runners with per-runner keys; verify signed results; scope every job to tenant + partner.
5. **Use the right token.** Agent-initiated Jira calls use the invoking user's token (`x-forge-oauth-user`). Scheduled monitoring uses the app system token (`x-forge-oauth-system`) and writes only to the configured RegTrail space.
6. **Persist, don't hold in memory.** Gateway tasks, jobs, runs, decisions and installs live in SQLite at `$DATA_DIR` (`/data` on Fly). Restarts and deploys must not lose work.
7. **Every run records:** rule-pack version, calendar version, as-of watermark, population query hash, row count, sample seed (if any), result hash, runner ID and attestation label, written to the hash-chained ledger.
8. **Show "Not legal advice: validate rule packs with your compliance team"** in the Admin page, workpapers, README and agent replies' footer.
9. **Degrade gracefully** when the gateway or a runner is unavailable: a clear message, the last known results with their timestamp, never a crash.

## Boundaries
- `contracts/` and `app/manifest.yml` scopes, remotes and modules: **coordinator only**. Request changes in `docs/build-log/NEEDS-CHRIS.md` with the reason.
- `spike-kit/` and `test/fixtures/a2a/`: **read-only** reference.
- `packages/rules` must not import `@forge/*`, any database driver or network code.
- Rule-pack or calendar changes (`packages/rules/src/rules/**`, `packages/rules/src/calendar/**`) need the PR label `needs-domain-review` and Chris's approval before merge.
- Each work package writes only inside its owner directories (BUILD-SPEC §4).

## Engineering conventions
- TypeScript, Node 24, npm workspaces, Vitest. ESM. Strict mode.
- Small PRs with "What changed / How tested". CI must be green before merge.
- Tests first for rules and protocol code. Contract tests replay `test/fixtures/a2a/*.json`.
- Commands written for Chris: **PowerShell, one command per line**.

## Status files
- `docs/build-log/STATUS.md`: coordinator updates at the end of every run (done, in progress, blocked, test counts, next wave).
- `docs/build-log/NEEDS-CHRIS.md`: anything needing a real Atlassian site, secrets, deploys, UI checks, domain review or decisions.
- `docs/build-log/NEEDS-AGENTS.md`: Chris's findings from manual testing; process these first on each run.
