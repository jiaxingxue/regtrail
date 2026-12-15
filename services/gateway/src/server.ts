/**
 * Production entry point: `node services/gateway/dist/src/server.js`.
 * Wires the REAL @regtrail/rules, @regtrail/runner (startRunner + error classes) and @regtrail/runner/demo.
 * Tests use fakes through createGateway(config, deps) instead.
 */
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { rules } from '@regtrail/rules';
import { GatewayHttpError, LeaseLostError, RUNNER_VERSION, RunnerAuthError, startRunner } from '@regtrail/runner';
import { createDemoConnector } from '@regtrail/runner/demo';
import { createGateway, GATEWAY_VERSION, type GatewayDeps } from './app.js';
import { loadConfig, type GatewayConfig } from './config.js';
import type { EmbeddedRunnerDeps } from './embedded.js';
import type { JobError } from './jobs/queue.js';
import { createLogger, errFields, type Logger } from './log.js';

export { GATEWAY_VERSION };

/** Queue errors → the runner's error classes, so the embedded runner behaves exactly as over HTTP. */
export function mapJobError(e: JobError): Error {
  if (e.status === 409) return new LeaseLostError(e.message);
  if (e.status === 401) return new RunnerAuthError(e.message);
  return new GatewayHttpError(e.status, 'embedded', e.code);
}

export const embeddedRunnerDeps: EmbeddedRunnerDeps = {
  startRunner,
  createConnector: () => createDemoConnector(),
  version: RUNNER_VERSION,
  mapError: mapJobError,
};

/** Production dependencies: real rules + real embedded runner (unless EMBEDDED_RUNNER=off). */
export function productionDeps(config: GatewayConfig, log: Logger): GatewayDeps {
  return { rules, embedded: config.embeddedRunner ? embeddedRunnerDeps : null, log };
}

export async function main(): Promise<void> {
  const log = createLogger({ base: { svc: 'regtrail-gateway' } });
  const config = loadConfig();
  const gw = createGateway(config, productionDeps(config, log));
  const server = gw.app.listen(config.port, () => {
    log.info('gateway listening', {
      port: config.port,
      version: GATEWAY_VERSION,
      dataDir: config.dataDir,
      embeddedRunner: gw.ctx.embeddedRunnerStatus(),
      env: config.nodeEnv,
    });
  });
  // Long-polls are up to 25 s.
  server.keepAliveTimeout = 65_000;
  server.requestTimeout = 60_000;
  const shutdown = (signal: string) => {
    log.info('shutting down', { signal });
    server.close();
    const force = setTimeout(() => process.exit(0), 10_000);
    force.unref();
    gw.close().then(
      () => process.exit(0),
      (e) => {
        log.error('shutdown error', errFields(e));
        process.exit(1);
      },
    );
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

// pathToFileURL handles Windows paths (C:\\...) that a plain `file://` prefix would mangle.
const isMain = !!process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) {
  main().catch((e) => {
    console.error(JSON.stringify({ level: 'error', msg: 'gateway failed to start', ...errFields(e) }));
    process.exit(1);
  });
}
