import { describe, expect, it } from 'vitest';
import { DEMO_PARTNERS, type ScopeContext, type ScopeParseResult, type TestScope } from '@regtrail/contracts';
import { LOOKBACK_PERIOD_OPTIONS, PACK_OPTIONS, parseScope, PERIOD_OPTIONS } from './parse-scope.js';

const ctx: ScopeContext = { today: '2026-12-15', partners: [...DEMO_PARTNERS] };
const ALL = ['kestrel', 'pinecone', 'larkspur'];

function ok(r: ScopeParseResult): TestScope & { normalized: string } {
  if (r.kind !== 'ok') throw new Error(`expected ok, got ${JSON.stringify(r)}`);
  return { ...r.scope, normalized: r.normalized };
}

describe('parseScope: phrasings', () => {
  it.each<[string, Partial<TestScope>]>([
    [
      'test RE2 for Kestrel since Dec 1',
      {
        kind: 'test',
        rulePackId: 'regE-1005.11',
        ruleIds: ['RE2'],
        partners: ['kestrel'],
        period: { from: '2026-12-01', to: '2026-12-15' },
      },
    ],
    [
      'Test RE2 for Kestrel since 2026-12-01',
      { ruleIds: ['RE2'], partners: ['kestrel'], period: { from: '2026-12-01', to: '2026-12-15' } },
    ],
    [
      'test re 2 for kestrel card since 12/1',
      { ruleIds: ['RE2'], partners: ['kestrel'], period: { from: '2026-12-01', to: '2026-12-15' } },
    ],
    [
      'provisional credit timing for Pinecone from Nov 1 to Nov 30',
      { ruleIds: ['RE2'], partners: ['pinecone'], period: { from: '2026-11-01', to: '2026-11-30' } },
    ],
    [
      'credit notice for Larkspur Nov 2026',
      { ruleIds: ['RE3'], partners: ['larkspur'], period: { from: '2026-11-01', to: '2026-11-30' } },
    ],
    [
      'Provisional credit notices for Larkspur in November',
      { ruleIds: ['RE3'], partners: ['larkspur'], period: { from: '2026-11-01', to: '2026-11-30' } },
    ],
    ['results notice, Kestrel, November', { ruleIds: ['RE4'], period: { from: '2026-11-01', to: '2026-11-30' } }],
    [
      'corrections for all partners Sep–Nov',
      { ruleIds: ['RE5'], partners: ALL, period: { from: '2026-09-01', to: '2026-11-30' } },
    ],
    ['correction Pinecone Sep-Nov', { ruleIds: ['RE5'], period: { from: '2026-09-01', to: '2026-11-30' } }],
    ['60-day coverage for Kestrel this week', { ruleIds: ['RE1'], period: { from: '2026-12-14', to: '2026-12-15' } }],
    [
      'Reg E for all partners this month',
      { rulePackId: 'regE-1005.11', ruleIds: [], partners: ALL, period: { from: '2026-12-01', to: '2026-12-15' } },
    ],
    [
      'error resolution, Kestrel, this quarter',
      { rulePackId: 'regE-1005.11', ruleIds: [], period: { from: '2026-10-01', to: '2026-12-15' } },
    ],
    [
      'disputes for Pinecone last month',
      { rulePackId: 'regE-1005.11', period: { from: '2026-11-01', to: '2026-11-30' } },
    ],
    [
      'CFPB complaints for Pinecone Q4',
      {
        rulePackId: 'cfpb-complaints',
        ruleIds: [],
        partners: ['pinecone'],
        period: { from: '2026-10-01', to: '2026-12-15' },
      },
    ],
    [
      'complaint response for Kestrel Q4 2025',
      { rulePackId: 'cfpb-complaints', ruleIds: ['CP1'], period: { from: '2025-10-01', to: '2025-12-31' } },
    ],
    ['final response Larkspur YTD', { ruleIds: ['CP2'], period: { from: '2026-01-01', to: '2026-12-15' } }],
    ['RE2 Kestrel last 30 days', { period: { from: '2026-11-16', to: '2026-12-15' } }],
    ['RE2 Kestrel last 7 business days', { period: { from: '2026-12-07', to: '2026-12-15' } }],
    ['RE2 Kestrel last 12 months', { period: { from: '2025-12-16', to: '2026-12-15' } }],
    ['RE2 Kestrel month to date', { period: { from: '2026-12-01', to: '2026-12-15' } }],
    ['RE2 Kestrel last week', { period: { from: '2026-12-07', to: '2026-12-13' } }],
    ['RE2 Kestrel last quarter', { period: { from: '2026-07-01', to: '2026-09-30' } }],
    ['RE2 Kestrel since Dec 20', { period: { from: '2025-12-20', to: '2026-12-15' } }],
    ['RE2 Kestrel from Nov 15 to Jan 10', { period: { from: '2025-11-15', to: '2026-01-10' } }],
    [
      're2, re3 for KST between 2026-10-01 and 2026-10-31',
      { ruleIds: ['RE2', 'RE3'], partners: ['kestrel'], period: { from: '2026-10-01', to: '2026-10-31' } },
    ],
    [
      'RE6 explanation for Kestrel month to date sample 25 seed abc',
      { ruleIds: ['RE6'], sample: { size: 25, seed: 'abc' } },
    ],
    ['You may test RE2 for Kestrel last month', { period: { from: '2026-11-01', to: '2026-11-30' } }],
    [
      'Reg E radar for Kestrel: due in 2 business days',
      { kind: 'radar', partners: ['kestrel'], period: null, withinBusinessDays: 2 },
    ],
    [
      'Kestrel disputes approaching deadline',
      { kind: 'radar', rulePackId: 'regE-1005.11', period: null, withinBusinessDays: 2 },
    ],
    [
      'Which Reg E cases are at risk for Pinecone within 3 business days?',
      { kind: 'radar', partners: ['pinecone'], withinBusinessDays: 3 },
    ],
    [
      'scope the lookback for RE2 Kestrel since 2023-01-01',
      { kind: 'lookback', ruleIds: ['RE2'], period: { from: '2023-01-01', to: '2026-12-15' } },
    ],
    ['4-year lookback for RE2 Kestrel', { kind: 'lookback', period: { from: '2022-12-15', to: '2026-12-15' } }],
    [
      'monitor Reg E all partners',
      { kind: 'monitor', partners: ALL, period: { from: '2025-12-01', to: '2026-12-15' } },
    ],
  ])('%s', (text, expected) => {
    expect(ok(parseScope(text, ctx))).toMatchObject(expected);
  });

  it('normalizes the BUILD-SPEC example', () => {
    expect(ok(parseScope('test RE2 for Kestrel since Dec 1', ctx)).normalized).toBe(
      'RE2 · Kestrel Card · 2026-12-01 to 2026-12-15',
    );
    expect(ok(parseScope('Reg E radar all partners', ctx)).normalized).toBe(
      'Radar · Reg E · All partners · due within 2 business days',
    );
  });

  it('ignores the Jira assignment preamble but keeps the quoted title', () => {
    const text =
      'You have been assigned to a work item "Test RE2 for Kestrel since Dec 1". Analyze the details of the work item and get started.';
    expect(ok(parseScope(text, ctx))).toMatchObject({ ruleIds: ['RE2'], partners: ['kestrel'] });
  });

  it('ignores the mention preamble and reads the comment body', () => {
    const text =
      'You have been mentioned in a comment on a work item.\n@RegTrail Test Runner please test RE3 for Pinecone last month';
    expect(ok(parseScope(text, ctx))).toMatchObject({
      ruleIds: ['RE3'],
      partners: ['pinecone'],
      period: { from: '2026-11-01' },
    });
  });

  it('is case-insensitive and deterministic', () => {
    const a = parseScope('TEST re2 FOR kestrel SINCE dec 1', ctx);
    expect(a).toEqual(parseScope('test RE2 for Kestrel since Dec 1', ctx));
  });

  it('a single-partner context needs no partner', () => {
    const one = { ...ctx, partners: [DEMO_PARTNERS[0]!] };
    expect(ok(parseScope('RE2 last month', one)).partners).toEqual(['kestrel']);
  });

  it('keeps the seed case and accepts a seed without a size', () => {
    expect(ok(parseScope('RE6 Kestrel last month seed AbC123', ctx)).sample).toEqual({ size: 25, seed: 'AbC123' });
    expect(ok(parseScope('RE6 Kestrel last month sample 10', ctx)).sample).toEqual({ size: 10, seed: '' });
  });
});

