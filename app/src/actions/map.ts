// Pure mapping from gateway responses to small structured action results (K7 fix: Rovo actions return a small
// object, never a plain string, and stay well under ACTION_RESULT_MAX_BYTES).
// Rule: every value comes from the gateway response verbatim. We only select, truncate and format.
import type {
  ContextPack,
  Decision,
  Escalation,
  JiraItemRef,
  Kri,
  KriMonthPoint,
  OpenMra,
  RadarItem,
  RuleMeta,
  RunRecord,
  RiskTier,
} from '@regtrail/contracts';
import { ACTION_RESULT_MAX_BYTES, DECISION_TYPES, NOT_LEGAL_ADVICE, type GatewayResult } from '../shared/constants';
import {
  byteLength,
  fmtDateTime,
  kriStatus,
  kriThresholdText,
  kriValueText,
  momText,
  partnerName,
  trendAlertText,
  truncate,
} from '../shared/format';

export interface ActionResult {
  status: string;
  message: string;
  [key: string]: unknown;
}

interface Degraded {
  reason: string;
  since: string;
}

// ---------------------------------------------------------------------------------------------
// Gateway response shapes (contracts/api.md)
// ---------------------------------------------------------------------------------------------

export interface RunPostResponse {
  runId?: string;
  status?: string;
  normalized?: string;
  runners?: { runnerId: string; runnerName: string; attestation: string; partners: string[] }[];
  question?: string;
  options?: string[];
  examples?: string[];
}

export interface RunGetResponse {
  run: RunRecord;
  summaryText: string;
  disclaimer?: string;
  degraded?: Degraded;
}

export interface KrisResponse {
  asOf: string;
  lastRunId: string | null;
  partners: {
    partnerId: string;
    name: string;
    riskTier: RiskTier;
    /** Run 4: stated basis, critical watch line, open MRAs and the deterministic escalation answer. */
    riskBasis?: string[];
    riskWatch?: string | null;
    openMras?: OpenMra[];
    escalation?: Escalation;
    /** `ruleTitle` (#36): the rule pack's title, absent from older gateways. */
    kris: (Kri & { ruleTitle?: string | null })[];
    trend?: KriMonthPoint[];
  }[];
  freshness?: { lastRunAt: string | null; stale: boolean };
  /** Set when the open-MRA lookup failed: tiers may be understated (or use the last known MRAs). */
  tierNote?: string;
  disclaimer?: string;
  degraded?: Degraded;
}

export interface RadarResponse {
  asOf: string;
  /** Bank-local evaluation date; days left count from it (0 = due today). Absent from older gateways. */
  asOfLocalDate?: string | null;
  timeZone?: string;
  lastRunId: string | null;
  withinBusinessDays: number;
  counts: { partnerId: string; ruleId: string; count: number }[];
  items: RadarItem[];
  disclaimer?: string;
  degraded?: Degraded;
}

export interface IssuesResponse {
  issues: JiraItemRef[];
  mras: JiraItemRef[];
  radar: JiraItemRef[];
  degraded?: Degraded;
}

export interface RuleResponse {
  rule: RuleMeta;
  rulePackVersion: string;
  calendarVersion: string;
}

export interface DecisionPostResponse {
  decision: Decision;
}

// ---------------------------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------------------------

/** Maps a failed gateway call to `{ status: 'error' }` with the gateway's own error text. */
export function gatewayError(res: GatewayResult): ActionResult {
  const lastKnown = (res.data as { lastKnown?: { asOf?: string } } | null)?.lastKnown;
  const lastKnownNote = lastKnown?.asOf ? ` Last known data is from ${fmtDateTime(lastKnown.asOf)}.` : '';
  if (res.status === 0 || res.status >= 500) {
    const what = res.status === 0 ? (res.error?.code === 'TIMEOUT' ? 'timeout' : 'no response') : String(res.status);
    return {
      status: 'error',
      code: res.error?.code ?? 'UNAVAILABLE',
      message:
        `RegTrail gateway unavailable (${what}). No new results were produced; try again in a minute.` +
        lastKnownNote +
        ' The RegTrail Hub shows the last known results.',
    };
  }
  return {
    status: 'error',
    code: res.error?.code ?? `HTTP_${res.status}`,
    message: `RegTrail gateway returned ${res.status}${res.error?.code ? ` ${res.error.code}` : ''}: ${
      res.error?.message || 'request rejected'
    }`,
  };
}

