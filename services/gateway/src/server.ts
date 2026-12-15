/**
 * Production entry point: `node services/gateway/dist/src/server.js`.
 * Wires the real @regtrail/rules, @regtrail/runner and @regtrail/runner/demo. They are loaded dynamically so
 * the gateway still starts (and reports clearly) if a package is missing an export.
 */
import type { DataConnector, RulesApi } from '@regtrail/contracts';
import { createGateway, GATEWAY_VERSION } from './app.js';
import { loadConfig } from './config.js';
import type { EmbeddedRunnerDeps, StartRunnerFn } from './embedded.js';
import { createLogger, errFields, type Logger } from './log.js';

export { GATEWAY_VERSION };

const RULES_FNS: (keyof RulesApi)[] = [
  'listRulePacks',
  'getRule',
  'defaultCalendar',
  'addBusinessDays',
  'businessDaysBetween',
  'parseScope',
  'evaluate',
  'mergeComputations',
  'canonicalJson',
  'sha256',
  'resultHash',
  'riskTier',
  'seededSample',
];

/** Accepts a module that exports the RulesApi functions directly, as `rules`, or as `default`. */
export function pickRulesApi(mod: Record<string, unknown>): RulesApi | null {
  for (const cand of [mod, mod.rules, mod.default, mod.rulesApi]) {
    if (
      cand &&
      typeof cand === 'object' &&
      RULES_FNS.every((k) => typeof (cand as Record<string, unknown>)[k] === 'function')
    ) {
      return cand as RulesApi;
    }
  }
  return null;
}

// Variable specifiers keep tsc from resolving package typings that may not be built yet.
const RULES_PKG = '@regtrail/rules';
const RUNNER_PKG = '@regtrail/runner';
const DEMO_PKG = '@regtrail/runner/demo';

export async function loadRules(): Promise<RulesApi> {
  const mod = (await import(RULES_PKG)) as Record<string, unknown>;
  const api = pickRulesApi(mod);
  if (!api) {
    const missing = RULES_FNS.filter((k) => typeof mod[k] !== 'function');
    throw new Error(`@regtrail/rules does not implement RulesApi yet (missing: ${missing.join(', ')})`);
  }
  return api;
}

export async function loadEmbeddedRunner(log: Logger): Promise<EmbeddedRunnerDeps | null> {
  try {
    const runner = (await import(RUNNER_PKG)) as { startRunner?: StartRunnerFn; RUNNER_VERSION?: string };
    const demo = (await import(DEMO_PKG)) as { createDemoConnector?: (o?: { seed?: string }) => DataConnector };
    if (typeof runner.startRunner !== 'function' || typeof demo.createDemoConnector !== 'function') {
      log.error(
        'embedded runner unavailable: @regtrail/runner startRunner or @regtrail/runner/demo createDemoConnector missing',
      );
      return null;
    }
    const createDemoConnector = demo.createDemoConnector;
    return {
      startRunner: runner.startRunner,
      createConnector: () => createDemoConnector(),
      version: runner.RUNNER_VERSION ?? '0.0.0',
    };
  } catch (e) {
    log.error('embedded runner unavailable', errFields(e));
    return null;
  }
}

export async function main(): Promise<void> {
  const log = createLogger({ base: { svc: 'regtrail-gateway' } });
  const config = loadConfig();
  const rules = await loadRules();
  const embedded = config.embeddedRunner ? await loadEmbeddedRunner(log) : null;
  const gw = createGateway(config, { rules, embedded, log });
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

const isMain = process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href;
if (isMain) {
  main().catch((e) => {
    console.error(JSON.stringify({ level: 'error', msg: 'gateway failed to start', ...errFields(e) }));
    process.exit(1);
  });
}
