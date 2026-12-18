// Pure view model for the RegTrail issue panel (Context Pack, latest run, decision form).
import type { ContextPack, Decision, RunRecord } from '@regtrail/contracts';
import { DECISION_TYPES, ESCALATE_VALUES, SEVERITY_VALUES } from '../shared/constants';
import { validateDecisionInput, type RunGetResponse } from '../actions/map';
import { cents, fmtDateTime, kriThresholdText, kriValueText, pct, shortHash, truncate } from '../shared/format';

export function contextPackView(cp: ContextPack) {
  return {
    title: `${cp.item.key} · ${cp.item.summary}`,
    kind: cp.item.kind,
    status: cp.item.status,
    rule: cp.rule
      ? {
          label: `${cp.rule.ruleId} · ${cp.rule.title}`,
          citation: cp.rule.citation,
          url: cp.rule.citationUrl,
          version: cp.rule.rulePackVersion,
        }
      : null,
    procedure: {
      title: cp.procedure.title,
      url: cp.procedure.url,
      note:
        cp.procedure.source === 'confluence'
          ? `Confluence${cp.procedure.lastUpdated ? ` · last updated ${cp.procedure.lastUpdated}` : ''}`
          : 'Regulation citation (no Confluence procedure page linked)',
    },
    owners: cp.owners.map((o) => ({ key: `${o.role}-${o.displayName}`, role: o.role, name: o.displayName })),
    partner: cp.partner
      ? {
          name: cp.partner.name,
          riskTier: cp.partner.riskTier,
          basis: cp.partner.riskBasis?.length ? cp.partner.riskBasis.join(' · ') : null,
          kris: cp.partner.kris.map((k) => ({
            key: `${k.ruleId}-${k.metric}`,
            ruleId: k.ruleId,
            value: kriValueText(k, cp.partner!.name),
            threshold: kriThresholdText(k),
            breached: k.breached,
          })),
        }
      : null,
    priorRuns: cp.priorRuns.map((r) => ({
      key: r.runId,
      runId: r.runId,
      status: r.status,
      createdAt: fmtDateTime(r.createdAt),
      resultHash: shortHash(r.resultHash),
      summary: truncate(r.summary, 160),
    })),
    openIssues: cp.openIssues,
    mras: cp.mras,
    current: currentDecisions(cp.decisions),
    decisions: cp.decisions.map((d) => ({
      key: d.id,
      who: d.actorAccountId,
      type: d.type,
      value: d.value,
      rationale: truncate(d.rationale, 160),
      createdAt: fmtDateTime(d.createdAt),
      expiresAt: d.expiresAt ?? '—',
      ledgerHash: shortHash(d.ledgerHash),
    })),
    alerts: cp.alerts,
    repeat: cp.repeatFinding.isRepeat
      ? `Repeat finding${cp.repeatFinding.relatedKey ? ` of ${cp.repeatFinding.relatedKey}` : ''}: ${cp.repeatFinding.reason}`
      : null,
    recommendation: cp.recommendation,
    escalation: cp.escalation
      ? { answer: cp.escalation.answer, conditions: cp.escalation.conditionsMet, escalate: cp.escalation.escalate }
      : null,
    freshness: cp.freshness.lastRunAt
      ? `Last monitor run ${fmtDateTime(cp.freshness.lastRunAt)}${cp.freshness.stale ? ' (stale)' : ''}`
      : 'No monitor run yet',
    generatedAt: fmtDateTime(cp.generatedAt),
  };
}

