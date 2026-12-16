// Pure view model for the RegTrail Hub. Components in frontend/hub.tsx stay thin.
import type { RunRecord } from '@regtrail/contracts';
import type { GatewayResult } from '../shared/constants';
import type { KrisResponse, RadarResponse, RunPostResponse } from '../actions/map';
import { fmtDateTime, partnerName, pct, shortHash } from '../shared/format';

export interface KriRow {
  key: string;
  partner: string;
  riskTier: string;
  ruleId: string;
  value: string;
  threshold: string;
  breached: boolean;
  trendAlert: boolean;
  momChange: string;
}

export function kriRows(d: KrisResponse | null): KriRow[] {
  if (!d) return [];
  return d.partners.flatMap((p) =>
    p.kris.map((k) => ({
      key: `${p.partnerId}-${k.ruleId}-${k.metric}`,
      partner: p.name,
      riskTier: p.riskTier,
      ruleId: k.ruleId,
      value: pct(k.value),
      threshold: pct(k.threshold),
      breached: k.breached,
      trendAlert: k.trendAlert,
      momChange: k.momChangePts === null ? '—' : `${k.momChangePts > 0 ? '+' : ''}${k.momChangePts.toFixed(1)} pts`,
    })),
  );
}

export function riskTierAppearance(tier: string): 'success' | 'moved' | 'removed' | 'default' {
  return tier === 'high' ? 'removed' : tier === 'elevated' ? 'moved' : tier === 'normal' ? 'success' : 'default';
}

export interface TrendPoint {
  month: string;
  series: string;
  /** Pass rate in percent (0–100), rounded to 0.1. */
  passRate: number;
}

/**
 * Trend points for the chart and the always-present trend table.
 * Series = partner × rule for KRIs that are breached or trend-alerted; if none, every partner for the first rule.
 */
export function trendPoints(d: KrisResponse | null): TrendPoint[] {
  if (!d) return [];
  const withTrend = d.partners;
  let wanted = new Set(
    withTrend.flatMap((p) => p.kris.filter((k) => k.breached || k.trendAlert).map((k) => `${p.partnerId}|${k.ruleId}`)),
  );
  if (wanted.size === 0) {
    const firstRule = withTrend.flatMap((p) => p.kris)[0]?.ruleId;
    wanted = new Set(withTrend.map((p) => `${p.partnerId}|${firstRule}`));
  }
  const pts: TrendPoint[] = [];
  for (const p of withTrend)
    for (const t of p.trend ?? [])
      if (wanted.has(`${p.partnerId}|${t.ruleId}`) && t.passRate !== null)
        pts.push({ month: t.month, series: `${p.name} ${t.ruleId}`, passRate: Math.round(t.passRate * 1000) / 10 });
  return pts.sort((a, b) => a.month.localeCompare(b.month) || a.series.localeCompare(b.series));
}

/** Pivot for the trend table: one row per month, one column per series. */
export function trendTable(points: TrendPoint[]): { series: string[]; rows: { month: string; values: string[] }[] } {
  const series = [...new Set(points.map((p) => p.series))].sort();
  const months = [...new Set(points.map((p) => p.month))].sort();
  const byKey = new Map(points.map((p) => [`${p.month}|${p.series}`, p.passRate]));
  return {
    series,
    rows: months.map((m) => ({
      month: m,
      values: series.map((s) => {
        const v = byKey.get(`${m}|${s}`);
        return v === undefined ? '—' : `${v.toFixed(1)}%`;
      }),
    })),
  };
}

export function radarView(d: RadarResponse | null, names: Record<string, string> = {}) {
  if (!d) return { total: 0, byPartner: [], items: [], within: 2 };
  const byPartnerMap = new Map<string, number>();
  for (const c of d.counts) byPartnerMap.set(c.partnerId, (byPartnerMap.get(c.partnerId) ?? 0) + c.count);
  return {
    total: [...byPartnerMap.values()].reduce((a, b) => a + b, 0),
    within: d.withinBusinessDays,
    byPartner: [...byPartnerMap.entries()].map(([id, count]) => ({ partner: partnerName(id, names), count })),
    counts: d.counts.map((c) => ({ ...c, partner: partnerName(c.partnerId, names) })),
    items: d.items.slice(0, 50).map((i) => ({
      key: `${i.ref}-${i.ruleId}-${i.missingAction}`,
      ref: i.ref,
      partner: partnerName(i.partnerId, names),
      ruleId: i.ruleId,
      missingAction: i.missingAction,
      dueDate: i.dueDate,
      daysLeft: i.businessDaysRemaining <= 0 ? 'due today' : String(i.businessDaysRemaining),
    })),
  };
}

export function partnerNames(d: KrisResponse | null): Record<string, string> {
  return Object.fromEntries((d?.partners ?? []).map((p) => [p.partnerId, p.name]));
}

export function recentRunRows(runs: RunRecord[] | null | undefined) {
  return (runs ?? []).slice(0, 10).map((r) => ({
    key: r.runId,
    runId: r.runId,
    kind: r.kind,
    status: r.status,
    createdAt: fmtDateTime(r.createdAt),
    issueKey: r.trigger?.issueKey ?? '—',
    source: r.trigger?.source ?? '—',
    resultHash: shortHash(r.result?.resultHash),
    attestation: [...new Set((r.runners ?? []).map((x) => x.attestation))].join(', ') || '—',
  }));
}

export function runStatusAppearance(s: string): 'success' | 'inprogress' | 'removed' | 'moved' | 'default' {
  return s === 'completed'
    ? 'success'
    : s === 'queued' || s === 'running'
      ? 'inprogress'
      : s === 'failed'
        ? 'removed'
        : s === 'needs-input'
          ? 'moved'
          : 'default';
}

export function freshnessText(d: KrisResponse | null): { text: string; stale: boolean } {
  if (!d) return { text: 'No monitoring data yet.', stale: false };
  const stale = d.freshness?.stale ?? false;
  return {
    text: `Data as of ${fmtDateTime(d.asOf)}${d.lastRunId ? ` · monitor run ${d.lastRunId}` : ''}${stale ? ' · stale (older than 26 h)' : ''}`,
    stale,
  };
}

export type RunNowOutcome =
  | { kind: 'queued'; runId: string; text: string }
  | { kind: 'needs-input'; question: string; options: string[] }
  | { kind: 'error'; text: string; examples?: string[] };

/** Maps the POST /api/run response for the Hub "Run now" box. */
export function runNowOutcome(res: GatewayResult<RunPostResponse>): RunNowOutcome {
  const d = res.data;
  if (res.ok && d?.status === 'needs-input')
    return { kind: 'needs-input', question: d.question ?? 'More detail needed.', options: d.options ?? [] };
  if (res.ok && d?.runId)
    return { kind: 'queued', runId: d.runId, text: `Run ${d.runId} ${d.status ?? 'queued'}: ${d.normalized ?? ''}` };
  if (res.error?.code === 'SCOPE_UNRECOGNIZED')
    return { kind: 'error', text: res.error.message || 'Request not recognized.', examples: d?.examples ?? [] };
  if (res.status === 0 || res.status >= 500)
    return { kind: 'error', text: `RegTrail gateway unavailable (${res.status || 'no response'}). Try again shortly.` };
  return { kind: 'error', text: res.error?.message || `Request failed (${res.status}).` };
}

/** Request text re-submitted after the user picks an option for a needs-input question. */
export function withChosenOption(text: string, option: string): string {
  return `${text.trim()} ${option.trim()}`;
}
