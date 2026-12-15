# Gateway ↔ Runner job protocol (v1)

COORDINATOR-OWNED. Types live in `contracts/types.ts` (`JobSpec`, `RunnerResult`, `SignedRunnerResult`).

Runners connect **outbound only** (like GitHub Actions self-hosted runners). All bodies are JSON. All timestamps ISO-8601 UTC.

## 1. Keys

- **Registration token** (`rtr_…`, 32 random bytes base64url): created by an admin in RegTrail Admin (`POST /api/runners`), shown once, single use, expires after 24 h. Gateway stores only `sha256(token)`.
- **Runner key** (`rk_…`): derived, never stored: `runnerKey = base64url(HMAC-SHA256(RUNNER_KEY, "runner:" + runnerId + ":" + keyVersion))`. `RUNNER_KEY` is the gateway's Fly secret (master). Rotating = bump `keyVersion` (re-register). Revocation = runner `status = 'revoked'`.
- In dev/tests with no `RUNNER_KEY`, the gateway uses an ephemeral random master and logs a warning (never the value).
- The runner stores `{gatewayUrl, runnerId, runnerKey}` in `runner.config.json` (git-ignored, file mode 0600).

## 2. Request authentication (every call after register)

Headers:
```
X-RegTrail-Runner: <runnerId>
X-RegTrail-Timestamp: <unix seconds>
X-RegTrail-Signature: hex(HMAC-SHA256(runnerKey, `${method}\n${pathWithQuery}\n${timestamp}\n${sha256hex(body or "")}`))
```
Gateway rejects with **401** if the runner is unknown/revoked, the signature is wrong, or `|now - timestamp| > 300 s`. Keys never appear in headers, URLs or logs.

## 3. Endpoints

### `POST /runner/register`
Body: `{ registrationToken, name, version, attestation: 'bank-executed'|'partner-attested'|'demo', connector: 'files'|'postgres'|'demo' }`
→ `200 { runnerId, runnerKey, tenantId, partners: PartnerId[], pollIntervalMs, leaseMs }`
→ `401` bad/used/expired token. The admin chose `partners` and `attestation` ceiling when creating the token; a runner cannot widen them (`demo` is only allowed for the embedded runner).

### `GET /runner/poll?wait=20`
Long-poll up to `wait` seconds (max 25). Updates `lastSeenAt`.
→ `200 { job: JobSpec, leaseId, leaseExpiresAt }` — the job is now leased to this runner.
→ `204` nothing to do.
Only jobs whose `tenantId` matches the runner's tenant **and** whose partners ⊆ runner.partners are offered.

### `POST /runner/jobs/:jobId/heartbeat`
Body `{ leaseId }` → `200 { leaseExpiresAt }` (extends by `leaseMs`, default 60 s). `409` lease lost (job reassigned or canceled): stop work.
Runners heartbeat every `leaseMs / 3`.

### `POST /runner/jobs/:jobId/result`
Body: `SignedRunnerResult` + `{ leaseId }`.
Gateway verifies, in order:
1. the lease is current and belongs to this runner (`409` otherwise);
2. `signature == HMAC-SHA256(runnerKey, canonicalJson(result))` (`422 SIGNATURE_INVALID` otherwise);
3. `result.jobId`, `computation.runId`, `computation.scope` and partners match what the gateway issued (`422` otherwise — "the gateway rejects results for scopes it didn't issue");
4. `resultHash` recomputes (`422` otherwise);
5. `attestation` ≤ the runner's registered attestation.
→ `200 { accepted: true, runId }`. Idempotent: re-posting the same accepted result returns 200.

### `POST /runner/jobs/:jobId/fail`
Body `{ leaseId, code, message }` (`message` must not contain consumer data). → `200`. The job is retried if `attempt < maxAttempts`.

## 4. Job lifecycle (gateway, persisted in SQLite)

```
queued ──poll──► leased ──result──► done
   ▲               │ lease expired / fail (attempt < 3)
   └───────────────┘
leased/queued ──(attempt ≥ 3 | timeout)──► failed      queued ──CancelTask──► canceled
```
- `leaseMs` 60 000; max attempts 3; job timeout 10 min after `issuedAt`.
- A sweeper (every 5 s, plus once at startup) re-queues expired leases. **On gateway restart nothing is lost**: queued/leased jobs are in SQLite; leases simply expire and are re-offered.
- **Routing:** for each partner in the scope pick the active registered runner covering that partner (highest priority, then most recently seen). Partners with no registered runner go to the **embedded demo runner** if the tenant has `demoRunnerEnabled` (default true). One job per runner; the run completes when all its jobs are done; `rules.mergeComputations` merges them.
- **Offline:** if a routed runner has `lastSeenAt` older than 90 s when the job is created, or the job is not claimed within 60 s, the run fails with `RUNNER_OFFLINE` and the agent reply says e.g. "Kestrel runner offline since 3:02 pm PT".

## 5. Runner behavior

- Poll loop with **exponential backoff + full jitter** on network errors, 5xx (incl. Fly 502) and connection resets: `delay = random(0, min(60 s, 1 s × 2^n))`; reset `n` after any 2xx/204.
- `401` → stop and print "re-register this runner" (no retry storm).
- On job: heartbeat in the background, load the population through the configured **connector** (`files` | `postgres` | `demo`) using a **mapping file** to the canonical schema (`population.schema.json`), call `rules.evaluate`, sign, post the result. Only the `RunnerResult` leaves the machine.
- `populationQueryHash` = sha256(canonicalJson({connector, source identifier, mapping hash, PopulationSpec})) — never row data.

## 6. Embedded mode

The gateway starts the same runner code in-process (`runnerId = 'embedded-demo'`, `attestation = 'demo'`, `connector = 'demo'`) against an in-process `JobSource` implementation of the queue (same lease/heartbeat/result semantics, same signature check with its derived key). That way restarts resume embedded jobs exactly like remote ones.

```ts
export interface JobSource {
  claim(runnerId: string, waitMs: number): Promise<{ job: JobSpec; leaseId: string; leaseExpiresAt: string } | null>;
  heartbeat(jobId: string, leaseId: string): Promise<{ leaseExpiresAt: string }>;
  submit(jobId: string, leaseId: string, signed: SignedRunnerResult): Promise<{ accepted: true; runId: string }>;
  fail(jobId: string, leaseId: string, code: string, message: string): Promise<void>;
}
```
`@regtrail/runner` exports `HttpJobSource` (remote) and `startRunner({ source: JobSource, connector, identity, key })`; the gateway provides its own `JobSource`.

## 7. Rejection codes
`401 UNAUTHENTICATED` (request signature / unknown or revoked runner), `409 LEASE_LOST`, `422 SIGNATURE_INVALID`, `422 SCOPE_MISMATCH`, `422 RESULT_HASH_MISMATCH`, `422 ATTESTATION_INVALID`.
