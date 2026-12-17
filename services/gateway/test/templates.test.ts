/** Reply templates are pure and deterministic (CLAUDE.md #3). */
import { describe, expect, it } from 'vitest';
import { NOT_LEGAL_ADVICE, type RunRecord } from '@regtrail/contracts';
import {
  daysLeftText,
  factsLine,
  fmtCents,
  fmtPct,
  renderHelp,
  renderQuestion,
  renderRunFailure,
  renderRunReply,
} from '../src/templates.js';
import { createFakeRules } from './helpers/fake-rules.js';

const rules = createFakeRules();

function completedRun(over: Partial<RunRecord> = {}): RunRecord {
  const scope = {
    kind: 'test' as const,
    rulePackId: 'regE-1005.11' as const,
    ruleIds: ['RE1' as const, 'RE2' as const],
    partners: ['kestrel'],
    period: { from: '2026-12-01', to: '2026-12-15' },
  };
  const result = rules.evaluate(
    {
      jobId: 'j',
      runId: 'R-ABCDEFGH',
      tenantId: 't',
      kind: 'test',
      scope,
      population: {
        rulePackId: 'regE-1005.11',
        partners: ['kestrel'],
        period: scope.period,
        asOf: '2026-12-15T17:00:00.000Z',
        status: 'all',
      },
      issuedAt: '2026-12-15T17:00:00.000Z',
      attempt: 1,
    },
    { disputes: [], complaints: [], populationQueryHash: 'x' },
  );
  return {
    runId: 'R-ABCDEFGH',
    tenantId: 't',
    status: 'completed',
    kind: 'test',
    scope,
    trigger: { source: 'agent-assignment' },
    createdAt: '2026-12-15T17:00:00.000Z',
    updatedAt: '2026-12-15T17:00:01.000Z',
    result,
    runners: [
      { runnerId: 'embedded-demo', runnerName: 'Ridgeline demo runner', attestation: 'demo', partners: ['kestrel'] },
    ],
    ...over,
  };
}

