/**
 * Pure calendar-date helpers over 'YYYY-MM-DD' strings. No time zones are involved except in `dateInTimeZone`,
 * which converts an instant to the calendar date in a given IANA zone (Intl only; no I/O).
 */
import type { IsoDate } from '@regtrail/contracts';

const DAY_MS = 86_400_000;
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isIsoDate(s: unknown): s is IsoDate {
  if (typeof s !== 'string') return false;
  const m = ISO_DATE.exec(s);
  if (!m) return false;
  const t = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return new Date(t).toISOString().slice(0, 10) === s;
}

// Memo caches (pure; bounded) — evaluation of large populations converts the same dates many times.
const MEMO_LIMIT = 200_000;
const toNum = new Map<string, number>();
const toStr = new Map<number, string>();

/** Days since 1970-01-01 for an ISO date. Throws on malformed input. */
export function toDayNumber(d: IsoDate): number {
  const hit = toNum.get(d);
  if (hit !== undefined) return hit;
  const m = ISO_DATE.exec(d);
  if (!m) throw new Error(`Invalid ISO date: ${d}`);
  const n = Math.round(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / DAY_MS);
  if (toNum.size >= MEMO_LIMIT) toNum.clear();
  toNum.set(d, n);
  return n;
}

export function fromDayNumber(n: number): IsoDate {
  const hit = toStr.get(n);
  if (hit !== undefined) return hit;
  const s = new Date(n * DAY_MS).toISOString().slice(0, 10);
  if (toStr.size >= MEMO_LIMIT) toStr.clear();
  toStr.set(n, s);
  return s;
}

export function addCalendarDays(d: IsoDate, n: number): IsoDate {
  return fromDayNumber(toDayNumber(d) + n);
}

/** Calendar days from a to b (b - a). */
export function calendarDaysBetween(a: IsoDate, b: IsoDate): number {
  return toDayNumber(b) - toDayNumber(a);
}

/** ISO weekday: 1 = Monday … 7 = Sunday. */
export function isoWeekday(d: IsoDate): number {
  const js = new Date(toDayNumber(d) * DAY_MS).getUTCDay();
  return js === 0 ? 7 : js;
}

export function monthOf(d: IsoDate): string {
  return d.slice(0, 7);
}

export function yearOf(d: IsoDate): number {
  return Number(d.slice(0, 4));
}

/** First day of the month of `d`. */
export function startOfMonth(d: IsoDate): IsoDate {
  return `${d.slice(0, 7)}-01`;
}

/** Last day of the month of `d`. */
export function endOfMonth(d: IsoDate): IsoDate {
  const y = yearOf(d);
  const m = Number(d.slice(5, 7));
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}

/** 'YYYY-MM' shifted by n months. */
export function addMonths(month: string, n: number): string {
  const y = Number(month.slice(0, 4));
  const m = Number(month.slice(5, 7)) - 1 + n;
  const yy = y + Math.floor(m / 12);
  const mm = ((m % 12) + 12) % 12;
  return `${String(yy).padStart(4, '0')}-${String(mm + 1).padStart(2, '0')}`;
}

export function minDate(a: IsoDate, b: IsoDate): IsoDate {
  return a <= b ? a : b;
}

export function maxDate(a: IsoDate, b: IsoDate): IsoDate {
  return a >= b ? a : b;
}

/** Calendar date of an ISO instant in an IANA time zone, e.g. ('2026-12-15T03:00:00Z', 'America/New_York') -> '2026-12-14'. */
export function dateInTimeZone(instant: string, timeZone: string): IsoDate {
  if (isIsoDate(instant)) return instant;
  const t = new Date(instant);
  if (Number.isNaN(t.getTime())) throw new Error(`Invalid ISO date-time: ${instant}`);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(t);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}
