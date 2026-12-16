/**
 * Scheduled triggers and the demo loader (api.md §2), all with the app **system** token, writing only inside the
 * configured space (CLAUDE.md #5):
 *   POST /api/monitor      — daily monitor runs (both packs, trailing 13 months) + deduplicated KRI-breach items
 *   POST /api/radar-sweep  — hourly radar runs + one Radar item per partner per day, updated in place
 *   POST /api/demo/load    — idempotent DEMO_SCENARIO items, Confluence procedure pages, one monitor + one radar sweep
 */
import type { Request, Response, Router } from 'express';
import { NOT_LEGAL_ADVICE, type JiraItemRef, type RuleId } from '@regtrail/contracts';
import { DEMO_SCENARIO, type DemoJiraItem } from '@regtrail/runner/demo';
import { forgeOf, type ForgeContext } from '../auth/fit.js';
import { pageUrl, xmlEscape, type ConfluenceClient } from '../confluence/client.js';
import type { GatewayContext } from '../context.js';
import type { ProcedurePageRef, TenantSettings } from '../db/repos.js';
import { doc, p, text } from '../jira/adf.js';
import type { JiraClient } from '../jira/client.js';
import {
  assertInSpace,
  browseUrl,
  isoDateIn,
  jqlStr,
  logRemoteFailure,
  remoteStatus,
  safeMessage,
  sendError,
} from './common.js';
import { startMonitor, startRadar } from './sweeps.js';

const ECFR_1005_11 = 'https://www.ecfr.gov/current/title-12/chapter-X/part-1005/subpart-A/section-1005.11';
const ECFR_1005_11_C = `${ECFR_1005_11}#p-1005.11(c)`;
const CFPB_COMPLAINTS = 'https://www.consumerfinance.gov/complaint/';
const ECFR_1005 = 'https://www.ecfr.gov/current/title-12/chapter-X/part-1005';

export interface DemoPage {
  title: string;
  ruleIds: RuleId[];
  storage: string;
}

const para = (s: string) => `<p>${s}</p>`;
const li = (items: string[]) => `<ul>${items.map((i) => `<li>${i}</li>`).join('')}</ul>`;
const a = (href: string, label: string) => `<a href="${xmlEscape(href)}">${xmlEscape(label)}</a>`;
const footer = para(
  `<em>${xmlEscape(NOT_LEGAL_ADVICE)}</em> Synthetic demo content for Ridgeline Community Bank (fictional).`,
);

/** Three short synthetic procedure pages (Confluence storage format). eCFR links only; no regulation text. */
export const DEMO_PAGES: DemoPage[] = [
  {
    title: 'Reg E Dispute Procedure',
    ruleIds: ['RE1', 'RE2', 'RE3', 'RE4', 'RE5', 'RE6'],
    storage: [
      '<h2>Purpose</h2>',
      para(
        `How Ridgeline Community Bank and its program partners (Kestrel Card, Pinecone Wallet, Larkspur Pay) handle notices of error on electronic fund transfers. Reference: ${a(ECFR_1005_11, '12 CFR 1005.11')}.`,
      ),
      '<h2>Steps</h2>',
      li([
        'RE1 – Accept any notice received within 60 days after the statement that first reflected the error was sent.',
        `RE2 – Determine within 10 business days, or provisionally credit and finish within 45 days (20 business days / 90 days for new accounts and other extended cases). See ${a(ECFR_1005_11_C, '1005.11(c)')}.`,
        'RE3 – Send the provisional-credit notice within 2 business days of the credit.',
        'RE4 – Report results within 3 business days after completing the investigation.',
        'RE5 – Correct the error within 1 business day after determining it occurred.',
        'RE6 – For no-error findings, send a written explanation and the right to request documents.',
      ]),
      '<h2>Business days</h2>',
      para(
        'Count business days with the bank calendar configured in RegTrail Admin (Federal Reserve holidays by default).',
      ),
      '<h2>Testing</h2>',
      para('Compliance tests these steps with RegTrail rules RE1–RE6 over the full population each month.'),
      footer,
    ].join(''),
  },
  {
    title: 'Complaint Handling Procedure',
    ruleIds: ['CP1', 'CP2', 'CP3'],
    storage: [
      '<h2>Purpose</h2>',
      para(
        `How CFPB portal complaints about the bank and its partners are answered on time. Reference: ${a(CFPB_COMPLAINTS, 'CFPB consumer complaint process')}.`,
      ),
      '<h2>Steps</h2>',
      li([
        'CP1 – Respond within 15 days of receipt (closed, or in progress with an explanation).',
        'CP2 – Send the final response within 60 days when the first response was in progress.',
        'CP3 – When a complaint references a dispute, make sure the dispute was investigated and the outcome is reflected in the response.',
      ]),
      '<h2>Testing</h2>',
      para('Compliance tests these steps with RegTrail rules CP1–CP3.'),
      footer,
    ].join(''),
  },
  {
    title: 'Partner Oversight Policy',
    ruleIds: [],
    storage: [
      '<h2>Purpose</h2>',
      para(
        `How the bank oversees partner-run dispute and complaint operations under ${a(ECFR_1005, 'Regulation E (12 CFR part 1005)')} and CFPB complaint expectations.`,
      ),
      '<h2>Monitoring</h2>',
      li([
        'Daily KRIs per partner and rule (pass rate vs threshold, month-over-month trend).',
        'Risk tier: high when a KRI is more than 10 points below threshold or two KRIs breach; elevated on any breach or trend alert.',
        'Hourly Deadline Radar for open cases due within 2 business days.',
      ]),
      '<h2>Escalation</h2>',
      li([
        'Repeat findings (same rule and root cause as a prior MRA) go to the partner oversight committee.',
        'Risk acceptances need an expiry date and are reviewed before they lapse.',
      ]),
      footer,
    ].join(''),
  },
];

