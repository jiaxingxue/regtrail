import type { ComplaintRecord, DisputeCase, PopulationSpec } from '@regtrail/contracts';
import { SafeRunnerError } from '../errors.js';
import type { ResolvedColumn } from './mapping.js';

type FieldType =
  | { t: 'ref'; pattern: RegExp; example: string }
  | { t: 'partner' }
  | { t: 'string'; maxLength: number }
  | { t: 'date' }
  | { t: 'cents' }
  | { t: 'bool' }
  | { t: 'enum'; values: readonly string[] };

export interface FieldSpec {
  name: string;
  required: boolean;
  type: FieldType;
}

const CASE_REF = /^[A-Z]{3}-[0-9a-f]{6,12}$/;
const COMPLAINT_REF = /^CMP-[0-9a-f]{6,12}$/;

export const DISPUTE_FIELDS: readonly FieldSpec[] = [
  { name: 'caseRef', required: true, type: { t: 'ref', pattern: CASE_REF, example: 'KST-2b8c44' } },
  { name: 'partnerId', required: true, type: { t: 'partner' } },
  {
    name: 'transferType',
    required: true,
    type: { t: 'enum', values: ['pos-debit', 'atm', 'p2p', 'ach', 'prepaid', 'foreign-initiated', 'other'] },
  },
  { name: 'amountCents', required: true, type: { t: 'cents' } },
  { name: 'transactionDate', required: true, type: { t: 'date' } },
  { name: 'statementSentDate', required: false, type: { t: 'date' } },
  { name: 'noticeReceivedDate', required: false, type: { t: 'date' } },
  { name: 'noticeChannel', required: false, type: { t: 'enum', values: ['oral', 'written'] } },
  { name: 'accountOpenedDate', required: false, type: { t: 'date' } },
  { name: 'firstDepositDate', required: false, type: { t: 'date' } },
  { name: 'writtenConfirmationRequested', required: false, type: { t: 'bool' } },
  { name: 'writtenConfirmationReceivedDate', required: false, type: { t: 'date' } },
  { name: 'timelineApplied', required: false, type: { t: 'enum', values: ['standard', 'extended'] } },
  { name: 'provisionalCreditDate', required: false, type: { t: 'date' } },
  { name: 'provisionalCreditAmountCents', required: false, type: { t: 'cents' } },
  { name: 'provisionalCreditNoticeDate', required: false, type: { t: 'date' } },
  { name: 'investigationCompletedDate', required: false, type: { t: 'date' } },
  { name: 'determination', required: false, type: { t: 'enum', values: ['error', 'no-error', 'pending'] } },
  {
    name: 'disposition',
    required: false,
    type: { t: 'enum', values: ['corrected', 'denied-no-error', 'denied-untimely', 'withdrawn', 'open'] },
  },
  { name: 'resultsNoticeDate', required: false, type: { t: 'date' } },
  { name: 'correctionDate', required: false, type: { t: 'date' } },
  { name: 'writtenExplanationSent', required: false, type: { t: 'bool' } },
  { name: 'documentRightsNoticeSent', required: false, type: { t: 'bool' } },
  { name: 'status', required: true, type: { t: 'enum', values: ['open', 'closed'] } },
  { name: 'rootCauseCode', required: false, type: { t: 'string', maxLength: 40 } },
];

export const COMPLAINT_FIELDS: readonly FieldSpec[] = [
  { name: 'complaintRef', required: true, type: { t: 'ref', pattern: COMPLAINT_REF, example: 'CMP-81f0a2' } },
  { name: 'partnerId', required: true, type: { t: 'partner' } },
  { name: 'receivedDate', required: true, type: { t: 'date' } },
  { name: 'firstResponseDate', required: false, type: { t: 'date' } },
  { name: 'firstResponseType', required: false, type: { t: 'enum', values: ['closed', 'in-progress'] } },
  { name: 'finalResponseDate', required: false, type: { t: 'date' } },
  { name: 'linkedCaseRef', required: false, type: { t: 'ref', pattern: CASE_REF, example: 'KST-2b8c44' } },
  { name: 'issueCategory', required: true, type: { t: 'string', maxLength: 80 } },
  { name: 'status', required: true, type: { t: 'enum', values: ['open', 'closed'] } },
];

