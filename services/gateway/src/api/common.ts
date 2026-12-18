/**
 * Shared helpers for /api route modules: errors, degraded mode, KRI derivation, Jira refs, partner/rule detection.
 * Pure helpers except where a `GatewayContext` is passed explicitly.
 */
import {
  DEMO_PARTNERS,
  KRI_MIN_N,
  LABELS,
  type IsoDate,
  type JiraItemRef,
  type Kri,
  type KriMonthPoint,
  type Partner,
  type PartnerId,
  type RuleId,
  type RunComputation,
  type RunKind,
  type RunRecord,
} from '@regtrail/contracts';
import type { Response } from 'express';
import type { GatewayContext } from '../context.js';
import type { RunRow, TenantSettings } from '../db/repos.js';
import type { JiraIssue } from '../jira/client.js';
import { errFields } from '../log.js';
import { historyTrend, kriMonthRows } from '../runs/kri-history.js';

export const STALE_MS = 26 * 60 * 60 * 1000;
export const RULE_ID_RE = /\b(RE[1-6]|CP[1-3])\b/i;

export interface ApiError {
  error: { code: string; message: string };
  [k: string]: unknown;
}

export const apiError = (code: string, message: string, extra: Record<string, unknown> = {}): ApiError => ({
  error: { code, message },
  ...extra,
});

export function sendError(res: Response, status: number, code: string, message: string, extra = {}) {
  return res.status(status).json(apiError(code, message, extra));
}

export interface Degraded {
  reason: string;
  since: string;
}

/** Status code of a Jira/Confluence error (0 = network), or undefined for other errors. */
export function remoteStatus(e: unknown): number | undefined {
  const s = (e as { status?: unknown })?.status;
  const code = (e as { code?: unknown })?.code;
  return (code === 'JIRA_ERROR' || code === 'CONFLUENCE_ERROR') && typeof s === 'number' ? s : undefined;
}

/** Message safe to return (no tokens; Jira/Confluence errors never include them). */
export function safeMessage(e: unknown): string {
  const m = e instanceof Error ? e.message : String(e);
  return m.replace(/Bearer\s+\S+/gi, 'Bearer <redacted>').slice(0, 300);
}

export function logRemoteFailure(ctx: GatewayContext, what: string, e: unknown, fields: Record<string, unknown> = {}) {
  ctx.log.warn(`${what} failed`, { ...fields, ...errFields(e) });
}

export function partnerById(id: PartnerId): Partner | undefined {
  return DEMO_PARTNERS.find((p) => p.id === id);
}

export const partnerName = (id: PartnerId): string => partnerById(id)?.name ?? id;

