import { describe, expect, it } from 'vitest';
import type { DisputeCase, Kri, RunComputation } from '@regtrail/contracts';
import { frbCalendar as defaultCalendar } from '../calendar/frb.js';
import { addCalendarDays } from '../dates.js';
import { canonicalJson, resultHash } from '../hash.js';
import { complaint, dispute, job, openDispute, PQH } from '../testing/fixtures.js';
import { evaluate } from './evaluate.js';
import { mergeComputations } from './merge.js';
import { escalation, riskAssessment, riskTier } from './risk.js';
import { sha256 } from '../hash.js';
import { defaultSeed, seededSample } from './sample.js';

/** F1–F7 planted on small hand-built fixtures (synthetic, tokenized). */
const F_DISPUTES: DisputeCase[] = [
  dispute({
    caseRef: 'KST-00f001',
    noticeReceivedDate: '2026-11-16',
    provisionalCreditDate: '2026-12-03',
    provisionalCreditNoticeDate: '2026-12-04',
    investigationCompletedDate: '2026-12-10',
    resultsNoticeDate: '2026-12-11',
    determination: 'error',
    disposition: 'corrected',
    correctionDate: '2026-12-11',
  }), // F1
  dispute({
    caseRef: 'KST-00f002',
    provisionalCreditDate: '2026-11-10',
    investigationCompletedDate: '2026-12-01',
    resultsNoticeDate: '2026-12-02',
  }), // F2 missing credit notice
  dispute({ caseRef: 'PNC-00f003', partnerId: 'pinecone', resultsNoticeDate: '2026-11-16' }), // F3
  dispute({
    caseRef: 'PNC-00f004',
    partnerId: 'pinecone',
    determination: 'error',
    disposition: 'corrected',
    correctionDate: '2026-11-12',
  }), // F4
  dispute({
    caseRef: 'LKS-00f005',
    partnerId: 'larkspur',
    firstDepositDate: '2026-09-27', // transfer 2026-10-10 is 13 days after the first deposit → new account
    timelineApplied: 'standard',
    investigationCompletedDate: '2026-11-25',
    resultsNoticeDate: '2026-11-25',
  }), // F5
  dispute({
    caseRef: 'LKS-00f006',
    partnerId: 'larkspur',
    transactionDate: '2026-08-20',
    statementSentDate: '2026-09-15',
    noticeReceivedDate: '2026-11-10',
    disposition: 'denied-untimely',
    determination: null,
    investigationCompletedDate: '2026-11-10',
    resultsNoticeDate: '2026-11-10',
  }), // F6
  dispute({ caseRef: 'KST-000100' }),
  dispute({ caseRef: 'PNC-000100', partnerId: 'pinecone' }),
];

describe('evaluate: F1–F6 on hand-built Reg E fixtures', () => {
  const c = evaluate(job(), { disputes: F_DISPUTES, complaints: [], populationQueryHash: PQH });
  const rule = (id: string) => c.rules.find((r) => r.ruleId === id)!;
  const exc = (id: string) => rule(id).exceptions.map((e) => `${e.ref}:${e.status}`);

  it('records provenance', () => {
    expect(c).toMatchObject({
      rulePackVersion: 'regE-1005.11@v1.1',
      calendarVersion: 'frb-2022-2027@v1.1',
      receiptConvention: 'next-is-day-1',
      rowCount: 8,
      populationQueryHash: PQH,
    });
    expect(c.rules.map((r) => r.ruleId)).toEqual(['RE1', 'RE2', 'RE3', 'RE4', 'RE5', 'RE6']);
  });
  it('F1 late provisional credit (Thanksgiving) -> RE2 fail', () => {
    const e = rule('RE2').exceptions.find((x) => x.ref === 'KST-00f001')!;
    expect(e).toMatchObject({
      status: 'fail',
      dueDate: '2026-12-01',
      actualDate: '2026-12-03',
      businessDaysUsed: 12,
      amountCents: 12_500,
    });
    expect(e.reason).toContain('Thanksgiving excluded');
  });
  it('F2 missing credit notice -> RE3 fail', () => expect(exc('RE3')).toEqual(['KST-00f002:fail']));
  it('F3 late results notice -> RE4 fail', () => expect(exc('RE4')).toEqual(['PNC-00f003:fail']));
  it('F4 late correction -> RE5 fail', () => expect(exc('RE5')).toEqual(['PNC-00f004:fail']));
  it('F5 classification -> RE2 needs-data "Classification:"', () => {
    const e = rule('RE2').exceptions.find((x) => x.ref === 'LKS-00f005')!;
    expect(e.status).toBe('needs-data');
    expect(e.reason.startsWith('Classification:')).toBe(true);
  });
  it('F6 coverage window from transaction date -> RE1 fail', () => expect(exc('RE1')).toEqual(['LKS-00f006:fail']));
  it('counts and pass rates add up', () => {
    for (const r of c.rules) expect(r.pass + r.fail + r.na + r.needsData).toBe(r.evaluated);
    expect(rule('RE2')).toMatchObject({ evaluated: 8, fail: 1, needsData: 1 });
    expect(rule('RE2').passRate).toBe(Math.round((6 / 7) * 10000) / 10000);
  });
  it('per-partner summaries', () => {
    expect(c.partners.map((p) => [p.partnerId, p.rowCount])).toEqual([
      ['kestrel', 3],
      ['larkspur', 2],
      ['pinecone', 3],
    ]);
  });
  it('RE6 is evaluated on the seeded sample only', () => {
    expect(c.sample).toBeDefined();
    expect(c.sample!.seed).toBe(defaultSeed(PQH));
    expect(c.sample!.seed).toBe(PQH.slice(0, 12));
    expect(rule('RE6').evaluated).toBe(c.sample!.refs.length);
    expect(c.sample!.populationSize).toBe(c.sample!.refs.length); // < 25 eligible: all sampled
  });
});