/** Plain text → ADF (one paragraph per sentence block). */
function textAdf(s: string) {
  return doc(...s.split(/\n+/).map((x) => p(text(x))), p(text(NOT_LEGAL_ADVICE, [{ type: 'em' }])));
}

function systemJira(ctx: GatewayContext, forge: ForgeContext): { apiBaseUrl: string; token: string } | null {
  return forge.systemToken ? { apiBaseUrl: forge.apiBaseUrl, token: forge.systemToken } : null;
}

async function findExisting(client: JiraClient, settings: TenantSettings, item: DemoJiraItem) {
  const jql = `project = ${jqlStr(settings.spaceKey)} AND labels = ${jqlStr(item.labels[0]!)} AND summary ~ ${jqlStr(
    item.summary
      .replace(/[–\-+&|!(){}[\]^"~*?:\\/]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim(),
  )} ORDER BY created ASC`;
  const r = await client.searchJql(jql, { fields: ['summary', 'status', 'labels'], maxResults: 20 });
  return r.issues.find((i) => String(i.fields.summary ?? '') === item.summary) ?? null;
}

export interface DemoLoadResult {
  created: JiraItemRef[];
  existing: JiraItemRef[];
  confluencePages: { title: string; url: string; status: 'created' | 'existing' | 'skipped' }[];
  monitorRunId: string | null;
  radarRunId: string | null;
  runIds: { monitor: string[]; radar: string[] };
  warnings: string[];
  disclaimer: typeof NOT_LEGAL_ADVICE;
}

async function loadConfluencePages(
  ctx: GatewayContext,
  tenantId: string,
  token: string,
  settings: TenantSettings,
  warnings: string[],
): Promise<DemoLoadResult['confluencePages']> {
  const skipped = (reason: string) => {
    warnings.push(`Confluence pages skipped: ${reason}`);
    return DEMO_PAGES.map((pg) => ({ title: pg.title, url: '', status: 'skipped' as const }));
  };
  const client: ConfluenceClient = ctx.confluence(tenantId, token);
  let spaceId: string;
  try {
    const space = await client.getSpaceByKey(settings.confluenceSpaceKey);
    if (!space)
      return skipped(`space ${settings.confluenceSpaceKey} not found (create it, or set confluenceSpaceKey in Admin)`);
    spaceId = space.id;
  } catch (e) {
    logRemoteFailure(ctx, 'confluence space lookup', e, { tenantId });
    const st = remoteStatus(e);
    return skipped(
      st === 403 || st === 401 || st === 404
        ? `Confluence not available (${st}); install RegTrail on Confluence on the same site`
        : safeMessage(e),
    );
  }
  const out: DemoLoadResult['confluencePages'] = [];
  const pages: Partial<Record<RuleId, ProcedurePageRef>> = { ...(settings.procedurePages ?? {}) };
  let siteUrl = settings.siteUrl;
  for (const pg of DEMO_PAGES) {
    try {
      let page = await client.findPageByTitle(spaceId, pg.title);
      let status: 'created' | 'existing' = 'existing';
      if (!page) {
        page = await client.createPage({ spaceId, title: pg.title, storage: pg.storage });
        status = 'created';
      }
      if (!siteUrl && page._links?.base) siteUrl = new URL(page._links.base).origin;
      const url = pageUrl(page, siteUrl);
      for (const r of pg.ruleIds) pages[r] = { pageId: String(page.id), title: pg.title, url };
      out.push({ title: pg.title, url, status });
    } catch (e) {
      logRemoteFailure(ctx, 'confluence page', e, { title: pg.title });
      warnings.push(`Confluence page "${pg.title}" skipped: ${safeMessage(e)}`);
      out.push({ title: pg.title, url: '', status: 'skipped' });
    }
  }
  ctx.repos.tenants.updateSettings(
    tenantId,
    { procedurePages: pages, ...(siteUrl && siteUrl !== settings.siteUrl ? { siteUrl } : {}) },
    ctx.now().toISOString(),
  );
  return out;
}