function degradedNote(d: Degraded | undefined): string {
  return d ? `Degraded since ${fmtDateTime(d.since)} (${d.reason}); showing last known data. ` : '';
}

function withFooter(text: string): string {
  return text.includes(NOT_LEGAL_ADVICE) ? text : `${text}\n${NOT_LEGAL_ADVICE}`;
}

/**
 * Keeps the JSON of `r` under `maxBytes`: first drops trailing array elements (largest array first), then
 * truncates `message`. Sets `truncated: true` when anything was cut.
 */
export function fitToBudget(r: ActionResult, maxBytes = ACTION_RESULT_MAX_BYTES): ActionResult {
  const out: ActionResult = structuredClone(r);
  const size = () => byteLength(JSON.stringify(out));
  if (size() <= maxBytes) return out;
  out.truncated = true;
  for (let guard = 0; guard < 1000 && size() > maxBytes; guard++) {
    const arrays = collectArrays(out).filter((a) => a.length > 0);
    if (arrays.length === 0) break;
    arrays.sort((a, b) => byteLength(JSON.stringify(b)) - byteLength(JSON.stringify(a)));
    arrays[0]!.pop();
  }
  if (size() > maxBytes) {
    const over = size() - maxBytes;
    out.message = truncate(out.message, Math.max(80, out.message.length - over - 8));
  }
  return out;
}

function collectArrays(v: unknown, acc: unknown[][] = []): unknown[][] {
  if (Array.isArray(v)) {
    acc.push(v);
    v.forEach((x) => collectArrays(x, acc));
  } else if (v && typeof v === 'object') {
    Object.values(v).forEach((x) => collectArrays(x, acc));
  }
  return acc;
}

export function asString(v: unknown): string | undefined {
  if (typeof v === 'string') return v.trim() || undefined;
  if (typeof v === 'number') return String(v);
  return undefined;
}

export function asInt(v: unknown): number | undefined {
  if (typeof v === 'number' && Number.isInteger(v)) return v;
  if (typeof v === 'string' && /^\d+$/.test(v.trim())) return Number(v.trim());
  return undefined;
}

// ---------------------------------------------------------------------------------------------
// run-test
// ---------------------------------------------------------------------------------------------

export function mapRunTest(res: GatewayResult<RunPostResponse>, issueKey?: string): ActionResult {
  const d = res.data;
  if (res.status === 400 && res.error?.code === 'SCOPE_UNRECOGNIZED') {
    const examples = (d as RunPostResponse | null)?.examples ?? [];
    return fitToBudget({
      status: 'unrecognized',
      message: `${res.error.message || 'RegTrail could not recognize the test scope.'} Ask the user to rephrase, e.g.: ${examples.slice(0, 3).join(' | ')}`,
      examples: examples.slice(0, 5),
    });
  }
  if (!res.ok || !d) return gatewayError(res);
  if (d.status === 'needs-input') {
    return fitToBudget({
      status: 'needs-input',
      question: d.question ?? '',
      options: d.options ?? [],
      message: `${d.question ?? 'RegTrail needs more detail.'} Options: ${(d.options ?? []).join(' / ')}`,
    });
  }
  const runners = (d.runners ?? []).slice(0, 5).map((r) => ({ runnerName: r.runnerName, attestation: r.attestation }));
  const where = issueKey ? ` The result will be posted as a comment on ${issueKey}.` : '';
  return fitToBudget({
    status: d.status ?? 'queued',
    runId: d.runId,
    normalized: d.normalized,
    ...(issueKey ? { issueKey } : {}),
    runners,
    message: `Run ${d.runId} ${d.status ?? 'queued'}: ${d.normalized ?? ''}.${where} Ask me for the result with get-run.`,
  });
}

// ---------------------------------------------------------------------------------------------
// get-run
// ---------------------------------------------------------------------------------------------