/** First partner mentioned in the text (by id, full name or first word), in order of appearance. */
export function partnerFromText(text: string): Partner | null {
  let best: { p: Partner; at: number } | null = null;
  for (const p of DEMO_PARTNERS) {
    const words = [p.name, p.name.split(' ')[0]!, p.id];
    for (const w of words) {
      const m = new RegExp(`\\b${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').exec(text);
      if (m && (!best || m.index < best.at)) best = { p, at: m.index };
    }
  }
  return best?.p ?? null;
}

/** Rule id from labels (e.g. `rule-re2`, `RE2`) first, then the text. */
export function ruleFromLabelsOrText(labels: string[], text: string): RuleId | null {
  for (const l of labels) {
    const m = RULE_ID_RE.exec(l);
    if (m) return m[1]!.toUpperCase() as RuleId;
  }
  const m = RULE_ID_RE.exec(text);
  return m ? (m[1]!.toUpperCase() as RuleId) : null;
}

/** "Root cause: HOLIDAY-CALC" → 'HOLIDAY-CALC'. */
export function rootCauseFromText(text: string): string | null {
  const m = /root\s*cause(?:\s*code)?\s*[:=]?\s*([A-Z][A-Z0-9]*(?:-[A-Z0-9]+)+)/i.exec(text);
  return m ? m[1]!.toUpperCase() : null;
}

export function parsePartnerParam(v: unknown): PartnerId | null | 'invalid' {
  if (v === undefined || v === '' || v === null) return null;
  if (typeof v !== 'string') return 'invalid';
  const p = DEMO_PARTNERS.find((x) => x.id === v.toLowerCase() || x.name.toLowerCase() === v.toLowerCase());
  return p ? p.id : 'invalid';
}

// ------------------------------------------------------------------ dates

export function isoDateIn(d: Date, timeZone: string): IsoDate {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}

export function addMonthsIso(date: IsoDate, months: number): IsoDate {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const t = new Date(Date.UTC(y, m - 1 + months, 1));
  const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
}

export function daysBetween(from: IsoDate, to: IsoDate): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

const monthEnd = (month: string): IsoDate => {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return `${month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`;
};

// ------------------------------------------------------------------ KRIs

/**
 * Current KRIs from a monitor computation: for automated rules, the pass rate of the **last full month** before the
 * as-of month (from `kriTrend`), so a monthly breach (e.g. Kestrel RE2 at 93.1% in Nov 2026) is not diluted by the
 * 13-month window. `momChangePts` / `trendAlert` come from the engine (same last-full-month basis).
 * #37 (Chris's domain call): a KRI with fewer than KRI_MIN_N evaluated cases is "insufficient volume", never a breach
 * or trend alert; a judgment (sampled) rule (RE6) has no automatic pass rate, breach, tier or escalation input: it is
 * shown as a sample pending reviewer.
 */
export function currentKris(
  c: Pick<RunComputation, 'kris' | 'kriTrend' | 'asOf' | 'rules'> & Partial<Pick<RunComputation, 'sample'>>,
  judgment: (ruleId: RuleId) => boolean,
): Kri[] {
  const asOfMonth = c.asOf.slice(0, 7);
  const trend = c.kriTrend ?? [];
  const pointsFor = (k: Kri) => trend.filter((t) => t.partnerId === k.partnerId && t.ruleId === k.ruleId);
  return c.kris.map((k) => {
    if (judgment(k.ruleId)) {
      // #37: the frozen audit sample (drawn once from the closed previous month, stored, reused). `selected` is the
      // sample size, `populationSize` the month's population; this partner's share comes from the sample month's
      // trend point (only sampled cases are evaluated for RE6).
      const s = c.sample?.month ? c.sample : undefined;
      const month = s?.month ?? null;
      const partnerSelected = month
        ? pointsFor(k)
            .filter((t) => t.month === month)
            .reduce((sum, t) => sum + t.evaluated, 0)
        : 0;
      const { n: _n, ...rest } = k;
      return {
        ...rest,
        value: null,
        breached: false,
        momChangePts: null,
        trendAlert: false,
        ...(month ? { period: { from: `${month}-01`, to: monthEnd(month) } } : {}),
        sampleReview: {
          selected: s?.refs.length ?? 0,
          populationSize: s?.populationSize ?? 0,
          partnerSelected,
          seed: s?.seed ?? null,
          month,
          populationHash: s?.populationHash ?? null,
          nextMonth: asOfMonth,
          reviewed: 0,
          status: s ? 'pending-reviewer' : 'awaiting-month-close',
        },
      };
    }
    const points = pointsFor(k)
      .filter((t) => t.month < asOfMonth && t.passRate !== null && t.evaluated > 0)
      .sort((a, b) => b.month.localeCompare(a.month));
    const last = points[0];
    if (!last || last.passRate === null) return k;
    const low = last.evaluated < KRI_MIN_N;
    return {
      ...k,
      value: last.passRate,
      breached: !low && last.passRate < k.threshold - 1e-12,
      trendAlert: !low && k.trendAlert,
      period: { from: `${last.month}-01`, to: monthEnd(last.month) },
      n: last.evaluated,
      ...(low ? { insufficientVolume: true } : {}),
    };
  });
}

export interface MonitorView {
  runs: RunRow[];
  asOf: string | null;
  lastRunId: string | null;
  lastRunAt: string | null;
  kris: Kri[];
  trend: KriMonthPoint[];
}

/** Latest completed monitor run per rule pack, combined. */
export function latestMonitor(ctx: GatewayContext, tenantId: string): MonitorView {
  const recent = ctx.repos.runs.list(tenantId, { kind: 'monitor', status: 'completed', limit: 50 });
  const byPack = new Map<string, RunRow>();
  for (const r of recent) {
    const pack = r.scope.rulePackId;
    const cur = byPack.get(pack);
    if (!cur || (r.completedAt ?? '') > (cur.completedAt ?? '')) byPack.set(pack, r);
  }
  const runs = [...byPack.values()].sort((a, b) => (b.completedAt ?? '').localeCompare(a.completedAt ?? ''));
  const judgment = (id: RuleId) => ctx.rules.getRule(id)?.kind === 'judgment';
  const kris = runs.flatMap((r) => (r.result ? currentKris(r.result, judgment) : []));
  const newest = runs[0];
  // Trend across runs (NEEDS-AGENTS #20): stored monthly history, complete months only (#11). Older databases get a
  // one-time backfill from the completed monitor runs still on record.
  if (newest && ctx.repos.kriMonths.count(tenantId) === 0)
    for (const r of [...recent].reverse())
      if (r.result) ctx.repos.kriMonths.upsertMany(tenantId, kriMonthRows(r.runId, r.result));
  const trend = newest?.result ? historyTrend(ctx.repos, tenantId, newest.result.asOf) : [];
  return {
    runs,
    asOf: newest?.result?.asOf ?? null,
    lastRunId: newest?.runId ?? null,
    lastRunAt: newest?.completedAt ?? null,
    kris,
    trend,
  };
}

/** Degraded marker when the newest run of `kind` failed (e.g. RUNNER_OFFLINE) after the last completed one. */
export function degradedFor(ctx: GatewayContext, tenantId: string, kind: RunKind): Degraded | undefined {
  const latest = ctx.repos.runs.list(tenantId, { kind, limit: 1 })[0];
  if (!latest || latest.status !== 'failed') return undefined;
  return { reason: latest.error?.message ?? 'the last run failed', since: latest.completedAt ?? latest.updatedAt };
}

export function isStale(lastRunAt: string | null, now: Date): boolean {
  return !lastRunAt || now.getTime() - Date.parse(lastRunAt) > STALE_MS;
}

// ------------------------------------------------------------------ Jira refs

export function browseUrl(settings: TenantSettings, key: string): string {
  return settings.siteUrl ? `${settings.siteUrl.replace(/\/+$/, '')}/browse/${key}` : `/browse/${key}`;
}

export function toItemRef(issue: Pick<JiraIssue, 'key' | 'fields'>, settings: TenantSettings): JiraItemRef {
  return {
    key: issue.key,
    summary: String(issue.fields.summary ?? ''),
    status: issue.fields.status?.name ?? 'Unknown',
    labels: issue.fields.labels ?? [],
    url: browseUrl(settings, issue.key),
  };
}

export function itemKind(labels: string[]): 'test-request' | 'issue' | 'mra' | 'radar' | 'other' {
  if (labels.includes(LABELS.mra)) return 'mra';
  if (labels.includes(LABELS.radar)) return 'radar';
  if (labels.includes(LABELS.issue)) return 'issue';
  if (labels.includes(LABELS.testRequest)) return 'test-request';
  return 'other';
}

/** JQL string literal. */
export const jqlStr = (s: string): string => `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

/** System-token writes are limited to the configured space (CLAUDE.md #5). */
export function assertInSpace(settings: TenantSettings, issueKey: string): void {
  if (!issueKey.startsWith(`${settings.spaceKey}-`)) {
    throw new Error(`refusing a system-token write outside the configured space ${settings.spaceKey}: ${issueKey}`);
  }
}

/** RunRecord for list views: per-rule exceptions dropped (api.md §2 GET /api/runs). */
export function withoutExceptions(r: RunRecord): RunRecord {
  if (!r.result) return r;
  const rules = r.result.rules.map(({ exceptions: _e, ...rest }) => rest) as RunComputation['rules'];
  return { ...r, result: { ...r.result, rules } };
}
