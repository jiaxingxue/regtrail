/**
 * Deterministic reply templates (CLAUDE.md #3): every agent reply, Jira comment and /api summaryText is filled
 * from computed results only. Pure functions; no I/O, no clock, no LLM.
 */
import {
  DEMO_PARTNERS,
  NOT_LEGAL_ADVICE,
  type RuleId,
  type RuleSummary,
  type RunComputation,
  type RunRecord,
} from '@regtrail/contracts';
import { bulletList, doc, link, mention, p, strong, text, type AdfDoc, type AdfNode } from './jira/adf.js';

export interface Rendered {
  text: string;
  adf: AdfDoc;
}

export interface RunReplyInput {
  run: RunRecord;
  /** Canonical scope echo from the grammar, e.g. "RE2 · Kestrel Card · 2026-12-01 to 2026-12-15". */
  normalized?: string;
  /** Threshold lookup (tenant setting, else rule default). KRIs in the result win when present. */
  thresholdFor?: (ruleId: RuleId) => number | undefined;
  /** Invoking user's accountId -> ADF mention at the start of the comment. */
  mentionAccountId?: string;
  maxExceptions?: number;
  /** One extra line after the headline, e.g. the approved lookback scope this run used. */
  note?: string;
}

export const DEFAULT_THRESHOLD = 0.95;

export function fmtPct(x: number): string {
  const v = Math.round(x * 1000) / 10;
  return `${Number.isInteger(v) ? v.toFixed(0) : v.toFixed(1)}%`;
}

export function fmtCents(c: number): string {
  const neg = c < 0;
  const abs = Math.abs(Math.round(c));
  const dollars = Math.floor(abs / 100).toLocaleString('en-US');
  return `${neg ? '-' : ''}$${dollars}.${String(abs % 100).padStart(2, '0')}`;
}

/** Radar wording: 0 business days remaining = due today (bank-local date). */
export function daysLeftText(n: number): string {
  return n <= 0 ? 'due today' : `${n} business day${n === 1 ? '' : 's'} left`;
}

export const shortHash = (h: string | undefined): string => (h ? `${h.slice(0, 8)}…` : 'n/a');

function thresholdOf(c: RunComputation, ruleId: RuleId, lookup?: (r: RuleId) => number | undefined): number {
  const kri = c.kris?.find((k) => k.ruleId === ruleId);
  return kri?.threshold ?? lookup?.(ruleId) ?? DEFAULT_THRESHOLD;
}

/** A rule "fails" when its pass rate is below threshold. */
export function ruleBreached(r: RuleSummary, threshold: number): boolean {
  return r.passRate !== null && r.passRate < threshold;
}

function ruleLineParts(
  r: RuleSummary,
  threshold: number,
  contextOnly = false,
): { head: string; citation: string; tail: string } {
  const decided = r.pass + r.fail;
  let tail: string;
  if (r.kind === 'judgment') {
    tail = `${r.evaluated} sampled for human review${r.fail ? `, ${r.fail} flagged` : ''}`;
  } else if (decided === 0) {
    tail = `no decidable cases (${r.na} n/a, ${r.needsData} need data)`;
  } else {
    tail = contextOnly
      ? `${r.fail} of ${decided} failed (pass rate ${fmtPct(r.passRate ?? 0)}, context only)`
      : `${r.fail} of ${decided} failed (${fmtPct(r.passRate ?? 0)} vs ${fmtPct(threshold)})`;
    if (r.needsData) tail += `, ${r.needsData} need data`;
  }
  return { head: `${r.ruleId} · `, citation: r.citation, tail: ` · ${tail}` };
}

function runnerLabel(run: RunRecord, c: RunComputation | undefined): string {
  const rs = run.runners ?? [];
  if (rs.length) return rs.map((r) => `${r.runnerName} (${r.attestation})`).join(', ');
  return c ? 'unknown runner' : 'no runner';
}

/** "frb-2022-2027@v1.1 (non-business-day receipt: next-is-day-1)"; older stored results have no convention. */
export function calendarLabel(c: Pick<RunComputation, 'calendarVersion' | 'receiptConvention'>): string {
  return c.receiptConvention
    ? `${c.calendarVersion} (non-business-day receipt: ${c.receiptConvention})`
    : c.calendarVersion;
}

export function factsLine(run: RunRecord): string {
  const c = run.result;
  if (!c) return `Run ${run.runId}`;
  return [
    `Run ${run.runId}`,
    `rule pack ${c.rulePackVersion}`,
    `calendar ${calendarLabel(c)}`,
    `as of ${c.asOf}`,
    `result hash ${shortHash(c.resultHash)}`,
    `runner ${runnerLabel(run, c)}`,
  ].join(' · ');
}

