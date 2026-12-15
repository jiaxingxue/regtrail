// @regtrail/runner — portable runner: outbound polling, signed results, data connectors (files, postgres).
// Protocol: contracts/job-protocol.md. The demo connector lives in '@regtrail/runner/demo' (WP3).
export { RUNNER_VERSION } from './version.js';
export {
  startRunner,
  populationQueryHash,
  type RunnerIdentity,
  type RunnerHandle,
  type RunnerLogger,
  type RunnerStopReason,
  type StartRunnerOptions,
} from './runner.js';
export { HttpJobSource, register } from './http-source.js';
export { RunnerAuthError, LeaseLostError, GatewayHttpError, SafeRunnerError } from './errors.js';
export {
  deriveRunnerKey,
  signResult,
  verifyResultSignature,
  signRequest,
  verifyRequestSignature,
  MAX_REQUEST_SKEW_SECONDS,
} from './signing.js';
export { canonicalJson, sha256Hex } from './canonical.js';
export { backoffDelay } from './backoff.js';
export { createFilesConnector } from './connectors/files.js';
export { createPostgresConnector } from './connectors/postgres.js';
export { screenForPii } from './connectors/pii.js';
export { filterPopulation } from './connectors/normalize.js';
export type { MappingFile, MappingEntry } from './connectors/mapping.js';
