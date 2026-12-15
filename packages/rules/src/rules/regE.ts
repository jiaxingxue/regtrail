/**
 * Reg E error-resolution evaluators (regE-1005.11@v1.1). Timing logic, for domain review:
 *   - New account: the disputed transfer occurred within 30 calendar days after the first deposit to the account,
 *     i.e. 0 <= transactionDate − firstDepositDate <= 30 (1005.11(c)(3)(i), (c)(3)(ii)(C)). When firstDepositDate is
 *     missing (Chris's review, Dec 15): the first deposit cannot precede account opening, so a transfer within 30 days
 *     after accountOpenedDate is certainly new, and a transfer before opening is certainly not; a transfer more than
 *     30 days after opening (or no dates at all) is undecidable -> RE2 needs-data ("first deposit date missing; cannot
 *     determine new-account status"). Standard timelines are never assumed.
 *   - N (determination window) = 10 business days, 20 for new accounts (1005.11(c)(1), (c)(3)(i)).
 *   - Outer limit = 45 calendar days; 90 for new accounts, POS debit card and foreign-initiated transfers
 *     (1005.11(c)(3)(ii)(A)–(C)).
 *   - Written-confirmation exception (1005.11(c)(2)(i)(A)): oral notice, written confirmation requested and not received
 *     within 10 business days of the oral notice → provisional credit is not required; the outer limit still applies.
 *   - Day of receipt is day 0; deadlines = addBusinessDays(anchor, n) / anchor + calendar days; on-or-before is timely.
 *     A non-business-day anchor follows CalendarConfig.nonBusinessDayReceipt (default 'next-is-day-1').
 * Not legal advice: validate rule packs with your compliance team.
 */
import type { CalendarConfig, DisputeCase, IsoDate } from '@regtrail/contracts';
import { addBusinessDays, businessDaysUsed } from '../calendar/business-days.js';
import { addCalendarDays, calendarDaysBetween } from '../dates.js';
import { bdWindowNote, NOT_YET_DUE, outcome, type EvalContext, type Outcome } from './outcome.js';

export const COVERAGE_DAYS = 60;
export const NEW_ACCOUNT_DAYS = 30;
export const NEW_ACCOUNT_UNDETERMINED = 'First deposit date missing; cannot determine new-account status';
/** Business days after an oral notice within which requested written confirmation must arrive (1005.11(c)(2)(i)(A)). */
export const WRITTEN_CONFIRMATION_BUSINESS_DAYS = 10;

export interface Variant {
  /** null when new-account status cannot be determined (RE2 reports needs-data; radar uses the earlier 10-BD deadline). */
  newAccount: boolean | null;
  /** 'first-deposit' (per 1005.11(c)(3)) or 'account-opened' (firstDepositDate null; decidable only as described above). */
  newAccountBasis: 'first-deposit' | 'account-opened' | null;
  /** Calendar days from the first deposit (or account opening, when the first deposit is missing) to the transfer. */
  daysAfterFirstDeposit: number | null;
  derived: 'standard' | 'extended' | null;
  determinationBusinessDays: 10 | 20;
  outerLimitDays: 45 | 90;
}

export function deriveVariant(c: DisputeCase): Variant {
  let newAccount: boolean | null = null;
  let basis: Variant['newAccountBasis'] = null;
  let days: number | null = null;
  if (c.firstDepositDate && c.transactionDate) {
    basis = 'first-deposit';
    days = calendarDaysBetween(c.firstDepositDate, c.transactionDate);
    newAccount = days >= 0 && days <= NEW_ACCOUNT_DAYS;
  } else if (c.accountOpenedDate && c.transactionDate) {
    // First deposit >= account opening, so: within 30 days after opening -> new (certain); before opening -> not new
    // (certain); more than 30 days after opening -> undecidable without the first deposit date.
    basis = 'account-opened';
    days = calendarDaysBetween(c.accountOpenedDate, c.transactionDate);
    newAccount = days < 0 ? false : days <= NEW_ACCOUNT_DAYS ? true : null;
  }
  const isNew = newAccount === true;
  const extendedOuter = isNew || c.transferType === 'pos-debit' || c.transferType === 'foreign-initiated';
  return {
    newAccount,
    newAccountBasis: basis,
    daysAfterFirstDeposit: days,
    derived: newAccount === null ? null : isNew ? 'extended' : 'standard',
    determinationBusinessDays: isNew ? 20 : 10,
    outerLimitDays: extendedOuter ? 90 : 45,
  };
}