export function mapGetRun(res: GatewayResult<RunGetResponse>): ActionResult {
  const d = res.data;
  if (!res.ok || !d?.run) return gatewayError(res);
  const { run } = d;
  const c = run.result;
  const rules = (c?.rules ?? []).slice(0, 10).map((r) => ({
    ruleId: r.ruleId,
    citation: r.citation,
    citationUrl: r.citationUrl,
    passRate: r.passRate,
    fail: r.fail,
    exceptionsTotal: r.exceptionsTotal,
  }));
  const topExceptions = (c?.rules ?? [])
    .flatMap((r) => r.exceptions ?? [])
    .slice(0, 5)
    .map((e) => ({ ref: e.ref, ruleId: e.ruleId, reason: truncate(e.reason, 140) }));
  const hasResults = !!c;
  const msg = degradedNote(d.degraded) + (d.summaryText ?? '');
  return fitToBudget({
    status: run.status,
    runId: run.runId,
    message: hasResults ? withFooter(msg) : msg,
    ...(c
      ? {
          resultHash: c.resultHash,
          rulePackVersion: c.rulePackVersion,
          calendarVersion: c.calendarVersion,
          asOf: c.asOf,
          rowCount: c.rowCount,
          rules,
          topExceptions,
        }
      : {}),
    ...(run.runners
      ? { runners: run.runners.slice(0, 5).map((r) => ({ runnerName: r.runnerName, attestation: r.attestation })) }
      : {}),
    ...(run.error ? { error: run.error } : {}),
  });
}

// ---------------------------------------------------------------------------------------------
// get-partner-kris
// ---------------------------------------------------------------------------------------------

/** #31: KRI figures as display strings (the Hub's format), never raw floats, so the agent quotes and never computes. */
function kriFigures(k: Kri & { ruleTitle?: string | null }, partnerName?: string) {
  return {
    ruleId: k.ruleId,
    ...(k.ruleTitle ? { ruleTitle: k.ruleTitle } : {}),
    value: kriValueText(k, partnerName),
    status: kriStatus(k),
    threshold: kriThresholdText(k),
    breached: k.breached,
    monthOverMonth: momText(k.momChangePts),
    month: k.period.from.slice(0, 7),
    trendAlert: k.trendAlert,
  };
}

/** #32: the escalation answer to quote verbatim (small: conditions and next steps capped). */
function escalationOut(e: Escalation | null | undefined) {
  if (!e) return null;
  return {
    answer: e.answer,
    conditionsMet: e.conditionsMet.slice(0, 4),
    scopeLookback: e.scopeLookback,
    suggestedDecision: e.suggestedDecision,
    updateItems: e.updateItems.slice(0, 4),
    nextSteps: e.nextSteps.slice(0, 4),
  };
}

