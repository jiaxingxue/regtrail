/**
 * Business-day math over a CalendarConfig.
 *
 * Conventions (domain review):
 *   - Day of receipt is day 0. "Within N business days after X" means the deadline is addBusinessDays(X, N).
 *   - If X is not a business day, counting starts from the next business day (it becomes day 0).
 *   - An action on or before the deadline date is timely.
 */
import type { CalendarConfig, IsoDate } from '@regtrail/contracts';
import { fromDayNumber, isoWeekday, toDayNumber } from '../dates.js';
import { frbCalendar } from './frb.js';

interface CompiledCalendar {
  weekdays: Set<number>;
  holidays: Map<IsoDate, string>;
}

const compiled = new WeakMap<CalendarConfig, CompiledCalendar>();
let defaultCal: CalendarConfig | undefined;

/** The shared default calendar instance (treat as read-only). */
export function sharedDefaultCalendar(): CalendarConfig {
  defaultCal ??= frbCalendar();
  return defaultCal;
}

function compile(cal: CalendarConfig): CompiledCalendar {
  let c = compiled.get(cal);
  if (!c) {
    const weekdays = new Set(cal.businessWeekdays.length > 0 ? cal.businessWeekdays : [1, 2, 3, 4, 5]);
    c = { weekdays, holidays: new Map(cal.holidays.map((h) => [h.date, h.name])) };
    compiled.set(cal, c);
  }
  return c;
}

export function isBusinessDay(d: IsoDate, cal: CalendarConfig = sharedDefaultCalendar()): boolean {
  const c = compile(cal);
  return c.weekdays.has(isoWeekday(d)) && !c.holidays.has(d);
}

export function holidayName(d: IsoDate, cal: CalendarConfig = sharedDefaultCalendar()): string | undefined {
  return compile(cal).holidays.get(d);
}

/** `d` itself if it is a business day, else the next business day. */
export function nextBusinessDayOnOrAfter(d: IsoDate, cal: CalendarConfig = sharedDefaultCalendar()): IsoDate {
  let n = toDayNumber(d);
  for (let i = 0; i < 400; i++) {
    const s = fromDayNumber(n);
    if (isBusinessDay(s, cal)) return s;
    n++;
  }
  throw new Error('Calendar has no business days');
}

/** Adds n (>= 0) business days; if `from` is not a business day the count starts from the next business day. */
export function addBusinessDays(from: IsoDate, n: number, cal: CalendarConfig = sharedDefaultCalendar()): IsoDate {
  if (!Number.isInteger(n) || n < 0) throw new Error(`addBusinessDays: n must be a non-negative integer, got ${n}`);
  let cur = toDayNumber(nextBusinessDayOnOrAfter(from, cal));
  let left = n;
  while (left > 0) {
    cur++;
    if (isBusinessDay(fromDayNumber(cur), cal)) left--;
  }
  return fromDayNumber(cur);
}

/** Business days strictly after `from` up to and including `to` (0 if to <= from). */
export function businessDaysBetween(from: IsoDate, to: IsoDate, cal: CalendarConfig = sharedDefaultCalendar()): number {
  const a = toDayNumber(from);
  const b = toDayNumber(to);
  let count = 0;
  for (let n = a + 1; n <= b; n++) if (isBusinessDay(fromDayNumber(n), cal)) count++;
  return count;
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