describe('evaluate: F7 CFPB complaints', () => {
  const complaints = [
    complaint({
      complaintRef: 'CMP-00f007',
      firstResponseDate: '2026-10-20',
      firstResponseType: 'in-progress',
      finalResponseDate: '2026-12-15',
    }),
    complaint({ complaintRef: 'CMP-000002' }),
    complaint({
      complaintRef: 'CMP-000003',
      partnerId: 'pinecone',
      firstResponseType: 'in-progress',
      finalResponseDate: '2026-11-20',
    }),
  ];
  const c = evaluate(job({ scope: { rulePackId: 'cfpb-complaints' } }), {
    disputes: [],
    complaints,
    populationQueryHash: PQH,
  });
  it('CP1 day 19 and CP2 day 75 fail; CP3 not run unless requested', () => {
    expect(c.rulePackVersion).toBe('cfpb-complaints@v1.1');
    expect(c.rules.map((r) => r.ruleId)).toEqual(['CP1', 'CP2']);
    expect(c.rules[0]!.exceptions.map((e) => e.ref)).toEqual(['CMP-00f007']);
    expect(c.rules[1]!.exceptions.map((e) => e.reason)).toEqual([
      'Final response 2026-12-15, due 2026-11-30 (day 75 of 60)',
    ]);
  });
  it('CP3 runs when explicitly requested', () => {
    const c3 = evaluate(job({ scope: { rulePackId: 'cfpb-complaints', ruleIds: ['CP3'] } }), {
      disputes: [dispute()],
      complaints: [
        complaint({ linkedCaseRef: 'KST-000001' }),
        complaint({ complaintRef: 'CMP-000009', linkedCaseRef: 'KST-404404' }),
      ],
      populationQueryHash: PQH,
    });
    expect(c3.rules.map((r) => [r.ruleId, r.pass, r.fail])).toEqual([['CP3', 1, 1]]);
  });
});

describe('evaluate: population filter and as-of', () => {
  const rows = [
    dispute({ caseRef: 'KST-a' }),
    dispute({ caseRef: 'PNC-b', partnerId: 'pinecone' }),
    dispute({
      caseRef: 'KST-c',
      noticeReceivedDate: '2025-06-02',
      statementSentDate: '2025-05-20',
      investigationCompletedDate: '2025-06-05',
      resultsNoticeDate: '2025-06-06',
    }),
    openDispute({ caseRef: 'KST-d', noticeReceivedDate: '2026-12-10' }),
    dispute({ caseRef: 'KST-future', noticeReceivedDate: '2026-12-20' }),
  ];
  it('filters by partner, period and status; excludes notices after the watermark', () => {
    const c = evaluate(job({ scope: { partners: ['kestrel'], period: { from: '2026-11-01', to: '2026-12-31' } } }), {
      disputes: rows,
      complaints: [],
      populationQueryHash: PQH,
    });
    expect(c.rowCount).toBe(2);
    expect(c.partners.map((p) => p.partnerId)).toEqual(['kestrel']);
    const open = evaluate(job({ scope: { partners: ['kestrel'], period: null, kind: 'radar' } }), {
      disputes: rows,
      complaints: [],
      populationQueryHash: PQH,
    });
    expect(open.rowCount).toBe(1);
  });
  it('events after asOf are treated as not yet happened', () => {
    const late = dispute({
      caseRef: 'KST-x',
      noticeReceivedDate: '2026-12-01',
      investigationCompletedDate: '2026-12-10',
      resultsNoticeDate: '2026-12-11',
    });
    const j = job({ scope: { partners: ['kestrel'] } });
    j.population.asOf = '2026-12-08T15:00:00Z';
    const c = evaluate(j, { disputes: [late], complaints: [], populationQueryHash: PQH });
    const re2 = c.rules.find((r) => r.ruleId === 'RE2')!;
    expect(re2.na).toBe(1); // open and not yet due as of Dec 8
  });
  it('asOf converts to the calendar time zone ("today" in New York)', () => {
    const c1 = openDispute({ caseRef: 'KST-tz', noticeReceivedDate: '2026-12-01' }); // due 2026-12-15
    const j = job({ scope: { partners: ['kestrel'] } });
    j.population.asOf = '2026-12-16T03:00:00Z'; // still Dec 15 in New York
    const re2 = evaluate(j, { disputes: [c1], complaints: [], populationQueryHash: PQH }).rules[1]!;
    expect(re2.na).toBe(1);
    j.population.asOf = '2026-12-16T06:00:00Z'; // Dec 16 in New York
    expect(evaluate(j, { disputes: [c1], complaints: [], populationQueryHash: PQH }).rules[1]!.fail).toBe(1);
  });
});

