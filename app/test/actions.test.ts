import { beforeEach, describe, expect, it, vi } from 'vitest';
import { contextPack, HASH, response, runRecord, SUMMARY_TEXT } from './fixtures';
import { NOT_LEGAL_ADVICE, ACTION_RESULT_MAX_BYTES } from '../src/shared/constants';

const invokeRemote = vi.fn();
vi.mock('@forge/api', () => ({ invokeRemote: (...a: unknown[]) => invokeRemote(...a) }));

const h = await import('../src/actions/handlers');
const idx = await import('../src/index');
const { fitToBudget } = await import('../src/actions/map');

const bytes = (o: unknown) => new TextEncoder().encode(JSON.stringify(o)).length;
const lastCall = () => invokeRemote.mock.calls.at(-1)![1] as { path: string; method: string; body?: string };

beforeEach(() => {
  invokeRemote.mockReset();
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('run-test', () => {
  it('posts the request + issue key and returns a small structured object (K7)', async () => {
    invokeRemote.mockResolvedValue(
      response(202, {
        runId: 'R-6457',
        status: 'queued',
        normalized: 'RE2 · Kestrel Card · 2026-12-01 to 2026-12-15',
        runners: [{ runnerId: 'rn-1', runnerName: 'Embedded demo runner', attestation: 'demo', partners: ['kestrel'] }],
      }),
    );
    const r = await h.runTest({ request: 'Test RE2 provisional credit for Kestrel since Dec 1', issueKey: 'RT-2' });
    expect(lastCall()).toMatchObject({ path: '/api/run', method: 'POST' });
    expect(JSON.parse(lastCall().body!)).toEqual({
      text: 'Test RE2 provisional credit for Kestrel since Dec 1',
      issueKey: 'RT-2',
      source: 'action',
    });
    expect(typeof r).toBe('object');
    expect(r).toMatchObject({
      status: 'queued',
      runId: 'R-6457',
      normalized: 'RE2 · Kestrel Card · 2026-12-01 to 2026-12-15',
      issueKey: 'RT-2',
      runners: [{ runnerName: 'Embedded demo runner', attestation: 'demo' }],
    });
    expect(r.message).toContain('Run R-6457 queued: RE2 · Kestrel Card · 2026-12-01 to 2026-12-15.');
    expect(r.message).toContain('RT-2');
    expect(bytes(r)).toBeLessThan(1000);
  });

  it('takes the issue key from Rovo context when not passed as input', async () => {
    invokeRemote.mockResolvedValue(response(202, { runId: 'R-1', status: 'queued', normalized: 'x' }));
    await h.runTest({ request: 'test RE2', context: { jira: { issueKey: 'RT-9' } } });
    expect(JSON.parse(lastCall().body!).issueKey).toBe('RT-9');
  });

  it('returns needs-input with the gateway question and options verbatim', async () => {
    const options = ['Kestrel', 'Pinecone', 'Larkspur', 'All'];
    invokeRemote.mockResolvedValue(
      response(200, {
        status: 'needs-input',
        question: 'Which partner? Kestrel / Pinecone / Larkspur / All',
        options,
        partial: {},
      }),
    );
    const r = await h.runTest({ request: 'test RE2' });
    expect(r).toMatchObject({
      status: 'needs-input',
      question: 'Which partner? Kestrel / Pinecone / Larkspur / All',
      options,
    });
  });

  it('maps SCOPE_UNRECOGNIZED to unrecognized with examples', async () => {
    invokeRemote.mockResolvedValue(
      response(400, {
        error: { code: 'SCOPE_UNRECOGNIZED', message: 'Not a test request.' },
        examples: ['test RE2 for Kestrel since Dec 1'],
      }),
    );
    const r = await h.runTest({ request: 'hello' });
    expect(r.status).toBe('unrecognized');
    expect(r.examples).toEqual(['test RE2 for Kestrel since Dec 1']);
  });

  it('asks for a request when empty and does not call the gateway', async () => {
    const r = await h.runTest({});
    expect(r.status).toBe('needs-input');
    expect(invokeRemote).not.toHaveBeenCalled();
  });

  it('gateway 502 -> status error with the status code', async () => {
    invokeRemote.mockResolvedValue(response(502, undefined));
    const r = await h.runTest({ request: 'test RE2 for Kestrel' });
    expect(r.status).toBe('error');
    expect(r.message).toMatch(/^RegTrail gateway unavailable \(502\)\./);
  });

  it('network failure -> status error, never throws', async () => {
    invokeRemote.mockRejectedValue(new Error('ECONNRESET'));
    const r = await idx.runTestAction({ request: 'test RE2 for Kestrel' });
    expect(r.status).toBe('error');
    expect(r.message).toMatch(/RegTrail gateway unavailable \(no response\)/);
  });
});

describe('get-run', () => {
  it('maps the gateway response verbatim (selection only)', async () => {
    const run = runRecord(2, 3);
    invokeRemote.mockResolvedValue(response(200, { run, summaryText: SUMMARY_TEXT, disclaimer: NOT_LEGAL_ADVICE }));
    const r = await h.getRun({ runId: 'R-7K2M9QXA' });
    expect(lastCall()).toMatchObject({ path: '/api/run/R-7K2M9QXA', method: 'GET' });
    expect(r.status).toBe('completed');
    expect(r.runId).toBe('R-7K2M9QXA');
    expect(r.message).toBe(SUMMARY_TEXT);
    expect(r.resultHash).toBe(HASH);
    expect(r.rulePackVersion).toBe('regE-1005.11@v1.1');
    expect(r.rules).toEqual(
      run.result!.rules.map((x) => ({
        ruleId: x.ruleId,
        citation: x.citation,
        citationUrl: x.citationUrl,
        passRate: x.passRate,
        fail: x.fail,
        exceptionsTotal: x.exceptionsTotal,
      })),
    );
    const topExceptions = r.topExceptions as { ref: string }[];
    expect(topExceptions).toHaveLength(5);
    expect(topExceptions.map((e) => e.ref)).toEqual(
      run.result!.rules.flatMap((x) => x.exceptions.map((e) => e.ref)).slice(0, 5),
    );
  });

  it('adds the Not legal advice footer when the summary lacks it', async () => {
    invokeRemote.mockResolvedValue(response(200, { run: runRecord(), summaryText: 'Run R-1 done.' }));
    const r = await h.getRun({ runId: 'R-1' });
    expect(r.message).toBe(`Run R-1 done.\n${NOT_LEGAL_ADVICE}`);
  });

  it('stays under the size budget with a large run (10+ rules, 50 exceptions each)', async () => {
    const run = runRecord(12, 50);
    invokeRemote.mockResolvedValue(response(200, { run, summaryText: SUMMARY_TEXT + ' x'.repeat(3000) }));
    const r = await h.getRun({ runId: 'R-7K2M9QXA' });
    expect(bytes(r)).toBeLessThanOrEqual(ACTION_RESULT_MAX_BYTES);
    expect((r.rules as unknown[]).length).toBeLessThanOrEqual(10);
    expect((r.topExceptions as unknown[]).length).toBeLessThanOrEqual(5);
    expect(r.truncated).toBe(true);
    expect(r.runId).toBe('R-7K2M9QXA');
    expect(r.resultHash).toBe(HASH);
  });

  it('404 -> error with the gateway message', async () => {
    invokeRemote.mockResolvedValue(response(404, { error: { code: 'NOT_FOUND', message: 'Unknown run R-x' } }));
    const r = await h.getRun({ runId: 'R-x' });
    expect(r).toMatchObject({ status: 'error', code: 'NOT_FOUND' });
    expect(r.message).toContain('Unknown run R-x');
  });

  it('encodes the run ID in the path', async () => {
    invokeRemote.mockResolvedValue(response(404, {}));
    await h.getRun({ runId: 'R-1/../x' });
    expect(lastCall().path).toBe('/api/run/R-1%2F..%2Fx');
  });
});

describe('other actions', () => {
  it('get-partner-kris: passes the partner and reports breaches from data', async () => {
    invokeRemote.mockResolvedValue(
      response(200, {
        asOf: '2026-12-15T06:00:00.000Z',
        lastRunId: 'R-MON1',
        partners: [
          {
            partnerId: 'kestrel',
            name: 'Kestrel Card',
            riskTier: 'high',
            kris: contextPack().partner!.kris,
            trend: [],
          },
        ],
        freshness: { lastRunAt: '2026-12-15T06:00:00.000Z', stale: false },
        disclaimer: NOT_LEGAL_ADVICE,
      }),
    );
    const r = await h.getPartnerKris({ partner: 'Kestrel' });
    expect(lastCall().path).toBe('/api/kris?partner=Kestrel');
    expect(r.status).toBe('ok');
    expect(r.message).toContain('Kestrel Card: risk tier high; breached: RE2 87.0% vs 98.0%');
    expect(r.message).toContain(NOT_LEGAL_ADVICE);
    expect((r.partners as { kris: { value: number }[] }[])[0]!.kris[0]!.value).toBe(0.87);
  });

  it('get-radar: maps withinBusinessDays to within', async () => {
    invokeRemote.mockResolvedValue(
      response(200, {
        asOf: '2026-12-15T06:00:00.000Z',
        lastRunId: 'R-RAD1',
        withinBusinessDays: 3,
        counts: [{ partnerId: 'pinecone', ruleId: 'RE2', count: 2 }],
        items: [
          {
            ref: 'PNC-1a2b3c',
            partnerId: 'pinecone',
            ruleId: 'RE2',
            missingAction: 'provisional-credit',
            dueDate: '2026-12-17',
            businessDaysRemaining: 2,
            amountCents: 5000,
          },
        ],
      }),
    );
    const r = await h.getRadar({ partner: 'Pinecone', withinBusinessDays: '3' });
    expect(lastCall().path).toBe('/api/radar?partner=Pinecone&within=3');
    expect(r).toMatchObject({ status: 'ok', total: 2, withinBusinessDays: 3 });
    expect((r.items as { ref: string }[])[0]!.ref).toBe('PNC-1a2b3c');
  });

  it('list-open-issues', async () => {
    invokeRemote.mockResolvedValue(response(200, { issues: [], mras: contextPack().mras, radar: [] }));
    const r = await h.listOpenIssues({});
    expect(lastCall().path).toBe('/api/issues?includeMras=true');
    expect(r.message).toContain('MRAs (1): MRA-3');
  });

  it('explain-rule', async () => {
    invokeRemote.mockResolvedValue(
      response(200, {
        rule: {
          ruleId: 'RE2',
          rulePackId: 'regE-1005.11',
          title: 'Provisional credit',
          summary: 'Provisional credit within 10 business days when the investigation is extended.',
          citation: '12 CFR 1005.11(c)(2)(i)',
          citationUrl: 'https://www.ecfr.gov/x',
          kind: 'automated',
          availability: 'active',
          effectiveFrom: '2026-01-01',
          defaultThreshold: 0.98,
          playbook: { onFail: 'a', onRepeat: 'b' },
        },
        rulePackVersion: 'regE-1005.11@v1.1',
        calendarVersion: 'frb-2026-2027@v1',
      }),
    );
    const r = await h.explainRule({ ruleId: 're2' });
    expect(lastCall().path).toBe('/api/rules/RE2');
    expect(r).toMatchObject({
      citation: '12 CFR 1005.11(c)(2)(i)',
      citationUrl: 'https://www.ecfr.gov/x',
      rulePackVersion: 'regE-1005.11@v1.1',
    });
  });

  it('get-context-pack', async () => {
    invokeRemote.mockResolvedValue(response(200, contextPack()));
    const r = await h.getContextPack({ issueKey: 'ISS-7' });
    expect(lastCall().path).toBe('/api/context-pack?issueKey=ISS-7');
    expect(r.procedure).toEqual(contextPack().procedure);
    expect(r.recommendation).toEqual(contextPack().recommendation);
    expect(r.message).toContain('Repeat finding of MRA-3');
    expect(bytes(r)).toBeLessThanOrEqual(ACTION_RESULT_MAX_BYTES);
  });

  it('record-decision validates locally then posts', async () => {
    const missing = await h.recordDecision({
      issueKey: 'ISS-7',
      type: 'risk-accept',
      value: 'accepted',
      rationale: 'ok',
    });
    expect(missing.status).toBe('needs-input');
    expect(invokeRemote).not.toHaveBeenCalled();
    const badType = await h.recordDecision({ issueKey: 'ISS-7', type: 'nope', value: 'x', rationale: 'y' });
    expect(badType.options).toContain('severity');

    invokeRemote.mockResolvedValue(
      response(201, {
        decision: {
          id: 'D-1',
          tenantId: 't',
          issueKey: 'ISS-7',
          type: 'severity',
          value: 'high',
          rationale: 'Repeat',
          actorAccountId: 'acc',
          createdAt: '2026-12-15T10:00:00.000Z',
          ledgerHash: HASH,
        },
      }),
    );
    const r = await h.recordDecision({ issueKey: 'ISS-7', type: 'severity', value: 'high', rationale: 'Repeat' });
    expect(JSON.parse(lastCall().body!)).toEqual({
      issueKey: 'ISS-7',
      type: 'severity',
      value: 'high',
      rationale: 'Repeat',
    });
    expect(r).toMatchObject({ status: 'recorded', decisionId: 'D-1', ledgerHash: HASH });
  });
});

describe('actionHandler dispatch', () => {
  it('uses an explicit action key from the context when present', () => {
    expect(h.resolveActionKey({ partner: 'Kestrel' }, { moduleKey: 'list-open-issues' })).toBe('list-open-issues');
    expect(h.resolveActionKey({ context: { moduleKey: 'get-radar' } })).toBe('get-radar');
  });
  it('infers unambiguous actions from the input shape', () => {
    expect(h.resolveActionKey({ request: 'x', issueKey: 'RT-1' })).toBe('run-test');
    expect(h.resolveActionKey({ runId: 'R-1' })).toBe('get-run');
    expect(h.resolveActionKey({ ruleId: 'RE2' })).toBe('explain-rule');
    expect(h.resolveActionKey({ issueKey: 'RT-1', type: 'severity' })).toBe('record-decision');
    expect(h.resolveActionKey({ withinBusinessDays: 2 })).toBe('get-radar');
    expect(h.resolveActionKey({ issueKey: 'RT-1' })).toBe('get-context-pack');
  });
  it('returns null for ambiguous shapes (needs one function per action)', () => {
    expect(h.resolveActionKey({ partner: 'Kestrel' })).toBeNull();
    expect(h.resolveActionKey({})).toBeNull();
  });
  it('actionHandler returns a structured error instead of guessing', async () => {
    const r = await h.actionHandler({ partner: 'Kestrel' });
    expect(r.status).toBe('error');
    expect(invokeRemote).not.toHaveBeenCalled();
  });
  it('actionHandler dispatches run-test', async () => {
    invokeRemote.mockResolvedValue(response(202, { runId: 'R-2', status: 'queued', normalized: 'n' }));
    const r = await h.actionHandler({ request: 'test RE2 for Kestrel', issueKey: 'RT-2' });
    expect(r.runId).toBe('R-2');
  });
});

describe('fitToBudget', () => {
  it('returns the object unchanged when small', () => {
    const o = { status: 'ok', message: 'hi', list: [1, 2] };
    expect(fitToBudget(o)).toEqual(o);
  });
  it('trims arrays then message', () => {
    const o = { status: 'ok', message: 'm'.repeat(6000), list: Array.from({ length: 500 }, (_, i) => `KST-${i}`) };
    const r = fitToBudget(o, 1000);
    expect(bytes(r)).toBeLessThanOrEqual(1000);
    expect(r.truncated).toBe(true);
  });
});
