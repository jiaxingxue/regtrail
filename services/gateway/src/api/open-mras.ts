/**
 * Open MRAs for the risk tier and escalation answer (Run 4): Jira items labelled regtrail-mra in the RegTrail space
 * whose status is not Done, parsed for partner, rule and commitment date. Read with the invoking user's token (the
 * app system token only when no user token came with the request). The last good answer per tenant is kept in memory
 * so a Jira outage degrades to the last known MRAs (CLAUDE.md #9) instead of silently lowering a tier.
 */
import { LABELS, type IsoDate, type Kri, type OpenMra, type PartnerId, type RuleId } from '@regtrail/contracts';
import { CONSUMER_IMPACT_RULES } from '@regtrail/rules';
import type { GatewayContext } from '../context.js';
import type { RunRow } from '../db/repos.js';
import { adfToText } from '../jira/adf.js';
import type { JiraIssue } from '../jira/client.js';
import {
  jqlStr,
  logRemoteFailure,
  partnerFromText,
  ruleFromLabelsOrText,
  safeMessage,
  type Degraded,
} from './common.js';

/** Never hold a KRI request longer than this for the MRA lookup. */
export const OPEN_MRA_TIMEOUT_MS = 4_000;

const COMMITMENT_RE = /commitment\s+due\s+(\d{4}-\d{2}-\d{2})/i;

/** Partner, rule and commitment date of an MRA work item (labels first, then summary, then description). */
export function parseMra(i: {
  key: string;
  summary: string;
  labels: string[];
  text: string;
  dueDate: string | null;
}): OpenMra {
  const all = `${i.summary}\n${i.text}`;
  const dueDate = (i.dueDate ?? COMMITMENT_RE.exec(all)?.[1] ?? null) as IsoDate | null;
  return {
    key: i.key,
    partnerId: (partnerFromText(i.summary) ?? partnerFromText(all))?.id ?? null,
    ruleId: ruleFromLabelsOrText(i.labels, all),
    dueDate,
  };
}

export function openMraFromIssue(i: JiraIssue): OpenMra {
  const f = i.fields;
  return parseMra({
    key: i.key,
    summary: String(f.summary ?? ''),
    labels: f.labels ?? [],
    text: f.description == null ? '' : adfToText(f.description),
    dueDate: typeof f.duedate === 'string' ? f.duedate : null,
  });
}

interface Cached {
  at: string;
  items: OpenMra[];
}
const cache = new WeakMap<GatewayContext, Map<string, Cached>>();

export interface OpenMrasResult {
  items: OpenMra[];
  /** Set when Jira could not be read: items are then the last known MRAs (possibly none). */
  degraded?: Degraded;
  /** When the items were read from Jira (now, or the last good read when degraded); null if never. */
  lastKnownAt: string | null;
}

/** Chris's review of PR 14: say so when open MRAs are unknown, since a missing MRA can only lower a tier. */
export function mraLookupNote(r: OpenMrasResult): string | null {
  if (!r.degraded) return null;
  return r.lastKnownAt
    ? `Open MRAs could not be read from Jira; using those last read at ${r.lastKnownAt.slice(0, 16).replace('T', ' ')} UTC.`
    : 'Open MRAs could not be read from Jira: risk tiers may be understated (an open MRA on a breached rule raises a partner to high, or critical when overdue).';
}

export async function openMras(
  ctx: GatewayContext,
  forge: { tenantId: string; apiBaseUrl: string; userToken: string | undefined; systemToken?: string | undefined },
): Promise<OpenMrasResult> {
  let byTenant = cache.get(ctx);
  if (!byTenant) cache.set(ctx, (byTenant = new Map()));
  const last = byTenant.get(forge.tenantId);
  const token = forge.userToken ?? forge.systemToken;
  const fallback = (reason: string): OpenMrasResult => ({
    items: last?.items ?? [],
    degraded: { reason, since: last?.at ?? ctx.now().toISOString() },
    lastKnownAt: last?.at ?? null,
  });
  if (!token) return fallback('no Jira token: open MRAs not read');
  const settings = ctx.repos.tenants.getSettings(forge.tenantId);
  const jql = `project = ${jqlStr(settings.spaceKey)} AND labels = ${jqlStr(LABELS.mra)} AND statusCategory != Done ORDER BY key ASC`;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const search = ctx
      .jira(forge.apiBaseUrl, token)
      .searchJql(jql, { fields: ['summary', 'description', 'labels', 'duedate', 'status'], maxResults: 100 });
    const timeout = new Promise<never>((_, rej) => {
      timer = setTimeout(() => rej(new Error('timed out')), OPEN_MRA_TIMEOUT_MS);
      timer.unref?.();
    });
    const r = await Promise.race([search, timeout]);
    const items = r.issues.map(openMraFromIssue);
    const at = ctx.now().toISOString();
    byTenant.set(forge.tenantId, { at, items });
    return { items, lastKnownAt: at };
  } catch (e) {
    logRemoteFailure(ctx, 'open MRA search', e, { tenantId: forge.tenantId });
    return fallback(`Jira unavailable for open MRAs: ${safeMessage(e)}`);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Existing monitor KRI-breach items for a partner (e.g. RE2 → RT-5), from the gateway's own dedupe table. */
export function breachIssues(
  ctx: GatewayContext,
  tenantId: string,
  partnerId: string,
): { ruleId: RuleId; key: string }[] {
  return ctx.repos.jiraItems
    .list(tenantId, `monitor:${partnerId}:`)
    .map((r) => ({ ruleId: ruleFromLabelsOrText([], r.dedupeKey.split(':')[2] ?? ''), key: r.issueKey }))
    .filter((b): b is { ruleId: RuleId; key: string } => b.ruleId !== null);
}

/**
 * #33: the lookback to cite for a partner's breached consumer-impact rule (RE2/RE5), on any work item: the latest
 * completed lookback run **under an approved scope** (its work item has a `lookback-scope: approved…` decision made
 * before the run started), else the latest completed lookback. Returns "R-… (RT-12)", or null when none is on record.
 */
export function lookbackOnRecord(ctx: GatewayContext, tenantId: string, partnerId: string, kris: Kri[]): string | null {
  const impacted = kris.filter((k) => k.breached && CONSUMER_IMPACT_RULES.includes(k.ruleId)).map((k) => k.ruleId);
  if (!impacted.length) return null;
  const runs = ctx.repos.runs
    .list(tenantId, { kind: 'lookback', status: 'completed', limit: 300 })
    .filter(
      (r) =>
        r.scope.partners.includes(partnerId as PartnerId) &&
        !!r.result?.lookback?.ruleIds.some((id) => impacted.includes(id)),
    )
    .sort((a, b) => (b.completedAt ?? '').localeCompare(a.completedAt ?? '') || b.runId.localeCompare(a.runId));
  const approvals = new Map<string, string[]>();
  const underApprovedScope = (r: RunRow): boolean => {
    if (!r.issueKey) return false;
    let at = approvals.get(r.issueKey);
    if (!at) {
      at = ctx.repos.decisions
        .listByIssue(tenantId, r.issueKey)
        .filter((d) => d.type === 'lookback-scope' && /^approved\b/i.test(d.value))
        .map((d) => d.createdAt);
      approvals.set(r.issueKey, at);
    }
    return at.some((t) => t <= r.createdAt);
  };
  const run = runs.find(underApprovedScope) ?? runs[0];
  return run ? `${run.runId}${run.issueKey ? ` (${run.issueKey})` : ''}` : null;
}
