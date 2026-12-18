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
    expect(r.message).toContain(
      'Kestrel Card: risk tier high. KRIs: RE2 87.0% vs 98.0% threshold (breached), -6.5 pts month over month (2026-11), trend alert.',
    );
    expect(r.message).toContain(NOT_LEGAL_ADVICE);
    // #31: figures are display strings, never raw floats for the agent to do arithmetic on.
    expect((r.partners as { kris: { value: string; monthOverMonth: string }[] }[])[0]!.kris[0]).toMatchObject({
      value: '87.0%',
      threshold: '98.0%',
      monthOverMonth: '-6.5 pts',
    });
  });

  it('get-partner-kris: quotes the MoM delta, trend alert, tier basis and escalation answer (#31, #32)', async () => {
    const kri = {
      partnerId: 'pinecone',
      metric: 'RE2.timeliness',
      ruleId: 'RE2',
      value: 0.898,
      threshold: 0.98,
      breached: true,
      period: { from: '2026-11-01', to: '2026-11-30' },
      // A float that a model might round differently: the action must say -9.2, like the Hub.
      momChangePts: -9.150000000000006,
      trendAlert: true,
      ruleTitle: 'Determination or provisional credit timing',
    };
    invokeRemote.mockResolvedValue(
      response(200, {
        asOf: '2026-12-15T06:00:00.000Z',
        lastRunId: 'R-MON1',
        partners: [
          {
            partnerId: 'pinecone',
            name: 'Pinecone Wallet',
            riskTier: 'elevated',
            riskBasis: ['RE2 89.8% vs 98.0% threshold'],
            riskWatch: null,
            openMras: [],
            escalation: {
              escalate: true,
              answer: 'Yes, escalate (consumer impact on RE2) and scope a lookback.',
              conditionsMet: ['Consumer-impacting failures: Pinecone Wallet RE2 89.8% vs 98.0% threshold'],
              scopeLookback: true,
              suggestedDecision: { type: 'escalate', value: 'committee' },
              updateItems: ['RT-5'],
              nextSteps: ['Update RT-5 (the open KRI breach item for RE2) rather than opening a new issue'],
            },
            kris: [kri],
            trend: [],
          },
        ],
        freshness: { lastRunAt: '2026-12-15T06:00:00.000Z', stale: false },
        disclaimer: NOT_LEGAL_ADVICE,
      }),
    );
    const r = await h.getPartnerKris({ partner: 'Pinecone' });
    const p = (r.partners as Record<string, unknown>[])[0]!;
    expect((p.kris as { monthOverMonth: string }[])[0]!.monthOverMonth).toBe('-9.2 pts');
    expect(p.trendAlerts).toEqual([
      'Pinecone Wallet RE2: -9.2 pts month over month to 89.8% (2026-11), below the 98.0% threshold.',
    ]);
    expect(p.riskBasis).toEqual(['RE2 89.8% vs 98.0% threshold']);
    expect((p.escalation as { answer: string }).answer).toBe(
      'Yes, escalate (consumer impact on RE2) and scope a lookback.',
    );
    expect((p.escalation as { updateItems: string[] }).updateItems).toEqual(['RT-5']);
    expect(r.message).toContain('-9.2 pts month over month');
    // #36: the rule pack's title, quoted (never "Timely Investigation").
    expect((p.kris as { ruleTitle: string }[])[0]!.ruleTitle).toBe('Determination or provisional credit timing');
    expect(r.message).toContain('RE2 (Determination or provisional credit timing) 89.8% vs 98.0% threshold');
    expect(r.message).toContain(
      'Pinecone Wallet escalation: Yes, escalate (consumer impact on RE2) and scope a lookback.',
    );
    expect(JSON.stringify(r)).not.toContain('9.15');
    expect((p.kris as { status: string }[])[0]!.status).toBe('Breach');
    expect(r.tierNote).toBeUndefined();
  });

  it('get-partner-kris: repeats the tier note when open MRAs could not be read', async () => {
    const note = 'Open MRAs could not be read from Jira: risk tiers may be understated.';
    invokeRemote.mockResolvedValue(
      response(200, {
        asOf: '2026-12-15T06:00:00.000Z',
        lastRunId: 'R-MON1',
        partners: [
          { partnerId: 'kestrel', name: 'Kestrel Card', riskTier: 'elevated', kris: contextPack().partner!.kris },
        ],
        tierNote: note,
        disclaimer: NOT_LEGAL_ADVICE,
      }),
    );
    const r = await h.getPartnerKris({});
    expect(r.tierNote).toBe(note);
    expect(r.message).toContain(note);
  });

  it('#37: sampled RE6 is reported as a pending sample review, never as a breach', async () => {
    invokeRemote.mockResolvedValue(
      response(200, {
        asOf: '2026-12-17T05:54:00.000Z',
        lastRunId: 'R-1RS8407Y',
        partners: [
          {
            partnerId: 'kestrel',
            name: 'Kestrel Card',
            riskTier: 'high',
            kris: [
              {
                partnerId: 'kestrel',
                metric: 'RE6.explanation',
                ruleId: 'RE6',
                ruleTitle: 'No-error explanation and document rights (sampled)',
                value: null,
                threshold: 0.98,
                breached: false,
                period: { from: '2025-12-01', to: '2026-12-17' },
                momChangePts: null,
                trendAlert: false,
                sampleReview: {
                  selected: 25,
                  populationSize: 480,
                  partnerSelected: 9,
                  seed: '3f9c1a7be204',
                  month: '2026-11',
                  populationHash: '7e9dee5224e05105123861ea',
                  nextMonth: '2026-12',
                  reviewed: 0,
                  status: 'pending-reviewer',
                },
              },
            ],
          },
        ],
        disclaimer: NOT_LEGAL_ADVICE,
      }),
    );
    const r = await h.getPartnerKris({ partner: 'Kestrel' });
    const k = (r.partners as { kris: { status: string; value: string }[] }[])[0]!.kris[0]!;
    expect(k).toMatchObject({
      status: 'Sample review',
      threshold: '—',
      value:
        '2026-11 sample: 25 of 480 cases across partners (seed 3f9c1a7be204), 9 from Kestrel Card, pending reviewer · 2026-12 sample drawn when the month closes',
    });
    expect(r.message).toContain(
      'RE6 (No-error explanation and document rights (sampled)) 2026-11 sample: 25 of 480 cases across partners (seed 3f9c1a7be204), 9 from Kestrel Card, pending reviewer · 2026-12 sample drawn when the month closes (sample review, not a KRI breach)',
    );
    expect(r.message).not.toMatch(/RE6[^\n]*breached/);
  });

  it('get-partner-kris: all three partners with escalation stay under the size budget', async () => {
    const esc = {
      escalate: true,
      answer: 'Yes, escalate (high risk tier; open MRA RT-13 on RE2; consumer impact on RE2) and scope a lookback.',
      conditionsMet: [
        'Risk tier high: RE2 93.1% vs 98.0% threshold; breached RE2 has open MRA RT-13 (due 2027-01-31)',
        'Open MRA RT-13 on breached rule RE2 (commitment due 2027-01-31)',
        'Consumer-impacting failures: Kestrel Card RE2 93.1% vs 98.0% threshold (RE2 failures carry consumer amounts, so a lookback is needed)',
      ],
      scopeLookback: true,
      suggestedDecision: { type: 'escalate', value: 'committee' },
      updateItems: ['RT-4', 'RT-13'],
      nextSteps: [
        'Update RT-4 (the open KRI breach item for RE2) rather than opening a new issue',
        'Update RT-13 (open MRA on RE2) with the new breach against the 2027-01-31 commitment',
        'Scope a lookback: get the period approved (decision lookback-scope), then assign RT-4 to RegTrail Test Runner',
        'Record decision escalate: committee, with a rationale citing the condition(s) met',
      ],
    };
    const kris = contextPack().partner!.kris;
    invokeRemote.mockResolvedValue(
      response(200, {
        asOf: '2026-12-15T06:00:00.000Z',
        lastRunId: 'R-MON1',
        partners: ['kestrel', 'pinecone', 'larkspur'].map((id) => ({
          partnerId: id,
          name: id,
          riskTier: 'high',
          riskBasis: ['RE2 93.1% vs 98.0% threshold', 'breached RE2 has open MRA RT-13 (due 2027-01-31)'],
          riskWatch: "Becomes critical if RT-13 isn't remediated by 2027-01-31",
          escalation: esc,
          kris,
          trend: [],
        })),
        disclaimer: NOT_LEGAL_ADVICE,
      }),
    );
    const r = await h.getPartnerKris({});
    expect(new TextEncoder().encode(JSON.stringify(r)).length).toBeLessThanOrEqual(4000);
    // Never drops a partner or an escalation answer to fit.
    expect(r.truncated).toBeUndefined();
    expect((r.partners as { escalation: { answer: string } }[]).map((p) => p.escalation.answer)).toEqual([
      esc.answer,
      esc.answer,
      esc.answer,
    ]);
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
