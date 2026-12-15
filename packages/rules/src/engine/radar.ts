/**
 * Deadline Radar: open cases whose required action is still missing and is due within `withinBusinessDays`
 * business days of today (businessDaysRemaining >= 0; overdue items are already failures, not radar items).
 */
import type { CalendarConfig, ComplaintRecord, DisputeCase, IsoDate, RadarItem, RuleId } from '@regtrail/contracts';
import { addBusinessDays, businessDaysBetween } from '../calendar/business-days.js';
import { addCalendarDays } from '../dates.js';
import { CP1_DAYS, CP2_DAYS } from '../rules/cfpb.js';
import { deriveVariant, isCovered, writtenConfirmationException } from '../rules/regE.js';
import { cmp } from './population.js';

export const DEFAULT_RADAR_WITHIN = 2;

export function compareRadar(a: RadarItem, b: RadarItem): number {
  return (
    cmp(a.dueDate, b.dueDate) || cmp(a.ref, b.ref) || cmp(a.ruleId, b.ruleId) || cmp(a.missingAction, b.missingAction)
  );
}

interface Pending {
  ruleId: RuleId;
  missingAction: string;
  dueDate: IsoDate;
}

export function disputePending(c: DisputeCase, cal: CalendarConfig, today: IsoDate): Pending[] {
  if (c.status !== 'open' || c.disposition === 'withdrawn' || isCovered(c) === false || !c.noticeReceivedDate)
    return [];
  const out: Pending[] = [];
  const v = deriveVariant(c);
  const due = addBusinessDays(c.noticeReceivedDate, v.determinationBusinessDays, cal);
  const inv = c.investigationCompletedDate;
  const pc = c.provisionalCreditDate;
  if (!inv) {
    // Written-confirmation exception (1005.11(c)(2)(i)(A)): no provisional credit due; only the outer limit remains.
    const noPcRequired = (!pc || pc > due) && writtenConfirmationException(c, today, cal);
    if (noPcRequired || (pc && pc <= due)) {
      out.push({
        ruleId: 'RE2',
        missingAction: 'determination',
        dueDate: addCalendarDays(c.noticeReceivedDate, v.outerLimitDays),
      });
    } else if (!pc) out.push({ ruleId: 'RE2', missingAction: 'determination/provisional-credit', dueDate: due });
  }
  if (pc && !c.provisionalCreditNoticeDate) {
    out.push({ ruleId: 'RE3', missingAction: 'credit-notice', dueDate: addBusinessDays(pc, 2, cal) });
  }
  if (inv && !c.resultsNoticeDate) {
    out.push({ ruleId: 'RE4', missingAction: 'results-notice', dueDate: addBusinessDays(inv, 3, cal) });
  }
  if (inv && c.determination === 'error' && !c.correctionDate) {
    out.push({ ruleId: 'RE5', missingAction: 'correction', dueDate: addBusinessDays(inv, 1, cal) });
  }
  return out;
}

export function complaintPending(c: ComplaintRecord): Pending[] {
  if (c.status !== 'open') return [];
  const out: Pending[] = [];
  if (!c.firstResponseDate) {
    out.push({ ruleId: 'CP1', missingAction: 'cfpb-response', dueDate: addCalendarDays(c.receivedDate, CP1_DAYS) });
  } else if (c.firstResponseType === 'in-progress' && !c.finalResponseDate) {
    out.push({
      ruleId: 'CP2',
      missingAction: 'cfpb-final-response',
      dueDate: addCalendarDays(c.receivedDate, CP2_DAYS),
    });
  }
  return out;
}

export function buildRadar(args: {
  disputes: DisputeCase[];
  complaints: ComplaintRecord[];
  ruleIds: RuleId[];
  today: IsoDate;
  within: number;
  cal: CalendarConfig;
}): RadarItem[] {
  const rules = new Set(args.ruleIds);
  const items: RadarItem[] = [];
  const consider = (ref: string, partnerId: string, amountCents: number | null, p: Pending) => {
    if (!rules.has(p.ruleId) || p.dueDate < args.today) return;
    const remaining = businessDaysBetween(args.today, p.dueDate, args.cal);
    if (remaining > args.within) return;
    items.push({
      ref,
      partnerId,
      ruleId: p.ruleId,
      missingAction: p.missingAction,
      dueDate: p.dueDate,
      businessDaysRemaining: remaining,
      amountCents,
    });
  };
  for (const c of args.disputes)
    for (const p of disputePending(c, args.cal, args.today)) consider(c.caseRef, c.partnerId, c.amountCents, p);
  for (const c of args.complaints) for (const p of complaintPending(c)) consider(c.complaintRef, c.partnerId, null, p);
  return items.sort(compareRadar);
}