export function latestRunView(d: RunGetResponse | null) {
  if (!d?.run) return null;
  const run: RunRecord = d.run;
  const c = run.result;
  const lb = run.kind === 'lookback' ? (c?.lookback ?? null) : null;
  const byYear = new Map<number, { cases: number; amountCents: number }>();
  for (const y of lb?.byYear ?? []) {
    const t = byYear.get(y.year) ?? { cases: 0, amountCents: 0 };
    t.cases += y.cases;
    t.amountCents += y.amountCents;
    byYear.set(y.year, t);
  }
  return {
    runId: run.runId,
    kind: run.kind,
    status: run.status,
    createdAt: fmtDateTime(run.createdAt),
    /** First line of the summary only (P2 #16): the tables below carry the detail. */
    headline: (d.summaryText ?? '').split('\n')[0] ?? '',
    /** NEEDS-AGENTS #8: lookbacks lead with the remediation scope, not PASS/FAIL. */
    lookback: lb
      ? {
          headline: `Lookback (remediation scope): ${lb.affectedCases.toLocaleString('en-US')} affected cases · ${cents(lb.affectedAmountCents)} · ${lb.period.from} to ${lb.period.to}`,
          byYear: [...byYear.entries()]
            .sort((a, b) => a[0] - b[0])
            .map(([year, t]) => ({
              key: String(year),
              year: String(year),
              cases: String(t.cases),
              amount: cents(t.amountCents),
            })),
        }
      : null,
    resultHash: c?.resultHash ?? null,
    rulePackVersion: c?.rulePackVersion ?? null,
    rows: (c?.rules ?? []).map((r) => ({
      key: r.ruleId,
      ruleId: r.ruleId,
      citation: r.citation,
      url: r.citationUrl,
      passRate: pct(r.passRate),
      fail: r.fail,
      evaluated: r.evaluated,
    })),
    /** By due date, oldest first (P2 #17). */
    exceptions: (c?.rules ?? [])
      .flatMap((r) => r.exceptions ?? [])
      .sort((a, b) => (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999') || a.ref.localeCompare(b.ref))
      .slice(0, 10)
      .map((e) => ({
        key: `${e.ruleId}-${e.ref}`,
        ref: e.ref,
        ruleId: e.ruleId,
        due: e.dueDate ?? '—',
        amount: cents(e.amountCents),
        reason: e.reason,
      })),
    attestation: [...new Set((run.runners ?? []).map((x) => x.attestation))].join(', '),
    error: run.error?.message ?? null,
  };
}

const TYPE_LABEL: Record<string, string> = {
  severity: 'severity',
  escalate: 'escalation',
  'risk-accept': 'risk acceptance',
  'lookback-scope': 'lookback scope',
  closure: 'closure',
  retest: 'retest',
};

const cap = (s: string) => (s ? s[0]!.toUpperCase() + s.slice(1) : s);

/** NEEDS-AGENTS #19: the latest decision per type, shown above the buttons as the item's current state. */
export function currentDecisions(decisions: Decision[]) {
  const latest = new Map<string, Decision>();
  for (const d of decisions) {
    const cur = latest.get(d.type);
    if (!cur || d.createdAt >= cur.createdAt) latest.set(d.type, d);
  }
  return [...latest.values()]
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .map((d) => ({
      key: d.type,
      text: `${TYPE_LABEL[d.type] ?? d.type} ${cap(d.value)}${d.expiresAt ? ` until ${d.expiresAt}` : ''}`,
      who: d.actorAccountId,
      at: fmtDateTime(d.createdAt),
    }));
}

/**
 * Decision buttons (NEEDS-AGENTS #19): each button is an action label ("Approve lookback scope", "Set severity:
 * High"), never a bare state word that reads as if the item were already approved.
 */
export const DECISION_CHOICES: {
  type: (typeof DECISION_TYPES)[number];
  group: string;
  options: { value: string; label: string }[];
}[] = [
  {
    type: 'severity',
    group: 'Severity',
    options: SEVERITY_VALUES.map((v) => ({ value: v, label: `Set severity: ${cap(v)}` })),
  },
  {
    type: 'escalate',
    group: 'Escalation',
    options: ESCALATE_VALUES.map((v) => ({
      value: v,
      label: v === 'cco' ? 'Escalate to CCO' : `Escalate to ${cap(v)}`,
    })),
  },
  { type: 'risk-accept', group: 'Risk', options: [{ value: 'accepted', label: 'Accept risk' }] },
  {
    type: 'lookback-scope',
    group: 'Lookback',
    options: [{ value: 'approved', label: 'Approve lookback scope' }],
  },
];

/** The action label for a chosen decision, for the confirmation step. */
export function decisionActionLabel(type: string, value: string): string {
  return (
    DECISION_CHOICES.find((c) => c.type === type)?.options.find((o) => o.value === value)?.label ?? `${type} = ${value}`
  );
}

export interface DecisionForm {
  type: string;
  value: string;
  rationale: string;
  expiresAt?: string;
  linkedRunId?: string;
}

/** Returns an error message for the form, or null when it can be submitted. */
export function decisionFormError(f: DecisionForm, today?: string): string | null {
  const invalid = validateDecisionInput({ issueKey: 'panel', ...f, rationale: f.rationale.trim() || undefined });
  if (invalid) return invalid.message;
  if (f.type === 'risk-accept' && today && f.expiresAt && f.expiresAt <= today)
    return 'The risk-acceptance expiry must be in the future.';
  return null;
}