function bad(section: string, row: number, column: string, what: string): SafeRunnerError {
  // Never include the value itself: only section, 1-based row number and column name.
  return new SafeRunnerError('DATA_ERROR', `${section} row ${row}: column "${column}" ${what}`);
}

function isEmpty(v: unknown): boolean {
  return v === null || v === undefined || (typeof v === 'string' && v.trim() === '');
}

function validDate(y: number, m: number, d: number): boolean {
  if (m < 1 || m > 12 || d < 1) return false;
  const dim = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return d <= dim;
}

function toIsoDate(v: unknown): string | undefined {
  if (v instanceof Date) {
    if (Number.isNaN(v.getTime())) return undefined;
    return v.toISOString().slice(0, 10);
  }
  if (typeof v !== 'string') return undefined;
  const s = v.trim();
  let m = /^(\d{4})-(\d{2})-(\d{2})(?:$|[T ])/.exec(s);
  if (m) return validDate(+m[1]!, +m[2]!, +m[3]!) ? `${m[1]}-${m[2]}-${m[3]}` : undefined;
  m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s); // US MM/DD/YYYY
  if (m) {
    const mm = m[1]!.padStart(2, '0');
    const dd = m[2]!.padStart(2, '0');
    return validDate(+m[3]!, +mm, +dd) ? `${m[3]}-${mm}-${dd}` : undefined;
  }
  return undefined;
}

function toCents(v: unknown, unit: 'cents' | 'dollars'): number | undefined {
  let s: string;
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) return undefined;
    s = String(v);
  } else if (typeof v === 'bigint') s = v.toString();
  else if (typeof v === 'string') s = v.trim().replace(/^\$/, '').replace(/,/g, '');
  else return undefined;
  const m = /^(\d+)(?:\.(\d+))?$/.exec(s);
  if (!m) return undefined;
  const whole = m[1]!;
  const frac = m[2] ?? '';
  if (unit === 'cents') {
    if (/[1-9]/.test(frac)) return undefined; // cents must be integral
    const n = Number(whole);
    return Number.isSafeInteger(n) ? n : undefined;
  }
  if (frac.length > 2 && /[1-9]/.test(frac.slice(2))) return undefined; // sub-cent dollars
  const n = Number(whole) * 100 + Number((frac + '00').slice(0, 2));
  return Number.isSafeInteger(n) ? n : undefined;
}

function toBool(v: unknown): boolean | undefined {
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return v === 1 ? true : v === 0 ? false : undefined;
  if (typeof v !== 'string') return undefined;
  const s = v.trim().toLowerCase();
  if (['true', 't', 'yes', 'y', '1'].includes(s)) return true;
  if (['false', 'f', 'no', 'n', '0'].includes(s)) return false;
  return undefined;
}

