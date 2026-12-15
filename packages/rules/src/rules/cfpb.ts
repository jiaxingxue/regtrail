/**
 * CFPB complaint evaluators (cfpb-complaints@v1.1). Calendar days; on-or-before is timely.
 * Clock start: `receivedDate` = the date the CFPB sent the complaint to the company through the Company Portal (day 0).
 * Source: https://www.consumerfinance.gov/compliance/consumer-complaint-program/company-process/
 * Not legal advice: validate rule packs with your compliance team.
 */
import type { ComplaintRecord } from '@regtrail/contracts';
import { addCalendarDays, calendarDaysBetween } from '../dates.js';
import { NOT_YET_DUE, outcome, type EvalContext, type Outcome } from './outcome.js';

export const CP1_DAYS = 15;
export const CP2_DAYS = 60;

export function evalCP1(c: ComplaintRecord, { today }: EvalContext): Outcome {
  const due = addCalendarDays(c.receivedDate, CP1_DAYS);
  const first = c.firstResponseDate;
  if (!first) {
    if (c.firstResponseType)
      return outcome('needs-data', 'First response type recorded without a date', { dueDate: due });
    if (today <= due) return outcome('n/a', NOT_YET_DUE, { dueDate: due });
    return outcome('fail', `No response by ${due} (${CP1_DAYS} calendar days)`, { dueDate: due });
  }
  const day = calendarDaysBetween(c.receivedDate, first);
  if (first <= due) return outcome('pass', `Responded on day ${day}`, { dueDate: due, actualDate: first });
  return outcome('fail', `First response ${first}, due ${due} (day ${day} of ${CP1_DAYS})`, {
    dueDate: due,
    actualDate: first,
  });
}

export function evalCP2(c: ComplaintRecord, { today }: EvalContext): Outcome {
  if (c.firstResponseType !== 'in-progress') {
    if (c.firstResponseDate && c.firstResponseType === null)
      return outcome('needs-data', 'First response type missing');
    return outcome('n/a', c.firstResponseType === 'closed' ? 'Closed at first response' : 'No in-progress response');
  }
  const due = addCalendarDays(c.receivedDate, CP2_DAYS);
  const fin = c.finalResponseDate;
  if (!fin) {
    if (today <= due) return outcome('n/a', NOT_YET_DUE, { dueDate: due });
    return outcome('fail', `No final response by ${due} (${CP2_DAYS} calendar days)`, { dueDate: due });
  }
  const day = calendarDaysBetween(c.receivedDate, fin);
  if (fin <= due) return outcome('pass', `Final response on day ${day}`, { dueDate: due, actualDate: fin });
  return outcome('fail', `Final response ${fin}, due ${due} (day ${day} of ${CP2_DAYS})`, {
    dueDate: due,
    actualDate: fin,
  });
}
