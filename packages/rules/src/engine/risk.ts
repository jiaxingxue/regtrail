import type {
  Escalation,
  EscalationInput,
  IsoDate,
  Kri,
  OpenMra,
  RiskAssessment,
  RiskTier,
  RuleId,
} from '@regtrail/contracts';

/** Rules whose failures carry consumer amounts (late provisional credit, late correction): a breach suggests a lookback. */
export const CONSUMER_IMPACT_RULES: readonly RuleId[] = ['RE2', 'RE5'];

/** A KRI more than this far below its threshold (as a fraction) makes the partner high on its own. */
const FAR_BELOW = 0.1;

/** 0.898 → "89.8%" (one decimal, the Hub's format). */
const pct = (v: number | null) => (v === null ? 'n/a' : `${(v * 100).toFixed(1)}%`);
/** -9.2 → "-9.2 pts", 1.5 → "+1.5 pts" (the Hub's format). */
export const momText = (pts: number) => `${pts > 0 ? '+' : ''}${pts.toFixed(1)} pts`;

const due = (m: OpenMra) => (m.dueDate ? ` (due ${m.dueDate})` : '');

/** Open MRAs on a breached rule of the same partner, ordered by commitment date (undated last), then key. */
function mrasOnBreaches(kris: Kri[], openMras: OpenMra[]): { kri: Kri; mra: OpenMra }[] {
  const out: { kri: Kri; mra: OpenMra }[] = [];
  for (const k of kris.filter((x) => x.breached))
    for (const m of openMras) if (m.ruleId === k.ruleId && m.partnerId === k.partnerId) out.push({ kri: k, mra: m });
  return out.sort(
    (a, b) =>
      (a.mra.dueDate ?? '9999').localeCompare(b.mra.dueDate ?? '9999') ||
      a.mra.key.localeCompare(b.mra.key) ||
      a.kri.ruleId.localeCompare(b.kri.ruleId),
  );
}

/**
 * Risk tier with its stated basis:
 * - critical: a breached rule has an open MRA whose commitment date is before `today`;
 * - high: two KRIs breach, one is more than 10 points below threshold, or a breached rule has an open MRA;
 * - elevated: any breach or trend alert;
 * - normal otherwise.
 */
export function riskAssessment(kris: Kri[], opts: { openMras?: OpenMra[]; today?: IsoDate } = {}): RiskAssessment {
  const breached = kris.filter((k) => k.breached);
  const far = breached.filter((k) => k.value !== null && k.threshold - k.value > FAR_BELOW + 1e-9);
  const onMra = mrasOnBreaches(kris, opts.openMras ?? []);
  const overdue = opts.today ? onMra.filter((x) => x.mra.dueDate !== null && x.mra.dueDate < opts.today!) : [];
  const alerts = kris.filter((k) => k.trendAlert && !k.breached);

  const basis: string[] = breached.map((k) => `${k.ruleId} ${pct(k.value)} vs ${pct(k.threshold)} threshold`);
  if (breached.length >= 2) basis.push(`${breached.length} KRIs breached`);
  for (const k of far) basis.push(`${k.ruleId} is more than 10 points below threshold`);
  for (const x of onMra)
    basis.push(
      overdue.includes(x)
        ? `breached ${x.kri.ruleId} has open MRA ${x.mra.key}, past its commitment date ${x.mra.dueDate}`
        : `breached ${x.kri.ruleId} has open MRA ${x.mra.key}${due(x.mra)}`,
    );
  for (const k of alerts)
    basis.push(
      `${k.ruleId} trend alert (${k.momChangePts === null ? 'drop' : momText(k.momChangePts)} month over month)`,
    );

  let tier: RiskTier = 'normal';
  if (overdue.length) tier = 'critical';
  else if (breached.length >= 2 || far.length || onMra.length) tier = 'high';
  else if (breached.length || alerts.length) tier = 'elevated';

  const next = onMra.find((x) => x.mra.dueDate !== null && !overdue.includes(x));
  const watch =
    tier === 'high' && next ? `Becomes critical if ${next.mra.key} isn't remediated by ${next.mra.dueDate}` : null;
  return { tier, basis: basis.length ? basis : ['no KRI breach, trend alert or open MRA on a breached rule'], watch };
}