describe('evaluate: exceptions cap and determinism', () => {
  const many = Array.from({ length: 120 }, (_, i) =>
    openDispute({ caseRef: `KST-${String(i).padStart(6, '0')}`, noticeReceivedDate: '2026-11-02' }),
  );
  it('caps exceptions at 50, sorted by ref, with the true total', () => {
    const c = evaluate(job(), { disputes: many, complaints: [], populationQueryHash: PQH });
    const re2 = c.rules.find((r) => r.ruleId === 'RE2')!;
    expect(re2.exceptions).toHaveLength(50);
    expect(re2.exceptionsTotal).toBe(120);
    const refs = re2.exceptions.map((e) => e.ref);
    expect(refs).toEqual([...refs].sort());
  });
  it('same inputs -> identical computation and hash; input order does not matter; runId excluded from hash', () => {
    const data = { disputes: [...F_DISPUTES, ...many], complaints: [], populationQueryHash: PQH };
    const a = evaluate(job(), data);
    const b = evaluate(job(), { ...data, disputes: [...data.disputes].reverse() });
    expect(canonicalJson(b)).toBe(canonicalJson(a));
    const c = evaluate(job({ runId: 'run-2', jobId: 'job-2' }), data);
    expect(c.runId).toBe('run-2');
    expect(c.resultHash).toBe(a.resultHash);
    expect(resultHash(a)).toBe(a.resultHash);
    const d = evaluate(job({ population: { ...job().population, asOf: '2026-12-16T17:00:00Z' } }), data);
    expect(d.resultHash).not.toBe(a.resultHash);
  });
});

describe('seededSample', () => {
  const refs = Array.from({ length: 200 }, (_, i) => `KST-${i.toString(16).padStart(6, '0')}`);
  it('same seed -> same sample, independent of input order and duplicates', () => {
    const a = seededSample(refs, 25, 'abc');
    expect(a).toHaveLength(25);
    expect(seededSample([...refs].reverse(), 25, 'abc')).toEqual(a);
    expect(seededSample([...refs, ...refs.slice(0, 10)], 25, 'abc')).toEqual(a);
    expect(a).toEqual([...a].sort());
  });
  it('different seed -> different sample; small populations are taken whole', () => {
    expect(seededSample(refs, 25, 'abd')).not.toEqual(seededSample(refs, 25, 'abc'));
    expect(seededSample(['b', 'a'], 25, 'x')).toEqual(['a', 'b']);
    expect(seededSample(refs, 0, 'x')).toEqual([]);
  });
  it('a scope sample (size + seed) drives RE6', () => {
    const noErr = refs.map((r) => dispute({ caseRef: r }));
    const c = evaluate(job({ scope: { ruleIds: ['RE6'], sample: { size: 10, seed: 'abc' } } }), {
      disputes: noErr,
      complaints: [],
      populationQueryHash: PQH,
    });
    expect(c.sample).toEqual({
      seed: 'abc',
      size: 10,
      populationSize: 200,
      refs: seededSample(refs, 10, 'abc'),
      populationHash: sha256([...refs].sort().join('\n')),
    });
    expect(c.rules[0]!.evaluated).toBe(10);
    const dflt = evaluate(job({ scope: { ruleIds: ['RE6'] } }), {
      disputes: noErr,
      complaints: [],
      populationQueryHash: PQH,
    });
    expect(dflt.sample!.refs).toHaveLength(25);
  });

  it('#37: a month-restricted sample draws only from that month; stored refs are reused, not re-drawn', () => {
    // 100 cases with October notices, 100 with November notices.
    const cases = refs.map((r, i) =>
      dispute({ caseRef: r, noticeReceivedDate: i < 100 ? '2026-10-05' : '2026-11-05' }),
    );
    const nov = refs.slice(100);
    const a = evaluate(
      job({ scope: { ruleIds: ['RE6'], sample: { size: 10, seed: 'monitor-2026-11', month: '2026-11' } } }),
      {
        disputes: cases,
        complaints: [],
        populationQueryHash: PQH,
      },
    );
    expect(a.sample).toMatchObject({
      month: '2026-11',
      populationSize: 100,
      refs: seededSample(nov, 10, 'monitor-2026-11'),
      populationHash: sha256([...nov].sort().join('\n')),
    });
    expect(a.sample!.reused).toBeUndefined();
    expect(a.sample!.refs.every((r) => nov.includes(r))).toBe(true);
    // A later run with more November cases and the stored refs: the same refs, flagged as reused.
    const later = [...cases, dispute({ caseRef: 'KST-ffffff', noticeReceivedDate: '2026-11-20' })];
    const b = evaluate(
      job({
        scope: {
          ruleIds: ['RE6'],
          sample: {
            size: 10,
            seed: 'monitor-2026-11',
            month: '2026-11',
            refs: a.sample!.refs,
            populationHash: a.sample!.populationHash,
          },
        },
      }),
      { disputes: later, complaints: [], populationQueryHash: 'f'.repeat(64) },
    );
    expect(b.sample!.refs).toEqual(a.sample!.refs);
    expect(b.sample!.reused).toBe(true);
    // The sample keeps the hash of the population it was drawn from, though that population has grown since.
    expect(b.sample!.populationHash).toBe(a.sample!.populationHash);
    expect(b.rules[0]!.evaluated).toBe(10);
  });
});

