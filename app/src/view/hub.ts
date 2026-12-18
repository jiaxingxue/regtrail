// Pure view model for the RegTrail Hub. Components in frontend/hub.tsx stay thin.
import type { RunRecord } from '@regtrail/contracts';
import type { GatewayResult } from '../shared/constants';
import type { KrisResponse, RadarResponse, RunPostResponse } from '../actions/map';
import {
  fmtDateTime,
  kriStatus,
  kriThresholdText,
  kriValueText,
  momText,
  partnerName,
  pct,
  shortHash,
  trendAlertText,
} from '../shared/format';

export interface KriRow {
  key: string;
  partner: string;
  ruleId: string;
  value: string;
  threshold: string;
  breached: boolean;
  trendAlert: boolean;
  momChange: string;
  /** #37: Breach / OK / Insufficient volume / Sample review. */
  status: string;
}

export function kriRows(d: KrisResponse | null): KriRow[] {
  if (!d) return [];
  return d.partners.flatMap((p) =>
    p.kris.map((k) => ({
      key: `${p.partnerId}-${k.ruleId}-${k.metric}`,
      partner: p.name,
      ruleId: k.ruleId,
      value: kriValueText(k, p.name),
      threshold: kriThresholdText(k),
      breached: k.breached,
      trendAlert: k.trendAlert,
      momChange: momText(k.momChangePts),
      status: kriStatus(k),
    })),
  );
}

/**
 * P2 #12: one risk tier per partner, with its basis. Run 4: the basis comes from the gateway (rules engine
 * riskAssessment, open-MRA aware); older gateways without it fall back to the KRI list.
 */
export function partnerTiers(
  d: KrisResponse | null,
): { key: string; partner: string; tier: string; basis: string; watch: string | null }[] {
  if (!d) return [];
  return d.partners.map((p) => {
    const breached = p.kris.filter((k) => k.breached);
    const alerts = p.kris.filter((k) => k.trendAlert);
    const fallback = [
      ...breached.map((k) => `${k.ruleId} ${pct(k.value)} vs ${pct(k.threshold)}`),
      ...alerts.filter((k) => !k.breached).map((k) => `${k.ruleId} trend alert (${momText(k.momChangePts)} MoM)`),
    ];
    const parts = p.riskBasis?.length ? p.riskBasis : fallback;
    return {
      key: p.partnerId,
      partner: p.name,
      tier: p.riskTier,
      basis: parts.length ? parts.join(' · ') : 'no KRI breach or trend alert',
      watch: p.riskWatch ?? null,
    };
  });
}

export const RISK_TIER_BASIS =
  'Risk tier per partner: critical when a breached rule has an open MRA past its commitment date; high when two KRIs breach, one is more than 10 points below threshold, or a breached rule has an open MRA; elevated on any breach or trend alert; otherwise normal. RE6 (sampled, reviewer-tested) and KRIs with fewer than 10 cases never count as a breach.';

/** P2 #12: explicit trend-alert callouts (a fall of more than the alert margin month over month). */
export function trendAlerts(d: KrisResponse | null): { key: string; text: string }[] {
  if (!d) return [];
  return d.partners.flatMap((p) =>
    p.kris
      .filter((k) => k.trendAlert)
      .map((k) => ({ key: `${p.partnerId}-${k.ruleId}`, text: trendAlertText(p.name, k) })),
  );
}

export function riskTierAppearance(tier: string): 'success' | 'moved' | 'removed' | 'default' {
  return tier === 'critical' || tier === 'high'
    ? 'removed'
    : tier === 'elevated'
      ? 'moved'
      : tier === 'normal'
        ? 'success'
        : 'default';
}

export interface TrendPoint {
  month: string;
  series: string;
  /** Pass rate in percent (0–100), rounded to 0.1. */
  passRate: number;
  /** Cases evaluated that month (n). */
  n: number;
}

/** Months with fewer evaluated cases than this are shown in the table but not charted (P2 #21). */
export const LOW_VOLUME_N = 10;

/**
 * Trend points for the always-present trend table (all months, with n) — the chart uses chartPoints().
 * Series = partner × rule for KRIs that are breached or trend-alerted; if none, every partner for the first rule.
 * The gateway sends complete months only, so the partial current month never appears (NEEDS-AGENTS #11).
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
  const asOfMonth = (d.asOf ?? '').slice(0, 7);
  const pts: TrendPoint[] = [];
  for (const p of withTrend)
    for (const t of p.trend ?? [])
      if (
        wanted.has(`${p.partnerId}|${t.ruleId}`) &&
        t.passRate !== null &&
        t.evaluated > 0 &&
        (!asOfMonth || t.month < asOfMonth)
      )
        pts.push({
          month: t.month,
          series: `${p.name} ${t.ruleId}`,
          passRate: Math.round(t.passRate * 1000) / 10,
          n: t.evaluated,
        });
  return pts.sort((a, b) => a.month.localeCompare(b.month) || a.series.localeCompare(b.series));
}

/** Chart points: low-volume months (n < LOW_VOLUME_N) left out so a handful of cases can't draw a dramatic dip. */
export function chartPoints(points: TrendPoint[]): TrendPoint[] {
  return points.filter((p) => p.n >= LOW_VOLUME_N);
}

/** Pivot for the trend table: one row per month, one column per series, "93.1% (n=534)". */
export function trendTable(points: TrendPoint[]): { series: string[]; rows: { month: string; values: string[] }[] } {
  const series = [...new Set(points.map((p) => p.series))].sort();
  const months = [...new Set(points.map((p) => p.month))].sort();
  const byKey = new Map(points.map((p) => [`${p.month}|${p.series}`, p]));
  return {
    series,
    rows: months.map((m) => ({
      month: m,
      values: series.map((s) => {
        const v = byKey.get(`${m}|${s}`);
        if (!v) return '—';
        return `${v.passRate.toFixed(1)}% (n=${v.n}${v.n < LOW_VOLUME_N ? ', low volume, not charted' : ''})`;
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
    /** Optional item (Dec 16): monitor/radar sweeps run one run per rule pack, so show which pack. */
    pack: r.scope?.rulePackId === 'cfpb-complaints' ? 'CFPB' : r.scope?.rulePackId === 'regE-1005.11' ? 'Reg E' : '—',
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
