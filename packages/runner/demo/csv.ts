// CSV export for the laptop-runner demo (columns = canonical DisputeCase / ComplaintRecord field names).
import type { ComplaintRecord, DisputeCase } from '@regtrail/contracts';

export const DISPUTE_COLUMNS = [
  'caseRef',
  'partnerId',
  'transferType',
  'amountCents',
  'transactionDate',
  'statementSentDate',
  'noticeReceivedDate',
  'noticeChannel',
  'accountOpenedDate',
  'firstDepositDate',
  'writtenConfirmationRequested',
  'writtenConfirmationReceivedDate',
  'timelineApplied',
  'provisionalCreditDate',
  'provisionalCreditAmountCents',
  'provisionalCreditNoticeDate',
  'investigationCompletedDate',
  'determination',
  'disposition',
  'resultsNoticeDate',
  'correctionDate',
  'writtenExplanationSent',
  'documentRightsNoticeSent',
  'status',
  'rootCauseCode',
] as const satisfies readonly (keyof DisputeCase)[];

export const COMPLAINT_COLUMNS = [
  'complaintRef',
  'partnerId',
  'receivedDate',
  'firstResponseDate',
  'firstResponseType',
  'finalResponseDate',
  'linkedCaseRef',
  'issueCategory',
  'status',
] as const satisfies readonly (keyof ComplaintRecord)[];

const identity = (cols: readonly string[]) => Object.fromEntries(cols.map((c) => [c, c]));

/** 1:1 mapping (canonical field → source column), same shape as WP2's files-connector mapping file. */
export const DEMO_MAPPING = {
  disputes: identity(DISPUTE_COLUMNS),
  complaints: identity(COMPLAINT_COLUMNS),
} as const;

function cell(v: unknown): string {
  if (v === null || v === undefined) return '';
  const s = String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function toCsvRows<T extends object>(cols: readonly (keyof T & string)[], rows: readonly T[]): string {
  const lines = [cols.join(',')];
  for (const r of rows) lines.push(cols.map((c) => cell(r[c])).join(','));
  return lines.join('\n') + '\n';
}

/** Dispute cases → CSV (header = canonical field names; null → empty cell). */
export function toCsv(cases: readonly DisputeCase[]): string {
  return toCsvRows<DisputeCase>(DISPUTE_COLUMNS, cases);
}

/** Complaint records → CSV (header = canonical field names; null → empty cell). */
export function complaintsToCsv(complaints: readonly ComplaintRecord[]): string {
  return toCsvRows<ComplaintRecord>(COMPLAINT_COLUMNS, complaints);
}