/** Monthly RE2 history for one partner: `fails[m]` late cases out of 50 in month m (2026-06 … 2026-11). */
function history(partnerId: string, prefix: string, fails: number[]): DisputeCase[] {
  const out: DisputeCase[] = [];
  fails.forEach((f, m) => {
    const month = `2026-${String(6 + m).padStart(2, '0')}`;
    for (let i = 0; i < 50; i++) {
      const notice = `${month}-02`;
      out.push(
        dispute({
          caseRef: `${prefix}-${month}-${String(i).padStart(3, '0')}`,
          partnerId,
          statementSentDate: addCalendarDays(notice, -10),
          noticeReceivedDate: notice,
          investigationCompletedDate: addCalendarDays(notice, i < f ? 25 : 3),
          resultsNoticeDate: addCalendarDays(notice, i < f ? 25 : 3),
        }),
      );
    }
  });
  return out;
}

describe('KRIs, trend alerts (F9) and kriTrend', () => {
  const data = {
    disputes: [...history('kestrel', 'KST', [0, 0, 0, 0, 0, 6]), ...history('pinecone', 'PNC', [0, 0, 0, 0, 0, 0])],
    complaints: [],
    populationQueryHash: PQH,
  };
  const c = evaluate(
    job({
      scope: { ruleIds: ['RE2'], partners: ['kestrel', 'pinecone'], period: { from: '2026-06-01', to: '2026-11-30' } },
    }),
    data,
  );
  const kri = (p: string) => c.kris.find((k) => k.partnerId === p && k.ruleId === 'RE2')!;
  it('Kestrel November drop of 12 pts raises a trend alert and breaches 0.98', () => {
    expect(kri('kestrel')).toMatchObject({
      metric: 'RE2.timeliness',
      value: 0.98,
      threshold: 0.98,
      breached: false,
      momChangePts: -12,
      trendAlert: true,
    });
    expect(kri('kestrel').period).toEqual({ from: '2026-06-01', to: '2026-11-30' });
    expect(kri('pinecone')).toMatchObject({ value: 1, breached: false, momChangePts: 0, trendAlert: false });
  });
  it('per-tenant thresholds override defaults', () => {
    const t = evaluate(
      job({
        scope: { ruleIds: ['RE2'], partners: ['kestrel'], period: { from: '2026-11-01', to: '2026-11-30' } },
        thresholds: { RE2: 0.95 },
      }),
      data,
    );
    expect(t.kris[0]).toMatchObject({ value: 0.88, threshold: 0.95, breached: true, momChangePts: null });
  });
  it('kriTrend has monthly points for test runs and 13 trailing months for monitor runs', () => {
    expect(c.kriTrend!.filter((p) => p.partnerId === 'kestrel').map((p) => [p.month, p.passRate])).toEqual([
      ['2026-06', 1],
      ['2026-07', 1],
      ['2026-08', 1],
      ['2026-09', 1],
      ['2026-10', 1],
      ['2026-11', 0.88],
    ]);
    const m = evaluate(
      job({
        kind: 'monitor',
        scope: {
          kind: 'monitor',
          ruleIds: ['RE2'],
          partners: ['kestrel'],
          period: { from: '2025-12-01', to: '2026-12-15' },
        },
      }),
      data,
    );
    const months = m.kriTrend!.map((p) => p.month);
    expect(months).toHaveLength(13);
    expect(months[0]).toBe('2025-12');
    expect(months[12]).toBe('2026-12');
  });
});

