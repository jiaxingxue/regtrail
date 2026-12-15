/** SQLite persistence survives a restart (BUILD-SPEC §4 WP4 done-when). */
import { describe, expect, it } from 'vitest';
import { EMBEDDED_RUNNER_ID } from '../src/runs/service.js';
import {
  buildSignedResult,
  createClock,
  createFakeFetch,
  createFitKit,
  createTestGateway,
  embeddedKey,
  listen,
  rpc,
  sendMessageBody,
  tmpDataDir,
} from './helpers/harness.js';

const CLOUD_ID = '07f725d6-ea5e-41d0-9453-7a7f6fe8be05';
const ID = { runnerId: EMBEDDED_RUNNER_ID, runnerName: 'Ridgeline demo runner', attestation: 'demo' as const };

describe('restart persistence', () => {
  it('a leased job is re-offered after lease expiry on a new gateway over the same DATA_DIR; the run completes; tasks survive', async () => {
    const dataDir = tmpDataDir();
    const clock = createClock();
    const fit = await createFitKit();
    const ff = createFakeFetch();
    ff.issues.set('RT-1', { summary: 'Test RE2 for Kestrel since 2026-12-01', labels: ['regtrail-test-request'] });

    // --- gateway A: task + run created, job leased, then "crash" mid-job.
    const a = await createTestGateway({ dataDir, clock, fit, fetch: ff, embedded: false });
    const httpA = await listen(a.gw.app);
    const s = await rpc(
      a,
      httpA.url,
      sendMessageBody(
        (b) => (b.params.message.parts[1].data.issue.fields.summary = 'Test RE2 for Kestrel since 2026-12-01'),
      ),
    );
    const taskId = s.json.result.task.id as string;
    const runId = await (async () => {
      for (let i = 0; i < 200; i++) {
        const r = a.gw.repos.tasks.get(taskId)?.runId;
        if (r) return r;
        await new Promise((res) => setTimeout(res, 5));
      }
      throw new Error('no run');
    })();
    const lease = await a.gw.queue.claim(EMBEDDED_RUNNER_ID, 0);
    expect(lease!.job.runId).toBe(runId);
    expect(a.gw.repos.jobs.get(lease!.job.jobId)!.status).toBe('leased');
    await httpA.close();
    await a.gw.close();

    // --- gateway B on the same DATA_DIR, 61 s later.
    clock.advance(61_000);
    const b = await createTestGateway({ dataDir, clock, fit, fetch: ff, embedded: false });
    const httpB = await listen(b.gw.app);
    // Startup sweep re-queued the expired lease.
    const job = b.gw.repos.jobs.get(lease!.job.jobId)!;
    expect(job.status).toBe('queued');
    expect(job.attempt).toBe(1);
    // The task is still retrievable and still WORKING.
    const g = await rpc(b, httpB.url, { jsonrpc: '2.0', id: 1, method: 'GetTask', params: { id: taskId } });
    expect(g.json.result.status.state).toBe('TASK_STATE_WORKING');
    // The old lease is dead.
    await expect(b.gw.queue.heartbeat(lease!.job.jobId, lease!.leaseId)).rejects.toMatchObject({ status: 409 });

    const lease2 = (await b.gw.queue.claim(EMBEDDED_RUNNER_ID, 0))!;
    expect(lease2.job.jobId).toBe(lease!.job.jobId);
    expect(lease2.job.attempt).toBe(2);
    await b.gw.queue.submit(lease2.job.jobId, lease2.leaseId, buildSignedResult(b.rules, lease2, ID, embeddedKey()));
    await b.gw.whenIdle();

    const run = b.gw.repos.runs.get(runId)!;
    expect(run.status).toBe('completed');
    expect(b.gw.repos.ledger.verifyChain(CLOUD_ID)).toMatchObject({ ok: true });
    const g2 = await rpc(b, httpB.url, { jsonrpc: '2.0', id: 2, method: 'GetTask', params: { id: taskId } });
    expect(g2.json.result.status.state).toBe('TASK_STATE_COMPLETED');
    expect(g2.json.result.artifacts[0].parts[1].data.runId).toBe(runId);
    // Tokens did not survive the restart (by design), so no comment/push from the resumed task.
    expect(ff.comments()).toHaveLength(0);
    await httpB.close();
    await b.gw.close();
  });

  it('a lease that expires on the last attempt fails the run with RUNNER_TIMEOUT', async () => {
    const tg = await createTestGateway({ embedded: false, config: { maxAttempts: 1 } });
    tg.gw.repos.tenants.ensure({
      tenantId: 't1',
      installationId: 'i1',
      apiBaseUrl: 'https://api.atlassian.com/ex/jira/t1',
      at: tg.clock.now().toISOString(),
    });
    const run = tg.gw.runs.createRun({
      tenantId: 't1',
      scope: {
        kind: 'test',
        rulePackId: 'regE-1005.11',
        ruleIds: ['RE2'],
        partners: ['kestrel'],
        period: { from: '2026-12-01', to: '2026-12-15' },
      },
      trigger: { source: 'action' },
    });
    await tg.gw.queue.claim(EMBEDDED_RUNNER_ID, 0);
    tg.clock.advance(61_000);
    tg.gw.sweep();
    const r = tg.gw.repos.runs.get(run.runId)!;
    expect(r.status).toBe('failed');
    expect(r.error!.code).toBe('RUNNER_TIMEOUT');
    await tg.gw.close();
  });
});
