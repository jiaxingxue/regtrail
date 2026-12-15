// End-to-end: register -> poll -> job -> files connector on a temp CSV -> stub evaluate -> signed result verified
// by an in-test fake gateway (node:http) that implements contracts/job-protocol.md.
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { HttpJobSource, RunnerAuthError, createFilesConnector, register, startRunner } from '../src/index.js';
import { runCli } from '../src/cli-main.js';
import { makeJob, startFakeGateway, stubEvaluate, syntheticDisputeCsv, waitFor, type FakeGateway } from './helpers.js';

let gw: FakeGateway;
let dir: string;

beforeEach(async () => {
  gw = await startFakeGateway();
  dir = await mkdtemp(path.join(tmpdir(), 'regtrail-e2e-'));
  await writeFile(path.join(dir, 'disputes.csv'), syntheticDisputeCsv(25));
});
afterEach(async () => {
  await gw.close();
  await rm(dir, { recursive: true, force: true });
});

describe('runner against a local (fake) gateway', () => {
  it('register -> poll -> files connector -> signed result accepted', async () => {
    await expect(
      register({
        gatewayUrl: gw.url,
        registrationToken: 'rtr_wrong',
        name: 'x',
        attestation: 'partner-attested',
        connector: 'files',
      }),
    ).rejects.toBeInstanceOf(RunnerAuthError);

    const reg = await register({
      gatewayUrl: gw.url,
      registrationToken: gw.registrationToken,
      name: 'Kestrel runner (test)',
      attestation: 'partner-attested',
      connector: 'files',
    });
    expect(reg).toMatchObject({ tenantId: 'tenant-synthetic', partners: ['kestrel'], leaseMs: 300 });
    expect(reg.runnerKey).toMatch(/^rk_/);

    gw.enqueue(makeJob());
    const handle = startRunner({
      source: new HttpJobSource({ gatewayUrl: gw.url, runnerId: reg.runnerId, runnerKey: reg.runnerKey }),
      connector: createFilesConnector({ disputesPath: path.join(dir, 'disputes.csv') }),
      identity: {
        runnerId: reg.runnerId,
        runnerName: 'Kestrel runner (test)',
        attestation: 'partner-attested',
        version: '1.0.0',
      },
      runnerKey: reg.runnerKey,
      evaluate: stubEvaluate,
      pollWaitMs: 1000,
      heartbeatMs: 100,
      idleDelayMs: 10,
    });
    await waitFor(() => gw.results.length === 1);
    await handle.stop();

    expect(gw.authFailures).toBe(0);
    expect(gw.rejected).toEqual([]);
    const { result } = gw.results[0]!;
    expect(result).toMatchObject({
      jobId: 'job-0001',
      runnerId: reg.runnerId,
      attestation: 'partner-attested',
      connector: 'files',
    });
    // period 2026-11-01..30 by notice date, partner kestrel: all 25 synthetic rows qualify
    expect(result.computation.rowCount).toBe(25);
    expect(handle.jobsCompleted).toBe(1);
    // Only aggregates leave the runner: no row-level fields in the payload.
    expect(JSON.stringify(gw.results[0])).not.toContain('KST-a00000');
  });

  it('works with the real @regtrail/rules evaluate (gateway recomputes resultHash)', async () => {
    const { rules } = await import('@regtrail/rules');
    const reg = await register({
      gatewayUrl: gw.url,
      registrationToken: gw.registrationToken,
      name: 'Kestrel runner (test)',
      attestation: 'partner-attested',
      connector: 'files',
    });
    gw.enqueue(makeJob());
    const handle = startRunner({
      source: new HttpJobSource({ gatewayUrl: gw.url, runnerId: reg.runnerId, runnerKey: reg.runnerKey }),
      connector: createFilesConnector({ disputesPath: path.join(dir, 'disputes.csv') }),
      identity: {
        runnerId: reg.runnerId,
        runnerName: 'Kestrel runner (test)',
        attestation: 'partner-attested',
        version: '1.0.0',
      },
      runnerKey: reg.runnerKey,
      evaluate: rules.evaluate,
      idleDelayMs: 10,
    });
    await waitFor(() => gw.results.length === 1 || gw.failures.length === 1);
    await handle.stop();
    expect(gw.failures).toEqual([]);
    expect(gw.rejected).toEqual([]);
    const c = gw.results[0]!.result.computation;
    expect(c.rowCount).toBe(25);
    expect(c.rulePackVersion).toMatch(/^regE-1005.11@/);
    expect(c.rules.map((r) => r.ruleId)).toContain('RE2');
  });

  it('a tampered result is rejected by the gateway (422) and the runner reports it', async () => {
    const reg = await register({
      gatewayUrl: gw.url,
      registrationToken: gw.registrationToken,
      name: 'Kestrel runner (test)',
      attestation: 'partner-attested',
      connector: 'files',
    });
    gw.enqueue(makeJob());
    const base = new HttpJobSource({ gatewayUrl: gw.url, runnerId: reg.runnerId, runnerKey: reg.runnerKey });
    // Wrap the source to tamper with the computation after signing.
    const tampering = Object.assign(Object.create(base) as HttpJobSource, {
      submit: (jobId: string, leaseId: string, signed: Parameters<HttpJobSource['submit']>[2]) => {
        const t = structuredClone(signed);
        t.result.computation.rules[0]!.fail += 1;
        return base.submit(jobId, leaseId, t);
      },
    });
    const handle = startRunner({
      source: tampering,
      connector: createFilesConnector({ disputesPath: path.join(dir, 'disputes.csv') }),
      identity: {
        runnerId: reg.runnerId,
        runnerName: 'Kestrel runner (test)',
        attestation: 'partner-attested',
        version: '1.0.0',
      },
      runnerKey: reg.runnerKey,
      evaluate: stubEvaluate,
      idleDelayMs: 10,
    });
    await waitFor(() => gw.failures.length === 1);
    await handle.stop();
    expect(gw.rejected).toEqual([{ status: 422, reason: 'SIGNATURE_INVALID' }]);
    expect(gw.results).toHaveLength(0);
    expect(gw.failures[0]).toMatchObject({ code: 'RESULT_REJECTED' });
  });

  it('a revoked runner stops on 401', async () => {
    const reg = await register({
      gatewayUrl: gw.url,
      registrationToken: gw.registrationToken,
      name: 'Kestrel runner (test)',
      attestation: 'partner-attested',
      connector: 'files',
    });
    gw.revoke(reg.runnerId);
    const handle = startRunner({
      source: new HttpJobSource({ gatewayUrl: gw.url, runnerId: reg.runnerId, runnerKey: reg.runnerKey }),
      connector: createFilesConnector({ disputesPath: path.join(dir, 'disputes.csv') }),
      identity: { runnerId: reg.runnerId, runnerName: 'r', attestation: 'partner-attested', version: '1.0.0' },
      runnerKey: reg.runnerKey,
      evaluate: stubEvaluate,
    });
    const outcome = await handle.done;
    expect(outcome.reason).toBe('auth-error');
    expect(gw.authFailures).toBe(1);
  });
});

