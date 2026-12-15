/** Thrown on HTTP 401 from the gateway: the runner must stop and be re-registered. Never retried. */
export class RunnerAuthError extends Error {
  constructor(message = 'Gateway rejected this runner (401): re-register this runner') {
    super(message);
    this.name = 'RunnerAuthError';
  }
}

/** Heartbeat/result got 409: the lease was lost (job reassigned or canceled). Stop working on the job. */
export class LeaseLostError extends Error {
  constructor(message = 'Lease lost (409): the job was reassigned or canceled') {
    super(message);
    this.name = 'LeaseLostError';
  }
}

/** Non-2xx response from the gateway (other than 401/409). `retryable` for 5xx and 429. */
export class GatewayHttpError extends Error {
  readonly status: number;
  readonly code: string | undefined;
  readonly retryable: boolean;
  constructor(status: number, path: string, code?: string) {
    super(`Gateway returned HTTP ${status}${code ? ` (${code})` : ''} for ${path}`);
    this.name = 'GatewayHttpError';
    this.status = status;
    this.code = code;
    this.retryable = status >= 500 || status === 429 || status === 408;
  }
}

/**
 * An error whose message is known to contain no consumer data (no row values) and may therefore be logged and sent
 * to the gateway in a `fail` call. Connectors throw these; anything else is reported with a generic message.
 */
export class SafeRunnerError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'SafeRunnerError';
    this.code = code;
  }
}

/** Message safe to log or send: SafeRunnerError messages verbatim, otherwise a fallback plus the error class name. */
export function safeErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof SafeRunnerError || err instanceof GatewayHttpError || err instanceof LeaseLostError) {
    return err.message;
  }
  if (err instanceof RunnerAuthError) return err.message;
  const name = err instanceof Error ? err.name : typeof err;
  return `${fallback} (${name})`;
}

/** Network-level failure description without payloads (e.g. ECONNRESET). */
export function networkErrorCode(err: unknown): string {
  if (err instanceof GatewayHttpError) return `HTTP_${err.status}`;
  const e = err as { code?: unknown; cause?: { code?: unknown }; name?: unknown };
  if (e && typeof e.cause === 'object' && e.cause && typeof e.cause.code === 'string') return e.cause.code;
  if (e && typeof e.code === 'string') return e.code;
  if (e && typeof e.name === 'string') return e.name;
  return 'UNKNOWN';
}
