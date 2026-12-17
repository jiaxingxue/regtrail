/**
 * GET /api/context-pack?issueKey= → ContextPack (contracts/types.ts, api.md §2).
 * Sources: Jira issue + links + labels + comments (user token), run history, decisions, rule metadata, latest monitor
 * KRIs, Confluence procedure page (user token) else the eCFR citation. Everything is deterministic: rule outcome +
 * repeat flag + decisions → playbook step. No LLM, no consumer data (tokenized refs and aggregates only).
 */
import type { Router } from 'express';
import {
  LABELS,
  NOT_LEGAL_ADVICE,
  type ContextPack,
  type Decision,
  type JiraItemRef,
  type OpenMra,
  type Partner,
  type RiskAssessment,
  type RuleId,
  type RuleMeta,
  type RunRecord,
} from '@regtrail/contracts';
import { forgeOf } from '../auth/fit.js';
import { pageUrl } from '../confluence/client.js';
import type { GatewayContext } from '../context.js';
import type { RunRow, TenantSettings } from '../db/repos.js';
import { adfToText } from '../jira/adf.js';
import type { JiraIssue } from '../jira/client.js';
import { breachIssues, lookbackOnRecord, parseMra } from './open-mras.js';
import { describeScope, fmtCents, fmtPct } from '../templates.js';
import {
  browseUrl,
  daysBetween,
  isoDateIn,
  isStale,
  itemKind,
  jqlStr,
  latestMonitor,
  logRemoteFailure,
  partnerFromText,
  remoteStatus,
  rootCauseFromText,
  ruleFromLabelsOrText,
  safeMessage,
  sendError,
  toItemRef,
  type Degraded,
} from './common.js';

export const ALERT_WINDOW_DAYS = 14;
const MAX_PRIOR_RUNS = 10;

export interface ContextPackResponse extends ContextPack {
  /** Latest completed lookback for this issue (or rule + partner), for the issue panel. */
  latestLookback?: {
    runId: string;
    period: { from: string; to: string };
    affectedCases: number;
    affectedAmountCents: number;
    affectedRefsHash: string;
  };
  degraded?: Degraded;
}

export class ContextPackNotFound extends Error {}

interface Candidate {
  key: string;
  summary: string;
  status: string;
  statusCategory: string | null;
  labels: string[];
  text: string;
  dueDate: string | null;
  linked: boolean;
}

const ISSUE_FIELDS = [
  'summary',
  'description',
  'labels',
  'status',
  'reporter',
  'assignee',
  'issuelinks',
  'comment',
  'duedate',
];

interface LinkField {
  type?: { name?: string };
  inwardIssue?: { key: string; fields?: { summary?: string; status?: { name?: string } } };
  outwardIssue?: { key: string; fields?: { summary?: string; status?: { name?: string } } };
}

function issueText(i: Pick<JiraIssue, 'fields'>, withComments = false): string {
  const f = i.fields;
  const parts = [String(f.summary ?? ''), f.description == null ? '' : adfToText(f.description)];
  if (withComments) {
    const comments = (f.comment as { comments?: { body?: unknown }[] } | undefined)?.comments ?? [];
    for (const c of comments) parts.push(adfToText(c.body));
  }
  return parts.filter(Boolean).join('\n');
}

function toCandidate(i: JiraIssue, linked: boolean): Candidate {
  const status = i.fields.status as { name?: string; statusCategory?: { key?: string } } | undefined;
  return {
    key: i.key,
    summary: String(i.fields.summary ?? ''),
    status: status?.name ?? 'Unknown',
    statusCategory: status?.statusCategory?.key ?? null,
    labels: i.fields.labels ?? [],
    text: issueText(i),
    dueDate: typeof i.fields.duedate === 'string' ? i.fields.duedate : null,
    linked,
  };
}

const candRef = (c: Candidate, settings: TenantSettings): JiraItemRef => ({
  key: c.key,
  summary: c.summary,
  status: c.status,
  labels: c.labels,
  url: browseUrl(settings, c.key),
});

