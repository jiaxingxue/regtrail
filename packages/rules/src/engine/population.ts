/** Population filtering and point-in-time masking (runner-side; rows never leave the runner). */
import type { ComplaintRecord, DisputeCase, IsoDate, PartnerId, Period, PopulationSpec } from '@regtrail/contracts';

const DISPUTE_DATE_FIELDS = [
  'transactionDate',
  'statementSentDate',
  'noticeReceivedDate',
  'accountOpenedDate',
  'firstDepositDate',
  'writtenConfirmationReceivedDate',
  'provisionalCreditDate',
  'provisionalCreditNoticeDate',
  'investigationCompletedDate',
  'resultsNoticeDate',
  'correctionDate',
] as const;

/** Anchor date used for the period filter and monthly trends: notice received (transaction date if missing). */
export function disputeAnchor(c: DisputeCase): IsoDate {
  return c.noticeReceivedDate ?? c.transactionDate;
}

export function inPeriod(d: IsoDate, p: Period | null): boolean {
  return !p || (d >= p.from && d <= p.to);
}

function partnerFilter(partners: PartnerId[]): (id: PartnerId) => boolean {
  if (partners.length === 0) return () => true;
  const set = new Set(partners);
  return (id) => set.has(id);
}

/**
 * As-of view: events dated after `today` have not happened yet at the watermark, so they are treated as missing.
 * A case whose notice is after `today` is outside the population (see filterDisputes).
 */
export function disputeAsOf(c: DisputeCase, today: IsoDate): DisputeCase {
  let out: DisputeCase | null = null;
  for (const f of DISPUTE_DATE_FIELDS) {
    const v = c[f];
    if (v && v > today && f !== 'transactionDate') {
      out ??= { ...c };
      out[f] = null;
    }
  }
  if (!out) return c;
  // Something still lay ahead at the watermark, so the case was open then.
  out.status = 'open';
  if (out.investigationCompletedDate === null && c.investigationCompletedDate !== null) {
    if (out.determination !== null) out.determination = 'pending';
    if (out.disposition !== null) out.disposition = 'open';
  }
  return out;
}

export function complaintAsOf(c: ComplaintRecord, today: IsoDate): ComplaintRecord {
  const fr = c.firstResponseDate && c.firstResponseDate > today;
  const fin = c.finalResponseDate && c.finalResponseDate > today;
  if (!fr && !fin) return c;
  return {
    ...c,
    firstResponseDate: fr ? null : c.firstResponseDate,
    firstResponseType: fr ? null : c.firstResponseType,
    finalResponseDate: fin ? null : c.finalResponseDate,
    status: 'open',
  };
}

export function filterDisputes(
  rows: DisputeCase[],
  spec: PopulationSpec,
  period: Period | null,
  today: IsoDate,
): DisputeCase[] {
  const okPartner = partnerFilter(spec.partners);
  const out: DisputeCase[] = [];
  for (const r of rows) {
    if (!okPartner(r.partnerId)) continue;
    const anchor = disputeAnchor(r);
    if (anchor > today) continue;
    if (!inPeriod(anchor, period)) continue;
    const v = disputeAsOf(r, today);
    if (spec.status === 'open' && v.status !== 'open') continue;
    out.push(v);
  }
  return out.sort((a, b) => cmp(a.caseRef, b.caseRef));
}

export function filterComplaints(
  rows: ComplaintRecord[],
  spec: PopulationSpec,
  period: Period | null,
  today: IsoDate,
): ComplaintRecord[] {
  const okPartner = partnerFilter(spec.partners);
  const out: ComplaintRecord[] = [];
  for (const r of rows) {
    if (!okPartner(r.partnerId)) continue;
    if (r.receivedDate > today) continue;
    if (!inPeriod(r.receivedDate, period)) continue;
    const v = complaintAsOf(r, today);
    if (spec.status === 'open' && v.status !== 'open') continue;
    out.push(v);
  }
  return out.sort((a, b) => cmp(a.complaintRef, b.complaintRef));
}

export function cmp(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
