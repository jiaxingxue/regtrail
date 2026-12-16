# RegTrail runner guide

A **runner** executes RegTrail rule packs where the data lives: on a bank server, at a fintech partner, at a testing firm, or on a laptop for the demo. It connects **outbound only** to the RegTrail gateway (like a self-hosted CI runner), so you open no inbound ports. It reads the population from a local source, runs `@regtrail/rules` on that machine, and returns a **signed** result with only aggregates, rule outcomes, tokenized case refs and hashes.

> Not legal advice: validate rule packs with your compliance team. The demo files below are synthetic and fictional.

Protocol details: [`contracts/job-protocol.md`](../contracts/job-protocol.md). CLI reference: [`packages/runner/README.md`](../packages/runner/README.md).

## Demo: run a laptop runner as "Kestrel" (about 5 minutes)

This shows the **partner-attested** path: Kestrel Card runs the test on its own machine, and Jira shows the result labelled `partner-attested` instead of `demo`.

### 1. Create a registration token (RegTrail Admin)

1. In Jira, go to **Jira settings ⚙ → Marketplace apps → RegTrail Admin → Runners**.
2. Click **Create registration token** and fill in:
   - Name: `Kestrel laptop`;
   - Partners: **Kestrel Card**;
   - Attestation: `partner-attested`.
3. Copy the token (`rtr_…`). It is shown **once**, works **once** and expires after **24 hours**. Treat it like a password: don't paste it into tickets or chat.

The partners covered by the runner come from the token, so a Kestrel runner never receives Pinecone or Larkspur jobs.

### 2. Install and register (PowerShell, one command per line)

You need Git and Node 24.

```powershell
git clone https://github.com/jiaxingxue/regtrail.git
cd regtrail
npm ci
npm run build
$env:REGTRAIL_REGISTRATION_TOKEN = Read-Host "Registration token"
node packages/runner/dist/src/cli.js register --gateway https://regtrail-gw-chris.fly.dev --name "Kestrel laptop" --attestation partner-attested --connector files --disputes packages\runner\demo\data\kestrel-disputes-nov2026.csv --complaints packages\runner\demo\data\kestrel-complaints-q4-2026.csv --mapping packages\runner\demo\data\mapping.example.json
Remove-Item Env:REGTRAIL_REGISTRATION_TOKEN
```

You can pass `--token <rtr_token>` instead of the environment variable, but then the token ends up in your shell history.

`register` writes `runner.config.json` in the current folder. The file holds the gateway URL, runner ID, runner key and connector settings, is git-ignored, and has mode 0600 on macOS and Linux. The runner key is never printed.

### 3. Start the runner

```powershell
node packages/runner/dist/src/cli.js start --connector files --disputes packages\runner\demo\data\kestrel-disputes-nov2026.csv --mapping packages\runner\demo\data\mapping.example.json
```

Flags passed to `start` override the connector settings saved by `register`, so `node packages/runner/dist/src/cli.js start` alone also works.

**Expected:**
- In RegTrail Admin → Runners, click **Refresh**: `Kestrel laptop` is **online**, with attestation `partner-attested`.
- The runner logs only job IDs, row counts and summary counts.

### 4. Run a test on the laptop

In Jira, @mention the Test Runner on a Test Request: `@RegTrail Test Runner test RE2 for Kestrel since Nov 1`. Or assign a Kestrel Test Request to **RegTrail Test Runner**.

**Expected:**
- The runner window shows the job being claimed and completed.
- The Jira comment and the Agent sessions reply show runner **Kestrel laptop** and the attestation **partner-attested**.
- Jobs for other partners still go to the embedded demo runner.
- While this runner is registered for Kestrel, **all** Kestrel jobs go to it, including the daily monitor and hourly radar sweeps. Its data window (November only in the demo file) then feeds Kestrel's monitoring; earlier months of the Hub trend are kept from previous runs. Revoke the runner when the demo is done (step 5).
- If the agent asks a question, answer with the **paper-plane** button in the session's reply box. "Refine in Chat" opens Rovo Chat instead.
- Comments posted by RegTrail appear after a page refresh (normal for comments added through the Jira API).

### 5. Stop or revoke

