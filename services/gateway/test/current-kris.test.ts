/** #37 (Chris's domain call): sampled RE6 never auto-breaches; KRIs need n >= 10 to breach. */
import { describe, expect, it } from 'vitest';
import type { Kri, KriMonthPoint, RuleId } from '@regtrail/contracts';
import { currentKris } from '../src/api/common.js';

const kri = (ruleId: RuleId, o: Partial<Kri> = {}): Kri => ({
  partnerId: 'kestrel',
  metric: `${ruleId}.x`,
  ruleId,
  value: 0.889,
  threshold: 0.98,
  breached: true,
  period: { from: '2025-12-01', to: '2026-12-17' },
  momChangePts: -11.1,
  trendAlert: true,
  ...o,
});
const pt = (ruleId: RuleId, month: string, passRate: number, evaluated: number): KriMonthPoint => ({
  partnerId: 'kestrel',
  ruleId,
  month,
  passRate,
  evaluated,
});
const judgment = (id: RuleId) => id === 'RE6';

describe('currentKris (#37)', () => {
  const c = {
    asOf: '2026-12-17T05:54:00.000Z',
    rules: [],
    sample: {
      seed: 'bc4a9a787ab3',
      size: 25,
      populationSize: 480,
      month: '2026-11',
      populationHash: 'ab'.repeat(32),
      refs: Array.from({ length: 25 }, (_, i) => `KST-${i}`),
    },
    kris: [kri('RE6'), kri('RE3'), kri('RE2')],
    kriTrend: [
      pt('RE6', '2026-10', 1, 4),
      pt('RE6', '2026-11', 0.8, 5),
      pt('RE3', '2026-11', 0.889, 9),
      pt('RE2', '2026-11', 0.931, 540),
    ],
  };
  const [re6, re3, re2] = currentKris(c, judgment);

  it('RE6 (sampled judgment rule): no pass rate, breach or trend alert; sample pending reviewer', () => {
    expect(re6).toMatchObject({
      value: null,
      breached: false,
      trendAlert: false,
      momChangePts: null,
      period: { from: '2026-11-01', to: '2026-11-30' },
      sampleReview: {
        selected: 25,
        populationSize: 480,
        partnerSelected: 5,
        seed: 'bc4a9a787ab3',
        month: '2026-11',
        nextMonth: '2026-12',
        reviewed: 0,
        status: 'pending-reviewer',
      },
    });
    expect(re6!.n).toBeUndefined();
  });

  it('RE6 before the first draw: awaiting month close, no sample figures', () => {
    const [none] = currentKris({ ...c, sample: undefined, kris: [kri('RE6')] }, judgment);
    expect(none!.sampleReview).toMatchObject({ selected: 0, seed: null, month: null, status: 'awaiting-month-close' });
  });

  it('n < 10: insufficient volume, never a breach or trend alert', () => {
    expect(re3).toMatchObject({ value: 0.889, breached: false, trendAlert: false, n: 9, insufficientVolume: true });
  });

  it('n >= 10: breach as before', () => {
    expect(re2).toMatchObject({ value: 0.931, breached: true, trendAlert: true, n: 540 });
    expect(re2!.insufficientVolume).toBeUndefined();
  });
});
