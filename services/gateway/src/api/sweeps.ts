/**
 * Monitor (daily) and Deadline Radar (hourly) sweeps: one run per rule pack (TestScope has a single pack), then
 * deduplicated Jira writes with the app **system** token, only inside the configured space (CLAUDE.md #5).
 * Jira items carry KRIs, tokenized refs, due dates and run facts only — no consumer data (CLAUDE.md #2).
 */
import {
  DEMO_PARTNERS,
  LABELS,
  NOT_LEGAL_ADVICE,
  type Kri,
  type PartnerId,
  type RadarItem,
  type RulePackId,
  type RunRecord,
  type RunTrigger,
  type TestScope,
} from '@regtrail/contracts';
import type { GatewayContext } from '../context.js';
import type { TenantSettings } from '../db/repos.js';
import { bulletList, doc, heading, link, p, strong, text, type AdfNode } from '../jira/adf.js';
import type { JiraClient } from '../jira/client.js';
import { errFields } from '../log.js';
import { daysLeftText, factsLine, fmtPct } from '../templates.js';
import { addMonthsIso, assertInSpace, currentKris, isoDateIn, partnerName, remoteStatus } from './common.js';

export const PACKS: RulePackId[] = ['regE-1005.11', 'cfpb-complaints'];
const RADAR_ITEMS_PER_ISSUE = 50;

export interface SweepJira {
  apiBaseUrl: string;
  token: string;
}

export interface SweepStart {
  runIds: string[];
  runs: RunRecord[];
  /** Resolves when the runs are terminal and the Jira writes (if any) are done. */
  done: Promise<SweepOutcome>;
}

export interface SweepOutcome {
  runs: RunRecord[];
  created: string[];
  updated: string[];
  errors: string[];
}

export const MONITOR_SAMPLE_SIZE = 25;

/** The closed month before `today` ('YYYY-MM'). */
export function previousMonth(today: string): string {
  return addMonthsIso(`${today.slice(0, 7)}-01`, -1).slice(0, 7);
}

/**
 * RE6 sample spec for a monitor run: the stored sample for the previous (closed) month if already drawn (same refs,
 * seed, population hash and size), else a first draw for that month with a random seed. The draw is stored when the
 * run completes (first draw wins), so the seed is recorded once at draw time and never predictable in advance.
 */
export function monitorSample(
  ctx: GatewayContext,
  tenantId: string,
  rulePackId: string,
  today: string,
): { size: number; seed: string; month: string; refs?: string[]; populationHash?: string; populationSize?: number } {
  const month = previousMonth(today);
  const stored = ctx.repos.samples.get(tenantId, rulePackId, month);
  return stored
    ? {
        size: stored.size,
        seed: stored.seed,
        month,
        refs: stored.refs,
        populationHash: stored.populationHash,
        populationSize: stored.populationSize,
      }
    : { size: MONITOR_SAMPLE_SIZE, seed: ctx.ids.sampleSeed(), month };
}

/** Store a monitor run's freshly drawn sample (first draw for the month wins). */
export function storeMonitorSample(ctx: GatewayContext, tenantId: string, run: RunRecord): void {
  const s = run.result?.sample;
  if (run.kind !== 'monitor' || run.status !== 'completed' || !s?.month || !s.populationHash || s.reused) return;
  ctx.repos.samples.insertIfAbsent(tenantId, {
    rulePackId: run.scope.rulePackId,
    month: s.month,
    seed: s.seed,
    size: s.size,
    populationSize: s.populationSize,
    populationHash: s.populationHash,
    refs: s.refs,
    runId: run.runId,
    drawnAt: ctx.now().toISOString(),
  });
}

/** Trailing 13 months: first day of the month 12 months back → today (tenant time zone). */
export function monitorPeriod(today: string): { from: string; to: string } {
  return { from: `${addMonthsIso(today, -12).slice(0, 7)}-01`, to: today };
}

function startRuns(
  ctx: GatewayContext,
  tenantId: string,
  scopes: TestScope[],
  source: RunTrigger['source'],
): RunRecord[] {
  return scopes.map((scope) => ctx.runs.createRun({ tenantId, scope, trigger: { source } }));
}

async function waitAll(ctx: GatewayContext, runs: RunRecord[]): Promise<RunRecord[]> {
  const ms = ctx.config.jobTimeoutMs + 60_000;
  return Promise.all(runs.map(async (r) => (await ctx.runs.waitForRun(r.runId, ms)) ?? r));
}

// ------------------------------------------------------------------ monitor