function convert(section: string, row: number, col: ResolvedColumn, spec: FieldSpec, raw: unknown): unknown {
  const column = col.column ?? spec.name;
  if (col.column === null || isEmpty(raw)) {
    if (spec.required) throw bad(section, row, column, `is required (field "${spec.name}") but empty`);
    return null;
  }
  const t = spec.type;
  switch (t.t) {
    case 'ref': {
      const s = String(raw).trim();
      if (!t.pattern.test(s)) throw bad(section, row, column, `must be a tokenized ref like ${t.example}`);
      return s;
    }
    case 'partner': {
      const s = String(raw).trim().toLowerCase();
      if (!/^[a-z][a-z0-9-]{1,31}$/.test(s)) throw bad(section, row, column, 'is not a valid partner id');
      return s;
    }
    case 'string': {
      const s = String(raw).trim();
      if (s.length > t.maxLength) throw bad(section, row, column, `is longer than ${t.maxLength} characters`);
      return s;
    }
    case 'date': {
      const d = toIsoDate(raw);
      if (d === undefined) throw bad(section, row, column, 'is not a valid date (expected YYYY-MM-DD)');
      return d;
    }
    case 'cents': {
      const c = toCents(raw, col.unit);
      if (c === undefined) {
        throw bad(
          section,
          row,
          column,
          col.unit === 'cents' ? 'is not a whole number of cents' : 'is not a dollar amount',
        );
      }
      return c;
    }
    case 'bool': {
      const b = toBool(raw);
      if (b === undefined) throw bad(section, row, column, 'is not a boolean');
      return b;
    }
    case 'enum': {
      const s = String(raw).trim().toLowerCase().replace(/_/g, '-');
      if (!t.values.includes(s)) throw bad(section, row, column, `must be one of ${t.values.join(' | ')}`);
      return s;
    }
  }
}

function normalizeRows<T>(
  section: 'disputes' | 'complaints',
  fields: readonly FieldSpec[],
  columns: ResolvedColumn[],
  rows: Record<string, unknown>[],
): T[] {
  const out: T[] = new Array(rows.length);
  for (let i = 0; i < rows.length; i++) {
    const raw = rows[i]!;
    const rec: Record<string, unknown> = {};
    for (let f = 0; f < fields.length; f++) {
      const spec = fields[f]!;
      const col = columns[f]!;
      rec[spec.name] = convert(section, i + 1, col, spec, col.column === null ? null : raw[col.column]);
    }
    out[i] = rec as T;
  }
  return out;
}

export function normalizeDisputes(columns: ResolvedColumn[], rows: Record<string, unknown>[]): DisputeCase[] {
  return normalizeRows<DisputeCase>('disputes', DISPUTE_FIELDS, columns, rows);
}

export function normalizeComplaints(columns: ResolvedColumn[], rows: Record<string, unknown>[]): ComplaintRecord[] {
  return normalizeRows<ComplaintRecord>('complaints', COMPLAINT_FIELDS, columns, rows);
}

function inPeriod(date: string | null, spec: PopulationSpec): boolean {
  if (!spec.period) return true;
  if (date === null) return false;
  return date >= spec.period.from && date <= spec.period.to;
}

/**
 * Applies a PopulationSpec: partners (empty list = all), period by notice/complaint received date (inclusive),
 * status ('open' keeps open rows only). Output is sorted by ref so results never depend on source row order.
 */
export function filterPopulation(
  spec: PopulationSpec,
  data: { disputes: DisputeCase[]; complaints: ComplaintRecord[] },
): { disputes: DisputeCase[]; complaints: ComplaintRecord[] } {
  const partners = new Set(spec.partners);
  const partnerOk = (p: string) => partners.size === 0 || partners.has(p);
  const statusOk = (s: string) => spec.status !== 'open' || s === 'open';
  const disputes = data.disputes
    .filter((d) => partnerOk(d.partnerId) && statusOk(d.status) && inPeriod(d.noticeReceivedDate, spec))
    .sort((a, b) => (a.caseRef < b.caseRef ? -1 : a.caseRef > b.caseRef ? 1 : 0));
  const complaints = data.complaints
    .filter((c) => partnerOk(c.partnerId) && statusOk(c.status) && inPeriod(c.receivedDate, spec))
    .sort((a, b) => (a.complaintRef < b.complaintRef ? -1 : a.complaintRef > b.complaintRef ? 1 : 0));
  return { disputes, complaints };
}

/** Throws a SafeRunnerError when the PII screen fails. */
export function assertPiiFree(
  screen: { ok: true } | { ok: false; reason: string },
  section: 'disputes' | 'complaints',
): void {
  if (!screen.ok) throw new SafeRunnerError('PII_REJECTED', `${section}: ${screen.reason}`);
}
