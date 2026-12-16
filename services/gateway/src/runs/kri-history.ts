/**
 * Monthly KRI history across monitor runs (NEEDS-AGENTS #20, #11).
 * Each completed monitor run contributes its complete months (before the as-of month, evaluated > 0). The Hub trend
 * is read from this history, so a runner with a narrower data window (e.g. a laptop file with November only) adds
 * or refreshes its months without erasing the others, and the partial current month never shows as 100%.
 */
import type { KriMonthPoint, PartnerId, RuleId, RunComputation } from '@regtrail/contracts';
import type { KriMonthRow, Repos } from '../db/repos.js';

/** Rows to store for one completed monitor run. */
export function kriMonthRows(runId: string, c: Pick<RunComputation, 'asOf' | 'kriTrend'>): KriMonthRow[] {
  const asOfMonth = c.asOf.slice(0, 7);
  return (c.kriTrend ?? [])
    .filter((t) => t.month < asOfMonth && t.evaluated > 0)
    .map((t) => ({
      partnerId: t.partnerId,
      ruleId: t.ruleId,
      month: t.month,
      passRate: t.passRate,
      evaluated: t.evaluated,
      runId,
      asOf: c.asOf,
    }));
}

/** First month of the 13-month window that ends with the month before `asOf`. */
export function trendFromMonth(asOf: string): string {
  const [y, m] = asOf.slice(0, 7).split('-').map(Number) as [number, number];
  const idx = y * 12 + (m - 1) - 13;
  return `${Math.floor(idx / 12)}-${String((idx % 12) + 1).padStart(2, '0')}`;
}

/** Stored history as trend points: the 13 complete months before the as-of month (the current month is partial). */
export function historyTrend(repos: Pick<Repos, 'kriMonths'>, tenantId: string, asOf: string): KriMonthPoint[] {
  const asOfMonth = asOf.slice(0, 7);
  return repos.kriMonths
    .list(tenantId, trendFromMonth(asOf))
    .filter((r) => r.month < asOfMonth)
    .map((r) => ({
      partnerId: r.partnerId as PartnerId,
      ruleId: r.ruleId as RuleId,
      month: r.month,
      passRate: r.passRate,
      evaluated: r.evaluated,
    }));
}
