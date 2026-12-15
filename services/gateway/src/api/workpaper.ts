/**
 * POST /api/run/:runId/workpaper (P1): an idempotent Confluence workpaper page per completed run in
 * `confluenceSpaceKey` (user token). Facts, per-rule results, tokenized exceptions, citations, ledger hash and the
 * "Not legal advice" footer. Tokenized refs only (CLAUDE.md #2).
 */
import type { Router } from 'express';
import { NOT_LEGAL_ADVICE, type RunRecord } from '@regtrail/contracts';
import { KNOWN_LIMITATIONS } from '@regtrail/rules';
import { forgeOf } from '../auth/fit.js';
import { pageUrl, xmlEscape as x } from '../confluence/client.js';
import type { GatewayContext } from '../context.js';
import { describeScope, fmtCents, fmtPct } from '../templates.js';
import { logRemoteFailure, remoteStatus, safeMessage, sendError } from './common.js';

const MAX_EXCEPTIONS_PER_RULE = 50;

export function workpaperTitle(run: RunRecord): string {
  return `RegTrail workpaper ${run.runId} – ${describeScope(run)}`.slice(0, 250);
}

const row = (cells: string[], th = false) =>
  `<tr>${cells.map((c) => (th ? `<th>${c}</th>` : `<td>${c}</td>`)).join('')}</tr>`;
const table = (head: string[], rows: string[][]) =>
  `<table><tbody>${row(head.map(x), true)}${rows.map((r) => row(r)).join('')}</tbody></table>`;

/** Confluence storage-format body for a completed run. Pure. */
export function workpaperStorage(run: RunRecord): string {
  const c = run.result!;
  const runners = (run.runners ?? []).map((r) => `${r.runnerName} (${r.runnerId}, ${r.attestation})`).join('; ');
  const facts: [string, string][] = [
    ['Run ID', run.runId],
    ['Kind', run.kind],
    ['Scope', describeScope(run)],
    ['Rule pack', c.rulePackVersion],
    ['Calendar', c.calendarVersion],
    ['Non-business-day receipt', c.receiptConvention ?? 'n/a (recorded before rule pack v1.1)'],
    ['As-of watermark', c.asOf],
    ['Population query hash', c.populationQueryHash],
    ['Rows tested', c.rowCount.toLocaleString('en-US')],
    [
      'Sample seed',
      c.sample ? `${c.sample.seed} (${c.sample.size} of ${c.sample.populationSize})` : 'n/a (full population)',
    ],
    ['Result hash', c.resultHash],
    ['Runner / attestation', runners || 'n/a'],
    ['Ledger hash', run.ledgerHash ?? 'n/a'],
    ['Created', run.createdAt],
  ];
  const parts: string[] = [];
  parts.push(`<p><em>${x(NOT_LEGAL_ADVICE)}</em></p>`);
  parts.push('<h2>Run facts</h2>');
  parts.push(
    table(
      ['Field', 'Value'],
      facts.map(([k, v]) => [x(k), `<code>${x(v)}</code>`]),
    ),
  );
  parts.push('<h2>Results by rule</h2>');
  parts.push(
    table(
      ['Rule', 'Citation', 'Evaluated', 'Pass', 'Fail', 'N/A', 'Needs data', 'Pass rate'],
      c.rules.map((r) => [
        x(`${r.ruleId} – ${r.title}`),
        `<a href="${x(r.citationUrl)}">${x(r.citation)}</a>`,
        String(r.evaluated),
        String(r.pass),
        String(r.fail),
        String(r.na),
        String(r.needsData),
        r.passRate === null ? 'n/a' : fmtPct(r.passRate),
      ]),
    ),
  );
  const exRules = c.rules.filter((r) => r.exceptions.length);
  parts.push('<h2>Exceptions (tokenized references)</h2>');
  if (!exRules.length) parts.push('<p>No exceptions.</p>');
  for (const r of exRules) {
    const shown = r.exceptions.slice(0, MAX_EXCEPTIONS_PER_RULE);
    parts.push(`<h3>${x(r.ruleId)} (${shown.length} of ${r.exceptionsTotal})</h3>`);
    parts.push(
      table(
        ['Ref', 'Status', 'Due', 'Actual', 'Business days', 'Amount', 'Reason'],
        shown.map((e) => [
          `<code>${x(e.ref)}</code>`,
          x(e.status),
          x(e.dueDate ?? 'n/a'),
          x(e.actualDate ?? 'not done'),
          e.businessDaysUsed === null ? 'n/a' : String(e.businessDaysUsed),
          e.amountCents === null ? 'n/a' : x(fmtCents(e.amountCents)),
          x(e.reason),
        ]),
      ),
    );
  }
  if (c.lookback) {
    const lb = c.lookback;
    parts.push('<h2>Lookback</h2>');
    parts.push(
      `<p>${x(`${lb.period.from} to ${lb.period.to} (${lb.ruleIds.join(', ')}): ${lb.affectedCases} affected cases, ${fmtCents(lb.affectedAmountCents)}. Affected refs hash ${lb.affectedRefsHash}.`)}</p>`,
    );
    parts.push(
      table(
        ['Year', 'Partner', 'Cases', 'Amount'],
        lb.byYear.map((y) => [String(y.year), x(y.partnerId), String(y.cases), x(fmtCents(y.amountCents))]),
      ),
    );
  }
  if (c.radar) {
    parts.push('<h2>Deadline Radar</h2>');
    parts.push(
      table(
        ['Ref', 'Rule', 'Missing action', 'Due', 'Business days left'],
        c.radar
          .slice(0, 100)
          .map((i) => [
            `<code>${x(i.ref)}</code>`,
            x(i.ruleId),
            x(i.missingAction),
            x(i.dueDate),
            String(i.businessDaysRemaining),
          ]),
      ),
    );
  }
  parts.push('<h2>Citations</h2>');
  parts.push(
    `<ul>${c.rules.map((r) => `<li><a href="${x(r.citationUrl)}">${x(`${r.ruleId}: ${r.citation}`)}</a></li>`).join('')}</ul>`,
  );
  const limits = KNOWN_LIMITATIONS[c.rulePackId] ?? [];
  if (limits.length) {
    parts.push('<h2>Known limitations</h2>');
    parts.push(`<ul>${limits.map((l) => `<li>${x(l)}</li>`).join('')}</ul>`);
  }
  parts.push(
    `<p>Re-perform: the same scope at the same as-of watermark over the same population reproduces result hash <code>${x(c.resultHash)}</code>.</p>`,
  );
  parts.push(`<p><em>${x(NOT_LEGAL_ADVICE)}</em></p>`);
  return parts.join('');
}

