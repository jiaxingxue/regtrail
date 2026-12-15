/**
 * Business-day math over a CalendarConfig.
 *
 * Conventions (domain review 2026-12-15):
 *   - Day of receipt is day 0. "Within N business days after X" means the deadline is addBusinessDays(X, N).
 *   - If X is not a business day, `CalendarConfig.nonBusinessDayReceipt` decides:
 *       'next-is-day-1' (default, conservative): the next business day is day 1 → deadline = N-th business day after X.
 *       'next-is-day-0': the next business day is day 0 → deadline one business day later.
 *     The convention applies to every business-day window anchor (notice, provisional credit, investigation).
 *   - An action on or before the deadline date is timely.
 */
import type { CalendarConfig, IsoDate, NonBusinessDayReceipt } from '@regtrail/contracts';
import { fromDayNumber, isoWeekday, toDayNumber } from '../dates.js';
import { frbCalendar } from './frb.js';

interface CompiledCalendar {
  weekdays: Set<number>;
  holidays: Map<IsoDate, string>;
  /** bd[i] = 1 if day (RANGE_START + i) is a business day. */
  bd: Uint8Array;
  /** cum[i] = business days in [RANGE_START, RANGE_START + i]. */
  cum: Int32Array;
}

// Precomputed window 2000-01-01 … 2100-12-31; dates outside it fall back to day-by-day iteration.
const RANGE_START = toDayNumber('2000-01-01');
const RANGE_END = toDayNumber('2100-12-31');

const compiled = new WeakMap<CalendarConfig, CompiledCalendar>();
let defaultCal: CalendarConfig | undefined;

/** The shared default calendar instance (treat as read-only). */
export function sharedDefaultCalendar(): CalendarConfig {
  defaultCal ??= frbCalendar();
  return defaultCal;
}

/** ISO weekday from a day number (1970-01-01 was a Thursday). */
const weekdayOf = (n: number) => ((((n + 3) % 7) + 7) % 7) + 1;

function compile(cal: CalendarConfig): CompiledCalendar {
  let c = compiled.get(cal);
  if (!c) {
    const weekdays = new Set(cal.businessWeekdays.length > 0 ? cal.businessWeekdays : [1, 2, 3, 4, 5]);
    const holidays = new Map(cal.holidays.map((h) => [h.date, h.name]));
    const holidayDays = new Set(cal.holidays.map((h) => toDayNumber(h.date)));
    const size = RANGE_END - RANGE_START + 1;
    const bd = new Uint8Array(size);
    const cum = new Int32Array(size);
    let run = 0;
    for (let i = 0; i < size; i++) {
      const n = RANGE_START + i;
      if (weekdays.has(weekdayOf(n)) && !holidayDays.has(n)) {
        bd[i] = 1;
        run++;
      }
      cum[i] = run;
    }
    if (run === 0) throw new Error('Calendar has no business days');
    c = { weekdays, holidays, bd, cum };
    compiled.set(cal, c);
  }
  return c;
}

const inRange = (n: number) => n >= RANGE_START && n <= RANGE_END;

function isBusinessDayNum(n: number, c: CompiledCalendar): boolean {
  if (inRange(n)) return c.bd[n - RANGE_START] === 1;
  return c.weekdays.has(weekdayOf(n)) && !c.holidays.has(fromDayNumber(n));
}

export function isBusinessDay(d: IsoDate, cal: CalendarConfig = sharedDefaultCalendar()): boolean {
  return isBusinessDayNum(toDayNumber(d), compile(cal));
}

export function holidayName(d: IsoDate, cal: CalendarConfig = sharedDefaultCalendar()): string | undefined {
  return compile(cal).holidays.get(d);
}

function nextBusinessDayNum(n: number, c: CompiledCalendar): number {
  for (let i = 0; i < 4000; i++, n++) if (isBusinessDayNum(n, c)) return n;
  throw new Error('Calendar has no business days');
}

