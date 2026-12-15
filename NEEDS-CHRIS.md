# NEEDS-CHRIS

_Things only Chris can do (deploys, secrets, Jira UI checks, domain reviews, decisions). Commands are PowerShell, one per line._

## Decisions recorded (Wave 0, Tue Dec 15 00:10 PT)

### D1. Final Forge scopes (locked in `app/manifest.yml`; changing them later forces re-approval)
- `read:jira-work`, `write:jira-work` — issues, comments (ADF), transitions, labels, links, issue creation, JQL.
- `read:jira-user` — display names for owners in the Context Pack.
- `read:app-user-token`, `read:app-system-token` — user token for agent/action calls, system token for scheduled monitoring and the demo loader.
- `storage:app` — Forge KVS for the P1 cached Hub snapshot when the gateway is unreachable.
- **No Confluence scopes.** Workpapers (P1) become a Jira comment/attachment; the procedure link uses a configured Confluence URL or the eCFR citation. Reason: Confluence scopes force installing the app on Confluence as well, which adds a step for judges; P1 is likely to be cut at freeze anyway.
- If you disagree, tell me before your first `forge deploy` today; after that it costs a re-approval.

### D2. Manifest modules (Wave 0)
`rovo:agentConnector` (unchanged key `regtrail-test-runner`), `rovo:agent` `regtrail-assistant` with 8 actions, `rovo:skill`, `jira:globalPage` (Hub), `jira:issuePanel`, `jira:adminPage` (all UI Kit), `scheduledTrigger` monitor (day) + radar (hour), install/upgrade/uninstall triggers. Remote key `gateway`, baseUrl `https://regtrail-gw-chris.fly.dev`, `app.id` unchanged.
- The published `@forge/manifest` schema (13.10.0) does not yet know `productContexts` / `agent2Agent.version` / `pushNotifications` on `rovo:agentConnector`; your spike deployed them with CLI 16.1, so CI ignores schema errors in that one module. **`forge lint` on your machine is the real check.**

## Unverified platform behavior (please check in Jira when the new gateway is deployed)
- U1. `TASK_STATE_INPUT_REQUIRED` with a `status.message`: does the Agent sessions panel show the question, and does your reply come back as a new `SendMessage` with the same `taskId`/`contextId`? (Test: comment "@RegTrail Test Runner test RE2" on RT-1 with no partner.)
- U2. `rovo:skill` module (Preview): does it deploy and appear in Studio/Rovo?
- U3. UI Kit `BarChart`/`LineChart` (`@forge/react` ≥ 11.2): the Hub falls back to tables if they don't render.
- U4. Uninstall event body shape (we assume it mirrors the install body).

## Domain reviews (PRs labelled `needs-domain-review`)
_None yet. WP1 will open the rule-pack/calendar PR today._

## Your next steps
_Filled in at the end of this run._