function ruleCovers(run: RunRecord, ruleId: RuleId, rule: RuleMeta): boolean {
  return run.scope.ruleIds.length ? run.scope.ruleIds.includes(ruleId) : run.scope.rulePackId === rule.rulePackId;
}

/** One-line deterministic summary of a run for the context pack. */
export function runSummary(run: RunRecord): string {
  const scope = describeScope(run);
  if (run.status === 'completed' && run.result) {
    const c = run.result;
    if (c.lookback) {
      const lb = c.lookback;
      return `Lookback ${lb.ruleIds.join(', ')} · ${scope.split(' · ')[1] ?? ''} · ${lb.period.from} to ${lb.period.to}: ${lb.affectedCases.toLocaleString('en-US')} affected cases, ${fmtCents(lb.affectedAmountCents)}`;
    }
    if (c.radar) return `Radar · ${scope}: ${c.radar.length} open cases due soon`;
    const failing = c.rules.filter((r) => r.kind === 'automated' && r.fail > 0);
    if (!failing.length) return `${scope}: no failures (${c.rowCount.toLocaleString('en-US')} rows)`;
    return `${scope}: ${failing
      .slice(0, 3)
      .map(
        (r) =>
          `${r.ruleId} ${r.fail} of ${r.pass + r.fail} failed${r.passRate === null ? '' : ` (${fmtPct(r.passRate)})`}`,
      )
      .join('; ')}`;
  }
  if (run.status === 'failed' || run.status === 'canceled')
    return `${scope}: ${run.status}${run.error ? ` — ${run.error.message}` : ''}`;
  return `${scope}: ${run.status}`;
}