describe('regtrail-runner CLI', () => {
  it('register writes a 0600 config without printing the key; start runs a job and stops cleanly', async () => {
    const out: string[] = [];
    const err: string[] = [];
    const io = { out: (l: string) => out.push(l), err: (l: string) => err.push(l), cwd: dir, env: {} };
    const code = await runCli(
      [
        'register',
        '--gateway',
        gw.url,
        '--token',
        gw.registrationToken,
        '--name',
        'Kestrel runner (laptop)',
        '--connector',
        'files',
        '--disputes',
        'disputes.csv',
      ],
      io,
    );
    expect(err).toEqual([]);
    expect(code).toBe(0);
    const cfgPath = path.join(dir, 'runner.config.json');
    const cfg = JSON.parse(await readFile(cfgPath, 'utf8'));
    expect(cfg).toMatchObject({
      gatewayUrl: gw.url,
      runnerName: 'Kestrel runner (laptop)',
      attestation: 'partner-attested',
      connector: { kind: 'files', disputes: path.join(dir, 'disputes.csv') },
    });
    expect(cfg.runnerKey).toMatch(/^rk_/);
    if (process.platform !== 'win32') expect((await stat(cfgPath)).mode & 0o777).toBe(0o600);
    expect(out.join('\n')).not.toContain(cfg.runnerKey);
    expect(out.join('\n')).not.toContain(gw.registrationToken);

    gw.enqueue(makeJob());
    const ac = new AbortController();
    const started = runCli(['start', '--config', 'runner.config.json'], {
      ...io,
      signal: ac.signal,
    });
    await waitFor(() => gw.results.length === 1);
    ac.abort();
    expect(await started).toBe(0);
    const all = out.concat(err).join('\n');
    expect(all).toContain('result accepted');
    expect(all).toContain('rowCount=25');
    expect(all).not.toContain(cfg.runnerKey);
    expect(all).not.toContain('KST-a00000');
    expect(out.at(-1)).toBe('Runner stopped. Jobs completed: 1.');
  });

  it('prints usage errors and exits non-zero', async () => {
    const err: string[] = [];
    const io = { out: () => {}, err: (l: string) => err.push(l), cwd: dir, env: {} };
    expect(await runCli(['register', '--gateway', gw.url], io)).toBe(1);
    expect(err[0]).toMatch(/register needs --gateway, --token and --name/);
    expect(await runCli(['start'], io)).toBe(1);
    expect(err[1]).toMatch(/Config file not found/);
    expect(await runCli(['bogus'], io)).toBe(1);
    expect(await runCli(['register', '--gateway', gw.url, '--token', 'rtr_wrong', '--name', 'x'], io)).toBe(2);
  });
});
