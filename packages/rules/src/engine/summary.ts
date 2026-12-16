import type { ExceptionRef, PartnerId, PartnerRuleSummary, RuleId, RuleSummary } from '@regtrail/contracts';
import { ruleMeta } from '../rules/meta.js';
import { cmp } from './population.js';
import { passRate, type CaseResult } from './types.js';

export const EXCEPTION_CAP = 50;

type Counts = Pick<RuleSummary, 'evaluated' | 'pass' | 'fail' | 'na' | 'needsData'>;

export function count(list: CaseResult[]): Counts {
  const c: Counts = { evaluated: 0, pass: 0, fail: 0, na: 0, needsData: 0 };
  for (const r of list) {
    c.evaluated++;
    switch (r.outcome.status) {
      case 'pass':
        c.pass++;
        break;
      case 'fail':
        c.fail++;
        break;
      case 'n/a':
        c.na++;
        break;
      case 'needs-data':
        c.needsData++;
        break;
    }
  }
  return c;
}

/**
 * Exceptions by due date (oldest first, undated last), then ref. Date order keeps the capped list meaningful for
 * lookbacks and repeat-finding stories (NEEDS-AGENTS #8, #17); ties stay deterministic.
 */
export function compareExceptions(a: ExceptionRef, b: ExceptionRef): number {
  const da = a.dueDate ?? '9999-12-31';
  const db = b.dueDate ?? '9999-12-31';
  return (
    cmp(da, db) || cmp(a.ref, b.ref) || cmp(a.ruleId, b.ruleId) || cmp(a.status, b.status) || cmp(a.reason, b.reason)
  );
}

export function toException(r: CaseResult): ExceptionRef {
  return {
    ref: r.ref,
    partnerId: r.partnerId,
    ruleId: r.ruleId,
    status: r.outcome.status as ExceptionRef['status'],
    dueDate: r.outcome.dueDate,
    actualDate: r.outcome.actualDate,
    businessDaysUsed: r.outcome.businessDaysUsed,
    reason: r.outcome.reason,
    amountCents: r.amountCents,
  };
}

export function ruleSummary(ruleId: RuleId, list: CaseResult[]): RuleSummary {
  const meta = ruleMeta(ruleId);
  const c = count(list);
  const exceptions = list
    .filter((r) => r.outcome.status === 'fail' || r.outcome.status === 'needs-data')
    .map(toException)
    .sort(compareExceptions);
  return {
    ruleId,
    title: meta.title,
    citation: meta.citation,
    citationUrl: meta.citationUrl,
    kind: meta.kind,
    ...c,
    passRate: passRate(c.pass, c.fail),
    exceptions: exceptions.slice(0, EXCEPTION_CAP),
    exceptionsTotal: exceptions.length,
  };
}

export function partnerSummary(
  partnerId: PartnerId,
  rowCount: number,
  ruleIds: RuleId[],
  byRule: Map<RuleId, CaseResult[]>,
): PartnerRuleSummary {
  return {
    partnerId,
    rowCount,
    rules: ruleIds.map((ruleId) => {
      const c = count((byRule.get(ruleId) ?? []).filter((r) => r.partnerId === partnerId));
      return { ruleId, ...c, passRate: passRate(c.pass, c.fail) };
    }),
  };
}