export async function buildContextPack(
  ctx: GatewayContext,
  forge: { tenantId: string; apiBaseUrl: string; userToken: string | undefined },
  issueKey: string,
): Promise<ContextPackResponse> {
  const { repos, rules } = ctx;
  const now = ctx.now();
  const settings = repos.tenants.getSettings(forge.tenantId);
  const today = isoDateIn(now, settings.timeZone);
  let degraded: Degraded | undefined;
  const alerts: string[] = [];

  // ------------------------------------------------------------ Jira (user token)
  let issue: JiraIssue | null = null;
  const candidates = new Map<string, Candidate>();
  if (!forge.userToken) {
    degraded = { reason: 'no user token: Jira context unavailable', since: now.toISOString() };
  } else {
    const jira = ctx.jira(forge.apiBaseUrl, forge.userToken);
    try {
      issue = await jira.getIssue(issueKey, ISSUE_FIELDS);
    } catch (e) {
      if (remoteStatus(e) === 404) throw new ContextPackNotFound(`work item ${issueKey} not found`);
      logRemoteFailure(ctx, 'context-pack issue fetch', e, { issueKey });
      degraded = { reason: `Jira unavailable: ${safeMessage(e)}`, since: now.toISOString() };
    }
    if (issue) {
      const links = (issue.fields.issuelinks as LinkField[] | undefined) ?? [];
      const linkedKeys = [
        ...new Set(links.map((l) => l.inwardIssue?.key ?? l.outwardIssue?.key).filter((k): k is string => !!k)),
      ];
      const fields = ['summary', 'status', 'labels', 'description', 'duedate'];
      try {
        const jql = `project = ${jqlStr(settings.spaceKey)} AND labels in (${[LABELS.issue, LABELS.mra].map(jqlStr).join(', ')}) ORDER BY created DESC`;
        const r = await jira.searchJql(jql, { fields, maxResults: 100 });
        for (const i of r.issues) candidates.set(i.key, toCandidate(i, linkedKeys.includes(i.key)));
        const missing = linkedKeys.filter((k) => !candidates.has(k));
        if (missing.length) {
          const r2 = await jira.searchJql(`key in (${missing.map(jqlStr).join(', ')})`, { fields, maxResults: 50 });
          for (const i of r2.issues) candidates.set(i.key, toCandidate(i, true));
        }
      } catch (e) {
        logRemoteFailure(ctx, 'context-pack search', e, { issueKey });
        // Fall back to the link stubs (no labels): still useful for the owner/links view.
        for (const l of links) {
          const li = l.inwardIssue ?? l.outwardIssue;
          if (li && !candidates.has(li.key))
            candidates.set(li.key, {
              key: li.key,
              summary: li.fields?.summary ?? '',
              status: li.fields?.status?.name ?? 'Unknown',
              statusCategory: null,
              labels: [],
              text: li.fields?.summary ?? '',
              dueDate: null,
              linked: true,
            });
        }
        degraded = { reason: `Jira search unavailable: ${safeMessage(e)}`, since: now.toISOString() };
      }
      candidates.delete(issue.key);
    }
  }

  const labels = issue?.fields.labels ?? [];
  const text = issue ? issueText(issue, true) : '';
  const mainText = issue ? issueText(issue) : '';
  const ruleId = ruleFromLabelsOrText(labels, mainText) ?? ruleFromLabelsOrText([], text);
  const rule = ruleId ? (rules.getRule(ruleId) ?? null) : null;
  const pack = rule ? rules.listRulePacks().find((p) => p.rulePackId === rule.rulePackId) : undefined;
  const partnerMeta: Partner | null = partnerFromText(mainText) ?? partnerFromText(text);
  const rootCause = rootCauseFromText(mainText) ?? rootCauseFromText(text);

  // ------------------------------------------------------------ partner KRIs
  const monitor = latestMonitor(ctx, forge.tenantId);
  let partner: ContextPack['partner'] = null;
  let partnerMras: OpenMra[] = [];
  let assessment: RiskAssessment | null = null;
  if (partnerMeta) {
    const kris = monitor.kris.filter((k) => k.partnerId === partnerMeta.id);
    // Run 4: open MRAs on a breached rule raise the tier (high; critical once the commitment date has passed).
    partnerMras = [...candidates.values()]
      .filter((c) => c.labels.includes(LABELS.mra) && c.statusCategory !== 'done')
      .map((c) => parseMra(c))
      .filter((m) => m.partnerId === partnerMeta.id);
    assessment = rules.riskAssessment(kris, { openMras: partnerMras, today });
    partner = {
      id: partnerMeta.id,
      name: partnerMeta.name,
      riskTier: assessment.tier,
      kris,
      riskBasis: assessment.basis,
      riskWatch: assessment.watch,
    };
    if (assessment.watch) alerts.push(assessment.watch);
    // MRAs come from the Jira search above: without it, the tier may miss an open MRA.
    if (degraded)
      alerts.push(
        'Open MRAs could not be read from Jira: the risk tier may be understated (an open MRA on a breached rule raises a partner to high, or critical when overdue).',
      );
    for (const k of kris) {
      if (k.trendAlert && k.momChangePts !== null)
        alerts.push(
          `${partnerMeta.name} ${k.ruleId} dropped ${Math.abs(k.momChangePts).toFixed(1)} pts month over month (trend alert)`,
        );
    }
  }

  // ------------------------------------------------------------ repeat finding
  const sameScope = (c: Candidate) => !partnerMeta || partnerFromText(c.text)?.id === partnerMeta.id;
  const mraCands = [...candidates.values()]
    .filter((c) => c.labels.includes(LABELS.mra))
    .sort((a, b) => Number(b.linked) - Number(a.linked) || a.key.localeCompare(b.key));
  let repeatFinding: ContextPack['repeatFinding'] = {
    isRepeat: false,
    relatedKey: null,
    reason: 'No linked or prior MRA with the same rule and root cause',
  };
  let repeatMra: Candidate | null = null;
  for (const c of mraCands) {
    const cRule = ruleFromLabelsOrText(c.labels, c.text);
    const cRoot = rootCauseFromText(c.text);
    const sameRule = !!ruleId && cRule === ruleId;
    const sameRoot = !!rootCause && cRoot === rootCause;
    if (c.linked && (sameRule || sameRoot) && sameScope(c)) {
      const what = [sameRule ? `rule ${ruleId}` : null, sameRoot ? `root cause ${rootCause}` : null]
        .filter(Boolean)
        .join(' and ');
      repeatFinding = {
        isRepeat: true,
        relatedKey: c.key,
        reason: `Linked ${c.key} (${LABELS.mra}) has the same ${what}`,
      };
      repeatMra = c;
      break;
    }
    if (!c.linked && sameRule && sameRoot && sameScope(c)) {
      repeatFinding = {
        isRepeat: true,
        relatedKey: c.key,
        reason: `Prior MRA ${c.key} has the same rule ${ruleId} and root cause ${rootCause}`,
      };
      repeatMra = c;
      break;
    }
  }
  if (repeatMra?.dueDate) {
    const d = daysBetween(today, repeatMra.dueDate);
    alerts.push(
      d >= 0
        ? `${repeatMra.key} commitment due ${repeatMra.dueDate} (in ${d} days)`
        : `${repeatMra.key} commitment overdue since ${repeatMra.dueDate}`,
    );
  }

  // ------------------------------------------------------------ runs
  const byKey = new Map<string, RunRow>();
  for (const r of repos.runs.list(forge.tenantId, { issueKey, limit: 50 })) byKey.set(r.runId, r);
  if (rule && partnerMeta) {
    for (const r of repos.runs.list(forge.tenantId, { limit: 300 })) {
      if (
        (r.kind === 'test' || r.kind === 'lookback') &&
        r.scope.partners.includes(partnerMeta.id) &&
        ruleCovers(r, rule.ruleId, rule)
      )
        byKey.set(r.runId, r);
    }
  }
  const related = [...byKey.values()].sort(
    (a, b) => b.createdAt.localeCompare(a.createdAt) || b.runId.localeCompare(a.runId),
  );
  const priorRuns: ContextPack['priorRuns'] = related.slice(0, MAX_PRIOR_RUNS).map((r) => ({
    runId: r.runId,
    status: r.status,
    createdAt: r.createdAt,
    ...(r.result?.resultHash ? { resultHash: r.result.resultHash } : {}),
    summary: runSummary(r),
  }));
  const lookbackRun = related.find((r) => r.kind === 'lookback' && r.status === 'completed' && r.result?.lookback);
  const latestLookback = lookbackRun?.result?.lookback
    ? {
        runId: lookbackRun.runId,
        period: lookbackRun.result.lookback.period,
        affectedCases: lookbackRun.result.lookback.affectedCases,
        affectedAmountCents: lookbackRun.result.lookback.affectedAmountCents,
        affectedRefsHash: lookbackRun.result.lookback.affectedRefsHash,
      }
    : undefined;

  // ------------------------------------------------------------ decisions + alerts
  const decisions: Decision[] = repos.decisions.listByIssue(forge.tenantId, issueKey);
  for (const d of decisions) {
    if (d.type !== 'risk-accept' || !d.expiresAt) continue;
    const days = daysBetween(today, d.expiresAt);
    if (days < 0) alerts.push(`Risk acceptance (${d.value}) expired on ${d.expiresAt}`);
    else if (days <= ALERT_WINDOW_DAYS)
      alerts.push(`Risk acceptance (${d.value}) expires ${d.expiresAt} (in ${days} day${days === 1 ? '' : 's'})`);
  }
  if (monitor.lastRunAt && isStale(monitor.lastRunAt, now))
    alerts.push(`Monitoring data is stale (last monitor run ${monitor.lastRunAt})`);

  // ------------------------------------------------------------ recommendation (deterministic)
  let recommendation: ContextPack['recommendation'] = null;
  if (rule) {
    const approved = [...decisions].reverse().find((d) => d.type === 'lookback-scope' && /^approved\b/i.test(d.value));
    const kri = partner?.kris.find((k) => k.ruleId === rule.ruleId);
    const lastTest = related.find((r) => r.kind === 'test' && r.status === 'completed' && r.result);
    const lastTestFail = lastTest?.result?.rules.find((x) => x.ruleId === rule.ruleId && x.fail > 0);
    const hhmm = (iso: string) => `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;
    const lookbacks = related.filter((r) => r.kind === 'lookback' && r.issueKey === issueKey && r.status !== 'failed');
    const sinceApproval = approved ? lookbacks.find((r) => r.createdAt >= approved.createdAt) : undefined;
    const beforeApproval = approved ? lookbacks.find((r) => r.createdAt < approved.createdAt) : undefined;
    const escalated = decisions.some((d) => d.type === 'escalate');
    if (approved && !sinceApproval) {
      // P2 #23: say what happened instead of "no lookback run on record" when one ran before the approval.
      recommendation = {
        step: beforeApproval
          ? 'Re-run the lookback under the approved scope (assign to RegTrail Test Runner)'
          : 'Assign to RegTrail Test Runner to run the lookback',
        reason: beforeApproval
          ? `Scope approved ${hhmm(approved.createdAt)}; the last lookback (${beforeApproval.runId}, ${hhmm(beforeApproval.createdAt)}) ran before approval`
          : `Scope approved ${hhmm(approved.createdAt)}; no lookback run yet`,
      };
    } else if (approved && sinceApproval?.status === 'completed' && sinceApproval.result?.lookback) {
      // P2 #28: after the approved lookback, the next step is escalation and remediation, not another lookback.
      const lb = sinceApproval.result.lookback;
      const impact = `${lb.affectedCases.toLocaleString('en-US')} affected case${lb.affectedCases === 1 ? '' : 's'} (${fmtCents(lb.affectedAmountCents)})`;
      recommendation = {
        step: escalated ? `Plan remediation for ${impact}` : `Escalate to Committee; plan remediation for ${impact}`,
        reason: `Lookback ${sinceApproval.runId} under the approved scope (${lb.period.from} to ${lb.period.to}) found ${impact}`,
      };
    } else if (repeatFinding.isRepeat) {
      recommendation = { step: rule.playbook.onRepeat, reason: `Repeat finding: ${repeatFinding.reason}` };
    } else if (kri?.breached || lastTestFail) {
      recommendation = {
        step: rule.playbook.onFail,
        reason: kri?.breached
          ? `${partner!.name} ${rule.ruleId} KRI ${kri.value === null ? 'n/a' : fmtPct(kri.value)} is below the ${fmtPct(kri.threshold)} threshold`
          : `Run ${lastTest!.runId}: ${rule.ruleId} ${lastTestFail!.fail} of ${lastTestFail!.pass + lastTestFail!.fail} failed`,
      };
    } else if (!related.length) {
      recommendation = {
        step: 'Assign to RegTrail Test Runner to run a test',
        reason: `No RegTrail run on record for ${rule.ruleId}${partnerMeta ? ` and ${partnerMeta.name}` : ''}`,
      };
    } else {
      recommendation = {
        step: 'No corrective step: keep monitoring',
        reason: `Latest ${rule.ruleId} results are within threshold`,
      };
    }
  }

  // ------------------------------------------------------------ procedure
  let procedure: ContextPack['procedure'] = rule
    ? { title: `${rule.citation} (eCFR)`, url: rule.citationUrl, source: 'citation', lastUpdated: null }
    : {
        title: settings.procedureUrl ? 'Procedure (configured link)' : 'No procedure linked',
        url: settings.procedureUrl ?? '',
        source: 'citation',
        lastUpdated: null,
      };
  const pageRef = rule ? settings.procedurePages?.[rule.ruleId] : undefined;
  if (pageRef) {
    if (!forge.userToken) {
      alerts.push(`Confluence procedure page not read (no user token); showing the eCFR citation`);
    } else {
      try {
        const page = await ctx.confluence(forge.tenantId, forge.userToken).getPage(pageRef.pageId);
        procedure = {
          title: page.title || pageRef.title,
          url: page._links?.webui ? pageUrl(page, settings.siteUrl) : pageRef.url,
          source: 'confluence',
          lastUpdated: page.version?.createdAt ? page.version.createdAt.slice(0, 10) : null,
        };
      } catch (e) {
        logRemoteFailure(ctx, 'confluence procedure read', e, { pageId: pageRef.pageId });
        const st = remoteStatus(e);
        alerts.push(
          `Confluence procedure page "${pageRef.title}" unavailable${st ? ` (${st})` : ''}; showing the eCFR citation`,
        );
      }
    }
  }

  // ------------------------------------------------------------ owners, lists
  const owners: ContextPack['owners'] = [];
  const person = (v: unknown) => v as { accountId?: string; displayName?: string } | null | undefined;
  const reporter = person(issue?.fields.reporter);
  const assignee = person(issue?.fields.assignee);
  if (reporter?.accountId || reporter?.displayName) {
    const o = { accountId: reporter.accountId ?? null, displayName: reporter.displayName ?? 'Unknown user' };
    owners.push({ role: 'reporter', ...o });
    if (labels.includes(LABELS.testRequest)) owners.push({ role: 'requester', ...o });
  }
  if (assignee?.accountId || assignee?.displayName)
    owners.push({
      role: 'assignee',
      accountId: assignee.accountId ?? null,
      displayName: assignee.displayName ?? 'Unknown user',
    });

  const open = (c: Candidate) => c.statusCategory !== 'done';
  const openIssues = [...candidates.values()]
    .filter((c) => c.labels.includes(LABELS.issue) && !c.labels.includes(LABELS.mra) && open(c) && sameScope(c))
    .map((c) => candRef(c, settings));
  const mras = mraCands.filter((c) => c.linked || sameScope(c)).map((c) => candRef(c, settings));

  // ------------------------------------------------------------ escalation (deterministic, #32)
  const escalatedDecision = [...decisions].reverse().find((d) => d.type === 'escalate');
  const escalation =
    partner && assessment
      ? rules.escalation({
          partnerName: partner.name,
          kris: partner.kris,
          assessment,
          openMras: partnerMras,
          breachIssues: breachIssues(ctx, forge.tenantId, partner.id),
          repeatFinding,
          escalatedAlready: escalatedDecision
            ? { value: escalatedDecision.value, createdAt: escalatedDecision.createdAt }
            : null,
          lookbackOnRecord: lookbackOnRecord(ctx, forge.tenantId, partner.id, partner.kris),
        })
      : null;

  const lastRunAt = [monitor.lastRunAt, related.find((r) => r.completedAt)?.completedAt ?? null]
    .filter((x): x is string => !!x)
    .sort()
    .pop();

  const itemRef: JiraItemRef = issue
    ? toItemRef(issue, settings)
    : { key: issueKey, summary: '', status: 'Unknown', labels: [], url: browseUrl(settings, issueKey) };

  return {
    issueKey,
    generatedAt: now.toISOString(),
    item: { ...itemRef, kind: itemKind(labels) },
    rule: rule
      ? {
          ruleId: rule.ruleId,
          title: rule.title,
          citation: rule.citation,
          citationUrl: rule.citationUrl,
          rulePackVersion: pack?.version ?? '',
        }
      : null,
    procedure,
    owners,
    partner,
    priorRuns,
    openIssues,
    mras,
    decisions,
    alerts,
    repeatFinding,
    recommendation,
    escalation,
    freshness: { lastRunAt: lastRunAt ?? null, stale: isStale(monitor.lastRunAt, now) },
    ...(latestLookback ? { latestLookback } : {}),
    ...(degraded ? { degraded } : {}),
    disclaimer: NOT_LEGAL_ADVICE,
  };
}

const ISSUE_KEY_RE = /^[A-Z][A-Z0-9_]{0,19}-\d{1,9}$/;

export function mountContextPackRoutes(router: Router, ctx: GatewayContext): void {
  router.get('/context-pack', async (req, res) => {
    const forge = forgeOf(res);
    const issueKey = typeof req.query.issueKey === 'string' ? req.query.issueKey.trim().toUpperCase() : '';
    if (!ISSUE_KEY_RE.test(issueKey)) return sendError(res, 400, 'BAD_REQUEST', 'issueKey (e.g. RT-7) is required');
    try {
      return res.json(await buildContextPack(ctx, forge, issueKey));
    } catch (e) {
      if (e instanceof ContextPackNotFound) return sendError(res, 404, 'NOT_FOUND', e.message);
      throw e;
    }
  });
}