/** `d` itself if it is a business day, else the next business day. */
export function nextBusinessDayOnOrAfter(d: IsoDate, cal: CalendarConfig = sharedDefaultCalendar()): IsoDate {
  return fromDayNumber(nextBusinessDayNum(toDayNumber(d), compile(cal)));
}

export const DEFAULT_NON_BUSINESS_DAY_RECEIPT: NonBusinessDayReceipt = 'next-is-day-1';

/** The calendar's non-business-day receipt convention (absent = 'next-is-day-1'). */
export function receiptConvention(cal: CalendarConfig = sharedDefaultCalendar()): NonBusinessDayReceipt {
  return cal.nonBusinessDayReceipt === 'next-is-day-0' ? 'next-is-day-0' : DEFAULT_NON_BUSINESS_DAY_RECEIPT;
}

/**
 * Adds n (>= 0) business days. If `from` is not a business day: 'next-is-day-0' → the next business day is day 0;
 * 'next-is-day-1' (default) → it is day 1 (n = 0 still yields the next business day).
 */
export function addBusinessDays(from: IsoDate, n: number, cal: CalendarConfig = sharedDefaultCalendar()): IsoDate {
  if (!Number.isInteger(n) || n < 0) throw new Error(`addBusinessDays: n must be a non-negative integer, got ${n}`);
  const c = compile(cal);
  const fromNum = toDayNumber(from);
  const start = nextBusinessDayNum(fromNum, c);
  // 'next-is-day-1': the next business day already counts as day 1 of the window.
  const k = start !== fromNum && n > 0 && receiptConvention(cal) === 'next-is-day-1' ? n - 1 : n;
  if (inRange(start)) {
    const target = (c.cum[start - RANGE_START] as number) + k;
    const last = c.cum.length - 1;
    if (target <= (c.cum[last] as number)) {
      // First index whose cumulative count reaches target: that day is the n-th business day.
      let lo = start - RANGE_START;
      let hi = last;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if ((c.cum[mid] as number) >= target) hi = mid;
        else lo = mid + 1;
      }
      return fromDayNumber(RANGE_START + lo);
    }
  }
  let cur = start;
  let left = k;
  while (left > 0) {
    cur++;
    if (isBusinessDayNum(cur, c)) left--;
  }
  return fromDayNumber(cur);
}

/** Business days strictly after `from` up to and including `to` (0 if to <= from). */
export function businessDaysBetween(from: IsoDate, to: IsoDate, cal: CalendarConfig = sharedDefaultCalendar()): number {
  const a = toDayNumber(from);
  const b = toDayNumber(to);
  if (b <= a) return 0;
  const c = compile(cal);
  if (inRange(a) && inRange(b)) return (c.cum[b - RANGE_START] as number) - (c.cum[a - RANGE_START] as number);
  let count = 0;
  for (let n = a + 1; n <= b; n++) if (isBusinessDayNum(n, c)) count++;
  return count;
}

/**
 * Business days used from window anchor `from` to `to`, consistent with addBusinessDays: an action on
 * addBusinessDays(from, n) has used exactly n. Equals businessDaysBetween except that under 'next-is-day-0' a
 * non-business-day anchor's next business day counts as day 0.
 */
export function businessDaysUsed(from: IsoDate, to: IsoDate, cal: CalendarConfig = sharedDefaultCalendar()): number {
  const n = businessDaysBetween(from, to, cal);
  if (n > 0 && receiptConvention(cal) === 'next-is-day-0' && !isBusinessDay(from, cal)) return n - 1;
  return n;
}

/** Holidays (by name, in date order) that fall on a configured weekday strictly after `from` up to and including `to`. */
export function holidaysInWindow(from: IsoDate, to: IsoDate, cal: CalendarConfig = sharedDefaultCalendar()): string[] {
  const c = compile(cal);
  return cal.holidays
    .filter((h) => h.date > from && h.date <= to && c.weekdays.has(isoWeekday(h.date)))
    .slice()
    .sort((x, y) => (x.date < y.date ? -1 : x.date > y.date ? 1 : 0))
    .map((h) => h.name);
}
