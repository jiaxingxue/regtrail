/**
 * Reg E error-resolution evaluators (regE-1005.11@v1). Timing logic, for domain review:
 *   - New account: accountOpenedDate within 30 calendar days before noticeReceivedDate (1005.11(c)(4)).
 *   - N (determination window) = 10 business days, 20 for new accounts (1005.11(c)(1), (c)(3)(i)).
 *   - Outer limit = 45 calendar days, 90 for new accounts, POS debit card and foreign-initiated transfers (1005.11(c)(3)(ii)).
 *   - Day of receipt is day 0; deadlines = addBusinessDays(anchor, n) / anchor + calendar days; on-or-before is timely.
 * Not legal advice: validate rule packs with your compliance team.
 */
import type { DisputeCase, IsoDate } from '@regtrail/contracts';
import { addBusinessDays, businessDaysBetween } from '../calendar/business-days.js';
import { addCalendarDays, calendarDaysBetween } from '../dates.js';
import { bdWindowNote, NOT_YET_DUE, outcome, type EvalContext, type Outcome } from './outcome.js';

export const COVERAGE_DAYS = 60;
export const NEW_ACCOUNT_DAYS = 30;

export interface Variant {
  /** null when accountOpenedDate or noticeReceivedDate is missing (treated as not new for timing). */
  newAccount: boolean | null;
  derived: 'standard' | 'extended' | null;
  determinationBusinessDays: 10 | 20;
  outerLimitDays: 45 | 90;
}

export function deriveVariant(c: DisputeCase): Variant {
  let newAccount: boolean | null = null;
  if (c.accountOpenedDate && c.noticeReceivedDate) {
    const age = calendarDaysBetween(c.accountOpenedDate, c.noticeReceivedDate);
    newAccount = age >= 0 && age <= NEW_ACCOUNT_DAYS;
  }
  const isNew = newAccount === true;
  const extendedOuter = isNew || c.transferType === 'pos-debit' || c.transferType === 'foreign-initiated';
  return {
    newAccount,
    derived: newAccount === null ? null : isNew ? 'extended' : 'standard',
    determinationBusinessDays: isNew ? 20 : 10,
    outerLimitDays: extendedOuter ? 90 : 45,
  };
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

function re2Timing(c: DisputeCase, { today, cal }: EvalContext): Outcome {
  const notice = c.noticeReceivedDate;
  if (!notice) return outcome('needs-data', 'Notice received date missing');
  const v = deriveVariant(c);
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
      businessDaysUsed: businessDaysBetween(notice, inv, cal),
    });
  }
  if (pc && pc <= due) {
    const used = businessDaysBetween(notice, pc, cal);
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
  // Neither a timely determination nor a timely provisional credit.
  if (pc) {
    return outcome('fail', `Provisional credit ${pc}, due ${due} (${note})`, {
      dueDate: due,
      actualDate: pc,
      businessDaysUsed: businessDaysBetween(notice, pc, cal),
    });
  }
  if (inv) {
    return outcome('fail', `Determination ${inv}, due ${due} (${note}); no provisional credit`, {
      dueDate: due,
      actualDate: inv,
      businessDaysUsed: businessDaysBetween(notice, inv, cal),
    });
  }
  if (c.status === 'closed')
    return outcome('needs-data', 'Closed case missing investigation completed date', { dueDate: due });
  if (today <= due) return outcome('n/a', NOT_YET_DUE, { dueDate: due });
  return outcome('fail', `No determination or provisional credit by ${due} (${note})`, {
    dueDate: due,
    actualDate: null,
    businessDaysUsed: businessDaysBetween(notice, today, cal),
  });
}

/** F5: the partner's recorded timeline disagrees with the variant the data implies. */
function applyClassificationCheck(c: DisputeCase, o: Outcome): Outcome {
  if (o.status === 'fail') return o;
  const v = deriveVariant(c);
  if (!v.derived || !c.timelineApplied || v.derived === c.timelineApplied) return o;
  const why =
    v.derived === 'extended'
      ? `account opened ${c.accountOpenedDate} is a new account (notice within ${NEW_ACCOUNT_DAYS} days), so extended timelines apply (20 business days / 90 days)`
      : `account opened ${c.accountOpenedDate} is not a new account, so standard timelines apply (10 business days / ${v.outerLimitDays} days)`;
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
      businessDaysUsed: businessDaysBetween(pc, today, cal),
    });
  }
  const used = businessDaysBetween(pc, sent, cal);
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
      businessDaysUsed: businessDaysBetween(inv, today, cal),
    });
  }
  const used = businessDaysBetween(inv, sent, cal);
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
      businessDaysUsed: businessDaysBetween(inv, today, cal),
    });
  }
  const used = businessDaysBetween(inv, fixed, cal);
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