export function mapKris(res: GatewayResult<KrisResponse>): ActionResult {
  const d = res.data;
  if (!res.ok || !d) return gatewayError(res);
  const partners = (d.partners ?? []).map((p) => {
    // #37: sampled-rule reviews and insufficient-volume KRIs are listed too, so the agent never calls them a breach.
    const flagged = p.kris.filter((k) => k.breached || k.trendAlert || k.sampleReview || k.insufficientVolume);
    const shown = (flagged.length ? flagged : p.kris).slice(0, 6);
    return {
      partnerId: p.partnerId,
      name: p.name,
      riskTier: p.riskTier,
      ...(p.riskBasis ? { riskBasis: p.riskBasis.slice(0, 6) } : {}),
      ...(p.riskWatch ? { riskWatch: p.riskWatch } : {}),
      breachedCount: p.kris.filter((k) => k.breached).length,
      kris: shown.map((k) => kriFigures(k, p.name)),
      trendAlerts: p.kris.filter((k) => k.trendAlert).map((k) => trendAlertText(p.name, k)),
      ...(p.escalation ? { escalation: escalationOut(p.escalation) } : {}),
    };
  });
  const kriText = (p: (typeof partners)[number]) => {
    const flagged = p.kris.filter((k) => k.breached || k.trendAlert || k.status !== 'OK');
    return flagged.length
      ? flagged
          .map((k) =>
            k.status === 'Sample review'
              ? `${k.ruleId}${k.ruleTitle ? ` (${k.ruleTitle})` : ''} ${k.value} (sample review, not a KRI breach)`
              : `${k.ruleId}${k.ruleTitle ? ` (${k.ruleTitle})` : ''} ${k.value} vs ${k.threshold} threshold${k.breached ? ' (breached)' : k.status === 'Insufficient volume' ? ' (not a breach)' : ''}, ${k.monthOverMonth} month over month (${k.month})${k.trendAlert ? ', trend alert' : ''}`,
          )
          .join('; ')
      : 'no KRI breaches or trend alerts';
  };
  const fullLines = partners.flatMap((p) => [
    `${p.name}: risk tier ${p.riskTier}${p.riskBasis ? ` (${p.riskBasis.join('; ')})` : ''}${p.riskWatch ? `. ${p.riskWatch}` : ''}. KRIs: ${kriText(p)}.`,
    ...(p.escalation ? [`${p.name} escalation: ${p.escalation.answer}`] : []),
  ]);
  // Compact form for many partners: the structured fields carry the detail, the message the headline per partner.
  const shortLines = partners.map(
    (p) =>
      `${p.name}: risk tier ${p.riskTier}. KRIs: ${kriText(p)}.${p.escalation ? ` Escalation: ${p.escalation.answer}` : ''}`,
  );
  const stale = d.freshness?.stale ?? false;
  const head =
    degradedNote(d.degraded) +
    `Partner KRIs as of ${fmtDateTime(d.asOf)}${d.lastRunId ? ` (monitor run ${d.lastRunId})` : ''}${stale ? ' — STALE, older than 26 h' : ''}. Quote these figures as given.${d.tierNote ? ` ${d.tierNote}` : ''}`;
  const build = (lines: string[], ps: unknown[]): ActionResult => ({
    status: partners.length ? 'ok' : 'empty',
    asOf: d.asOf,
    lastRunId: d.lastRunId,
    stale,
    ...(d.tierNote ? { tierNote: d.tierNote } : {}),
    partners: ps,
    message: withFooter(partners.length ? [head, ...lines].join('\n') : `${head}\nNo partner KRIs yet.`),
  });
  // Never drop a partner to fit the budget: shed repeated detail first (the trend-alert sentences repeat the KRI
  // figures; the tier condition repeats riskBasis), then fall back to fitToBudget for anything left.
  const lean = partners.map((p) => {
    const { trendAlerts: _t, riskBasis: _b, ...rest } = p;
    void _t;
    void _b;
    return rest.escalation
      ? {
          ...rest,
          escalation: {
            ...rest.escalation,
            nextSteps: rest.escalation.nextSteps.filter((x) => !x.startsWith('Record decision')),
          },
        }
      : rest;
  });
  const leanest = lean.map((p) =>
    p.escalation ? { ...p, escalation: { ...p.escalation, nextSteps: p.escalation.nextSteps.slice(0, 2) } } : p,
  );
  const answerLines = partners.map(
    (p) => `${p.name}: risk tier ${p.riskTier}.${p.escalation ? ` Escalation: ${p.escalation.answer}` : ''}`,
  );
  for (const candidate of [
    build(fullLines, partners),
    build(shortLines, partners),
    build(shortLines, lean),
    build(answerLines, leanest),
  ])
    if (byteLength(JSON.stringify(candidate)) <= ACTION_RESULT_MAX_BYTES) return candidate;
  return fitToBudget(build(answerLines, leanest));
}

// ---------------------------------------------------------------------------------------------
// get-radar
// ---------------------------------------------------------------------------------------------

/** "2026-12-15 (America/New_York)" when the gateway sends the bank-local date, else the UTC instant. */
export function radarAsOf(d: Pick<RadarResponse, 'asOf' | 'asOfLocalDate' | 'timeZone'>): string {
  return d.asOfLocalDate ? `${d.asOfLocalDate} (${d.timeZone ?? 'bank time'})` : fmtDateTime(d.asOf);
}

export function mapRadar(res: GatewayResult<RadarResponse>): ActionResult {
  const d = res.data;
  if (!res.ok || !d) return gatewayError(res);
  const total = (d.counts ?? []).reduce((s, c) => s + c.count, 0);
  const items = (d.items ?? []).slice(0, 8).map((i) => ({
    ref: i.ref,
    partnerId: i.partnerId,
    ruleId: i.ruleId,
    missingAction: i.missingAction,
    dueDate: i.dueDate,
    businessDaysRemaining: i.businessDaysRemaining,
  }));
  const countText = (d.counts ?? [])
    .filter((c) => c.count > 0)
    .map((c) => `${partnerName(c.partnerId)} ${c.ruleId}: ${c.count}`)
    .join('; ');
  const head =
    degradedNote(d.degraded) +
    `Deadline Radar as of ${radarAsOf(d)}: ${total} open case(s) due within ${d.withinBusinessDays} business day(s) with the required action missing${countText ? ` (${countText})` : ''}.`;
  return fitToBudget({
    status: total ? 'ok' : 'empty',
    asOf: d.asOf,
    lastRunId: d.lastRunId,
    withinBusinessDays: d.withinBusinessDays,
    total,
    counts: (d.counts ?? []).slice(0, 15),
    items,
    message: withFooter(head),
  });
}

