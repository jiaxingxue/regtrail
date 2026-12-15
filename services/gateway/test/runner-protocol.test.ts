/* eslint-disable @typescript-eslint/no-explicit-any */
/** Runner HTTP protocol (job-protocol.md): register, signed poll/heartbeat/result/fail, rejections, idempotency, leases. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { RunnerResult } from '@regtrail/contracts';
import { signRequest, signResult } from '../src/crypto.js';
import { buildSignedResult, createTestGateway, listen, type TestGateway } from './helpers/harness.js';

const TENANT = 'tenant-1';

describe('runner protocol', () => {
  let tg: TestGateway;
  let http: { url: string; close: () => Promise<void> };
  let runner: { runnerId: string; runnerKey: string };

  async function signed(
    method: 'GET' | 'POST',
    pathWithQuery: string,
    body?: unknown,
    o: { key?: string; ts?: number; runnerId?: string } = {},
  ) {
    const raw = body === undefined ? '' : JSON.stringify(body);
    const timestamp = o.ts ?? Math.floor(tg.clock.now().getTime() / 1000);
    const sig = signRequest({ method, pathWithQuery, timestamp, body: raw, runnerKey: o.key ?? runner.runnerKey });
    const r = await fetch(`${http.url}${pathWithQuery}`, {
      method,
      headers: {
        'content-type': 'application/json',
        'x-regtrail-runner': o.runnerId ?? runner.runnerId,
        'x-regtrail-timestamp': String(timestamp),
        'x-regtrail-signature': sig,
      },
      ...(method === 'POST' ? { body: raw } : {}),
    });
    const text = await r.text();
    return { status: r.status, json: text ? JSON.parse(text) : undefined };
  }

  function newRun(partners = ['kestrel']) {
    return tg.gw.runs.createRun({
      tenantId: TENANT,
      scope: {
        kind: 'test',
        rulePackId: 'regE-1005.11',
        ruleIds: ['RE2'],
        partners,
        period: { from: '2026-12-01', to: '2026-12-15' },
      },
      trigger: { source: 'action' },
    });
  }

  beforeEach(async () => {
    tg = await createTestGateway({ embedded: false });
    http = await listen(tg.gw.app);
    tg.gw.repos.tenants.ensure({
      tenantId: TENANT,
      installationId: 'inst',
      apiBaseUrl: 'https://api.atlassian.com/ex/jira/tenant-1',
      at: tg.clock.now().toISOString(),
    });
    const tok = tg.gw.registry.createRegistrationToken({
      tenantId: TENANT,
      name: 'Kestrel laptop',
      partners: ['kestrel'],
      attestation: 'partner-attested',
      createdBy: 'admin',
    });
    expect(tok.command).toBe(
      `node packages/runner/dist/src/cli.js register --gateway https://regtrail-gw-chris.fly.dev --token ${tok.registrationToken} --name "Kestrel laptop"`,
    );
    const r = await fetch(`${http.url}/runner/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        registrationToken: tok.registrationToken,
        name: 'Kestrel laptop',
        version: '1.0.0',
        attestation: 'partner-attested',
        connector: 'files',
      }),
    });
    expect(r.status).toBe(200);
    const j = (await r.json()) as any;
    expect(j).toMatchObject({ tenantId: TENANT, partners: ['kestrel'], leaseMs: 60000 });
    expect(j.runnerKey).toMatch(/^rk_/);
    runner = { runnerId: j.runnerId, runnerKey: j.runnerKey };
    // Single use
    const again = await fetch(`${http.url}/runner/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ registrationToken: tok.registrationToken, name: 'x' }),
    });
    expect(again.status).toBe(401);
    // The registration token is stored hashed only.
    expect(JSON.stringify(tg.gw.db.prepare('SELECT * FROM registration_tokens').all())).not.toContain(
      tok.registrationToken,
    );
  });
  afterEach(async () => {
    await http.close();
    await tg.gw.close();
  });

  it('register rejects bad tokens and attestation widening (incl. demo)', async () => {
    const bad = await fetch(`${http.url}/runner/register`, {
      method: 'POST',
      body: JSON.stringify({ registrationToken: 'rtr_nope' }),
    });
    expect(bad.status).toBe(401);
    const tok = tg.gw.registry.createRegistrationToken({
      tenantId: TENANT,
      name: 'p',
      partners: ['pinecone'],
      attestation: 'partner-attested',
    });
    const widen = await fetch(`${http.url}/runner/register`, {
      method: 'POST',
      body: JSON.stringify({ registrationToken: tok.registrationToken, attestation: 'bank-executed' }),
    });
    expect(widen.status).toBe(401);
    const demo = tg.gw.registry.createRegistrationToken({
      tenantId: TENANT,
      name: 'p',
      partners: ['pinecone'],
      attestation: 'partner-attested',
    });
    const d = await fetch(`${http.url}/runner/register`, {
      method: 'POST',
      body: JSON.stringify({ registrationToken: demo.registrationToken, attestation: 'demo' }),
    });
    expect(d.status).toBe(401);
    // Expired after 24 h
    const late = tg.gw.registry.createRegistrationToken({
      tenantId: TENANT,
      name: 'p',
      partners: ['pinecone'],
      attestation: 'bank-executed',
    });
    tg.clock.advance(24 * 3600_000 + 1000);
    const e = await fetch(`${http.url}/runner/register`, {
      method: 'POST',
      body: JSON.stringify({ registrationToken: late.registrationToken }),
    });
    expect(e.status).toBe(401);
  });

  it('signed poll: 204 when idle; 200 with a lease for a routed job; heartbeat; result accepted; idempotent resubmit; run completes', async () => {
    expect((await signed('GET', '/runner/poll?wait=0')).status).toBe(204);
    const run = newRun();
    expect(run.runners).toEqual([
      {
        runnerId: runner.runnerId,
        runnerName: 'Kestrel laptop',
        attestation: 'partner-attested',
        partners: ['kestrel'],
      },
    ]);
    const p = await signed('GET', '/runner/poll?wait=1');
    expect(p.status).toBe(200);
    expect(p.json.job).toMatchObject({
      runId: run.runId,
      tenantId: TENANT,
      attempt: 1,
      population: { partners: ['kestrel'], status: 'all' },
    });
    const { leaseId } = p.json;
    const hb = await signed('POST', `/runner/jobs/${p.json.job.jobId}/heartbeat`, { leaseId });
    expect(hb.status).toBe(200);
    expect(hb.json.leaseExpiresAt).toBeTruthy();
    const body = {
      ...buildSignedResult(
        tg.rules,
        p.json,
        { ...runner, runnerName: 'Kestrel laptop', attestation: 'partner-attested' },
        runner.runnerKey,
      ),
      leaseId,
    };
    const res = await signed('POST', `/runner/jobs/${p.json.job.jobId}/result`, body);
    expect(res.status).toBe(200);
    expect(res.json).toEqual({ accepted: true, runId: run.runId });
    const again = await signed('POST', `/runner/jobs/${p.json.job.jobId}/result`, body);
    expect(again.status).toBe(200);
    expect(again.json).toEqual({ accepted: true, runId: run.runId });
    const done = tg.gw.repos.runs.get(run.runId)!;
    expect(done.status).toBe('completed');
    expect(done.runners![0]).toMatchObject({ runnerId: runner.runnerId, attestation: 'partner-attested' });
    // Heartbeat after completion → 409 (lease lost)
    expect((await signed('POST', `/runner/jobs/${p.json.job.jobId}/heartbeat`, { leaseId })).status).toBe(409);
  });

  it('request auth: bad signature, unknown runner, skew > 300 s and revoked runner → 401', async () => {
    expect((await signed('GET', '/runner/poll?wait=0', undefined, { key: 'rk_wrong' })).status).toBe(401);
    expect((await signed('GET', '/runner/poll?wait=0', undefined, { runnerId: 'rnr_unknown' })).status).toBe(401);
    const old = Math.floor(tg.clock.now().getTime() / 1000) - 301;
    expect((await signed('GET', '/runner/poll?wait=0', undefined, { ts: old })).status).toBe(401);
    // Signature covers the query string
    const ts = Math.floor(tg.clock.now().getTime() / 1000);
    const sig = signRequest({
      method: 'GET',
      pathWithQuery: '/runner/poll?wait=0',
      timestamp: ts,
      body: '',
      runnerKey: runner.runnerKey,
    });
    const r = await fetch(`${http.url}/runner/poll?wait=1`, {
      headers: {
        'x-regtrail-runner': runner.runnerId,
        'x-regtrail-timestamp': String(ts),
        'x-regtrail-signature': sig,
      },
    });
    expect(r.status).toBe(401);
    expect(tg.gw.registry.revokeRunner(TENANT, runner.runnerId)).toBe(true);
    expect((await signed('GET', '/runner/poll?wait=0')).status).toBe(401);
  });

  it('result rejections: bad signature 422, tampered result 422, scope mismatch 422, wrong lease 409, attestation widening 422', async () => {
    const run = newRun();
    const p = await signed('GET', '/runner/poll?wait=1');
    const jobId = p.json.job.jobId;
    const leaseId = p.json.leaseId;
    const id = { ...runner, runnerName: 'Kestrel laptop', attestation: 'partner-attested' as const };
    const good = buildSignedResult(tg.rules, p.json, id, runner.runnerKey);

    // Signed with the wrong key
    const wrongKey = buildSignedResult(tg.rules, p.json, id, 'rk_other');
    expect((await signed('POST', `/runner/jobs/${jobId}/result`, { ...wrongKey, leaseId })).json.error.code).toBe(
      'SIGNATURE_INVALID',
    );
    // Tampered after signing
    const tampered = structuredClone(good);
    tampered.result.computation.rowCount = 1;
    const t = await signed('POST', `/runner/jobs/${jobId}/result`, { ...tampered, leaseId });
    expect(t.status).toBe(422);
    expect(t.json.error.code).toBe('SIGNATURE_INVALID');
    // Correctly signed but for a scope the gateway didn't issue
    const scope = buildSignedResult(tg.rules, p.json, id, runner.runnerKey, (r: RunnerResult) => {
      r.computation.scope = { ...r.computation.scope, partners: ['pinecone'] };
    });
    const s = await signed('POST', `/runner/jobs/${jobId}/result`, { ...scope, leaseId });
    expect(s.status).toBe(422);
    expect(s.json.error.code).toBe('SCOPE_MISMATCH');
    // Correctly signed but resultHash doesn't recompute
    const hash = buildSignedResult(tg.rules, p.json, id, runner.runnerKey, (r: RunnerResult) => {
      r.computation.rowCount += 1;
    });
    expect((await signed('POST', `/runner/jobs/${jobId}/result`, { ...hash, leaseId })).json.error.code).toBe(
      'RESULT_HASH_MISMATCH',
    );
    // Claims a stronger attestation than registered
    const att = signResult({ ...good.result, attestation: 'bank-executed' }, runner.runnerKey);
    expect((await signed('POST', `/runner/jobs/${jobId}/result`, { ...att, leaseId })).json.error.code).toBe(
      'ATTESTATION_INVALID',
    );
    // Wrong lease
    expect((await signed('POST', `/runner/jobs/${jobId}/result`, { ...good, leaseId: 'lease_x' })).status).toBe(409);
    // The good one still works
    expect((await signed('POST', `/runner/jobs/${jobId}/result`, { ...good, leaseId })).status).toBe(200);
    expect(tg.gw.repos.runs.get(run.runId)!.status).toBe('completed');
  });

  it('jobs are tenant + partner scoped: a runner never sees other tenants or partners', async () => {
    tg.gw.repos.tenants.ensure({
      tenantId: 'tenant-2',
      installationId: 'i2',
      apiBaseUrl: 'https://x',
      at: tg.clock.now().toISOString(),
    });
    tg.gw.runs.createRun({
      tenantId: 'tenant-2',
      scope: { kind: 'test', rulePackId: 'regE-1005.11', ruleIds: [], partners: ['kestrel'], period: null },
      trigger: { source: 'action' },
    });
    const pine = newRun(['pinecone']); // no registered runner for pinecone → embedded demo
    expect(pine.runners![0]!.runnerId).toBe('embedded-demo');
    expect((await signed('GET', '/runner/poll?wait=0')).status).toBe(204);
  });

  it('lease expiry re-queues; fail() retries until maxAttempts then fails the run', async () => {
    const run = newRun();
    const p1 = await signed('GET', '/runner/poll?wait=1');
    tg.clock.advance(61_000);
    tg.gw.sweep();
    expect(tg.gw.repos.jobs.get(p1.json.job.jobId)!.status).toBe('queued');
    const p2 = await signed('GET', '/runner/poll?wait=1');
    expect(p2.json.job.attempt).toBe(2);
    const f = await signed('POST', `/runner/jobs/${p2.json.job.jobId}/fail`, {
      leaseId: p2.json.leaseId,
      code: 'CONNECTOR_ERROR',
      message: 'file not found',
    });
    expect(f.status).toBe(200);
    const p3 = await signed('GET', '/runner/poll?wait=1');
    expect(p3.json.job.attempt).toBe(3);
    await signed('POST', `/runner/jobs/${p3.json.job.jobId}/fail`, {
      leaseId: p3.json.leaseId,
      code: 'CONNECTOR_ERROR',
      message: 'file not found',
    });
    const r = tg.gw.repos.runs.get(run.runId)!;
    expect(r.status).toBe('failed');
    expect(r.error!.message).toContain('Kestrel laptop reported CONNECTOR_ERROR');
  });

  it('routing: an offline registered runner fails the run with RUNNER_OFFLINE "<name> offline since <time> PT"', async () => {
    tg.clock.advance(5 * 60_000); // runner last seen at registration, 5 min ago
    const run = newRun();
    expect(run.status).toBe('failed');
    expect(run.error).toEqual({ code: 'RUNNER_OFFLINE', message: 'Kestrel laptop offline since 9:00 am PT' });
  });

  it('a job not claimed within 60 s fails the run with RUNNER_OFFLINE', async () => {
    const run = newRun();
    tg.clock.advance(61_000);
    tg.gw.sweep();
    const r = tg.gw.repos.runs.get(run.runId)!;
    expect(r.status).toBe('failed');
    expect(r.error!.code).toBe('RUNNER_OFFLINE');
  });

  it('multi-runner run: registered runner for Kestrel + embedded demo for the rest; merged on completion', async () => {
    const run = newRun(['kestrel', 'pinecone']);
    expect(run.runners!.map((r) => r.runnerId).sort()).toEqual([runner.runnerId, 'embedded-demo'].sort());
    const p = await signed('GET', '/runner/poll?wait=1');
    await signed('POST', `/runner/jobs/${p.json.job.jobId}/result`, {
      ...buildSignedResult(
        tg.rules,
        p.json,
        { ...runner, runnerName: 'Kestrel laptop', attestation: 'partner-attested' },
        runner.runnerKey,
      ),
      leaseId: p.json.leaseId,
    });
    expect(tg.gw.repos.runs.get(run.runId)!.status).toBe('running');
    const { runOnce, embeddedKey } = await import('./helpers/harness.js');
    await runOnce(
      tg.gw.queue,
      tg.rules,
      { runnerId: 'embedded-demo', runnerName: 'Ridgeline demo runner', attestation: 'demo' },
      embeddedKey(),
    );
    const done = tg.gw.repos.runs.get(run.runId)!;
    expect(done.status).toBe('completed');
    expect(done.result!.rowCount).toBe(200);
    const entry = tg.gw.repos.ledger.list(TENANT, { kind: 'run' })[0]! as any;
    expect(entry.payload.runners).toHaveLength(2);
  });
});
