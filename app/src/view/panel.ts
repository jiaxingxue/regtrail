// Pure view model for the RegTrail issue panel (Context Pack, latest run, decision form).
import type { ContextPack, RunRecord } from '@regtrail/contracts';
import { DECISION_TYPES, ESCALATE_VALUES, SEVERITY_VALUES } from '../shared/constants';
import { validateDecisionInput, type RunGetResponse } from '../actions/map';
import { fmtDateTime, pct, shortHash, truncate } from '../shared/format';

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
          kris: cp.partner.kris.map((k) => ({
            key: `${k.ruleId}-${k.metric}`,
            ruleId: k.ruleId,
            value: pct(k.value),
            threshold: pct(k.threshold),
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
    decisions: cp.decisions.map((d) => ({
      key: d.id,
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
    freshness: cp.freshness.lastRunAt
      ? `Last run ${fmtDateTime(cp.freshness.lastRunAt)}${cp.freshness.stale ? ' (stale)' : ''}`
      : 'No runs yet for this item',
    generatedAt: fmtDateTime(cp.generatedAt),
  };
}

export function latestRunView(d: RunGetResponse | null) {
  if (!d?.run) return null;
  const run: RunRecord = d.run;
  const c = run.result;
  return {
    runId: run.runId,
    status: run.status,
    createdAt: fmtDateTime(run.createdAt),
    summaryText: d.summaryText,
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
    exceptions: (c?.rules ?? [])
      .flatMap((r) => r.exceptions ?? [])
      .slice(0, 10)
      .map((e) => ({ key: `${e.ruleId}-${e.ref}`, ref: e.ref, ruleId: e.ruleId, reason: e.reason })),
    attestation: [...new Set((run.runners ?? []).map((x) => x.attestation))].join(', '),
    error: run.error?.message ?? null,
  };
}

/** Decision kinds offered by panel buttons, with their allowed values (free text when empty). */
export const DECISION_CHOICES: { type: (typeof DECISION_TYPES)[number]; label: string; values: string[] }[] = [
  { type: 'severity', label: 'Set severity', values: [...SEVERITY_VALUES] },
  { type: 'escalate', label: 'Escalate', values: [...ESCALATE_VALUES] },
  { type: 'risk-accept', label: 'Accept risk', values: ['accepted'] },
  { type: 'lookback-scope', label: 'Approve lookback scope', values: ['approved'] },
];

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