describe('riskTier', () => {
  const k = (o: Partial<Kri>): Kri => ({
    partnerId: 'kestrel',
    metric: 'RE2.timeliness',
    ruleId: 'RE2',
    value: 0.99,
    threshold: 0.98,
    breached: false,
    period: { from: '2026-11-01', to: '2026-11-30' },
    momChangePts: null,
    trendAlert: false,
    ...o,
  });
  it.each([
    ['normal', [k({})]],
    ['elevated', [k({ trendAlert: true })]],
    ['elevated', [k({ value: 0.95, breached: true })]],
    ['high', [k({ value: 0.85, breached: true })]],
    ['high', [k({ value: 0.97, breached: true }), k({ ruleId: 'RE3', value: 0.97, breached: true })]],
    ['normal', []],
  ] as const)('%s', (tier, kris) => expect(riskTier([...kris])).toBe(tier));
});

describe('riskAssessment (Run 4: open MRA aware, critical tier)', () => {
  const k = (o: Partial<Kri>): Kri => ({
    partnerId: 'kestrel',
    metric: 'RE2.timeliness',
    ruleId: 'RE2',
    value: 0.95,
    threshold: 0.98,
    breached: true,
    period: { from: '2026-11-01', to: '2026-11-30' },
    momChangePts: -3.1,
    trendAlert: false,
    ...o,
  });
  const mra = { key: 'RT-13', partnerId: 'kestrel' as const, ruleId: 'RE2' as const, dueDate: '2027-01-31' };

  it('no open MRA: same as riskTier', () => {
    const a = riskAssessment([k({})], { openMras: [], today: '2026-12-17' });
    expect(a.tier).toBe('elevated');
    expect(a.basis).toEqual(['RE2 95.0% vs 98.0% threshold']);
    expect(a.watch).toBeNull();
  });

  it('breached rule with an open MRA → high, with the critical watch line', () => {
    const a = riskAssessment([k({})], { openMras: [mra], today: '2026-12-17' });
    expect(a.tier).toBe('high');
    expect(a.basis).toContain('breached RE2 has open MRA RT-13 (due 2027-01-31)');
    expect(a.watch).toBe("Becomes critical if RT-13 isn't remediated by 2027-01-31");
  });

  it('open MRA past its commitment date → critical', () => {
    const a = riskAssessment([k({})], { openMras: [mra], today: '2027-02-01' });
    expect(a.tier).toBe('critical');
    expect(a.basis).toContain('breached RE2 has open MRA RT-13, past its commitment date 2027-01-31');
    expect(a.watch).toBeNull();
    // Due today is not yet overdue.
    expect(riskAssessment([k({})], { openMras: [mra], today: '2027-01-31' }).tier).toBe('high');
  });

  it('MRA on another rule, another partner, or an unbreached rule does not raise the tier', () => {
    for (const m of [
      { ...mra, ruleId: 'RE3' as const },
      { ...mra, partnerId: 'pinecone' as const },
    ])
      expect(riskAssessment([k({})], { openMras: [m], today: '2026-12-17' }).tier).toBe('elevated');
    expect(riskAssessment([k({ breached: false, value: 0.99 })], { openMras: [mra] }).tier).toBe('normal');
  });

  it('without today, an overdue MRA counts as high (never critical)', () => {
    expect(riskAssessment([k({})], { openMras: [{ ...mra, dueDate: '2020-01-01' }] }).tier).toBe('high');
  });
});