// ---------------------------------------------------------------------------------------------
// list-open-issues
// ---------------------------------------------------------------------------------------------

const itemRef = (i: JiraItemRef) => ({ key: i.key, summary: truncate(i.summary, 100), status: i.status, url: i.url });

export function mapIssues(res: GatewayResult<IssuesResponse>): ActionResult {
  const d = res.data;
  if (!res.ok || !d) return gatewayError(res);
  const issues = d.issues ?? [];
  const mras = d.mras ?? [];
  const radar = d.radar ?? [];
  const keys = (xs: JiraItemRef[]) => xs.map((x) => x.key).join(', ') || 'none';
  return fitToBudget({
    status: issues.length + mras.length + radar.length ? 'ok' : 'empty',
    totals: { issues: issues.length, mras: mras.length, radar: radar.length },
    issues: issues.slice(0, 8).map(itemRef),
    mras: mras.slice(0, 5).map(itemRef),
    radar: radar.slice(0, 5).map(itemRef),
    message:
      degradedNote(d.degraded) +
      `Open issues (${issues.length}): ${keys(issues.slice(0, 8))}. MRAs (${mras.length}): ${keys(mras.slice(0, 5))}. Radar items (${radar.length}): ${keys(radar.slice(0, 5))}.`,
  });
}

// ---------------------------------------------------------------------------------------------
// explain-rule
// ---------------------------------------------------------------------------------------------

export function mapRule(res: GatewayResult<RuleResponse>): ActionResult {
  const d = res.data;
  if (!res.ok || !d?.rule) return gatewayError(res);
  const r = d.rule;
  return fitToBudget({
    status: 'ok',
    ruleId: r.ruleId,
    title: r.title,
    summary: r.summary,
    citation: r.citation,
    citationUrl: r.citationUrl,
    kind: r.kind,
    availability: r.availability,
    effectiveFrom: r.effectiveFrom,
    rulePackVersion: d.rulePackVersion,
    calendarVersion: d.calendarVersion,
    message: withFooter(
      `${r.ruleId} — ${r.title} (${r.kind}): ${r.summary} Citation: ${r.citation} (${r.citationUrl}). Rule pack ${d.rulePackVersion}, calendar ${d.calendarVersion}.`,
    ),
  });
}

// ---------------------------------------------------------------------------------------------
// get-context-pack
// ---------------------------------------------------------------------------------------------