/** Completed-run reply: headline, per-rule lines, exceptions, radar/lookback/sample blocks, facts, footer. */
export function renderRunReply(input: RunReplyInput): Rendered {
  const { run } = input;
  const c = run.result;
  if (!c) return renderRunFailure({ run, message: 'the run has no result yet' });
  const maxEx = input.maxExceptions ?? 5;
  const thresholds = new Map(c.rules.map((r) => [r.ruleId, thresholdOf(c, r.ruleId, input.thresholdFor)]));
  const breached = c.rules.filter((r) => r.kind === 'automated' && ruleBreached(r, thresholds.get(r.ruleId)!));
  const label = input.normalized ?? describeScope(run);
  const rows = `${c.rowCount.toLocaleString('en-US')} rows tested`;
  const lb = run.kind === 'lookback' ? c.lookback : undefined;

  const lines: string[] = [];
  const adf: AdfNode[] = [];
  const mentionNodes = input.mentionAccountId ? [mention(input.mentionAccountId), text(' ')] : [];
  if (lb) {
    // NEEDS-AGENTS #8: a lookback sizes remediation; it is not a PASS/FAIL test against the KRI threshold.
    const scope = `${lb.affectedCases.toLocaleString('en-US')} affected case${lb.affectedCases === 1 ? '' : 's'} · ${fmtCents(lb.affectedAmountCents)} · ${lb.period.from} to ${lb.period.to}`;
    // P2 #27: the period is already in the scope; the rest of the label is rules · partners only.
    const who = describeScope({ scope: { ...run.scope, period: null } });
    lines.push(`RegTrail lookback (remediation scope): ${scope} · ${who} · ${rows}`);
    adf.push(
      p(...mentionNodes, strong('RegTrail lookback (remediation scope): '), strong(scope), text(` · ${who} · ${rows}`)),
    );
  } else {
    const overall = breached.length ? `FAIL (${breached.length} of ${c.rules.length} rules below threshold)` : 'PASS';
    lines.push(`RegTrail ${run.kind} result: ${label} · ${rows} · ${overall}`);
    adf.push(
      p(...mentionNodes, strong(`RegTrail ${run.kind} result: `), text(`${label} · ${rows} · `), strong(overall)),
    );
  }

  if (input.note) {
    lines.push(input.note);
    adf.push(p(text(input.note)));
  }

  // Per-rule lines
  const ruleItems: AdfNode[][] = [];
  for (const r of c.rules) {
    const t = thresholds.get(r.ruleId)!;
    const parts = ruleLineParts(r, t, !!lb);
    lines.push(`${parts.head}${parts.citation}${parts.tail}`);
    ruleItems.push([strong(r.ruleId), text(' · '), link(parts.citation, r.citationUrl), text(parts.tail)]);
  }
  if (ruleItems.length) adf.push(bulletList(ruleItems));

  // Top exceptions (tokenized refs only)
  const exceptions = c.rules
    .flatMap((r) => r.exceptions)
    .sort((a, b) => (a.dueDate ?? '9999-12-31').localeCompare(b.dueDate ?? '9999-12-31') || a.ref.localeCompare(b.ref))
    .slice(0, maxEx);
  const exTotal = c.rules.reduce((s, r) => s + r.exceptionsTotal, 0);
  if (exceptions.length) {
    const title = `Top exceptions (${exceptions.length} of ${exTotal}):`;
    lines.push(title);
    adf.push(p(strong(title)));
    const items: AdfNode[][] = [];
    for (const e of exceptions) {
      const s = `${e.ref} · ${e.ruleId} · due ${e.dueDate ?? 'n/a'} · actual ${e.actualDate ?? 'not done'}`;
      lines.push(`- ${s}`);
      items.push([text(s)]);
    }
    adf.push(bulletList(items));
  }

  if (c.radar) {
    const within = run.scope.withinBusinessDays ?? 2;
    const title = `Deadline Radar: ${c.radar.length} open case${c.radar.length === 1 ? '' : 's'} due within ${within} business day${within === 1 ? '' : 's'}`;
    lines.push('', title);
    adf.push(p(strong(title)));
    const items: AdfNode[][] = [];
    for (const it of c.radar.slice(0, maxEx)) {
      const s = `${it.ref} · ${it.ruleId} · ${it.missingAction} due ${it.dueDate} (${daysLeftText(it.businessDaysRemaining)})`;
      lines.push(`- ${s}`);
      items.push([text(s)]);
    }
    if (items.length) adf.push(bulletList(items));
  }

  if (c.lookback) {
    const lbx = c.lookback;
    const s = `Lookback ${lbx.period.from} to ${lbx.period.to} (${lbx.ruleIds.join(', ')}): ${lbx.affectedCases} affected cases, ${fmtCents(lbx.affectedAmountCents)}; affected refs hash ${shortHash(lbx.affectedRefsHash)}`;
    // #35: blank lines so Markdown (agent session card) doesn't fold these into the last exception bullet.
    lines.push('', s);
    adf.push(p(strong('Lookback: '), text(s.replace(/^Lookback /, ''))));
    const years = byYearTotals(lbx.byYear);
    if (years.length) {
      const y = `By year: ${years.map((x) => `${x.year} ${x.cases} (${fmtCents(x.amountCents)})`).join(' · ')}`;
      lines.push('', y);
      adf.push(p(text(y)));
    }
  }

  if (c.sample) {
    const s = `Sample: ${c.sample.size} of ${c.sample.populationSize} (seed ${c.sample.seed}), re-performable`;
    lines.push('', s);
    adf.push(p(text(s)));
  }

  const facts = factsLine(run);
  // Blank line: the agent session panel renders the text as Markdown; keep provenance out of the last bullet (P2 #5).
  lines.push('', facts, NOT_LEGAL_ADVICE);
  adf.push(p(text(facts)), p(text(NOT_LEGAL_ADVICE, [{ type: 'em' }])));
  return { text: lines.join('\n'), adf: doc(...adf) };
}