/**
 * Written-confirmation exception (1005.11(c)(2)(i)(A)): true when the notice was oral, the institution requested
 * written confirmation, and it was not received within 10 business days of the oral notice. A missing receipt date
 * only counts once that window has passed (or the case is closed).
 */
export function writtenConfirmationException(c: DisputeCase, today: IsoDate, cal: CalendarConfig): boolean {
  if (c.noticeChannel !== 'oral' || c.writtenConfirmationRequested !== true || !c.noticeReceivedDate) return false;
  const due = writtenConfirmationDue(c.noticeReceivedDate, cal);
  const got = c.writtenConfirmationReceivedDate;
  if (got) return got > due;
  return c.status === 'closed' || today > due;
}

export function writtenConfirmationDue(notice: IsoDate, cal: CalendarConfig): IsoDate {
  return addBusinessDays(notice, WRITTEN_CONFIRMATION_BUSINESS_DAYS, cal);
}

export function coverageDeadline(c: DisputeCase): IsoDate | null {
  return c.statementSentDate ? addCalendarDays(c.statementSentDate, COVERAGE_DAYS) : null;
}

/** true / false when decidable, null when a date is missing. */
export function isCovered(c: DisputeCase): boolean | null {
  const end = coverageDeadline(c);
  if (!end || !c.noticeReceivedDate) return null;
  return c.noticeReceivedDate <= end;
}

/** RE2–RE6 do not apply to withdrawn disputes or to notices outside the coverage window. */
function gate(c: DisputeCase): Outcome | null {
  if (c.disposition === 'withdrawn') return outcome('n/a', 'Withdrawn by the consumer');
  if (isCovered(c) === false) return outcome('n/a', 'Notice outside the 60-day coverage window');
  return null;
}

export function evalRE1(c: DisputeCase): Outcome {
  if (c.disposition === 'withdrawn') return outcome('n/a', 'Withdrawn by the consumer');
  if (!c.noticeReceivedDate) return outcome('needs-data', 'Notice received date missing');
  if (!c.statementSentDate) return outcome('needs-data', 'Statement sent date missing');
  const end = coverageDeadline(c) as IsoDate;
  const covered = c.noticeReceivedDate <= end;
  const extra = { dueDate: end, actualDate: c.noticeReceivedDate };
  if (covered && c.disposition === 'denied-untimely') {
    return outcome(
      'fail',
      `Denied as untimely, but notice ${c.noticeReceivedDate} is within 60 days of statement ${c.statementSentDate} (window ends ${end}; counted from the statement, not the transaction date)`,
      extra,
    );
  }
  return outcome('pass', covered ? 'Covered notice' : 'Notice after the 60-day window', extra);
}

export function evalRE2(c: DisputeCase, ctx: EvalContext): Outcome {
  const g = gate(c);
  if (g) return g;
  const base = re2Timing(c, ctx);
  return applyClassificationCheck(c, base);
}

function re2Timing(c: DisputeCase, ctx: EvalContext): Outcome {
  const { today, cal } = ctx;
  const notice = c.noticeReceivedDate;
  if (!notice) return outcome('needs-data', 'Notice received date missing');
  const v = deriveVariant(c);
  if (v.newAccount === null) return outcome('needs-data', NEW_ACCOUNT_UNDETERMINED);
  const n = v.determinationBusinessDays;
  const due = addBusinessDays(notice, n, cal);
  const outer = addCalendarDays(notice, v.outerLimitDays);
  const note = bdWindowNote(n, notice, due, cal);
  const inv = c.investigationCompletedDate;
  const pc = c.provisionalCreditDate;

  if (inv && inv <= due) {
    return outcome('pass', 'Determination within the window', {
      dueDate: due,
      actualDate: inv,
      businessDaysUsed: businessDaysUsed(notice, inv, cal),
    });
  }
  if (pc && pc <= due) {
    const used = businessDaysUsed(notice, pc, cal);
    if (inv) {
      if (inv <= outer)
        return outcome('pass', 'Provisional credit in time; investigation within the outer limit', {
          dueDate: outer,
          actualDate: inv,
          businessDaysUsed: used,
        });
      return outcome('fail', `Investigation completed ${inv}, due ${outer} (${v.outerLimitDays} calendar days)`, {
        dueDate: outer,
        actualDate: inv,
        businessDaysUsed: used,
      });
    }
    if (c.status === 'closed')
      return outcome('needs-data', 'Closed case missing investigation completed date', { dueDate: outer });
    if (today <= outer)
      return outcome('pass', 'Provisional credit in time; investigation open within the outer limit', {
        dueDate: outer,
        actualDate: pc,
        businessDaysUsed: used,
      });
    return outcome('fail', `Investigation still open past ${outer} (${v.outerLimitDays} calendar days)`, {
      dueDate: outer,
      actualDate: null,
      businessDaysUsed: used,
    });
  }
  if (writtenConfirmationException(c, today, cal)) return re2WithoutProvisionalCredit(c, ctx, v);
  // Neither a timely determination nor a timely provisional credit.
  if (pc) {
    return outcome('fail', `Provisional credit ${pc}, due ${due} (${note})`, {
      dueDate: due,
      actualDate: pc,
      businessDaysUsed: businessDaysUsed(notice, pc, cal),
    });
  }
  if (inv) {
    return outcome('fail', `Determination ${inv}, due ${due} (${note}); no provisional credit`, {
      dueDate: due,
      actualDate: inv,
      businessDaysUsed: businessDaysUsed(notice, inv, cal),
    });
  }
  if (c.status === 'closed')
    return outcome('needs-data', 'Closed case missing investigation completed date', { dueDate: due });
  if (today <= due) return outcome('n/a', NOT_YET_DUE, { dueDate: due });
  return outcome('fail', `No determination or provisional credit by ${due} (${note})`, {
    dueDate: due,
    actualDate: null,
    businessDaysUsed: businessDaysUsed(notice, today, cal),
  });
}