export async function loadDemo(ctx: GatewayContext, forge: ForgeContext): Promise<DemoLoadResult> {
  const token = forge.systemToken!;
  const tenantId = forge.tenantId;
  const settings = ctx.repos.tenants.getSettings(tenantId);
  const client = ctx.jira(forge.apiBaseUrl, token);
  const warnings: string[] = [];
  const created: JiraItemRef[] = [];
  const existing: JiraItemRef[] = [];
  const keyOf = new Map<string, string>();
  const newlyCreated = new Set<string>();
  const refOf = (key: string, item: DemoJiraItem, status: string): JiraItemRef => ({
    key,
    summary: item.summary,
    status,
    labels: [...item.labels],
    url: browseUrl(settings, key),
  });

  for (const item of DEMO_SCENARIO.items) {
    const dedupeKey = `demo:${item.ref}`;
    const at = ctx.now().toISOString();
    const tracked = ctx.repos.jiraItems.get(tenantId, dedupeKey);
    if (tracked) {
      try {
        const i = await client.getIssue(tracked.issueKey, ['summary', 'status', 'labels']);
        keyOf.set(item.ref, i.key);
        existing.push(refOf(i.key, item, i.fields.status?.name ?? 'Unknown'));
        continue;
      } catch (e) {
        if (remoteStatus(e) !== 404) throw e; // deleted: recreate below
      }
    }
    const found = await findExisting(client, settings, item);
    if (found) {
      ctx.repos.jiraItems.upsert(tenantId, dedupeKey, found.key, found.id, at);
      keyOf.set(item.ref, found.key);
      existing.push(refOf(found.key, item, found.fields.status?.name ?? 'Unknown'));
      continue;
    }
    const c = await client.createIssue({
      projectKey: settings.spaceKey,
      summary: item.summary,
      description: textAdf(item.description),
      labels: [...item.labels],
      issueType: item.issueType,
    });
    assertInSpace(settings, c.key);
    ctx.repos.jiraItems.upsert(tenantId, dedupeKey, c.key, c.id, at);
    keyOf.set(item.ref, c.key);
    newlyCreated.add(item.ref);
    created.push(refOf(c.key, item, 'To Do'));
    if (item.dueDate) {
      try {
        await client.updateIssue(c.key, { duedate: item.dueDate });
      } catch (e) {
        logRemoteFailure(ctx, 'demo due date', e, { issueKey: c.key });
        warnings.push(`${c.key}: due date not set (${safeMessage(e)})`);
      }
    }
  }

  // "Relates" links, once each (remembered in jira_items).
  for (const item of DEMO_SCENARIO.items) {
    for (const l of item.links) {
      const from = keyOf.get(item.ref);
      const to = keyOf.get(l.targetRef);
      if (!from || !to) continue;
      const dedupeKey = `demo-link:${item.ref}:${l.targetRef}`;
      if (ctx.repos.jiraItems.get(tenantId, dedupeKey) && !newlyCreated.has(item.ref) && !newlyCreated.has(l.targetRef))
        continue;
      try {
        assertInSpace(settings, from);
        assertInSpace(settings, to);
        const cur = await client.getIssue(from, ['issuelinks']);
        const links =
          (cur.fields.issuelinks as { inwardIssue?: { key: string }; outwardIssue?: { key: string } }[]) ?? [];
        if (!links.some((x) => x.inwardIssue?.key === to || x.outwardIssue?.key === to))
          await client.linkIssues(from, to, l.type);
        ctx.repos.jiraItems.upsert(tenantId, dedupeKey, `${from}>${to}`, null, ctx.now().toISOString());
      } catch (e) {
        logRemoteFailure(ctx, 'demo link', e, { from, to });
        warnings.push(`link ${from} relates to ${to} not created (${safeMessage(e)})`);
      }
    }
  }

  const confluencePages = await loadConfluencePages(ctx, tenantId, token, settings, warnings);
  const jira = { apiBaseUrl: forge.apiBaseUrl, token };
  const monitor = startMonitor(ctx, tenantId, jira);
  const radar = startRadar(ctx, tenantId, jira);
  return {
    created,
    existing,
    confluencePages,
    monitorRunId: monitor.runIds[0] ?? null,
    radarRunId: radar.runIds[0] ?? null,
    runIds: { monitor: monitor.runIds, radar: radar.runIds },
    warnings,
    disclaimer: NOT_LEGAL_ADVICE,
  };
}