describe('escalation (Run 4, #32)', () => {
  const k = (o: Partial<Kri>): Kri => ({
    partnerId: 'pinecone',
    metric: 'RE2.timeliness',
    ruleId: 'RE2',
    value: 0.898,
    threshold: 0.98,
    breached: true,
    period: { from: '2026-11-01', to: '2026-11-30' },
    momChangePts: -9.2,
    trendAlert: true,
    ...o,
  });

  it('Pinecone RE2 breach (elevated): escalate for consumer impact, scope a lookback, update RT-5', () => {
    const kris = [k({})];
    const e = escalation({
      partnerName: 'Pinecone Wallet',
      kris,
      assessment: riskAssessment(kris),
      openMras: [],
      breachIssues: [{ ruleId: 'RE2', key: 'RT-5' }],
    });
    expect(e.escalate).toBe(true);
    expect(e.answer).toBe('Yes, escalate (consumer impact on RE2) and scope a lookback.');
    expect(e.conditionsMet).toEqual([
      'Consumer-impacting failures: Pinecone Wallet RE2 89.8% vs 98.0% threshold (RE2 failures carry consumer amounts)',
    ]);
    expect(e.scopeLookback).toBe(true);
    expect(e.updateItems).toEqual(['RT-5']);
    expect(e.nextSteps[0]).toBe('Update RT-5 (the open KRI breach item for RE2) rather than opening a new issue');
    expect(e.suggestedDecision).toEqual({ type: 'escalate', value: 'committee' });
  });

  it('Kestrel RE2 with open MRA RT-13: high tier, MRA and consumer impact', () => {
    const kris = [k({ partnerId: 'kestrel', trendAlert: false, momChangePts: -1 })];
    const openMras = [{ key: 'RT-13', partnerId: 'kestrel' as const, ruleId: 'RE2' as const, dueDate: '2027-01-31' }];
    const e = escalation({
      partnerName: 'Kestrel Card',
      kris,
      assessment: riskAssessment(kris, { openMras, today: '2026-12-17' }),
      openMras,
      breachIssues: [{ ruleId: 'RE2', key: 'RT-4' }],
    });
    expect(e.answer).toBe(
      'Yes, escalate (high risk tier; open MRA RT-13 on RE2; consumer impact on RE2) and scope a lookback.',
    );
    expect(e.updateItems).toEqual(['RT-4', 'RT-13']);
  });

  it('trend alert only, RE3 breach (no consumer amounts): no escalation', () => {
    const kris = [
      k({ breached: false, value: 0.985 }),
      k({ ruleId: 'RE3', metric: 'RE3.timeliness', trendAlert: false }),
    ];
    const e = escalation({
      partnerName: 'Larkspur Pay',
      kris,
      assessment: riskAssessment(kris),
      openMras: [],
      breachIssues: [],
    });
    expect(e.escalate).toBe(false);
    expect(e.answer).toBe('No: no escalation condition is met. Keep monitoring.');
    expect(e.suggestedDecision).toBeNull();
  });

  it('already escalated, lookback on record: no new decision, no new lookback', () => {
    const kris = [k({})];
    const e = escalation({
      partnerName: 'Pinecone Wallet',
      kris,
      assessment: riskAssessment(kris),
      openMras: [],
      breachIssues: [],
      escalatedAlready: { value: 'committee', createdAt: '2026-12-16T10:00:00.000Z' },
      lookbackOnRecord: 'R-ABCDEFGH',
    });
    expect(e.answer).toBe('Already escalated (committee, 2026-12-16); conditions still met: consumer impact on RE2.');
    expect(e.scopeLookback).toBe(false);
    expect(e.suggestedDecision).toBeNull();
  });

  it('critical tier proposes escalation to the CCO', () => {
    const kris = [k({ partnerId: 'kestrel' })];
    const openMras = [{ key: 'RT-13', partnerId: 'kestrel' as const, ruleId: 'RE2' as const, dueDate: '2026-12-01' }];
    const e = escalation({
      partnerName: 'Kestrel Card',
      kris,
      assessment: riskAssessment(kris, { openMras, today: '2026-12-17' }),
      openMras,
      breachIssues: [],
    });
    expect(e.suggestedDecision).toEqual({ type: 'escalate', value: 'cco' });
    expect(e.answer.startsWith('Yes, escalate (critical risk tier;')).toBe(true);
  });
});

