import { chmod, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import type { AttestationLabel, DataConnector, RulesApi } from '@regtrail/contracts';
import { createFilesConnector } from './connectors/files.js';
import { createPostgresConnector } from './connectors/postgres.js';
import { RunnerAuthError, safeErrorMessage } from './errors.js';
import { HttpJobSource, register } from './http-source.js';
import { startRunner, type RunnerLogger } from './runner.js';
import { RUNNER_VERSION } from './version.js';

const ATTESTATIONS: readonly AttestationLabel[] = ['bank-executed', 'partner-attested', 'demo'];
const CONNECTORS = ['files', 'postgres', 'demo'] as const;
type ConnectorKind = (typeof CONNECTORS)[number];

export interface ConnectorSettings {
  kind: ConnectorKind;
  disputes?: string;
  complaints?: string;
  mapping?: string;
  /** Name of the environment variable holding the Postgres URL (the URL itself is never stored). */
  pgUrlEnv?: string;
  disputesTable?: string;
  complaintsTable?: string;
  seed?: string;
}

/** runner.config.json (git-ignored, mode 0600). */
export interface RunnerConfigFile {
  gatewayUrl: string;
  runnerId: string;
  runnerKey: string;
  runnerName: string;
  attestation: AttestationLabel;
  tenantId: string;
  partners: string[];
  pollIntervalMs: number;
  leaseMs: number;
  connector: ConnectorSettings;
}

export interface CliIo {
  out: (line: string) => void;
  err: (line: string) => void;
  fetchImpl?: typeof fetch;
  /** Injected rules evaluate (tests); the CLI loads @regtrail/rules otherwise. */
  evaluate?: RulesApi['evaluate'];
  /** Aborting stops `start` (tests); the CLI wires SIGINT/SIGTERM. */
  signal?: AbortSignal;
  env?: Record<string, string | undefined>;
  cwd?: string;
}

const USAGE = `RegTrail runner ${RUNNER_VERSION}

Usage:
  regtrail-runner register --gateway <url> --token <rtr_...> --name "<runner name>"
                           [--attestation partner-attested|bank-executed] [--connector files|postgres]
                           [--disputes <file>] [--complaints <file>] [--mapping <json>]
                           [--pg-url-env REGTRAIL_PG_URL] [--disputes-table <table>] [--complaints-table <table>]
                           [--config runner.config.json]
  regtrail-runner start    [--config runner.config.json] [--connector files|postgres|demo]
                           [--disputes <csv|parquet>] [--complaints <file>] [--mapping <json>]
                           [--pg-url-env REGTRAIL_PG_URL] [--disputes-table <table>] [--complaints-table <table>]

The registration token may also be given in the REGTRAIL_REGISTRATION_TOKEN environment variable.
The runner key is written to the config file (mode 0600) and never printed.
Not legal advice: validate rule packs with your compliance team.`;

const OPTIONS = {
  gateway: { type: 'string' },
  token: { type: 'string' },
  name: { type: 'string' },
  attestation: { type: 'string' },
  connector: { type: 'string' },
  config: { type: 'string' },
  disputes: { type: 'string' },
  complaints: { type: 'string' },
  mapping: { type: 'string' },
  'pg-url-env': { type: 'string' },
  'disputes-table': { type: 'string' },
  'complaints-table': { type: 'string' },
  seed: { type: 'string' },
  help: { type: 'boolean', short: 'h' },
  version: { type: 'boolean', short: 'v' },
} as const;

class UsageError extends Error {}

function consoleLogger(io: CliIo): RunnerLogger {
  const fmt = (level: string, msg: string, f?: Record<string, unknown>) => {
    const fields = f
      ? Object.entries(f)
          .map(([k, v]) => `${k}=${typeof v === 'string' ? JSON.stringify(v) : String(v)}`)
          .join(' ')
      : '';
    return `${new Date().toISOString()} ${level} ${msg}${fields ? ' ' + fields : ''}`;
  };
  return {
    info: (m, f) => io.out(fmt('INFO ', m, f)),
    warn: (m, f) => io.err(fmt('WARN ', m, f)),
    error: (m, f) => io.err(fmt('ERROR', m, f)),
  };
}

function connectorFromFlags(
  values: Record<string, string | boolean | undefined>,
  base: ConnectorSettings | undefined,
  resolvePath: (p: string) => string,
): ConnectorSettings {
  const kind = (values.connector as string | undefined) ?? base?.kind ?? 'files';
  if (!CONNECTORS.includes(kind as ConnectorKind))
    throw new UsageError(`--connector must be one of ${CONNECTORS.join(', ')}`);
  const s: ConnectorSettings = { ...(base && base.kind === kind ? base : {}), kind: kind as ConnectorKind };
  const str = (k: string) => values[k] as string | undefined;
  if (str('disputes')) s.disputes = resolvePath(str('disputes')!);
  if (str('complaints')) s.complaints = resolvePath(str('complaints')!);
  if (str('mapping')) s.mapping = resolvePath(str('mapping')!);
  if (str('pg-url-env')) s.pgUrlEnv = str('pg-url-env');
  if (str('disputes-table')) s.disputesTable = str('disputes-table');
  if (str('complaints-table')) s.complaintsTable = str('complaints-table');
  if (str('seed')) s.seed = str('seed');
  return s;
}

async function buildConnector(s: ConnectorSettings, env: Record<string, string | undefined>): Promise<DataConnector> {
  if (s.kind === 'files') {
    if (!s.disputes) throw new UsageError('The files connector needs --disputes <csv|parquet>');
    return createFilesConnector({
      disputesPath: s.disputes,
      ...(s.complaints ? { complaintsPath: s.complaints } : {}),
      ...(s.mapping ? { mappingPath: s.mapping } : {}),
    });
  }
  if (s.kind === 'postgres') {
    const envName = s.pgUrlEnv ?? 'REGTRAIL_PG_URL';
    const url = env[envName];
    if (!url) throw new UsageError(`Set the Postgres connection URL in the ${envName} environment variable`);
    if (!s.disputesTable) throw new UsageError('The postgres connector needs --disputes-table <table or view>');
    return createPostgresConnector({
      connectionString: url,
      disputesTable: s.disputesTable,
      ...(s.complaintsTable ? { complaintsTable: s.complaintsTable } : {}),
      ...(s.mapping ? { mappingPath: s.mapping } : {}),
    });
  }
  // Demo connector (WP3). Imported lazily so the CLI works before it exists.
  let mod: { createDemoConnector?: (o: { seed?: string }) => DataConnector };
  try {
    mod = (await import('../demo/index.js')) as unknown as typeof mod;
  } catch {
    mod = {};
  }
  if (typeof mod.createDemoConnector !== 'function') {
    throw new UsageError('The demo connector is not available in this build of @regtrail/runner');
  }
  return mod.createDemoConnector(s.seed ? { seed: s.seed } : {});
}

async function loadEvaluate(): Promise<RulesApi['evaluate']> {
  let mod: { rules?: RulesApi };
  try {
    mod = (await import('@regtrail/rules')) as unknown as typeof mod;
  } catch {
    mod = {};
  }
  if (!mod.rules || typeof mod.rules.evaluate !== 'function') {
    throw new UsageError('@regtrail/rules is not available (rules.evaluate missing); rebuild the runner');
  }
  const rules = mod.rules;
  return (job, data, opts) => rules.evaluate(job, data, opts);
}

async function readConfig(p: string): Promise<RunnerConfigFile> {
  let text: string;
  try {
    text = await readFile(p, 'utf8');
  } catch {
    throw new UsageError(`Config file not found: ${p}. Run "regtrail-runner register" first.`);
  }
  const c = JSON.parse(text) as Partial<RunnerConfigFile>;
  if (!c.gatewayUrl || !c.runnerId || !c.runnerKey) {
    throw new UsageError(`Config file ${p} is incomplete; re-register this runner`);
  }
  return c as RunnerConfigFile;
}

async function cmdRegister(
  values: Record<string, string | boolean | undefined>,
  io: CliIo,
  cwd: string,
): Promise<number> {
  const env = io.env ?? process.env;
  const gateway = values.gateway as string | undefined;
  const token = (values.token as string | undefined) ?? env.REGTRAIL_REGISTRATION_TOKEN;
  const name = values.name as string | undefined;
  if (!gateway || !token || !name) throw new UsageError('register needs --gateway, --token and --name');
  const attestation = ((values.attestation as string | undefined) ?? 'partner-attested') as AttestationLabel;
  if (!ATTESTATIONS.includes(attestation))
    throw new UsageError(`--attestation must be one of ${ATTESTATIONS.join(', ')}`);
  const configPath = path.resolve(cwd, (values.config as string | undefined) ?? 'runner.config.json');
  const connector = connectorFromFlags(values, undefined, (p) => path.resolve(cwd, p));

  const reg = await register({
    gatewayUrl: gateway,
    registrationToken: token,
    name,
    attestation,
    connector: connector.kind,
    ...(io.fetchImpl ? { fetchImpl: io.fetchImpl } : {}),
  });
  const cfg: RunnerConfigFile = {
    gatewayUrl: gateway,
    runnerId: reg.runnerId,
    runnerKey: reg.runnerKey,
    runnerName: name,
    attestation,
    tenantId: reg.tenantId,
    partners: reg.partners,
    pollIntervalMs: reg.pollIntervalMs,
    leaseMs: reg.leaseMs,
    connector,
  };
  await writeFile(configPath, JSON.stringify(cfg, null, 2) + '\n', { mode: 0o600 });
  await chmod(configPath, 0o600).catch(() => undefined); // no-op on Windows
  io.out(`Registered runner ${reg.runnerId} ("${name}") for partners: ${reg.partners.join(', ') || '(none)'}.`);
  io.out(`Config written to ${configPath} (keep it private; it holds this runner's key).`);
  io.out(`Next: regtrail-runner start --config ${path.relative(cwd, configPath) || configPath}`);
  return 0;
}

async function cmdStart(values: Record<string, string | boolean | undefined>, io: CliIo, cwd: string): Promise<number> {
  const env = io.env ?? process.env;
  const configPath = path.resolve(cwd, (values.config as string | undefined) ?? 'runner.config.json');
  const cfg = await readConfig(configPath);
  const configDir = path.dirname(configPath);
  const base = cfg.connector
    ? {
        ...cfg.connector,
        ...(cfg.connector.disputes ? { disputes: path.resolve(configDir, cfg.connector.disputes) } : {}),
        ...(cfg.connector.complaints ? { complaints: path.resolve(configDir, cfg.connector.complaints) } : {}),
        ...(cfg.connector.mapping ? { mapping: path.resolve(configDir, cfg.connector.mapping) } : {}),
      }
    : undefined;
  const settings = connectorFromFlags(values, base, (p) => path.resolve(cwd, p));
  const connector = await buildConnector(settings, env);
  const evaluate = io.evaluate ?? (await loadEvaluate());
  const logger = consoleLogger(io);
  const source = new HttpJobSource({
    gatewayUrl: cfg.gatewayUrl,
    runnerId: cfg.runnerId,
    runnerKey: cfg.runnerKey,
    ...(io.fetchImpl ? { fetchImpl: io.fetchImpl } : {}),
  });
  const leaseMs = cfg.leaseMs > 0 ? cfg.leaseMs : 60000;
  const handle = startRunner({
    source,
    connector,
    identity: {
      runnerId: cfg.runnerId,
      runnerName: cfg.runnerName,
      attestation: cfg.attestation,
      version: RUNNER_VERSION,
    },
    runnerKey: cfg.runnerKey,
    evaluate,
    logger,
    heartbeatMs: Math.max(1000, Math.floor(leaseMs / 3)),
  });
  io.out(
    `Runner ${cfg.runnerId} polling ${new URL(cfg.gatewayUrl).origin} with the ${connector.kind} connector. Ctrl-C to stop.`,
  );

  const onAbort = () => void handle.stop();
  io.signal?.addEventListener('abort', onAbort, { once: true });
  const outcome = await handle.done;
  io.signal?.removeEventListener('abort', onAbort);
  await connector.close?.().catch(() => undefined);
  if (outcome.reason === 'auth-error') {
    io.err('The gateway no longer accepts this runner (401). Re-register this runner with a new registration token.');
    return 2;
  }
  io.out(`Runner stopped. Jobs completed: ${handle.jobsCompleted}.`);
  return 0;
}

/** CLI entry point (exported for tests). Returns the process exit code. */
export async function runCli(argv: string[], io: CliIo): Promise<number> {
  const cwd = io.cwd ?? process.cwd();
  try {
    const { values, positionals } = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true, strict: true });
    if (values.version) {
      io.out(RUNNER_VERSION);
      return 0;
    }
    const cmd = positionals[0];
    if (values.help || !cmd) {
      io.out(USAGE);
      return cmd || values.help ? 0 : 1;
    }
    if (cmd === 'register') return await cmdRegister(values, io, cwd);
    if (cmd === 'start') return await cmdStart(values, io, cwd);
    throw new UsageError(`Unknown command "${cmd}"`);
  } catch (err) {
    if (err instanceof UsageError) {
      io.err(`Error: ${err.message}`);
      return 1;
    }
    if (err instanceof RunnerAuthError) {
      io.err(`Error: ${err.message}`);
      return 2;
    }
    if (
      err instanceof TypeError &&
      /parseArgs|option|argument/i.test(String((err as { code?: string }).code ?? err.message))
    ) {
      io.err(`Error: ${err.message}\n\n${USAGE}`);
      return 1;
    }
    io.err(`Error: ${safeErrorMessage(err, 'unexpected failure')}`);
    return 1;
  }
}
