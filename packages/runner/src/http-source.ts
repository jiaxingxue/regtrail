import type { AttestationLabel, JobLease, JobSource, SignedRunnerResult } from '@regtrail/contracts';
import { GatewayHttpError, LeaseLostError, RunnerAuthError } from './errors.js';
import { signRequest } from './signing.js';
import { RUNNER_VERSION } from './version.js';

const MAX_POLL_WAIT_SECONDS = 25;
const REQUEST_TIMEOUT_MS = 30_000;

function joinUrl(gatewayUrl: string, pathWithQuery: string): URL {
  const base = new URL(gatewayUrl);
  const basePath = base.pathname.replace(/\/+$/, '');
  return new URL(basePath + pathWithQuery, base.origin);
}

async function readErrorCode(res: Response): Promise<string | undefined> {
  try {
    const body = (await res.json()) as { error?: { code?: unknown }; code?: unknown };
    const code = body?.error?.code ?? body?.code;
    return typeof code === 'string' && /^[A-Z0-9_]{1,64}$/.test(code) ? code : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Remote JobSource over the gateway's `/runner/*` HTTP API (job-protocol.md §2–§3).
 * Every request is HMAC-signed with the runner key; the key itself never appears in headers, URLs or logs.
 */
export class HttpJobSource implements JobSource {
  private readonly gatewayUrl: string;
  private readonly runnerId: string;
  private readonly runnerKey: string;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => Date;

  constructor(opts: {
    gatewayUrl: string;
    runnerId: string;
    runnerKey: string;
    fetchImpl?: typeof fetch;
    now?: () => Date;
  }) {
    this.gatewayUrl = opts.gatewayUrl;
    this.runnerId = opts.runnerId;
    this.runnerKey = opts.runnerKey;
    this.fetchImpl = opts.fetchImpl ?? ((input, init) => fetch(input, init));
    this.now = opts.now ?? (() => new Date());
  }

  private async request(method: 'GET' | 'POST', path: string, body: unknown, timeoutMs: number): Promise<Response> {
    const url = joinUrl(this.gatewayUrl, path);
    const pathWithQuery = url.pathname + url.search;
    const bodyText = body === undefined ? '' : JSON.stringify(body);
    const timestamp = Math.floor(this.now().getTime() / 1000);
    const signature = signRequest({ method, pathWithQuery, timestamp, body: bodyText, runnerKey: this.runnerKey });
    const headers: Record<string, string> = {
      'X-RegTrail-Runner': this.runnerId,
      'X-RegTrail-Timestamp': String(timestamp),
      'X-RegTrail-Signature': signature,
      accept: 'application/json',
    };
    if (body !== undefined) headers['content-type'] = 'application/json';
    const res = await this.fetchImpl(url, {
      method,
      headers,
      ...(body !== undefined ? { body: bodyText } : {}),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (res.status === 401) {
      await res.body?.cancel().catch(() => undefined);
      throw new RunnerAuthError();
    }
    return res;
  }

  async claim(_runnerId: string, waitMs: number): Promise<JobLease | null> {
    const waitSeconds = Math.max(0, Math.min(MAX_POLL_WAIT_SECONDS, Math.ceil(waitMs / 1000)));
    const path = `/runner/poll?wait=${waitSeconds}`;
    const res = await this.request('GET', path, undefined, waitSeconds * 1000 + REQUEST_TIMEOUT_MS);
    if (res.status === 204) return null;
    if (res.status !== 200) throw new GatewayHttpError(res.status, '/runner/poll', await readErrorCode(res));
    const lease = (await res.json()) as JobLease;
    if (!lease || !lease.job || typeof lease.leaseId !== 'string') {
      throw new GatewayHttpError(502, '/runner/poll', 'MALFORMED_LEASE');
    }
    return lease;
  }

  async heartbeat(jobId: string, leaseId: string): Promise<{ leaseExpiresAt: string }> {
    const path = `/runner/jobs/${encodeURIComponent(jobId)}/heartbeat`;
    const res = await this.request('POST', path, { leaseId }, REQUEST_TIMEOUT_MS);
    if (res.status === 409) throw new LeaseLostError();
    if (res.status !== 200) throw new GatewayHttpError(res.status, path, await readErrorCode(res));
    return (await res.json()) as { leaseExpiresAt: string };
  }

  async submit(jobId: string, leaseId: string, signed: SignedRunnerResult): Promise<{ accepted: true; runId: string }> {
    const path = `/runner/jobs/${encodeURIComponent(jobId)}/result`;
    const res = await this.request('POST', path, { ...signed, leaseId }, REQUEST_TIMEOUT_MS);
    if (res.status === 409) throw new LeaseLostError();
    if (res.status !== 200) throw new GatewayHttpError(res.status, path, await readErrorCode(res));
    return (await res.json()) as { accepted: true; runId: string };
  }

  async fail(jobId: string, leaseId: string, code: string, message: string): Promise<void> {
    const path = `/runner/jobs/${encodeURIComponent(jobId)}/fail`;
    const res = await this.request('POST', path, { leaseId, code, message }, REQUEST_TIMEOUT_MS);
    if (res.status === 409) throw new LeaseLostError();
    if (res.status !== 200) throw new GatewayHttpError(res.status, path, await readErrorCode(res));
    await res.body?.cancel().catch(() => undefined);
  }
}

/** One-time registration with a `rtr_…` token (job-protocol.md §3). The returned runnerKey must be stored 0600. */
export async function register(opts: {
  gatewayUrl: string;
  registrationToken: string;
  name: string;
  attestation: AttestationLabel;
  connector: string;
  fetchImpl?: typeof fetch;
}): Promise<{
  runnerId: string;
  runnerKey: string;
  tenantId: string;
  partners: string[];
  pollIntervalMs: number;
  leaseMs: number;
}> {
  const fetchImpl = opts.fetchImpl ?? ((input, init) => fetch(input, init));
  const url = joinUrl(opts.gatewayUrl, '/runner/register');
  const res = await fetchImpl(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({
      registrationToken: opts.registrationToken,
      name: opts.name,
      version: RUNNER_VERSION,
      attestation: opts.attestation,
      connector: opts.connector,
    }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (res.status === 401) {
    throw new RunnerAuthError('Registration token rejected (401): it is invalid, already used or expired');
  }
  if (res.status !== 200) throw new GatewayHttpError(res.status, '/runner/register', await readErrorCode(res));
  const body = (await res.json()) as Record<string, unknown>;
  if (typeof body.runnerId !== 'string' || typeof body.runnerKey !== 'string') {
    throw new GatewayHttpError(502, '/runner/register', 'MALFORMED_REGISTRATION');
  }
  return {
    runnerId: body.runnerId,
    runnerKey: body.runnerKey,
    tenantId: String(body.tenantId ?? ''),
    partners: Array.isArray(body.partners) ? body.partners.map(String) : [],
    pollIntervalMs: typeof body.pollIntervalMs === 'number' ? body.pollIntervalMs : 20000,
    leaseMs: typeof body.leaseMs === 'number' ? body.leaseMs : 60000,
  };
}
