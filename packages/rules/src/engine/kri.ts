/** KRIs per partner × rule, month-over-month trend alerts (F9) and monthly trend points. */
import type { Kri, KriMonthPoint, PartnerId, Period, RuleId } from '@regtrail/contracts';
import { ruleMeta } from '../rules/meta.js';
import { addMonths, monthOf } from '../dates.js';
import { passRate, round, type CaseResult } from './types.js';

/** Drop greater than this many percentage points month over month raises a trend alert. */
export const TREND_ALERT_DROP_PTS = 5;
export const MONITOR_TREND_MONTHS = 13;

const METRIC: Record<RuleId, string> = {
  RE1: 'RE1.coverage',
  RE2: 'RE2.timeliness',
  RE3: 'RE3.timeliness',
  RE4: 'RE4.timeliness',
  RE5: 'RE5.timeliness',
  RE6: 'RE6.explanation',
  CP1: 'CP1.timeliness',
  CP2: 'CP2.timeliness',
  CP3: 'CP3.linkage',
};

export function kriMetric(ruleId: RuleId): string {
  return METRIC[ruleId];
}

interface Cell {
  pass: number;
  fail: number;
  evaluated: number;
}

type Monthly = Map<string, Cell>;
const key = (p: PartnerId, r: RuleId, m: string) => `${p}|${r}|${m}`;

export function monthly(results: CaseResult[]): Monthly {
  const m: Monthly = new Map();
  for (const r of results) {
    const k = key(r.partnerId, r.ruleId, monthOf(r.anchor));
    let c = m.get(k);
    if (!c) m.set(k, (c = { pass: 0, fail: 0, evaluated: 0 }));
    c.evaluated++;
    if (r.outcome.status === 'pass') c.pass++;
    else if (r.outcome.status === 'fail') c.fail++;
  }
  return m;
}

/** Percentage-point change from the month before the last full month to the last full month (before today's month). */
export function momChange(m: Monthly, partnerId: PartnerId, ruleId: RuleId, todayMonth: string): number | null {
  const prefix = `${partnerId}|${ruleId}|`;
  let last: string | null = null;
  for (const k of m.keys()) {
    if (!k.startsWith(prefix)) continue;
    const month = k.slice(prefix.length);
    if (month < todayMonth && (last === null || month > last)) last = month;
  }
  if (!last) return null;
  const cur = m.get(key(partnerId, ruleId, last));
  const prev = m.get(key(partnerId, ruleId, addMonths(last, -1)));
  if (!cur || !prev) return null;
  const a = passRate(cur.pass, cur.fail);
  const b = passRate(prev.pass, prev.fail);
  if (a === null || b === null) return null;
  return round((a - b) * 100, 2);
}

export function buildKris(args: {
  results: CaseResult[];
  partners: PartnerId[];
  ruleIds: RuleId[];
  period: Period;
  todayMonth: string;
  thresholds?: Partial<Record<RuleId, number>>;
  monthlyCells: Monthly;
}): Kri[] {
  const out: Kri[] = [];
  const agg = new Map<string, Cell>();
  for (const r of args.results) {
    const k = `${r.partnerId}|${r.ruleId}`;
    let c = agg.get(k);
    if (!c) agg.set(k, (c = { pass: 0, fail: 0, evaluated: 0 }));
    c.evaluated++;
    if (r.outcome.status === 'pass') c.pass++;
    else if (r.outcome.status === 'fail') c.fail++;
  }
  for (const partnerId of args.partners) {
    for (const ruleId of args.ruleIds) {
      const c = agg.get(`${partnerId}|${ruleId}`);
      const value = c ? passRate(c.pass, c.fail) : null;
      const threshold = args.thresholds?.[ruleId] ?? ruleMeta(ruleId).defaultThreshold;
      const mom = momChange(args.monthlyCells, partnerId, ruleId, args.todayMonth);
      out.push({
        partnerId,
        metric: kriMetric(ruleId),
        ruleId,
        value,
        threshold,
        breached: value !== null && value < threshold,
        period: { ...args.period },
        momChangePts: mom,
        trendAlert: mom !== null && mom < -TREND_ALERT_DROP_PTS,
      });
    }
  }
  return out;
}

export function trailingMonths(todayMonth: string, n: number): string[] {
  const out: string[] = [];
  for (let i = n - 1; i >= 0; i--) out.push(addMonths(todayMonth, -i));
  return out;
}

export function buildTrend(args: {
  monthlyCells: Monthly;
  partners: PartnerId[];
  ruleIds: RuleId[];
  months: string[];
}): KriMonthPoint[] {
  const out: KriMonthPoint[] = [];
  for (const partnerId of args.partners) {
    for (const ruleId of args.ruleIds) {
      for (const month of args.months) {
        const c = args.monthlyCells.get(key(partnerId, ruleId, month));
        out.push({
          partnerId,
          ruleId,
          month,
          passRate: c ? passRate(c.pass, c.fail) : null,
          evaluated: c?.evaluated ?? 0,
        });
      }
    }
  }
  return out;
}

export function monthsInData(m: Monthly): string[] {
  const s = new Set<string>();
  for (const k of m.keys()) s.add(k.slice(k.lastIndexOf('|') + 1));
  return [...s].sort();
}
