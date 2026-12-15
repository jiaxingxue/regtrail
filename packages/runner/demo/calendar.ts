// Private business-day helper for the demo generator only (not exported from @regtrail/runner/demo).
// Weekdays Mon–Fri; Federal Reserve holidays computed by rule for any year (the demo needs 2022–2027).
// A holiday on Sunday is observed Monday; a holiday on Saturday is not observed (FRB practice).
// Dates are handled as integer day numbers (days since 1970-01-01, UTC calendar) for speed.

const MS_PER_DAY = 86_400_000;

export type DayNum = number;

export function dayNum(iso: string): DayNum {
  return Math.floor(Date.parse(`${iso}T00:00:00Z`) / MS_PER_DAY);
}

export function isoDate(d: DayNum): string {
  return new Date(d * MS_PER_DAY).toISOString().slice(0, 10);
}

/** ISO weekday: 1 = Mon … 7 = Sun. 1970-01-01 was a Thursday. */
export function isoWeekday(d: DayNum): number {
  return ((((d + 3) % 7) + 7) % 7) + 1;
}

function ymd(y: number, m: number, day: number): DayNum {
  return Math.floor(Date.UTC(y, m - 1, day) / MS_PER_DAY);
}

/** n-th (1-based) given ISO weekday of a month; n = -1 means the last one. */
function nthWeekday(y: number, m: number, weekday: number, n: number): DayNum {
  if (n > 0) {
    const first = ymd(y, m, 1);
    const offset = (weekday - isoWeekday(first) + 7) % 7;
    return first + offset + (n - 1) * 7;
  }
  const last = ymd(y, m + 1, 1) - 1;
  const back = (isoWeekday(last) - weekday + 7) % 7;
  return last - back;
}

/** Fixed-date holiday: Sunday → Monday; Saturday → not observed (null). */
function observed(d: DayNum): DayNum | null {
  const wd = isoWeekday(d);
  if (wd === 7) return d + 1;
  if (wd === 6) return null;
  return d;
}

export interface Holiday {
  day: DayNum;
  name: string;
}

const yearCache = new Map<number, Holiday[]>();

export function frbHolidays(y: number): Holiday[] {
  const cached = yearCache.get(y);
  if (cached) return cached;
  const list: Holiday[] = [];
  const fixed = (m: number, d: number, name: string) => {
    const o = observed(ymd(y, m, d));
    if (o !== null) list.push({ day: o, name });
  };
  fixed(1, 1, "New Year's Day");
  list.push({ day: nthWeekday(y, 1, 1, 3), name: 'Birthday of Martin Luther King, Jr.' });
  list.push({ day: nthWeekday(y, 2, 1, 3), name: "Washington's Birthday" });
  list.push({ day: nthWeekday(y, 5, 1, -1), name: 'Memorial Day' });
  fixed(6, 19, 'Juneteenth National Independence Day');
  fixed(7, 4, 'Independence Day');
  list.push({ day: nthWeekday(y, 9, 1, 1), name: 'Labor Day' });
  list.push({ day: nthWeekday(y, 10, 1, 2), name: 'Columbus Day' });
  fixed(11, 11, 'Veterans Day');
  list.push({ day: nthWeekday(y, 11, 4, 4), name: 'Thanksgiving Day' });
  fixed(12, 25, 'Christmas Day');
  list.sort((a, b) => a.day - b.day);
  yearCache.set(y, list);
  return list;
}

const holidaySet = new Set<DayNum>();
const yearsLoaded = new Set<number>();

function yearOf(d: DayNum): number {
  return new Date(d * MS_PER_DAY).getUTCFullYear();
}

export function isHoliday(d: DayNum): boolean {
  const y = yearOf(d);
  if (!yearsLoaded.has(y)) {
    yearsLoaded.add(y);
    for (const h of frbHolidays(y)) holidaySet.add(h.day);
  }
  return holidaySet.has(d);
}

export function isBusinessDay(d: DayNum): boolean {
  const wd = isoWeekday(d);
  return wd <= 5 && !isHoliday(d);
}

export function nextBusinessDay(d: DayNum): DayNum {
  let x = d;
  while (!isBusinessDay(x)) x++;
  return x;
}

/** Adds n business days. If `from` is not a business day the count starts from the next business day. */
export function addBusinessDays(from: DayNum, n: number): DayNum {
  let d = isBusinessDay(from) ? from : nextBusinessDay(from);
  let left = n;
  while (left > 0) {
    d++;
    if (isBusinessDay(d)) left--;
  }
  return d;
}

/** Business days strictly after `from` up to and including `to` (0 if to <= from). */
export function businessDaysBetween(from: DayNum, to: DayNum): number {
  let n = 0;
  for (let d = from + 1; d <= to; d++) if (isBusinessDay(d)) n++;
  return n;
}

/** Business days in [from, to] inclusive. */
export function businessDaysIn(from: DayNum, to: DayNum): DayNum[] {
  const out: DayNum[] = [];
  for (let d = from; d <= to; d++) if (isBusinessDay(d)) out.push(d);
  return out;
}
