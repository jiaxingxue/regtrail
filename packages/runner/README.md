# @regtrail/runner

The RegTrail portable runner. It connects **outbound only** to the RegTrail gateway (like a GitHub Actions
self-hosted runner), loads the population from a local data source, runs the cited rule packs from
`@regtrail/rules` on that machine, and sends back a **signed** result holding only aggregates, rule outcomes,
tokenized case refs and hashes. Consumer data never leaves the runner.

Protocol: [`contracts/job-protocol.md`](../../contracts/job-protocol.md).

> Not legal advice: validate rule packs with your compliance team.

## Run it on a laptop (PowerShell, from the repo root)

An admin creates a registration token in RegTrail Admin (Runners → Create registration token). It is shown once,
can be used once, and expires after 24 hours.

```powershell
npm ci
npm run build
node packages/runner/dist/src/cli.js register --gateway https://regtrail-gw-chris.fly.dev --token <rtr_token> --name "Kestrel runner (laptop)" --attestation partner-attested --connector files --disputes .\kestrel-disputes.csv
node packages/runner/dist/src/cli.js start
```

`register` writes `runner.config.json` (git-ignored, file mode 0600 on macOS/Linux) with the gateway URL, runner ID,
runner key and connector settings. The key is never printed. To keep the token out of your shell history, set
`$env:REGTRAIL_REGISTRATION_TOKEN` instead of passing `--token`.

`start` polls the gateway, heartbeats while a job runs, and logs job IDs, row counts and summary counts only.
Press Ctrl-C to stop (twice to force). If the gateway answers 401 (runner revoked or unknown), the runner stops with
"re-register this runner" and exit code 2.

### Connectors

| Connector  | Flags                                                                                               |
| ---------- | --------------------------------------------------------------------------------------------------- |
| `files`    | `--disputes <file.csv\|file.parquet> [--complaints <file>] [--mapping mapping.json]` (DuckDB)       |
| `postgres` | `--disputes-table <schema.table> [--complaints-table …] [--pg-url-env REGTRAIL_PG_URL] [--mapping …]` |
| `demo`     | Synthetic Ridgeline data from `@regtrail/runner/demo` (used by the gateway's embedded runner)       |

Flags passed to `start` override the connector settings saved by `register`.

Postgres: the connection URL is read from an environment variable (default `REGTRAIL_PG_URL`) and never stored.
Queries are parameterized and run inside a `READ ONLY` transaction; give the runner a read-only role and a
tokenized view.

```powershell
$env:REGTRAIL_PG_URL = "postgres://readonly_user:<password>@localhost:5432/disputes"
node packages/runner/dist/src/cli.js start --connector postgres --disputes-table regtrail.v_disputes
```

### Mapping file

Maps canonical fields (see [`contracts/population.schema.json`](../../contracts/population.schema.json)) to your
source columns. Fields you leave out are matched by name (`caseRef` matches `caseRef`, `case_ref` or `CaseRef`);
optional fields with no column become `null` (rules then report `needs-data`).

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

Values are normalized: dates to `YYYY-MM-DD` (also accepts timestamps and `MM/DD/YYYY`), money to integer cents,
booleans from `true/false/yes/no/1/0`, empty cells to `null`. Case refs must already be tokenized
(`KST-2b8c44`, `CMP-81f0a2`).

### PII screen

Before any row is normalized, the connector rejects the source if a column is named like a consumer identifier
(name, email, card number/PAN, account number, SSN, phone, address, date of birth) or if any value looks like an
email address or a card number (13–19 digits passing the Luhn check). The error names the column and row, never the
value.

## Library API (used by the gateway)

```ts
import { startRunner, HttpJobSource, createFilesConnector, signResult, verifyResultSignature } from '@regtrail/runner';
```

- `startRunner({ source, connector, identity, runnerKey, evaluate, ... })` — the poll loop. The gateway's embedded
  demo runner passes its own in-process `JobSource`.
- `HttpJobSource`, `register` — the remote side of the protocol.
- `deriveRunnerKey`, `signResult`, `verifyResultSignature`, `signRequest`, `verifyRequestSignature`,
  `canonicalJson`, `backoffDelay` — shared with the gateway for verification.
- `createFilesConnector`, `createPostgresConnector`, `screenForPii`.

Retries: network errors and 5xx (including Fly 502s during deploys) back off exponentially with full jitter
(`random(0, min(60 s, 1 s × 2^n))`), and the counter resets after any successful poll.

## Tests

`npm test` from the repo root. The Postgres tests run when `REGTRAIL_TEST_PG_URL` is set (CI provides a Postgres 16
service container) and are skipped otherwise.
