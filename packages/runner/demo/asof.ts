// Point-in-time views: lifecycle events dated after `asOf` are hidden, so any instant can be evaluated.
import type { ComplaintRecord, DisputeCase } from '@regtrail/contracts';
import { dayNum } from './calendar.js';
import type { LocalInstant } from './clock.js';
import type { ScheduledCase } from './lifecycle.js';

export interface ScheduledComplaint {
  c: Readonly<ComplaintRecord>;
  /** Local minute of day at which events become visible on their date. */
  minute: number;
}

function visible(date: string | null, minute: number, at: LocalInstant): boolean {
  if (date === null) return false;
  const d = dayNum(date);
  return d < at.day || (d === at.day && minute <= at.minute);
}

/** The case as it stood at `at`, or null if its notice had not arrived yet. */
export function disputeAsOf(s: ScheduledCase, at: LocalInstant): DisputeCase | null {
  const c = s.c;
  if (!visible(c.noticeReceivedDate, s.noticeMinute, at)) return null;
  const m = s.eventMinute;
  const pcVisible = visible(c.provisionalCreditDate, m, at);
  const pcNoticeVisible = visible(c.provisionalCreditNoticeDate, m, at);
  const completedVisible = visible(c.investigationCompletedDate, m, at);
  const resultsVisible = completedVisible && visible(c.resultsNoticeDate, m, at);
  const correctionVisible = completedVisible && visible(c.correctionDate, m, at);
  const confVisible = visible(c.writtenConfirmationReceivedDate, m, at);
  const allDone =
    completedVisible &&
    (c.provisionalCreditDate === null || pcVisible) &&
    (c.provisionalCreditNoticeDate === null || pcNoticeVisible) &&
    (c.resultsNoticeDate === null || resultsVisible) &&
    (c.correctionDate === null || correctionVisible) &&
    (c.writtenConfirmationReceivedDate === null || confVisible);
  const rootVisible =
    s.rootCauseDay !== null && (s.rootCauseDay < at.day || (s.rootCauseDay === at.day && m <= at.minute));
  if (allDone && rootVisible === (c.rootCauseCode !== null)) return c;
  return {
    ...c,
    writtenConfirmationReceivedDate: confVisible ? c.writtenConfirmationReceivedDate : null,
    provisionalCreditDate: pcVisible ? c.provisionalCreditDate : null,
    provisionalCreditAmountCents: pcVisible ? c.provisionalCreditAmountCents : null,
    provisionalCreditNoticeDate: pcNoticeVisible ? c.provisionalCreditNoticeDate : null,
    investigationCompletedDate: completedVisible ? c.investigationCompletedDate : null,
    determination: completedVisible ? c.determination : 'pending',
    disposition: completedVisible ? c.disposition : 'open',
    resultsNoticeDate: resultsVisible ? c.resultsNoticeDate : null,
    correctionDate: correctionVisible ? c.correctionDate : null,
    writtenExplanationSent: resultsVisible ? c.writtenExplanationSent : null,
    documentRightsNoticeSent: resultsVisible ? c.documentRightsNoticeSent : null,
    status: allDone ? 'closed' : 'open',
    rootCauseCode: rootVisible ? c.rootCauseCode : null,
  };
}

export function complaintAsOf(s: ScheduledComplaint, at: LocalInstant): ComplaintRecord | null {
  const c = s.c;
  if (!visible(c.receivedDate, s.minute, at)) return null;
  const first = visible(c.firstResponseDate, s.minute, at);
  const final = visible(c.finalResponseDate, s.minute, at);
  if (first && (c.finalResponseDate === null || final) && c.status === 'closed') return c;
  return {
    ...c,
    firstResponseDate: first ? c.firstResponseDate : null,
    firstResponseType: first ? c.firstResponseType : null,
    finalResponseDate: final ? c.finalResponseDate : null,
    status: final ? 'closed' : 'open',
  };
}
