/** GET /api/kris, GET /api/radar, GET /api/issues (contracts/api.md §2). */
import type { Router } from 'express';
import {
  LABELS,
  NOT_LEGAL_ADVICE,
  type JiraItemRef,
  type PartnerId,
  type RadarItem,
  type RuleId,
} from '@regtrail/contracts';
import { forgeOf } from '../auth/fit.js';
import type { GatewayContext } from '../context.js';
import type { RunRow } from '../db/repos.js';
import {
  degradedFor,
  isoDateIn,
  isStale,
  jqlStr,
  latestMonitor,
  logRemoteFailure,
  parsePartnerParam,
  partnerById,
  partnerFromText,
  safeMessage,
  sendError,
  toItemRef,
  type Degraded,
} from './common.js';
import { breachIssues, lookbackOnRecord, mraLookupNote, openMras, type OpenMrasResult } from './open-mras.js';
import { startRadar } from './sweeps.js';

export const RADAR_FRESH_MS = 70 * 60 * 1000;
/** Forge invokeRemote has a time limit: never hold a /api/radar request longer than this. */
export const RADAR_WAIT_MS = 15_000;
const MAX_RADAR_ITEMS = 200;

export interface RadarView {
  runs: RunRow[];
  asOf: string | null;
  lastRunId: string | null;
  lastRunAt: string | null;
  withinBusinessDays: number;
  items: RadarItem[];
}

export function latestRadar(ctx: GatewayContext, tenantId: string): RadarView {
  const recent = ctx.repos.runs.list(tenantId, { kind: 'radar', status: 'completed', limit: 50 });
  const byPack = new Map<string, RunRow>();
  for (const r of recent) {
    const cur = byPack.get(r.scope.rulePackId);
    if (!cur || (r.completedAt ?? '') > (cur.completedAt ?? '')) byPack.set(r.scope.rulePackId, r);
  }
  const runs = [...byPack.values()].sort((a, b) => (b.completedAt ?? '').localeCompare(a.completedAt ?? ''));
  const newest = runs[0];
  const items = runs
    .flatMap((r) => r.result?.radar ?? [])
    .sort(
      (a, b) =>
        a.businessDaysRemaining - b.businessDaysRemaining ||
        a.dueDate.localeCompare(b.dueDate) ||
        a.ref.localeCompare(b.ref) ||
        a.ruleId.localeCompare(b.ruleId),
    );
  return {
    runs,
    asOf: newest?.result?.asOf ?? null,
    lastRunId: newest?.runId ?? null,
    lastRunAt: newest?.completedAt ?? null,
    withinBusinessDays:
      newest?.scope.withinBusinessDays ?? ctx.repos.tenants.getSettings(tenantId).radarWithinBusinessDays,
    items,
  };
}

/** Real-time wait (not ctx.sleep, which tests stub out). */
const realDelay = (ms: number) => new Promise<void>((r) => setTimeout(r, ms).unref?.());