describe('parseScope: ambiguity and continuations', () => {
  it('asks for the partner, and every option continues', () => {
    const r = parseScope('test RE2 since Dec 1', ctx);
    expect(r).toMatchObject({
      kind: 'ambiguous',
      missing: 'partner',
      question: 'Which partner? Kestrel / Pinecone / Larkspur / All',
      options: ['Kestrel', 'Pinecone', 'Larkspur', 'All partners'],
      partial: { ruleIds: ['RE2'], period: { from: '2026-12-01', to: '2026-12-15' } },
    });
    if (r.kind !== 'ambiguous') return;
    expect(ok(parseScope(`test RE2 since Dec 1\nKestrel`, ctx)).partners).toEqual(['kestrel']);
    expect(ok(parseScope(`test RE2 since Dec 1\nAll partners`, ctx)).partners).toEqual(ALL);
    expect(ok(parseScope(`test RE2 since Dec 1\nAll`, ctx)).partners).toEqual(ALL);
    for (const o of r.options) expect(parseScope(`test RE2 since Dec 1\n${o}`, ctx).kind).toBe('ok');
  });

  it('asks for partner and period in ONE question when both are missing; every option continues (P2 #6)', () => {
    const r = parseScope('test RE2', ctx);
    expect(r).toMatchObject({ kind: 'ambiguous', missing: 'partner', partial: { ruleIds: ['RE2'] } });
    if (r.kind !== 'ambiguous') return;
    expect(r.question).toBe(
      'Which partner and period? Partner: Kestrel / Pinecone / Larkspur / All. Period: Last 30 days / Month to date / Last month / Quarter to date. Reply with both, e.g. "Kestrel last month".',
    );
    expect(r.options).toEqual([
      'Kestrel · Last month',
      'Pinecone · Last month',
      'Larkspur · Last month',
      'All partners · Last month',
    ]);
    for (const o of r.options) expect(parseScope(`test RE2\n${o}`, ctx).kind).toBe('ok');
    expect(ok(parseScope('test RE2\nPinecone month to date', ctx))).toMatchObject({
      partners: ['pinecone'],
      period: { from: '2026-12-01', to: '2026-12-15' },
    });
    // Only one of the two given: the other is asked next (never guessed).
    expect(parseScope('test RE2\nKestrel', ctx)).toMatchObject({ kind: 'ambiguous', missing: 'period' });
  });

  it('asks for the rule pack when neither rule nor pack is given', () => {
    const r = parseScope('test Kestrel since Dec 1', ctx);
    expect(r).toMatchObject({ kind: 'ambiguous', missing: 'rulePack', options: PACK_OPTIONS });
    expect(ok(parseScope('test Kestrel since Dec 1\nReg E', ctx)).rulePackId).toBe('regE-1005.11');
    expect(ok(parseScope('test Kestrel since Dec 1\nCFPB complaints', ctx)).rulePackId).toBe('cfpb-complaints');
  });

  it('asks for the pack when rules span both packs; the reply filters the rules', () => {
    const r = parseScope('RE2 and CP1 for Kestrel last month', ctx);
    expect(r).toMatchObject({ kind: 'ambiguous', missing: 'rulePack' });
    expect(ok(parseScope('RE2 and CP1 for Kestrel last month\nReg E', ctx)).ruleIds).toEqual(['RE2']);
  });

  it('asks for a test period, and every option continues', () => {
    const r = parseScope('test RE2 for Kestrel', ctx);
    expect(r).toMatchObject({ kind: 'ambiguous', missing: 'period', options: PERIOD_OPTIONS });
    const expected = [
      { from: '2026-11-16', to: '2026-12-15' },
      { from: '2026-12-01', to: '2026-12-15' },
      { from: '2026-11-01', to: '2026-11-30' },
      { from: '2026-10-01', to: '2026-12-15' },
    ];
    PERIOD_OPTIONS.forEach((o, i) =>
      expect(ok(parseScope(`test RE2 for Kestrel\n${o}`, ctx)).period).toEqual(expected[i]),
    );
  });

  it('regtrail-issue label -> lookback; asks for the lookback period; options continue', () => {
    const lctx = { ...ctx, labels: ['regtrail-issue'] };
    const title = 'Late provisional credit – Kestrel';
    const r = parseScope(title, lctx);
    expect(r).toMatchObject({
      kind: 'ambiguous',
      missing: 'period',
      options: LOOKBACK_PERIOD_OPTIONS,
      partial: { kind: 'lookback', ruleIds: ['RE2'], partners: ['kestrel'] },
    });
    const expected = [
      { from: '2025-12-16', to: '2026-12-15' },
      { from: '2023-01-01', to: '2026-12-15' },
      { from: '2022-09-01', to: '2026-12-15' },
    ];
    LOOKBACK_PERIOD_OPTIONS.forEach((o, i) => {
      const s = ok(parseScope(`${title}\n${o}`, lctx));
      expect(s.kind).toBe('lookback');
      expect(s.period).toEqual(expected[i]);
    });
  });

  it('radar needs no period', () => {
    expect(ok(parseScope('radar for Kestrel disputes', ctx)).period).toBeNull();
  });

  it('returns unrecognized only when nothing testable is found', () => {
    const r = parseScope('hello there, how are you?', ctx);
    expect(r.kind).toBe('unrecognized');
    if (r.kind === 'unrecognized') expect(r.examples.length).toBeGreaterThan(0);
    expect(
      parseScope(
        'You have been assigned to a work item "Weekly sync". Analyze the details of the work item and get started.',
        ctx,
      ).kind,
    ).toBe('unrecognized');
    expect(parseScope('', ctx).kind).toBe('unrecognized');
  });
});
