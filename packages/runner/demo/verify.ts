// Private, independent re-checks of the planted failure conditions from raw fields (used by the demo tests).
// Deliberately simple date arithmetic; WP1's rules engine re-verifies in integration.
import type { ComplaintRecord, DisputeCase } from '@regtrail/contracts';
import { addBusinessDays, businessDaysBetween, dayNum, type DayNum } from './calendar.js';

export type Check = 'pass' | 'fail' | 'n/a' | 'pending';

const D = (s: string | null): DayNum | null => (s === null ? null : dayNum(s));

/** New account: transfer within 30 calendar days after the first deposit (12 CFR 1005.11(c)(3)(i), (c)(3)(ii)(C)). */
export function isNewAccount(c: DisputeCase): boolean {
  const t = D(c.transactionDate);
  const f = D(c.firstDepositDate);
  return t !== null && f !== null && t - f >= 0 && t - f <= 30;
}

export function notCovered(c: DisputeCase): boolean {
  const n = D(c.noticeReceivedDate)!;
  const s = D(c.statementSentDate);
  return s !== null && n - s > 60;
}

/**
 * RE2: determination within 10 BD (20 new account), or provisional credit within that and completion within 45/90 days.
 * A case with timely provisional credit whose outer limit has not passed yet counts as 'pass' (timeliness so far).
 */
export function re2(c: DisputeCase, asOfDay: DayNum): Check {
  if (c.disposition === 'denied-untimely' && notCovered(c)) return 'n/a';
  const n = D(c.noticeReceivedDate)!;
  const isNew = isNewAccount(c);
  const due = addBusinessDays(n, isNew ? 20 : 10);
  const done = D(c.investigationCompletedDate);
  const pc = D(c.provisionalCreditDate);
  if (done !== null && done <= due) return 'pass';
  if (pc !== null && pc <= due) {
    const limit = n + (isNew || c.transferType === 'pos-debit' || c.transferType === 'foreign-initiated' ? 90 : 45);
    if (done !== null) return done <= limit ? 'pass' : 'fail';
    // provisional credit was timely; the outer completion limit has not passed yet
    return asOfDay > limit ? 'fail' : 'pass';
  }
  if (pc !== null) return 'fail';
  return asOfDay > due ? 'fail' : 'pending';
}

/** RE3: credit notice within 2 BD after provisional credit. */
export function re3(c: DisputeCase, asOfDay: DayNum): Check {
  const pc = D(c.provisionalCreditDate);
  if (pc === null) return 'n/a';
  const due = addBusinessDays(pc, 2);
  const sent = D(c.provisionalCreditNoticeDate);
  if (sent === null) return asOfDay > due ? 'fail' : 'pending';
  return sent <= due ? 'pass' : 'fail';
}

/** RE4: results within 3 BD after completing the investigation. */
export function re4(c: DisputeCase, asOfDay: DayNum): Check {
  const done = D(c.investigationCompletedDate);
  if (done === null) return 'n/a';
  const due = addBusinessDays(done, 3);
  const sent = D(c.resultsNoticeDate);
  if (sent === null) return asOfDay > due ? 'fail' : 'pending';
  return sent <= due ? 'pass' : 'fail';
}

/** RE5: correction within 1 BD after determining an error occurred. */
export function re5(c: DisputeCase, asOfDay: DayNum): Check {
  const done = D(c.investigationCompletedDate);
  if (done === null || c.determination !== 'error') return 'n/a';
  const due = addBusinessDays(done, 1);
  const fixed = D(c.correctionDate);
  if (fixed === null) return asOfDay > due ? 'fail' : 'pending';
  return fixed <= due ? 'pass' : 'fail';
}

/** F6 condition: denied as untimely although within 60 days of the statement (but > 60 days after the transaction). */
export function re1Misapplied(c: DisputeCase): boolean {
  const n = D(c.noticeReceivedDate)!;
  return c.disposition === 'denied-untimely' && n - D(c.statementSentDate)! <= 60 && n - D(c.transactionDate)! > 60;
}

export function cp1Days(c: ComplaintRecord): number | null {
  return c.firstResponseDate === null ? null : dayNum(c.firstResponseDate) - dayNum(c.receivedDate);
}

export function cp2Days(c: ComplaintRecord): number | null {
  return c.finalResponseDate === null ? null : dayNum(c.finalResponseDate) - dayNum(c.receivedDate);
}

export { addBusinessDays, businessDaysBetween, dayNum };