describe('Deadline Radar', () => {
  // today = Tue 2026-12-15
  const open = [
    openDispute({ caseRef: 'KST-r01', noticeReceivedDate: '2026-12-02' }), // RE2 due 12-16 (1 BD)
    openDispute({ caseRef: 'KST-r02', noticeReceivedDate: '2026-12-01' }), // due 12-15 (0 BD)
    openDispute({ caseRef: 'KST-r03', noticeReceivedDate: '2026-12-08' }), // due 12-22 (5 BD) -> outside
    openDispute({ caseRef: 'KST-r04', noticeReceivedDate: '2026-11-20' }), // overdue -> not radar
    openDispute({ caseRef: 'KST-r05', noticeReceivedDate: '2026-12-10', provisionalCreditDate: '2026-12-14' }), // credit notice due 12-16
    openDispute({
      caseRef: 'PNC-r06',
      partnerId: 'pinecone',
      noticeReceivedDate: '2026-12-01',
      investigationCompletedDate: '2026-12-14',
      determination: 'error',
    }), // results 12-17, correction 12-15
    openDispute({
      caseRef: 'KST-r07',
      noticeReceivedDate: '2026-11-02',
      provisionalCreditDate: '2026-11-05',
      provisionalCreditNoticeDate: '2026-11-06',
    }), // outer 12-17
    dispute({ caseRef: 'KST-r08', noticeReceivedDate: '2026-12-02' }), // closed: ignored
  ];
  const c = evaluate(job({ kind: 'radar', scope: { kind: 'radar', period: null } }), {
    disputes: open,
    complaints: [],
    populationQueryHash: PQH,
  });
  it('lists open cases with the required action missing, due within 2 business days', () => {
    expect(c.radar!.map((r) => [r.ref, r.ruleId, r.missingAction, r.dueDate, r.businessDaysRemaining])).toEqual([
      ['KST-r02', 'RE2', 'determination/provisional-credit', '2026-12-15', 0],
      ['PNC-r06', 'RE5', 'correction', '2026-12-15', 0],
      ['KST-r01', 'RE2', 'determination/provisional-credit', '2026-12-16', 1],
      ['KST-r05', 'RE3', 'credit-notice', '2026-12-16', 1],
      ['KST-r07', 'RE2', 'determination', '2026-12-17', 2],
      ['PNC-r06', 'RE4', 'results-notice', '2026-12-17', 2],
    ]);
    expect(c.rowCount).toBe(7);
    expect(c.kriTrend).toBeUndefined();
  });
  it('honours withinBusinessDays and CFPB actions', () => {
    const r = evaluate(job({ kind: 'radar', scope: { kind: 'radar', period: null, withinBusinessDays: 5 } }), {
      disputes: open,
      complaints: [],
      populationQueryHash: PQH,
    });
    expect(r.radar!.some((x) => x.ref === 'KST-r03')).toBe(true);
    const cp = evaluate(job({ kind: 'radar', scope: { kind: 'radar', rulePackId: 'cfpb-complaints', period: null } }), {
      disputes: [],
      complaints: [
        complaint({
          complaintRef: 'CMP-r1',
          receivedDate: '2026-12-01',
          firstResponseDate: null,
          firstResponseType: null,
          status: 'open',
        }),
        complaint({
          complaintRef: 'CMP-r2',
          receivedDate: '2026-10-17',
          firstResponseDate: '2026-10-20',
          firstResponseType: 'in-progress',
          status: 'open',
        }),
      ],
      populationQueryHash: PQH,
    });
    expect(cp.radar!.map((x) => [x.ref, x.missingAction, x.dueDate, x.businessDaysRemaining])).toEqual([
      ['CMP-r1', 'cfpb-response', '2026-12-16', 1],
      ['CMP-r2', 'cfpb-final-response', '2026-12-16', 1],
    ]);
  });
});

