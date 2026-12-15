# RegTrail spike results

Date/time (PT): Mon Dec 14, 2026, 02:51
Demo site URL: https://one-atlas-kcud.atlassian.net (expires 2027-03-14)
Gateway URL: https://regtrail-gw-chris.fly.dev (Fly.io, sjc)
Forge app ID: ari:cloud:ecosystem::app/574479d2-293a-4abd-9cfd-382118888bec (dev env, app version 2.0.0)
Forge CLI version: 16.1.0 (Node 24.24.0). CLI 14.2.0 rejected jsonRpcTransport.pushNotifications

| # | Spike | Result (pass / fail / partial) | Notes (exact errors, what worked) |
|---|---|---|---|
| K8 | Remote agent: assign → reply/comment | PASS | Agent listed in assignee? Reply in agent panel? Comment? GETTASK_WRAP needed? |
| K8 | Fixtures downloaded to `fixtures/` | PASS | installed.json, a2a-SendMessage.json, a2a-GetTask.json | File names |
| K11 | Laptop runner result via @mention | PASS | Dec 14 03:56 PT. Jira @mention -> A2A -> Fly gateway -> laptop runner (outbound long-poll) -> result posted to RT-1. | |
| K10 | invokeRemote from Rovo action (RegTrail Assistant) | PASS | Dec 14 04:07 PT. Rovo Chat -> RegTrail Assistant -> run-test action -> invokeRemote('gateway', {path:'/api/run'}) -> gateway returned R-5743; system-token comment on RT-1 = 201. | Path received by gateway (`receivedPath`)? Comment with system token? |
| K10 | Scheduled trigger hit `/api/monitor` | | Time seen in fly logs |
| K7 | Built-in agent assignable (Work items surface) | | |
| K9 | Production + non-contributor (do on Wed) | | |
| K2 | JSM partner orgs isolated (do on Mon/Tue) | | |
| K5 | graph:connector (later) | | |

## Decision (Mon Dec 14, noon)
- Level chosen: L1 / L2 / L3
- Bonus write-up focus:
- Manifest locked (commit hash):


## K8 findings (from real fixtures, Dec 14)
- Deploy needed `forge deploy --approve SYSTEM_USER_CHANGE_RULE` (agentConnector changes the app system user).
- Assigned RT-1 (team-managed software space "RegTrail", key RT) to RegTrail Test Runner. Gateway: comment POST 201 (user token), push callback 202, Jira GetTask ~2 s later.
- SendMessage: header `a2a-version: 1.0`; `params.message.role = ROLE_USER`; `contextId: ""` and `taskId: ""` for a new assignment.
  - parts[0].text: "You have been assigned to a work item \"<summary>\". Analyze the details of the work item and get started."
  - parts[1].data: `userAccountId`, `agentAccountId`, `issue.id`, `issue.fields.key`, `issue.fields.summary`, `issue.fields.description`, `invocationType`.
  - parts[2].data.browsingContext: `{ url, product }` (metadata mediaType application/vnd.atlassian.rovo.browsing-context+json).
  - params.configuration: `returnImmediately: true`, `taskPushNotificationConfig { id, url (https://a2a.atlassian.com/v1/forge/callback/push/<cloudId>/<uuid>), authentication.scheme: ForgeToken }`.
- GetTask: `params { tenant: "", id: <taskId> }`.
- FIT: `iss forge/invocation-token`; `aud ari:cloud:ecosystem::app/<id>`; `app.apiBaseUrl` = https://api.atlassian.com/ex/jira/<cloudId>; `app.module.type rovo:agentConnector`; `context.cloudId`; `principal` = invoking user accountId.
- Install event body: `id` (installationId), `context` (ari:cloud:jira::site/<cloudId>), `installerAccountId`, `app{id,name,ownerAccountId,version}`, `environment.id`, `permissions{scopes, external.fetch.backend}`.
- CONFIRMED: final message shows in the work item's **Agent sessions** panel ("RegTrail Test Runner session complete") with the UNWRAPPED GetTask result (GETTASK_WRAP=false is correct).
- Assignee field shows "RegTrail Test Runner with Jiaxing Xue" (agent co-assigned with the invoking human).
- Agent session reply is marked "Only visible to you" -> the public result must ALSO be posted as a Jira comment (gateway does both).
- Decision: L1 (remote agent) is viable.
- Ops: Fly machine was asleep and was woken by the first request (PM03/PC01 errors during boot). Check `fly status`; must stay always-on.

## K11 findings (Dec 14)
- ISSUE_COMMENT_MENTION text part is generic: "You have been mentioned in a comment on a work item \"<summary>\". Analyze the details of the work item and get started." The user's comment body is in the DATA part, so scope parsing must read the data part (gateway fixed to search text + all data parts).
- Runner received { request, issueKey: RT-1 }, scanned local CSV, returned summary only (aggregates + case tokens).
- Fly TRIAL accounts stop machines after 5 min ("Trial machine stopping") -> 502s + lost in-memory jobs. Fixed by adding a card (Free plan). REQUIREMENT for full gateway: persist tasks/jobs in SQLite on /data so restarts/deploys never lose work; runners must tolerate 502/connection resets (retry with backoff).
- `fly deploy` restarts the machine; in-flight long-polls are cut (expected).

## K10 findings (Dec 14)
- Agent must be selected via the Rovo chat agent switcher ("Rovo ⌄" -> RegTrail Assistant); default Rovo does not see app actions.
- invokeRemote from a Forge function: first arg = REMOTE key ('gateway'); `path` is appended directly to remotes[].baseUrl -> gateway received exactly `/api/run` (no endpoint route prefix).
- Gateway posted a Jira comment with `x-forge-oauth-system` (app system token) -> 201. FIT `app.apiBaseUrl` present.
- Action input `issueKey` was filled by Rovo from chat context (RT-1).
- Rovo offered follow-ups ("What's the run status now?") -> full build needs get-run / get-run-status actions so the agent never guesses.

## Decision (Mon Dec 14, 04:15 PT)
- Level chosen: **L1** (remote agent via rovo:agentConnector) with **L2** (built-in rovo:agent + invokeRemote) also proven. Both entry points ship.
- Bonus write-up focus: Best Agents (Rovo / Assignable).
- Remaining spikes: K7 (built-in agent assignable via Studio Work items surface), K9 (production + non-contributor, Wed), K2 (JSM partner orgs), K5 (graph:connector).
