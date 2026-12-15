import type { IsoDate, PartnerId, RuleId } from '@regtrail/contracts';
import type { Outcome } from '../rules/outcome.js';

/** One rule outcome for one row (runner-internal). */
export interface CaseResult {
  ref: string;
  partnerId: PartnerId;
  ruleId: RuleId;
  /** Notice received date (disputes) or received date (complaints): drives months/years. */
  anchor: IsoDate;
  amountCents: number | null;
  outcome: Outcome;
}

export const round = (x: number, places: number): number => {
  const f = 10 ** places;
  return Math.round(x * f) / f;
};

export const passRate = (pass: number, fail: number): number | null =>
  pass + fail === 0 ? null : round(pass / (pass + fail), 4);