describe('lookback (M5)', () => {
  const rows = [
    ...history('kestrel', 'KST', [2, 0, 0, 0, 0, 3]),
    dispute({
      caseRef: 'KST-2024-late',
      noticeReceivedDate: '2024-03-04',
      statementSentDate: '2024-02-20',
      investigationCompletedDate: '2024-04-01',
      resultsNoticeDate: '2024-04-01',
      amountCents: 1000,
    }),
  ];
  const c = evaluate(
    job({
      kind: 'lookback',
      scope: {
        kind: 'lookback',
        ruleIds: ['RE2'],
        partners: ['kestrel'],
        period: { from: '2022-09-01', to: '2026-12-15' },
      },
    }),
    { disputes: rows, complaints: [], populationQueryHash: PQH },
  );
  it('counts and amounts by year × partner with a hash of affected refs', () => {
    expect(c.lookback).toMatchObject({ ruleIds: ['RE2'], affectedCases: 6, affectedAmountCents: 5 * 12_500 + 1000 });
    expect(c.lookback!.byYear).toEqual([
      { year: 2024, partnerId: 'kestrel', cases: 1, amountCents: 1000 },
      { year: 2026, partnerId: 'kestrel', cases: 5, amountCents: 62_500 },
    ]);
    expect(c.lookback!.sampleRefs).toHaveLength(6);
    expect(c.lookback!.affectedRefsHash).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('evaluate: non-business-day receipt convention', () => {
  // Saturday notice 2026-11-14 with provisional credit on Tue 2026-12-01.
  const sat = [
    dispute({
      caseRef: 'KST-0005a7',
      noticeReceivedDate: '2026-11-14',
      provisionalCreditDate: '2026-12-01',
      provisionalCreditNoticeDate: '2026-12-01',
      investigationCompletedDate: '2026-12-10',
    }),
  ];
  const run = (conv?: 'next-is-day-0' | 'next-is-day-1') => {
    const cal = defaultCalendar();
    if (conv) cal.nonBusinessDayReceipt = conv;
    else delete cal.nonBusinessDayReceipt;
    return evaluate(job({ calendar: cal, scope: { ruleIds: ['RE2'] } }), {
      disputes: sat,
      complaints: [],
      populationQueryHash: PQH,
    });
  };
  it.each([
    [undefined, 'next-is-day-1', 1],
    ['next-is-day-1', 'next-is-day-1', 1],
    ['next-is-day-0', 'next-is-day-0', 0],
  ] as const)('calendar %s → computation.receiptConvention %s, %i RE2 fail', (conv, recorded, fails) => {
    const c = run(conv);
    expect(c.receiptConvention).toBe(recorded);
    expect(c.rules[0]!.fail).toBe(fails);
    expect(c.resultHash).toBe(resultHash(c));
  });
  it('the convention is part of the result hash', () => {
    expect(run('next-is-day-0').resultHash).not.toBe(run('next-is-day-1').resultHash);
  });
});

describe('mergeComputations', () => {
  const kst = F_DISPUTES.filter((d) => d.partnerId === 'kestrel');
  const pnc = F_DISPUTES.filter((d) => d.partnerId === 'pinecone');
  const scopeFor = (p: string) => job({ scope: { partners: [p] } });
  const a = evaluate(scopeFor('kestrel'), { disputes: kst, complaints: [], populationQueryHash: PQH });
  const b = evaluate(scopeFor('pinecone'), { disputes: pnc, complaints: [], populationQueryHash: PQH });
  const whole = evaluate(job({ scope: { partners: ['kestrel', 'pinecone'] } }), {
    disputes: [...kst, ...pnc],
    complaints: [],
    populationQueryHash: PQH,
  });
  const m = mergeComputations([a, b]);
  const strip = (c: RunComputation) =>
    c.rules.map(({ ruleId, evaluated, pass, fail, na, needsData, passRate, exceptionsTotal }) => ({
      ruleId,
      evaluated,
      pass,
      fail,
      na,
      needsData,
      passRate,
      exceptionsTotal,
    }));
  it('sums counts and recomputes pass rates and the hash', () => {
    expect(m.rowCount).toBe(a.rowCount + b.rowCount);
    expect(strip(m).filter((r) => r.ruleId !== 'RE6')).toEqual(strip(whole).filter((r) => r.ruleId !== 'RE6'));
    expect(m.partners.map((p) => p.partnerId)).toEqual(['kestrel', 'pinecone']);
    expect(m.scope.partners).toEqual(['kestrel', 'pinecone']);
    expect(m.kris).toEqual(whole.kris);
    expect(m.resultHash).toBe(resultHash(m));
    expect(m.resultHash).not.toBe(a.resultHash);
  });
  it('is order independent and rejects mixed runs', () => {
    expect(mergeComputations([b, a]).resultHash).toBe(m.resultHash);
    expect(() => mergeComputations([a, { ...b, runId: 'other' }])).toThrow();
    expect(() => mergeComputations([])).toThrow();
    expect(() => mergeComputations([a, { ...b, receiptConvention: 'next-is-day-0' }])).toThrow(/receiptConvention/);
  });
  it('merges radar items and lookbacks', () => {
    const r1 = evaluate(job({ kind: 'radar', scope: { kind: 'radar', partners: ['kestrel'], period: null } }), {
      disputes: [openDispute({ caseRef: 'KST-r', noticeReceivedDate: '2026-12-02' })],
      complaints: [],
      populationQueryHash: PQH,
    });
    const r2 = evaluate(job({ kind: 'radar', scope: { kind: 'radar', partners: ['pinecone'], period: null } }), {
      disputes: [openDispute({ caseRef: 'PNC-r', partnerId: 'pinecone', noticeReceivedDate: '2026-12-01' })],
      complaints: [],
      populationQueryHash: PQH,
    });
    expect(mergeComputations([r1, r2]).radar!.map((x) => x.ref)).toEqual(['PNC-r', 'KST-r']);
    const lb = (p: string, rows: DisputeCase[]) =>
      evaluate(job({ kind: 'lookback', scope: { kind: 'lookback', partners: [p], ruleIds: ['RE2'] } }), {
        disputes: rows,
        complaints: [],
        populationQueryHash: PQH,
      });
    const l1 = lb('kestrel', history('kestrel', 'KST', [0, 0, 0, 0, 0, 3]));
    const l2 = lb('pinecone', history('pinecone', 'PNC', [0, 0, 0, 0, 0, 2]));
    const ml = mergeComputations([l1, l2]).lookback!;
    expect(ml.affectedCases).toBe(5);
    expect(ml.sampleRefs).toHaveLength(5);
  });
});