/** RE2 under the written-confirmation exception: no provisional credit required; only the outer limit applies. */
function re2WithoutProvisionalCredit(c: DisputeCase, { today, cal }: EvalContext, v: Variant): Outcome {
  const notice = c.noticeReceivedDate as IsoDate;
  const outer = addCalendarDays(notice, v.outerLimitDays);
  const conf = c.writtenConfirmationReceivedDate;
  const why = `written confirmation of the oral notice requested and ${conf ? `received ${conf}` : 'not received'}, after ${writtenConfirmationDue(notice, cal)} (${WRITTEN_CONFIRMATION_BUSINESS_DAYS} business days), so provisional credit was not required (1005.11(c)(2)(i)(A))`;
  const inv = c.investigationCompletedDate;
  if (inv) {
    const extra = { dueDate: outer, actualDate: inv, businessDaysUsed: businessDaysUsed(notice, inv, cal) };
    if (inv <= outer) return outcome('pass', `Investigation within the outer limit; ${why}`, extra);
    return outcome(
      'fail',
      `Investigation completed ${inv}, due ${outer} (${v.outerLimitDays} calendar days); ${why}`,
      extra,
    );
  }
  if (c.status === 'closed')
    return outcome('needs-data', 'Closed case missing investigation completed date', { dueDate: outer });
  if (today <= outer)
    return outcome('pass', `Investigation open within the outer limit; ${why}`, { dueDate: outer, actualDate: null });
  return outcome('fail', `Investigation still open past ${outer} (${v.outerLimitDays} calendar days); ${why}`, {
    dueDate: outer,
    actualDate: null,
    businessDaysUsed: businessDaysUsed(notice, today, cal),
  });
}

/** F5: the partner's recorded timeline disagrees with the variant the data implies. */
function applyClassificationCheck(c: DisputeCase, o: Outcome): Outcome {
  if (o.status === 'fail') return o;
  const v = deriveVariant(c);
  if (!v.derived || !c.timelineApplied || v.derived === c.timelineApplied) return o;
  const anchor =
    v.newAccountBasis === 'account-opened'
      ? `account opening ${c.accountOpenedDate} (first deposit date missing; the first deposit cannot precede opening)`
      : `first deposit ${c.firstDepositDate}`;
  const days = v.daysAfterFirstDeposit as number;
  const when =
    days < 0
      ? `transfer ${c.transactionDate} occurred before the ${anchor}`
      : `transfer ${c.transactionDate} occurred ${days} days after the ${anchor}`;
  const why =
    v.derived === 'extended'
      ? `${when}, within ${NEW_ACCOUNT_DAYS} days, so new-account timelines apply (20 business days / 90 days; 1005.11(c)(3)(i), (c)(3)(ii)(C))`
      : `${when}, not within ${NEW_ACCOUNT_DAYS} days, so standard timelines apply (10 business days / ${v.outerLimitDays} days)`;
  return {
    ...o,
    status: 'needs-data',
    reason: `Classification: partner applied ${c.timelineApplied} timelines but ${why}`,
  };
}