describe('templates', () => {
  it('formats numbers', () => {
    expect(fmtPct(0.933)).toBe('93.3%');
    expect(fmtPct(0.98)).toBe('98%');
    expect(fmtCents(1234567)).toBe('$12,345.67');
    expect(daysLeftText(0)).toBe('due today');
    expect(daysLeftText(1)).toBe('1 business day left');
    expect(daysLeftText(2)).toBe('2 business days left');
  });

  it('renders the completed-run reply: headline, rule lines, exceptions, facts, footer; ADF with mention + eCFR link', () => {
    const run = completedRun();
    const r = renderRunReply({
      run,
      normalized: 'RE1, RE2 · Kestrel Card · 2026-12-01 to 2026-12-15',
      thresholdFor: (id) => rules.getRule(id)?.defaultThreshold,
      mentionAccountId: 'acc-1',
    });
    const lines = r.text.split('\n');
    expect(lines[0]).toBe(
      'RegTrail test result: RE1, RE2 · Kestrel Card · 2026-12-01 to 2026-12-15 · 100 rows tested · FAIL (1 of 2 rules below threshold)',
    );
    expect(lines[1]).toBe('RE1 · 12 CFR 1005.11(b)(1) · 0 of 100 failed (100% vs 98%)');
    expect(lines[2]).toBe('RE2 · 12 CFR 1005.11(c)(2)(i) · 7 of 100 failed (93% vs 98%)');
    expect(lines[3]).toBe('Top exceptions (1 of 7):');
    expect(lines[4]).toBe('- KES-2b8c44 · RE2 · due 2026-12-01 · actual 2026-12-03');
    expect(lines[5]).toBe(''); // paragraph break before provenance (P2 #5)
    expect(lines[6]).toBe(
      `Run R-ABCDEFGH · rule pack regE-1005.11@v1 · calendar frb-2026-2027@v1 (non-business-day receipt: next-is-day-1) · as of 2026-12-15T17:00:00.000Z · result hash ${run.result!.resultHash.slice(0, 8)}… · runner Ridgeline demo runner (demo)`,
    );
    expect(lines[7]).toBe(NOT_LEGAL_ADVICE);
    expect(r.adf.type).toBe('doc');
    expect(r.adf.content[0]!.content![0]).toEqual({ type: 'mention', attrs: { id: 'acc-1' } });
    const json = JSON.stringify(r.adf);
    expect(json).toContain('"marks":[{"type":"link","attrs":{"href":"https://www.ecfr.gov/');
    // Deterministic
    expect(renderRunReply({ run, normalized: 'x' })).toEqual(renderRunReply({ run, normalized: 'x' }));
  });

  it('facts line shows the non-business-day receipt convention (omitted for results recorded before v1.1)', () => {
    const run = completedRun();
    run.result = { ...run.result!, receiptConvention: 'next-is-day-0' };
    expect(factsLine(run)).toContain('calendar frb-2026-2027@v1 (non-business-day receipt: next-is-day-0) · as of');
    const legacy = completedRun();
    delete (legacy.result as Partial<NonNullable<RunRecord['result']>>).receiptConvention;
    expect(factsLine(legacy)).toContain('calendar frb-2026-2027@v1 · as of');
  });

  it('renders radar, lookback and sample blocks when present', () => {
    const run = completedRun();
    run.result = {
      ...run.result!,
      radar: [
        {
          ref: 'KST-1',
          partnerId: 'kestrel',
          ruleId: 'RE2',
          missingAction: 'provisional-credit',
          dueDate: '2026-12-16',
          businessDaysRemaining: 1,
          amountCents: 100,
        },
      ],
      lookback: {
        ruleIds: ['RE2'],
        period: { from: '2023-01-01', to: '2026-12-15' },
        affectedCases: 37,
        affectedAmountCents: 1234500,
        byYear: [],
        affectedRefsHash: 'f'.repeat(64),
        sampleRefs: [],
      },
      sample: { seed: 'abc', size: 25, populationSize: 400, refs: [] },
    };
    const t = renderRunReply({ run }).text;
    expect(t).toContain('Deadline Radar: 1 open case due within 2 business days');
    expect(t).toContain('- KST-1 · RE2 · provisional-credit due 2026-12-16 (1 business day left)');
    expect(t).toContain(
      'Lookback 2023-01-01 to 2026-12-15 (RE2): 37 affected cases, $12,345.00; affected refs hash ffffffff…',
    );
    expect(t).toContain('Sample: 25 of 400 (seed abc), re-performable');
  });

  it('lookback: leads with remediation scope, no PASS/FAIL vs threshold, pass rate as context, by-year counts (#8)', () => {
    const run = completedRun({ kind: 'lookback' });
    run.scope = { ...run.scope, kind: 'lookback', ruleIds: ['RE2'] };
    run.result = {
      ...run.result!,
      rules: run.result!.rules.filter((r) => r.ruleId === 'RE2'),
      lookback: {
        ruleIds: ['RE2'],
        period: { from: '2022-09-01', to: '2026-12-15' },
        affectedCases: 249,
        affectedAmountCents: 6604869,
        byYear: [
          { year: 2025, partnerId: 'kestrel', cases: 60, amountCents: 100 },
          { year: 2026, partnerId: 'kestrel', cases: 150, amountCents: 200 },
          { year: 2025, partnerId: 'pinecone', cases: 39, amountCents: 300 },
        ],
        affectedRefsHash: 'f'.repeat(64),
        sampleRefs: [],
      },
    };
    const r = renderRunReply({ run, normalized: 'RE2 · Kestrel Card · 2022-09-01 to 2026-12-15' });
    const lines = r.text.split('\n');
    expect(lines[0]).toBe(
      'RegTrail lookback (remediation scope): 249 affected cases · $66,048.69 · 2022-09-01 to 2026-12-15 · RE2 · Kestrel Card · 100 rows tested',
    );
    expect(r.text).not.toMatch(/\bPASS\b|\bFAIL\b| vs 98%/);
    expect(lines[1]).toBe('RE2 · 12 CFR 1005.11(c)(2)(i) · 7 of 100 failed (pass rate 93%, context only)');
    expect(r.text).toContain('By year: 2025 99 ($4.00) · 2026 150 ($2.00)');
    // #35: Markdown paragraph breaks so these lines don't join the last exception bullet on the session card.
    expect(r.text).toMatch(/\n- [^\n]+\n\nLookback 2022-09-01 to 2026-12-15/);
    expect(r.text).toContain('\n\nBy year: ');
  });

  it('renders failure (with last known result), help and question texts with the footer', () => {
    const run = completedRun({ status: 'failed', result: undefined });
    const f = renderRunFailure({
      run,
      message: 'Kestrel laptop offline since 3:02 pm PT',
      lastKnown: { runId: 'R-OLD', completedAt: '2026-12-14T10:00:00.000Z', resultHash: 'a'.repeat(64) },
    });
    expect(f.text).toContain(
      'RegTrail could not complete run R-ABCDEFGH (RE1, RE2 · Kestrel Card · 2026-12-01 to 2026-12-15): Kestrel laptop offline since 3:02 pm PT.',
    );
    expect(f.text).toContain(
      'Last known result: run R-OLD completed 2026-12-14T10:00:00.000Z (result hash aaaaaaaa…).',
    );
    expect(f.text.endsWith(NOT_LEGAL_ADVICE)).toBe(true);
    const h = renderHelp({ reason: 'no rule', examples: ['test RE2 for Kestrel since Dec 1'] });
    expect(h.text).toBe(
      `RegTrail didn't recognize a test request (no rule). Try one of:\n- test RE2 for Kestrel since Dec 1\n${NOT_LEGAL_ADVICE}`,
    );
    expect(renderQuestion('Which partner? Kestrel / All', ['Kestrel', 'All'])).toBe('Which partner? Kestrel / All');
  });
});