export function mountScheduledRoutes(router: Router, ctx: GatewayContext): void {
  const moduleKey = (forge: ForgeContext) => forge.claims?.context?.moduleKey ?? null;

  /**
   * NEEDS-AGENTS #10: Forge fires each scheduledTrigger once per installation, so a site with RegTrail on Jira and
   * Confluence calls these routes twice (same cloudId = same tenant). The first call per tenant + kind + slot starts
   * the sweep; later calls in the same slot return the existing run IDs with status 'duplicate'.
   */
  const slotOf = (kind: 'monitor' | 'radar', tenantId: string): string => {
    const now = ctx.now();
    return kind === 'monitor'
      ? isoDateIn(now, ctx.repos.tenants.getSettings(tenantId).timeZone)
      : now.toISOString().slice(0, 13);
  };

  const scheduled =
    (kind: 'monitor' | 'radar') =>
    (_req: Request, res: Response): Response => {
      const forge = forgeOf(res);
      const tenantId = forge.tenantId;
      const slot = slotOf(kind, tenantId);
      const at = ctx.now().toISOString();
      const dup = ctx.repos.sweepSlots.claim(tenantId, kind, slot, at);
      if (dup) {
        ctx.log.info(`${kind} trigger skipped (already ran in this slot)`, {
          tenantId,
          moduleKey: moduleKey(forge),
          slot,
          runIds: dup.existingRunIds,
        });
        return res.json({
          runId: dup.existingRunIds[0] ?? null,
          runIds: dup.existingRunIds,
          status: 'duplicate',
          slot,
        });
      }
      const jira = systemJira(ctx, forge);
      if (!jira) ctx.log.warn(`${kind} without system token: runs only, no Jira writes`, { tenantId });
      let s;
      try {
        s = kind === 'monitor' ? startMonitor(ctx, tenantId, jira) : startRadar(ctx, tenantId, jira);
      } catch (e) {
        ctx.repos.sweepSlots.release(tenantId, kind, slot);
        throw e;
      }
      const failed = s.runs.find((r) => r.status === 'failed');
      // Nothing started (e.g. RUNNER_OFFLINE): free the slot so the next fire retries.
      if (s.runs.every((r) => r.status === 'failed')) ctx.repos.sweepSlots.release(tenantId, kind, slot);
      else ctx.repos.sweepSlots.setRunIds(tenantId, kind, slot, s.runIds);
      ctx.log.info(`${kind} trigger`, { tenantId, moduleKey: moduleKey(forge), slot, runIds: s.runIds });
      return res.json({
        runId: s.runIds[0],
        runIds: s.runIds,
        status: failed ? 'failed' : 'queued',
        slot,
        ...(failed?.error ? { error: failed.error } : {}),
      });
    };

  router.post('/monitor', scheduled('monitor'));
  router.post('/radar-sweep', scheduled('radar'));

  router.post('/demo/load', async (_req, res) => {
    const forge = forgeOf(res);
    if (!forge.systemToken)
      return sendError(res, 400, 'BAD_REQUEST', 'the demo loader needs the app system token (x-forge-oauth-system)');
    try {
      return res.json(await loadDemo(ctx, forge));
    } catch (e) {
      const st = remoteStatus(e);
      if (st !== undefined) {
        logRemoteFailure(ctx, 'demo load', e, { tenantId: forge.tenantId });
        return sendError(res, 502, 'JIRA_ERROR', `demo load failed: ${safeMessage(e)}`);
      }
      throw e;
    }
  });
}
