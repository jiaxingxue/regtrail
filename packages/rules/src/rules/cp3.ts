/** CP3 (P1): complaint ↔ dispute cross-source check. Only evaluated when explicitly requested. */
import type { ComplaintRecord, DisputeCase } from '@regtrail/contracts';
import { outcome, type EvalContext, type Outcome } from './outcome.js';
import { evalRE2, evalRE4 } from './regE.js';

export function evalCP3(c: ComplaintRecord, cases: ReadonlyMap<string, DisputeCase>, ctx: EvalContext): Outcome {
  if (!c.linkedCaseRef) return outcome('n/a', 'Complaint does not reference a dispute');
  const d = cases.get(c.linkedCaseRef);
  if (!d) return outcome('fail', `Linked dispute ${c.linkedCaseRef} not found in the dispute population`);
  const re2 = evalRE2(d, ctx);
  if (re2.status === 'fail')
    return outcome('fail', `Linked dispute ${d.caseRef} fails RE2: ${re2.reason}`, {
      dueDate: re2.dueDate,
      actualDate: re2.actualDate,
    });
  if (re2.status === 'needs-data') return outcome('needs-data', `Linked dispute ${d.caseRef}: ${re2.reason}`);
  const re4 = evalRE4(d, ctx);
  if (re4.status === 'fail')
    return outcome('fail', `Linked dispute ${d.caseRef} fails RE4: ${re4.reason}`, {
      dueDate: re4.dueDate,
      actualDate: re4.actualDate,
    });
  if (d.status === 'closed' && !d.resultsNoticeDate)
    return outcome('fail', `Linked dispute ${d.caseRef} closed without a results notice`);
  return outcome('pass', `Linked dispute ${d.caseRef} handled in time`);
}
