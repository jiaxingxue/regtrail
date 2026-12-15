# NEEDS-CHRIS

_Things only Chris can do (deploys, secrets, Jira UI checks, domain reviews, decisions). Commands are PowerShell, one per line._

## Decisions recorded (Wave 0, Tue Dec 15 00:10 PT)

### D1. Final Forge scopes (Chris chose "Add Confluence scopes now", Dec 15 00:27 PT; locked in `app/manifest.yml`)
- Jira: `read:jira-work`, `write:jira-work` (issues, ADF comments, transitions, labels, links, creation, JQL), `read:jira-user` (owner names in the Context Pack).
- Tokens: `read:app-user-token`, `read:app-system-token`.
- Forge storage: `storage:app` (P1 cached Hub snapshot).
- Confluence (granular, minimal): `read:page:confluence`, `write:page:confluence`, `read:space:confluence`, `search:confluence`. Used for: procedure page title/URL/last-updated in the Context Pack (P0), workpaper page per run (P1), demo loader seeding 3 procedure pages.
- Not requested: `write:space:confluence` — so the demo loader writes pages into an **existing** space (setting `confluenceSpaceKey`, default `RT`). Create a Confluence space with key `RT` (or tell me another key) before "Load demo scenario".
- Please confirm with `forge lint` before the first deploy, and install on **both Jira and Confluence** on the same site.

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
