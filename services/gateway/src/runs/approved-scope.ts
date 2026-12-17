/**
 * Approved lookback scope for a work item (NEEDS-AGENTS #26): the latest `lookback-scope` decision with value
 * "approved…" whose linked run is a lookback. Its period is the scope that was approved; later lookbacks on the
 * item use it, so a re-run cannot drift (e.g. extend the end date by a day) without a new decision.
 */
import type { Decision, Period } from '@regtrail/contracts';
import type { Repos } from '../db/repos.js';

export interface ApprovedScope {
  decision: Decision;
  period: Period;
  linkedRunId: string;
}

export function approvedLookbackScope(
  repos: Pick<Repos, 'decisions' | 'runs'>,
  tenantId: string,
  issueKey: string,
): ApprovedScope | null {
  const decisions = repos.decisions.listByIssue(tenantId, issueKey);
  for (const d of [...decisions].reverse()) {
    if (d.type !== 'lookback-scope') continue;
    if (!/^approved\b/i.test(d.value)) return null; // the latest scope decision is not an approval
    if (!d.linkedRunId) return null;
    const run = repos.runs.get(d.linkedRunId);
    const period = run?.kind === 'lookback' ? (run.result?.lookback?.period ?? run.scope.period) : null;
    return period ? { decision: d, period, linkedRunId: d.linkedRunId } : null;
  }
  return null;
}