export function evalRE3(c: DisputeCase, { today, cal }: EvalContext): Outcome {
  const g = gate(c);
  if (g) return g;
  const pc = c.provisionalCreditDate;
  if (!pc) {
    if (c.provisionalCreditNoticeDate)
      return outcome('needs-data', 'Credit notice recorded without a provisional credit date');
    return outcome('n/a', 'No provisional credit');
  }
  const due = addBusinessDays(pc, 2, cal);
  const note = bdWindowNote(2, pc, due, cal, `credit ${pc}`);
  const sent = c.provisionalCreditNoticeDate;
  if (!sent) {
    if (today <= due) return outcome('n/a', NOT_YET_DUE, { dueDate: due });
    return outcome('fail', `Provisional credit notice missing, due ${due} (${note})`, {
      dueDate: due,
      businessDaysUsed: businessDaysUsed(pc, today, cal),
    });
  }
  const used = businessDaysUsed(pc, sent, cal);
  if (sent <= due)
    return outcome('pass', 'Credit notice in time', { dueDate: due, actualDate: sent, businessDaysUsed: used });
  return outcome('fail', `Credit notice ${sent}, due ${due} (${note})`, {
    dueDate: due,
    actualDate: sent,
    businessDaysUsed: used,
  });
}

export function evalRE4(c: DisputeCase, { today, cal }: EvalContext): Outcome {
  const g = gate(c);
  if (g) return g;
  const inv = c.investigationCompletedDate;
  if (!inv) {
    return c.status === 'closed'
      ? outcome('needs-data', 'Closed case missing investigation completed date')
      : outcome('n/a', 'Investigation not complete');
  }
  const due = addBusinessDays(inv, 3, cal);
  const note = bdWindowNote(3, inv, due, cal, `investigation ${inv}`);
  const sent = c.resultsNoticeDate;
  if (!sent) {
    if (today <= due) return outcome('n/a', NOT_YET_DUE, { dueDate: due });
    return outcome('fail', `Results notice missing, due ${due} (${note})`, {
      dueDate: due,
      businessDaysUsed: businessDaysUsed(inv, today, cal),
    });
  }
  const used = businessDaysUsed(inv, sent, cal);
  if (sent <= due)
    return outcome('pass', 'Results notice in time', { dueDate: due, actualDate: sent, businessDaysUsed: used });
  return outcome('fail', `Results notice ${sent}, due ${due} (${note})`, {
    dueDate: due,
    actualDate: sent,
    businessDaysUsed: used,
  });
}

export function evalRE5(c: DisputeCase, { today, cal }: EvalContext): Outcome {
  const g = gate(c);
  if (g) return g;
  if (c.determination !== 'error') return outcome('n/a', 'No error determined');
  const inv = c.investigationCompletedDate;
  if (!inv) return outcome('needs-data', 'Error determined but investigation completed date missing');
  const due = addBusinessDays(inv, 1, cal);
  const note = bdWindowNote(1, inv, due, cal, `determination ${inv}`);
  const fixed = c.correctionDate;
  if (!fixed) {
    if (today <= due) return outcome('n/a', NOT_YET_DUE, { dueDate: due });
    return outcome('fail', `Correction missing, due ${due} (${note})`, {
      dueDate: due,
      businessDaysUsed: businessDaysUsed(inv, today, cal),
    });
  }
  const used = businessDaysUsed(inv, fixed, cal);
  if (fixed <= due)
    return outcome('pass', 'Corrected in time', { dueDate: due, actualDate: fixed, businessDaysUsed: used });
  return outcome('fail', `Correction ${fixed}, due ${due} (${note})`, {
    dueDate: due,
    actualDate: fixed,
    businessDaysUsed: used,
  });
}

/** RE6 eligibility (population the seeded sample is drawn from). */
export function isRE6Eligible(c: DisputeCase): boolean {
  return c.determination === 'no-error' && gate(c) === null;
}

/** RE6 judgment attributes, evaluated only for sampled cases. */
export function evalRE6(c: DisputeCase): Outcome {
  const g = gate(c);
  if (g) return g;
  if (c.determination !== 'no-error') return outcome('n/a', 'Not a no-error determination');
  const missing: string[] = [];
  if (c.writtenExplanationSent === false) missing.push('written explanation not sent');
  if (c.documentRightsNoticeSent === false) missing.push('document-rights notice not sent');
  if (missing.length > 0) {
    const s = missing.join('; ');
    return outcome('fail', s.charAt(0).toUpperCase() + s.slice(1), { actualDate: c.resultsNoticeDate });
  }
  if (c.writtenExplanationSent === null || c.documentRightsNoticeSent === null) {
    return outcome('needs-data', 'No-error letter attributes not recorded');
  }
  return outcome('pass', 'Explanation and document-rights notice sent', { actualDate: c.resultsNoticeDate });
}