export function mountWorkpaperRoutes(router: Router, ctx: GatewayContext): void {
  router.post('/run/:runId/workpaper', async (req, res) => {
    const forge = forgeOf(res);
    const run = ctx.runs.getForTenant(forge.tenantId, req.params.runId);
    if (!run) return sendError(res, 404, 'NOT_FOUND', 'unknown run');
    if (run.status !== 'completed' || !run.result)
      return sendError(res, 409, 'BAD_REQUEST', `run ${run.runId} is ${run.status}; workpapers need a completed run`);
    if (!forge.userToken) return sendError(res, 400, 'BAD_REQUEST', 'user token (x-forge-oauth-user) required');
    const settings = ctx.repos.tenants.getSettings(forge.tenantId);
    const dedupeKey = `workpaper:${run.runId}`;
    const client = ctx.confluence(forge.tenantId, forge.userToken);
    try {
      const tracked = ctx.repos.jiraItems.get(forge.tenantId, dedupeKey);
      if (tracked) {
        try {
          const page = await client.getPage(tracked.issueKey);
          return res.status(200).json({ pageId: page.id, url: pageUrl(page, settings.siteUrl), status: 'existing' });
        } catch (e) {
          if (remoteStatus(e) !== 404) throw e;
        }
      }
      const space = await client.getSpaceByKey(settings.confluenceSpaceKey);
      if (!space) return sendError(res, 404, 'NOT_FOUND', `Confluence space ${settings.confluenceSpaceKey} not found`);
      const title = workpaperTitle(run);
      let page = await client.findPageByTitle(space.id, title);
      const status = page ? 'existing' : 'created';
      if (!page) page = await client.createPage({ spaceId: space.id, title, storage: workpaperStorage(run) });
      ctx.repos.jiraItems.upsert(forge.tenantId, dedupeKey, String(page.id), null, ctx.now().toISOString());
      const url = pageUrl(page, settings.siteUrl);
      ctx.log.info('workpaper', { runId: run.runId, pageId: page.id, status });
      return res.status(status === 'created' ? 201 : 200).json({ pageId: page.id, url, status });
    } catch (e) {
      const st = remoteStatus(e);
      if (st === undefined) throw e;
      logRemoteFailure(ctx, 'workpaper', e, { runId: run.runId });
      return sendError(
        res,
        502,
        'JIRA_ERROR',
        st === 401 || st === 403 || st === 404
          ? `Confluence not available (${st}): install RegTrail on Confluence on the same site`
          : `Confluence error: ${safeMessage(e)}`,
      );
    }
  });
}