export function startMonitor(
  ctx: GatewayContext,
  tenantId: string,
  jira: SweepJira | null,
  source: RunTrigger['source'] = 'monitor',
): SweepStart {
  const settings = ctx.repos.tenants.getSettings(tenantId);
  const period = monitorPeriod(isoDateIn(ctx.now(), settings.timeZone));
  const partners = DEMO_PARTNERS.map((p) => p.id);
  const runs = startRuns(
    ctx,
    tenantId,
    PACKS.map((rulePackId) => ({
      kind: 'monitor',
      rulePackId,
      ruleIds: [],
      partners,
      period,
      // #37: the RE6 audit sample is drawn once from the previous (closed) month's population, stored, and reused by
      // every later monitor run, so it is identical day to day. No sample for the current month until it closes.
      ...(rulePackId === 'regE-1005.11' ? { sample: monitorSample(ctx, tenantId, rulePackId, period.to) } : {}),
    })),
    source,
  );
  const done = (async (): Promise<SweepOutcome> => {
    const finished = await waitAll(ctx, runs);
    for (const run of finished) storeMonitorSample(ctx, tenantId, run);
    const out: SweepOutcome = { runs: finished, created: [], updated: [], errors: [] };
    if (!jira) return out;
    const client = ctx.jira(jira.apiBaseUrl, jira.token);
    for (const run of finished) {
      if (run.status !== 'completed' || !run.result) continue;
      const judgment = (id: Kri['ruleId']) => ctx.rules.getRule(id)?.kind === 'judgment';
      // Auto-opened items for automated rules only; judgment (sampled) rules need human review first.
      const breaches = currentKris(run.result, judgment).filter((k) => k.breached && !judgment(k.ruleId));
      for (const kri of breaches) {
        try {
          const r = await upsertMonitorIssue(ctx, client, tenantId, settings, run, kri);
          (r.created ? out.created : out.updated).push(r.issueKey);
        } catch (e) {
          out.errors.push(`${kri.partnerId}:${kri.ruleId}`);
          ctx.log.warn('monitor issue write failed', { runId: run.runId, partner: kri.partnerId, ...errFields(e) });
        }
      }
    }
    return out;
  })();
  ctx.background(done);
  return { runIds: runs.map((r) => r.runId), runs, done };
}

function kriLine(kri: Kri): string {
  const rule = kri.ruleId;
  const value = kri.value === null ? 'n/a' : fmtPct(kri.value);
  const mom =
    kri.momChangePts === null
      ? ''
      : `, ${kri.momChangePts > 0 ? '+' : ''}${kri.momChangePts.toFixed(1)} pts month over month${kri.trendAlert ? ' (trend alert)' : ''}`;
  return `${partnerName(kri.partnerId)} ${rule} (${kri.metric}) ${value} for ${kri.period.from} to ${kri.period.to} vs threshold ${fmtPct(kri.threshold)}${mom}`;
}

async function upsertMonitorIssue(
  ctx: GatewayContext,
  client: JiraClient,
  tenantId: string,
  settings: TenantSettings,
  run: RunRecord,
  kri: Kri,
): Promise<{ issueKey: string; created: boolean }> {
  const rule = ctx.rules.getRule(kri.ruleId);
  const at = ctx.now().toISOString();
  const dedupeKey = `monitor:${kri.partnerId}:${kri.ruleId}`;
  const line = kriLine(kri);
  const commentAdf = doc(
    p(strong('RegTrail monitor: '), text(`KRI breach. ${line}.`)),
    ...(rule ? [p(text('Rule: '), link(`${rule.ruleId} · ${rule.citation}`, rule.citationUrl))] : []),
    p(text(factsLine(run))),
    p(text(NOT_LEGAL_ADVICE, [{ type: 'em' }])),
  );
  const existing = ctx.repos.jiraItems.get(tenantId, dedupeKey);
  if (existing) {
    assertInSpace(settings, existing.issueKey);
    try {
      await client.addComment(existing.issueKey, commentAdf);
      ctx.repos.jiraItems.upsert(tenantId, dedupeKey, existing.issueKey, existing.issueId, at);
      return { issueKey: existing.issueKey, created: false };
    } catch (e) {
      if (remoteStatus(e) !== 404) throw e;
      // The tracked item was deleted: open a new one below.
    }
  }
  const summary = `KRI breach – ${kri.ruleId} ${rule?.title ?? kri.metric} – ${partnerName(kri.partnerId)}`;
  const description = doc(
    p(text('RegTrail monitoring opened this item because a key risk indicator is below its threshold.')),
    bulletList([
      [text(line)],
      ...(rule ? [[text('Rule: '), link(`${rule.ruleId} · ${rule.citation}`, rule.citationUrl)] as AdfNode[]] : []),
      [text(`Playbook: ${rule?.playbook.onFail ?? 'Review with the partner.'}`)],
    ]),
    p(text('Assign this work item to RegTrail Test Runner to scope a lookback, or open the Context Pack.')),
    p(text(NOT_LEGAL_ADVICE, [{ type: 'em' }])),
  );
  const created = await client.createIssue({
    projectKey: settings.spaceKey,
    summary,
    description,
    labels: [LABELS.issue, LABELS.monitor],
    issueType: 'Task',
  });
  assertInSpace(settings, created.key);
  ctx.repos.jiraItems.upsert(tenantId, dedupeKey, created.key, created.id, at);
  await client.addComment(created.key, commentAdf);
  return { issueKey: created.key, created: true };
}

