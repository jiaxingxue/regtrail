import crypto from 'node:crypto';

/** Gateway configuration, read from the environment (see README). Secrets are never logged. */
export interface GatewayConfig {
  port: number;
  dataDir: string;
  /** ari:cloud:ecosystem::app/<uuid> — the FIT audience. */
  forgeAppId: string;
  /** Master key for derived runner keys (job-protocol.md §1). */
  runnerKey: string;
  /** True when RUNNER_KEY was not set and an ephemeral random master is in use. */
  runnerKeyEphemeral: boolean;
  debugKey: string;
  nodeEnv: string;
  publicUrl: string;
  /** EMBEDDED_RUNNER=off disables the in-process demo runner. */
  embeddedRunner: boolean;
  /** Job lease length (job-protocol.md §4). */
  leaseMs: number;
  maxAttempts: number;
  /** Job timeout after issuedAt. */
  jobTimeoutMs: number;
  /** A queued job not claimed within this window fails the run with RUNNER_OFFLINE. */
  claimTimeoutMs: number;
  /** A registered runner not seen within this window is offline at routing time. */
  runnerOfflineMs: number;
  sweepIntervalMs: number;
  /** Max wait for one long-poll (seconds). */
  maxPollWaitSeconds: number;
}

export const DEFAULT_PUBLIC_URL = 'https://regtrail-gw-chris.fly.dev';

export function loadConfig(
  env: Record<string, string | undefined> = process.env,
  overrides: Partial<GatewayConfig> = {},
): GatewayConfig {
  const runnerKey = env.RUNNER_KEY ?? '';
  const cfg: GatewayConfig = {
    port: Number(env.PORT ?? 8080),
    dataDir: env.DATA_DIR ?? './data',
    forgeAppId: env.FORGE_APP_ID ?? '',
    runnerKey: runnerKey || crypto.randomBytes(32).toString('base64url'),
    runnerKeyEphemeral: !runnerKey,
    debugKey: env.DEBUG_KEY ?? '',
    nodeEnv: env.NODE_ENV ?? 'development',
    publicUrl: env.GATEWAY_PUBLIC_URL ?? DEFAULT_PUBLIC_URL,
    embeddedRunner: (env.EMBEDDED_RUNNER ?? 'on').toLowerCase() !== 'off',
    leaseMs: 60_000,
    maxAttempts: 3,
    jobTimeoutMs: 10 * 60_000,
    claimTimeoutMs: 60_000,
    runnerOfflineMs: 90_000,
    sweepIntervalMs: 5_000,
    maxPollWaitSeconds: 25,
    ...overrides,
  };
  return cfg;
}