export function mapContextPack(res: GatewayResult<ContextPack & { degraded?: Degraded }>): ActionResult {
  const cp = res.data;
  if (!res.ok || !cp?.issueKey) return gatewayError(res);
  const lines: string[] = [];
  lines.push(`${cp.issueKey} — ${cp.item.summary} (${cp.item.status}).`);
  if (cp.rule) lines.push(`Rule ${cp.rule.ruleId} ${cp.rule.title}: ${cp.rule.citation} (${cp.rule.citationUrl}).`);
  lines.push(
    `Procedure: ${cp.procedure.title} (${cp.procedure.url})${cp.procedure.lastUpdated ? `, last updated ${cp.procedure.lastUpdated}` : ''}.`,
  );
  if (cp.partner)
    lines.push(
      `Partner ${cp.partner.name}: risk tier ${cp.partner.riskTier}${cp.partner.riskBasis?.length ? ` (${cp.partner.riskBasis.join('; ')})` : ''}.${cp.partner.riskWatch ? ` ${cp.partner.riskWatch}.` : ''}`,
    );
  if (cp.escalation) lines.push(`Escalation: ${cp.escalation.answer}`);
  if (cp.repeatFinding.isRepeat)
    lines.push(
      `Repeat finding${cp.repeatFinding.relatedKey ? ` of ${cp.repeatFinding.relatedKey}` : ''}: ${cp.repeatFinding.reason}`,
    );
  if (cp.recommendation) lines.push(`Recommended next step: ${cp.recommendation.step} (${cp.recommendation.reason})`);
  if (cp.alerts.length) lines.push(`Alerts: ${cp.alerts.slice(0, 3).join('; ')}`);
  return fitToBudget({
    status: 'ok',
    issueKey: cp.issueKey,
    item: { key: cp.item.key, summary: truncate(cp.item.summary, 120), status: cp.item.status, kind: cp.item.kind },
    rule: cp.rule,
    procedure: cp.procedure,
    owners: cp.owners.slice(0, 5).map((o) => ({ role: o.role, displayName: o.displayName })),
    partner: cp.partner
      ? {
          id: cp.partner.id,
          name: cp.partner.name,
          riskTier: cp.partner.riskTier,
          ...(cp.partner.riskBasis ? { riskBasis: cp.partner.riskBasis.slice(0, 6) } : {}),
          ...(cp.partner.riskWatch ? { riskWatch: cp.partner.riskWatch } : {}),
          breachedKris: cp.partner.kris
            .filter((k) => k.breached)
            .slice(0, 5)
            .map((k) => kriFigures(k, cp.partner!.name)),
        }
      : null,
    escalation: escalationOut(cp.escalation),
    priorRuns: cp.priorRuns.slice(0, 3).map((r) => ({
      runId: r.runId,
      status: r.status,
      createdAt: r.createdAt,
      resultHash: r.resultHash,
      summary: truncate(r.summary, 160),
    })),
    openIssues: cp.openIssues.slice(0, 5).map((i) => ({ key: i.key, summary: truncate(i.summary, 80) })),
    mras: cp.mras.slice(0, 5).map((i) => ({ key: i.key, summary: truncate(i.summary, 80) })),
    decisions: cp.decisions.slice(0, 5).map((x) => ({
      type: x.type,
      value: x.value,
      createdAt: x.createdAt,
      ...(x.expiresAt ? { expiresAt: x.expiresAt } : {}),
    })),
    alerts: cp.alerts.slice(0, 5),
    repeatFinding: cp.repeatFinding,
    recommendation: cp.recommendation,
    freshness: cp.freshness,
    message: withFooter(degradedNote(cp.degraded) + lines.join('\n')),
  });
}

// ---------------------------------------------------------------------------------------------
// record-decision
// ---------------------------------------------------------------------------------------------

export interface DecisionInput {
  issueKey?: string;
  type?: string;
  value?: string;
  rationale?: string;
  expiresAt?: string;
  linkedRunId?: string;
}

/** Local validation before calling the gateway. Returns an action result to send back, or null when valid. */
export function validateDecisionInput(i: DecisionInput): ActionResult | null {
  if (!i.issueKey)
    return {
      status: 'needs-input',
      question: 'Which work item?',
      options: [],
      message: 'Which work item should the decision be recorded on?',
    };
  if (!i.type || !(DECISION_TYPES as readonly string[]).includes(i.type))
    return {
      status: 'needs-input',
      question: 'Which decision type?',
      options: [...DECISION_TYPES],
      message: `Which decision type? ${DECISION_TYPES.join(' / ')}`,
    };
  if (!i.value)
    return { status: 'needs-input', question: 'What value?', options: [], message: `What is the ${i.type} value?` };
  if (!i.rationale)
    return {
      status: 'needs-input',
      question: 'What is the rationale?',
      options: [],
      message: 'A rationale is required for every decision.',
    };
  if (i.type === 'risk-accept' && !(i.expiresAt && /^\d{4}-\d{2}-\d{2}$/.test(i.expiresAt)))
    return {
      status: 'needs-input',
      question: 'When does the risk acceptance expire (YYYY-MM-DD)?',
      options: [],
      message: 'Risk acceptance needs an expiry date (YYYY-MM-DD).',
    };
  return null;
}

export function mapDecision(res: GatewayResult<DecisionPostResponse>): ActionResult {
  const d = res.data?.decision;
  if (!res.ok || !d) return gatewayError(res);
  return fitToBudget({
    status: 'recorded',
    decisionId: d.id,
    issueKey: d.issueKey,
    type: d.type,
    value: d.value,
    createdAt: d.createdAt,
    ...(d.expiresAt ? { expiresAt: d.expiresAt } : {}),
    ledgerHash: d.ledgerHash,
    message: `Decision recorded on ${d.issueKey}: ${d.type} = ${d.value}${d.expiresAt ? ` (expires ${d.expiresAt})` : ''}. Ledger hash ${d.ledgerHash}.`,
  });
}