export function mountInsightRoutes(router: Router, ctx: GatewayContext): void {
  const { repos } = ctx;

  // ---------------------------------------------------------------- KRIs
  router.get('/kris', async (req, res) => {
    const forge = forgeOf(res);
    const partner = parsePartnerParam(req.query.partner);
    if (partner === 'invalid') return sendError(res, 400, 'BAD_REQUEST', 'unknown partner');
    const view = latestMonitor(ctx, forge.tenantId);
    const ids = [...new Set(view.kris.map((k) => k.partnerId))].filter((p) => !partner || p === partner);
    // Run 4: a breached rule with an open MRA raises the tier (high; critical once the commitment date has passed).
    const mras: OpenMrasResult = ids.length ? await openMras(ctx, forge) : { items: [], lastKnownAt: null };
    const mraNote = mraLookupNote(mras);
    const today = isoDateIn(ctx.now(), repos.tenants.getSettings(forge.tenantId).timeZone);
    const partners = ids.map((id) => {
      const kris = view.kris.filter((k) => k.partnerId === id);
      const name = partnerById(id)?.name ?? id;
      const mine = mras.items.filter((m) => m.partnerId === id);
      const assessment = ctx.rules.riskAssessment(kris, { openMras: mine, today });
      return {
        partnerId: id,
        name,
        riskTier: assessment.tier,
        riskBasis: assessment.basis,
        riskWatch: assessment.watch,
        openMras: mine,
        escalation: ctx.rules.escalation({
          partnerName: name,
          kris,
          assessment,
          openMras: mine,
          breachIssues: breachIssues(ctx, forge.tenantId, id),
          lookbackOnRecord: lookbackOnRecord(ctx, forge.tenantId, id, kris),
        }),
        // #36: rule titles from the rule pack, so the agent quotes them instead of naming rules itself.
        kris: kris.map((k) => ({ ...k, ruleTitle: ctx.rules.getRule(k.ruleId)?.title ?? null })),
        trend: view.trend.filter((t) => t.partnerId === id),
      };
    });
    const degraded =
      degradedFor(ctx, forge.tenantId, 'monitor') ??
      (view.lastRunAt ? undefined : { reason: 'no completed monitor run yet', since: ctx.now().toISOString() }) ??
      mras.degraded;
    return res.json({
      asOf: view.asOf,
      lastRunId: view.lastRunId,
      partners,
      freshness: { lastRunAt: view.lastRunAt, stale: isStale(view.lastRunAt, ctx.now()) },
      ...(mraNote ? { tierNote: mraNote } : {}),
      ...(degraded ? { degraded } : {}),
      disclaimer: NOT_LEGAL_ADVICE,
    });
  });

  // ---------------------------------------------------------------- Radar
  router.get('/radar', async (req, res) => {
    const forge = forgeOf(res);
    const partner = parsePartnerParam(req.query.partner);
    if (partner === 'invalid') return sendError(res, 400, 'BAD_REQUEST', 'unknown partner');
    const withinQ = req.query.within === undefined ? undefined : Number(req.query.within);
    if (withinQ !== undefined && (!Number.isInteger(withinQ) || withinQ < 0 || withinQ > 30))
      return sendError(res, 400, 'BAD_REQUEST', 'within must be an integer 0–30');

    const now = ctx.now();
    let view = latestRadar(ctx, forge.tenantId);
    let queued: string[] | undefined;
    const fresh = view.lastRunAt && now.getTime() - Date.parse(view.lastRunAt) <= RADAR_FRESH_MS;
    if (!fresh) {
      const inflight = repos.runs
        .list(forge.tenantId, { kind: 'radar', limit: 10 })
        .filter(
          (r) =>
            (r.status === 'queued' || r.status === 'running') &&
            now.getTime() - Date.parse(r.createdAt) <= RADAR_FRESH_MS,
        );
      const runIds = inflight.length ? inflight.map((r) => r.runId) : startRadar(ctx, forge.tenantId, null).runIds;
      await Promise.race([
        Promise.all(runIds.map((id) => ctx.runs.waitForRun(id, RADAR_WAIT_MS))),
        realDelay(RADAR_WAIT_MS),
      ]);
      view = latestRadar(ctx, forge.tenantId);
      const pending = runIds.filter((id) => {
        const r = repos.runs.get(id);
        return r && (r.status === 'queued' || r.status === 'running');
      });
      if (pending.length) queued = pending;
    }
    const within = withinQ ?? view.withinBusinessDays;
    const items = view.items.filter((i) => (!partner || i.partnerId === partner) && i.businessDaysRemaining <= within);
    const counts = new Map<string, { partnerId: PartnerId; ruleId: RuleId; count: number }>();
    for (const i of items) {
      const k = `${i.partnerId}|${i.ruleId}`;
      const c = counts.get(k) ?? { partnerId: i.partnerId, ruleId: i.ruleId, count: 0 };
      c.count++;
      counts.set(k, c);
    }
    let degraded: Degraded | undefined = degradedFor(ctx, forge.tenantId, 'radar');
    if (!degraded && queued)
      degraded = {
        reason: view.lastRunAt
          ? 'Radar refresh still running; showing the last completed sweep'
          : 'Radar sweep queued; no completed sweep yet',
        since: view.lastRunAt ?? now.toISOString(),
      };
    const timeZone = repos.tenants.getSettings(forge.tenantId).timeZone;
    return res.json({
      asOf: view.asOf,
      // P2 #13: days left count from the bank-local date, not the UTC date of `asOf`.
      asOfLocalDate: view.asOf ? isoDateIn(new Date(view.asOf), timeZone) : null,
      timeZone,
      lastRunId: view.lastRunId,
      withinBusinessDays: within,
      counts: [...counts.values()].sort(
        (a, b) => a.partnerId.localeCompare(b.partnerId) || a.ruleId.localeCompare(b.ruleId),
      ),
      items: items.slice(0, MAX_RADAR_ITEMS),
      itemsTotal: items.length,
      freshness: { lastRunAt: view.lastRunAt },
      ...(queued ? { queued: { runIds: queued } } : {}),
      ...(degraded ? { degraded } : {}),
      disclaimer: NOT_LEGAL_ADVICE,
    });
  });

  // ---------------------------------------------------------------- Issues
  const lastIssues = new Map<string, { asOf: string; body: Record<string, JiraItemRef[]> }>();
  router.get('/issues', async (req, res) => {
    const forge = forgeOf(res);
    const partner = parsePartnerParam(req.query.partner);
    if (partner === 'invalid') return sendError(res, 400, 'BAD_REQUEST', 'unknown partner');
    const includeMras = req.query.includeMras !== 'false';
    if (!forge.userToken) return sendError(res, 400, 'BAD_REQUEST', 'user token (x-forge-oauth-user) required');
    const settings = repos.tenants.getSettings(forge.tenantId);
    const labels = [LABELS.issue, LABELS.radar, ...(includeMras ? [LABELS.mra] : [])];
    const jql = `project = ${jqlStr(settings.spaceKey)} AND labels in (${labels.map(jqlStr).join(', ')}) AND statusCategory != Done ORDER BY updated DESC`;
    const cacheKey = `${forge.tenantId}|${partner ?? ''}|${includeMras}`;
    try {
      const r = await ctx
        .jira(forge.apiBaseUrl, forge.userToken)
        .searchJql(jql, { fields: ['summary', 'status', 'labels'], maxResults: 100 });
      const refs = r.issues
        .map((i) => toItemRef(i, settings))
        .filter((i) => !partner || partnerFromText(i.summary)?.id === partner);
      const body = {
        issues: refs.filter((i) => i.labels.includes(LABELS.issue) && !i.labels.includes(LABELS.mra)),
        mras: includeMras ? refs.filter((i) => i.labels.includes(LABELS.mra)) : [],
        radar: refs.filter((i) => i.labels.includes(LABELS.radar)),
      };
      lastIssues.set(cacheKey, { asOf: ctx.now().toISOString(), body });
      return res.json(body);
    } catch (e) {
      logRemoteFailure(ctx, 'issues search', e, { tenantId: forge.tenantId });
      const cached = lastIssues.get(cacheKey);
      if (cached)
        return res.json({
          ...cached.body,
          degraded: { reason: `Jira unavailable: ${safeMessage(e)}`, since: cached.asOf },
        });
      return sendError(res, 502, 'JIRA_ERROR', `Jira search failed: ${safeMessage(e)}`);
    }
  });
}
