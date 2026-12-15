/** M5 lookback: failed cases for the scoped rules in the period, by year × partner. */
import type { LookbackSummary, Period, RuleId } from '@regtrail/contracts';
import { canonicalJson, sha256 } from '../hash.js';
import { yearOf } from '../dates.js';
import { cmp } from './population.js';
import type { CaseResult } from './types.js';

export const LOOKBACK_SAMPLE_REFS = 100;

export function buildLookback(results: CaseResult[], ruleIds: RuleId[], period: Period): LookbackSummary {
  const cases = new Map<string, CaseResult>();
  for (const r of results) if (r.outcome.status === 'fail' && !cases.has(r.ref)) cases.set(r.ref, r);
  const refs = [...cases.keys()].sort();
  const byYearMap = new Map<string, { year: number; partnerId: string; cases: number; amountCents: number }>();
  let total = 0;
  for (const ref of refs) {
    const r = cases.get(ref) as CaseResult;
    const year = yearOf(r.anchor);
    const k = `${year}|${r.partnerId}`;
    let row = byYearMap.get(k);
    if (!row) byYearMap.set(k, (row = { year, partnerId: r.partnerId, cases: 0, amountCents: 0 }));
    row.cases++;
    row.amountCents += r.amountCents ?? 0;
    total += r.amountCents ?? 0;
  }
  return {
    ruleIds: [...ruleIds],
    period: { ...period },
    affectedCases: refs.length,
    affectedAmountCents: total,
    byYear: [...byYearMap.values()].sort((a, b) => a.year - b.year || cmp(a.partnerId, b.partnerId)),
    affectedRefsHash: sha256(canonicalJson(refs)),
    sampleRefs: refs.slice(0, LOOKBACK_SAMPLE_REFS),
  };
}