// ------------------------------------------------------------------ radar

export function startRadar(
  ctx: GatewayContext,
  tenantId: string,
  jira: SweepJira | null,
  source: RunTrigger['source'] = 'radar-sweep',
): SweepStart {
  const settings = ctx.repos.tenants.getSettings(tenantId);
  const partners = DEMO_PARTNERS.map((p) => p.id);
  const runs = startRuns(
    ctx,
    tenantId,
    PACKS.map((rulePackId) => ({
      kind: 'radar',
      rulePackId,
      ruleIds: [],
      partners,
      period: null,
      withinBusinessDays: settings.radarWithinBusinessDays,
    })),
    source,
  );
  const done = (async (): Promise<SweepOutcome> => {
    const finished = await waitAll(ctx, runs);
    const out: SweepOutcome = { runs: finished, created: [], updated: [], errors: [] };
    if (!jira) return out;
    const completed = finished.filter((r) => r.status === 'completed' && r.result);
    if (!completed.length) return out;
    const client = ctx.jira(jira.apiBaseUrl, jira.token);
    const day = isoDateIn(ctx.now(), settings.timeZone);
    const items = completed.flatMap((r) => r.result!.radar ?? []);
    for (const partnerId of partners) {
      const mine = items.filter((i) => i.partnerId === partnerId);
      try {
        const r = await upsertRadarIssue(ctx, client, tenantId, settings, completed, partnerId, day, mine);
        if (r) (r.created ? out.created : out.updated).push(r.issueKey);
      } catch (e) {
        out.errors.push(partnerId);
        ctx.log.warn('radar issue write failed', { partner: partnerId, ...errFields(e) });
      }
    }
    return out;
  })();
  ctx.background(done);
  return { runIds: runs.map((r) => r.runId), runs, done };
}

export function radarSummary(partnerId: PartnerId, day: string): string {
  return `Deadline Radar – ${partnerName(partnerId)} – ${day}`;
}

function radarDescription(
  runs: RunRecord[],
  partnerId: PartnerId,
  day: string,
  within: number,
  items: RadarItem[],
): ReturnType<typeof doc> {
  const shown = items.slice(0, RADAR_ITEMS_PER_ISSUE);
  const head = `${items.length} open case${items.length === 1 ? '' : 's'} for ${partnerName(partnerId)} due within ${within} business day${within === 1 ? '' : 's'} (as of ${day}).`;
  return doc(
    heading(3, radarSummary(partnerId, day)),
    p(text(head)),
    ...(shown.length
      ? [
          bulletList(
            shown.map((i) => [
              strong(i.ref),
              text(` · ${i.ruleId} · ${i.missingAction} due ${i.dueDate} (${daysLeftText(i.businessDaysRemaining)})`),
            ]),
          ),
        ]
      : []),
    ...(items.length > shown.length ? [p(text(`… and ${items.length - shown.length} more in RegTrail Hub.`))] : []),
    ...runs.map((r) => p(text(factsLine(r)))),
    p(text('Updated in place by the hourly RegTrail radar sweep. Tokenized case references only.')),
    p(text(NOT_LEGAL_ADVICE, [{ type: 'em' }])),
  );
}

async function upsertRadarIssue(
  ctx: GatewayContext,
  client: JiraClient,
  tenantId: string,
  settings: TenantSettings,
  runs: RunRecord[],
  partnerId: PartnerId,
  day: string,
  items: RadarItem[],
): Promise<{ issueKey: string; created: boolean } | null> {
  const at = ctx.now().toISOString();
  const dedupeKey = `radar:${partnerId}:${day}`;
  const within = runs[0]?.scope.withinBusinessDays ?? settings.radarWithinBusinessDays;
  const description = radarDescription(runs, partnerId, day, within, items);
  const existing = ctx.repos.jiraItems.get(tenantId, dedupeKey);
  if (existing) {
    assertInSpace(settings, existing.issueKey);
    try {
      await client.updateIssue(existing.issueKey, { description });
      ctx.repos.jiraItems.upsert(tenantId, dedupeKey, existing.issueKey, existing.issueId, at);
      return { issueKey: existing.issueKey, created: false };
    } catch (e) {
      if (remoteStatus(e) !== 404) throw e;
    }
  }
  if (!items.length) return null; // nothing due: don't open an empty item
  const created = await client.createIssue({
    projectKey: settings.spaceKey,
    summary: radarSummary(partnerId, day),
    description,
    labels: [LABELS.radar],
    issueType: 'Task',
  });
  assertInSpace(settings, created.key);
  ctx.repos.jiraItems.upsert(tenantId, dedupeKey, created.key, created.id, at);
  return { issueKey: created.key, created: true };
}