- Press **Ctrl-C** to stop the runner (press it twice to force). If you stop it, Kestrel runs report the runner as offline (for example "Kestrel laptop offline since 3:02 pm PT") rather than silently switching to demo data. Revoke the runner to send Kestrel back to the demo runner.
- To revoke the runner, click **Revoke** in RegTrail Admin → Runners. Its next request gets 401, and it exits with "re-register this runner" (exit code 2).

## Connectors

| Connector | Source | Flags |
|---|---|---|
| `files` | CSV or Parquet, read with DuckDB | `--disputes <file> [--complaints <file>] [--mapping mapping.json]` |
| `postgres` | A Postgres table or view | `--disputes-table <schema.table> [--complaints-table <schema.table>] [--pg-url-env REGTRAIL_PG_URL] [--mapping mapping.json]` |
| `demo` | Synthetic Ridgeline data (used by the gateway's embedded runner) | — |

### Postgres

The runner reads the connection URL from an environment variable (default `REGTRAIL_PG_URL`). The URL is never written to `runner.config.json`, never sent to the gateway and never logged. Queries are parameterized and run inside a `READ ONLY` transaction.

```powershell
$env:REGTRAIL_PG_URL = Read-Host "Postgres URL (read-only role)"
node packages/runner/dist/src/cli.js start --connector postgres --disputes-table regtrail.v_disputes --complaints-table regtrail.v_complaints
```

Recommended setup:
- a **read-only role** with `SELECT` on a curated, **tokenized view** (`regtrail.v_disputes`), not on the raw case tables;
- only the fields the rule packs need (see the canonical fields below);
- tokenized case refs in the view (for example a keyed hash of the internal case ID, with the `KST-` prefix).

Snowflake, BigQuery and SQL Server connectors are on the roadmap.

## Mapping files

A mapping file tells the connector which source column holds each canonical field. The canonical fields are defined in [`contracts/population.schema.json`](../contracts/population.schema.json). Fields you leave out are matched by name (`caseRef` matches `caseRef`, `case_ref` or `CaseRef`). Optional fields with no column become `null`, and rules that need them report `needs-data` instead of guessing.

```json
{
  "disputes": {
    "caseRef": "ref",
    "partnerId": "program",
    "amountCents": { "column": "amount_usd", "unit": "dollars" },
    "noticeReceivedDate": "notice_dt"
  },
  "complaints": { "complaintRef": "cmp_ref" }
}
```

- `packages/runner/demo/data/mapping.example.json` maps every field one-to-one for the demo CSVs.
- Values are normalized:
  - dates to `YYYY-MM-DD` (timestamps and `MM/DD/YYYY` are also accepted);
  - money to integer cents;
  - booleans from `true/false/yes/no/1/0`;
  - empty cells to `null`.
- Case refs must already be tokenized (`KST-2b8c44`, `CMP-81f0a2`).
- The mapping file's hash is part of the population query hash, so a mapping change shows up in the run record.

## PII screen

Before the connector normalizes any row, it rejects the whole source if:
- a column is named like a consumer identifier (name, email, card number/PAN, account number, SSN, phone, address, date of birth); or
- any value looks like an email address or a card number (13–19 digits that pass the Luhn check).

The error names the column and row, never the value. Remove or tokenize the column in your view and run again.

## What leaves the machine

| Leaves (signed, to the gateway) | Stays on the machine |
|---|---|
| Per-rule counts (pass / fail / n/a / needs-data) and pass rates | All rows of the source data |
| Tokenized case refs of exceptions (`KST-…`) with dates and amounts needed to explain the exception | Consumer names, card numbers, account numbers, emails, addresses |
| Row count, as-of watermark, population query hash (a hash of the connector, source identifier, mapping hash and population spec, never row data), result hash | The Postgres URL and any credentials |
| Runner ID, runner version, attestation label, HMAC signature | The runner key (it signs requests and results but is never sent) |

Every runner request is signed with the per-runner key (method, path, timestamp, body hash). Every result is signed over its canonical JSON. The gateway rejects a result whose signature, scope, result hash or attestation label doesn't match the job.

## Networking

- Only outbound HTTPS to the gateway (`https://regtrail-gw-chris.fly.dev`): long-poll, heartbeat, result.
- Network errors and 5xx responses (including 502s while the gateway is redeploying) back off exponentially with full jitter, up to 60 s between attempts. The counter resets after any successful poll.

Not legal advice: validate rule packs with your compliance team.