/** Affected cases and amounts per year, all partners together (repeat-finding story vs prior MRAs). */
export function byYearTotals(
  rows: { year: number; cases: number; amountCents: number }[],
): { year: number; cases: number; amountCents: number }[] {
  const m = new Map<number, { year: number; cases: number; amountCents: number }>();
  for (const r of rows) {
    const t = m.get(r.year) ?? { year: r.year, cases: 0, amountCents: 0 };
    t.cases += r.cases;
    t.amountCents += r.amountCents;
    m.set(r.year, t);
  }
  return [...m.values()].sort((a, b) => a.year - b.year);
}

export function describeScope(run: Pick<RunRecord, 'scope'>): string {
  const s = run.scope;
  const parts = [
    s.ruleIds.length ? s.ruleIds.join(', ') : s.rulePackId,
    s.partners.map((id) => DEMO_PARTNERS.find((p) => p.id === id)?.name ?? id).join(', ') || 'all partners',
  ];
  if (s.period) parts.push(`${s.period.from} to ${s.period.to}`);
  return parts.join(' · ');
}

export interface LastKnown {
  runId: string;
  completedAt: string;
  resultHash?: string;
}

/** Runner offline / failure: still a clear, cited message (CLAUDE.md #9). */
export function renderRunFailure(o: {
  run?: Pick<RunRecord, 'runId' | 'scope' | 'kind'>;
  message: string;
  mentionAccountId?: string;
  lastKnown?: LastKnown;
}): Rendered {
  const head = o.run
    ? `RegTrail could not complete run ${o.run.runId} (${describeScope(o.run)}): ${o.message}.`
    : `RegTrail could not start the run: ${o.message}.`;
  const lines = [head];
  if (o.lastKnown) {
    lines.push(
      `Last known result: run ${o.lastKnown.runId} completed ${o.lastKnown.completedAt}${o.lastKnown.resultHash ? ` (result hash ${shortHash(o.lastKnown.resultHash)})` : ''}.`,
    );
  }
  lines.push('Ask again once the runner is back online, or check runner status in RegTrail Admin.');
  lines.push(NOT_LEGAL_ADVICE);
  const adf = doc(
    p(...(o.mentionAccountId ? [mention(o.mentionAccountId), text(' ')] : []), text(lines[0]!)),
    ...lines.slice(1, -1).map((l) => p(text(l))),
    p(text(NOT_LEGAL_ADVICE, [{ type: 'em' }])),
  );
  return { text: lines.join('\n'), adf };
}

export const DEFAULT_EXAMPLES = [
  'test RE2 for Kestrel since Dec 1',
  'test RE1-RE5 for all partners last month',
  'radar for Pinecone within 2 business days',
  'lookback RE2 for Kestrel since 2023-01-01',
];

/** Unrecognized request: help text with example requests (never guess). */
export function renderHelp(o: { reason?: string; examples?: string[]; mentionAccountId?: string }): Rendered {
  const examples = o.examples?.length ? o.examples : DEFAULT_EXAMPLES;
  const head = `RegTrail didn't recognize a test request${o.reason ? ` (${o.reason})` : ''}. Try one of:`;
  const lines = [head, ...examples.map((e) => `- ${e}`), NOT_LEGAL_ADVICE];
  const adf = doc(
    p(...(o.mentionAccountId ? [mention(o.mentionAccountId), text(' ')] : []), text(head)),
    bulletList(examples.map((e) => [text(e)])),
    p(text(NOT_LEGAL_ADVICE, [{ type: 'em' }])),
  );
  return { text: lines.join('\n'), adf };
}

/** INPUT_REQUIRED status message text. */
/** The grammar's questions already list their options (P2 #29); the options also go in the data part. */
export function renderQuestion(question: string, _options: string[]): string {
  return question;
}