/** high: any breach > 10 pts below threshold or >= 2 breached KRIs; elevated: any breach or trend alert; else normal. */
export function riskTier(kris: Kri[]): RiskTier {
  return riskAssessment(kris).tier;
}

/**
 * Deterministic escalation answer from the Reg E testing procedure (skill section 5). Escalate when any holds:
 * a repeat finding; a KRI breach that puts the partner in the high (or critical) tier; an open MRA on a breached rule;
 * a consumer-impacting breach (RE2 or RE5) — which also calls for a lookback.
 */
export function escalation(input: EscalationInput): Escalation {
  const { assessment: a, kris } = input;
  const breached = kris.filter((k) => k.breached);
  const met: { label: string; text: string }[] = [];
  const rf = input.repeatFinding;
  if (rf?.isRepeat)
    met.push({
      label: `repeat finding${rf.relatedKey ? ` of ${rf.relatedKey}` : ''}`,
      text: `Repeat finding: ${rf.reason}`,
    });
  if (breached.length && (a.tier === 'high' || a.tier === 'critical')) {
    // The reasons that raised the tier (the plain "RE2 x% vs y% threshold" lines are in riskBasis already).
    const why = a.basis.filter((b) => !/ vs .* threshold$/.test(b));
    met.push({ label: `${a.tier} risk tier`, text: `Risk tier ${a.tier}: ${(why.length ? why : a.basis).join('; ')}` });
  }
  const onMra = mrasOnBreaches(kris, input.openMras);
  for (const x of onMra)
    met.push({
      label: `open MRA ${x.mra.key} on ${x.kri.ruleId}`,
      text: `Open MRA ${x.mra.key} on breached rule ${x.kri.ruleId}${x.mra.dueDate ? ` (commitment due ${x.mra.dueDate})` : ''}`,
    });
  const impact = breached.filter((k) => CONSUMER_IMPACT_RULES.includes(k.ruleId));
  for (const k of impact)
    met.push({
      label: `consumer impact on ${k.ruleId}`,
      text: `Consumer-impacting failures: ${input.partnerName} ${k.ruleId} ${pct(k.value)} vs ${pct(k.threshold)} threshold (${k.ruleId} failures carry consumer amounts)`,
    });

  const escalate = met.length > 0;
  const scopeLookback = impact.length > 0 && !input.lookbackOnRecord;
  const breachIssues = input.breachIssues.filter((b) => breached.some((k) => k.ruleId === b.ruleId));
  const updateItems = [...new Set([...breachIssues.map((b) => b.key), ...onMra.map((x) => x.mra.key)])];
  const labels = met.map((m) => m.label).join('; ');
  const esc = input.escalatedAlready;

  let answer: string;
  if (!escalate) answer = 'No: no escalation condition is met. Keep monitoring.';
  else if (esc)
    answer = `Already escalated (${esc.value}, ${esc.createdAt.slice(0, 10)}); conditions still met: ${labels}.`;
  else
    answer = `Yes, escalate (${labels})${scopeLookback ? ' and scope a lookback' : ''}${input.lookbackOnRecord && impact.length ? `; lookback ${input.lookbackOnRecord} is on record` : ''}.`;

  const nextSteps: string[] = [];
  for (const b of breachIssues)
    nextSteps.push(`Update ${b.key} (the open KRI breach item for ${b.ruleId}) rather than opening a new issue`);
  for (const x of onMra)
    nextSteps.push(
      `Update ${x.mra.key} (open MRA on ${x.kri.ruleId}) with the new breach${x.mra.dueDate ? ` against the ${x.mra.dueDate} commitment` : ''}`,
    );
  if (scopeLookback) {
    const where = breachIssues.find((b) => impact.some((k) => k.ruleId === b.ruleId))?.key;
    nextSteps.push(
      `Scope a lookback: get the period approved (decision lookback-scope), then assign ${where ?? 'the issue'} to RegTrail Test Runner`,
    );
  }
  const value = a.tier === 'critical' ? 'cco' : 'committee';
  if (escalate && !esc)
    nextSteps.push(`Record decision escalate: ${value}, with a rationale citing the condition(s) met`);

  return {
    escalate,
    answer,
    conditionsMet: met.map((m) => m.text),
    scopeLookback,
    suggestedDecision: escalate && !esc ? { type: 'escalate', value } : null,
    updateItems,
    nextSteps,
  };
}
