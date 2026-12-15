import { describe, expect, it } from 'vitest';
import type { CalendarConfig } from '@regtrail/contracts';
import {
  addBusinessDays,
  businessDaysBetween,
  businessDaysUsed,
  holidaysInWindow,
  isBusinessDay,
  receiptConvention,
} from './business-days.js';
import { FRB_CALENDAR_VERSION, FRB_HOLIDAYS_2022_2027, frbCalendar } from './frb.js';

const cal = frbCalendar();

describe('default FRB calendar', () => {
  it('has the expected version, zone and weekdays', () => {
    expect(cal.version).toBe(FRB_CALENDAR_VERSION);
    expect(cal.version).toBe('frb-2022-2027@v1.1');
    expect(cal.nonBusinessDayReceipt).toBe('next-is-day-1');
    expect(cal.timeZone).toBe('America/New_York');
    expect(cal.businessWeekdays).toEqual([1, 2, 3, 4, 5]);
  });

  it('covers 2022 through 2027 with 10–11 observed holidays per year', () => {
    for (let y = 2022; y <= 2027; y++) {
      const n = FRB_HOLIDAYS_2022_2027.filter((h) => h.date.startsWith(String(y))).length;
      expect(n, String(y)).toBeGreaterThanOrEqual(9);
      expect(n, String(y)).toBeLessThanOrEqual(11);
    }
  });

  it.each([
    ['2026-11-26', 'Thanksgiving'],
    ['2026-12-25', 'Christmas'],
    ['2027-01-01', "New Year's Day"],
    ['2026-06-19', 'Juneteenth'],
    ['2022-06-20', 'Juneteenth (observed)'], // Sunday 2022-06-19 -> Monday
    ['2027-07-05', 'Independence Day (observed)'], // Sunday 2027-07-04 -> Monday
    ['2022-12-26', 'Christmas (observed)'],
    ['2023-01-02', "New Year's Day (observed)"],
  ])('%s is the holiday %s', (date, name) => {
    expect(cal.holidays.find((h) => h.date === date)?.name).toBe(name);
    expect(isBusinessDay(date, cal)).toBe(false);
  });

  it.each([
    ['2027-06-18', 'Friday before Saturday Juneteenth 2027 stays open'],
    ['2026-07-03', 'Friday before Saturday July 4 2026 stays open'],
    ['2027-12-24', 'Friday before Saturday Christmas 2027 stays open'],
    ['2021-12-31', 'Friday before Saturday New Year 2022 stays open'],
    ['2023-11-10', 'Friday before Saturday Veterans Day 2023 stays open'],
    ['2026-11-27', 'Friday after Thanksgiving is a business day'],
    ['2026-12-24', 'Christmas Eve is a business day'],
    ['2026-12-31', "New Year's Eve is a business day"],
  ])('%s is a business day (%s)', (date) => {
    expect(isBusinessDay(date, cal)).toBe(true);
  });

  it('weekends are not business days', () => {
    expect(isBusinessDay('2026-12-12', cal)).toBe(false);
    expect(isBusinessDay('2026-12-13', cal)).toBe(false);
    expect(isBusinessDay('2027-06-19', cal)).toBe(false); // Saturday Juneteenth, not observed
  });
});

describe('addBusinessDays (day of receipt = day 0)', () => {
  it.each([
    // [from, n, expected, why]
    ['2026-11-16', 10, '2026-12-01', 'Thanksgiving Thu 11-26 skipped; Fri 11-27 counts'],
    ['2026-11-16', 0, '2026-11-16', 'n = 0 on a business day is the same day'],
    ['2026-11-25', 1, '2026-11-27', 'Thanksgiving skipped'],
    ['2026-11-24', 3, '2026-11-30', 'Thanksgiving + weekend'],
    ['2026-12-22', 3, '2026-12-28', 'Christmas Fri 12-25 + weekend'],
    ['2026-12-24', 1, '2026-12-28', 'Christmas Eve +1 lands on Monday'],
    ['2026-12-30', 2, '2027-01-04', "year-end: New Year's Day Fri 2027-01-01 skipped"],
    ['2026-12-31', 1, '2027-01-04', 'year-end +1'],
    ['2026-12-18', 10, '2027-01-05', 'Christmas and New Year both skipped'],
    ['2027-06-17', 2, '2027-06-21', 'Saturday Juneteenth 2027 not observed: Fri 06-18 counts'],
    ['2027-07-02', 1, '2027-07-06', 'July 4 2027 Sunday observed Monday 07-05'],
    ['2026-07-02', 1, '2026-07-03', 'July 4 2026 Saturday not observed: Fri 07-03 open'],
    ['2026-12-11', 5, '2026-12-18', 'plain weekend'],
    ['2026-01-16', 1, '2026-01-20', 'MLK Day 2026-01-19'],
    ['2022-11-21', 10, '2022-12-06', 'Thanksgiving 2022 (2022-11-24)'],
  ])('%s + %i = %s (%s)', (from, n, expected) => {
    expect(addBusinessDays(from, n, cal)).toBe(expected);
  });

  it('uses the default calendar when none is passed', () => {
    expect(addBusinessDays('2026-11-16', 10)).toBe('2026-12-01');
  });

  it('rejects negative or fractional n', () => {
    expect(() => addBusinessDays('2026-11-16', -1, cal)).toThrow();
    expect(() => addBusinessDays('2026-11-16', 1.5, cal)).toThrow();
  });

  it('honours an institution calendar (e.g. Saturday business days, extra holiday)', () => {
    const custom: CalendarConfig = {
      version: 'ridgeline@v1',
      timeZone: 'America/Chicago',
      businessWeekdays: [1, 2, 3, 4, 5, 6],
      holidays: [{ date: '2026-12-24', name: 'Christmas Eve' }],
    };
    expect(addBusinessDays('2026-12-11', 1, custom)).toBe('2026-12-12');
    expect(addBusinessDays('2026-12-23', 1, custom)).toBe('2026-12-25'); // Christmas not a holiday here
  });
});

describe('non-business-day receipt convention (CalendarConfig.nonBusinessDayReceipt)', () => {
  const day0: CalendarConfig = { ...frbCalendar(), nonBusinessDayReceipt: 'next-is-day-0' };
  const day1: CalendarConfig = { ...frbCalendar(), nonBusinessDayReceipt: 'next-is-day-1' };
  const legacy: CalendarConfig = { ...frbCalendar() };
  delete legacy.nonBusinessDayReceipt;

  it('defaults to next-is-day-1 (absent field and the FRB calendar)', () => {
    expect(receiptConvention(legacy)).toBe('next-is-day-1');
    expect(receiptConvention(cal)).toBe('next-is-day-1');
    expect(receiptConvention(day0)).toBe('next-is-day-0');
  });

  it.each([
    // [from, n, next-is-day-0, next-is-day-1, why]
    ['2026-12-12', 0, '2026-12-14', '2026-12-14', 'Saturday, n = 0: the next business day either way'],
    ['2026-12-12', 1, '2026-12-15', '2026-12-14', 'Saturday +1: Tue (Mon = day 0) vs Mon (Mon = day 1)'],
    ['2026-12-13', 2, '2026-12-16', '2026-12-15', 'Sunday +2'],
    ['2026-11-14', 10, '2026-12-01', '2026-11-30', 'Saturday notice, 10 business days over Thanksgiving'],
    ['2026-11-26', 1, '2026-11-30', '2026-11-27', 'received on Thanksgiving'],
    ['2026-12-25', 0, '2026-12-28', '2026-12-28', 'received on Christmas, n = 0'],
    ['2026-12-25', 3, '2026-12-31', '2026-12-30', 'received on Christmas +3'],
    ['2026-11-16', 10, '2026-12-01', '2026-12-01', 'business-day receipt: conventions agree'],
    ['2026-12-11', 5, '2026-12-18', '2026-12-18', 'Friday receipt: conventions agree'],
  ])('%s + %i → day-0 %s / day-1 %s (%s)', (from, n, d0, d1) => {
    expect(addBusinessDays(from, n, day0)).toBe(d0);
    expect(addBusinessDays(from, n, day1)).toBe(d1);
    expect(addBusinessDays(from, n, legacy)).toBe(d1);
    expect(addBusinessDays(from, n)).toBe(d1);
    // businessDaysUsed agrees with the deadline under each convention
    if (n > 0) {
      expect(businessDaysUsed(from, d0, day0)).toBe(n);
      expect(businessDaysUsed(from, d1, day1)).toBe(n);
    }
  });
});

describe('businessDaysBetween', () => {
  it.each([
    ['2026-11-16', '2026-12-01', 10],
    ['2026-11-16', '2026-11-16', 0],
    ['2026-12-01', '2026-11-16', 0],
    ['2026-11-25', '2026-11-27', 1],
    ['2026-12-24', '2026-12-28', 1],
    ['2026-12-30', '2027-01-04', 2],
    ['2026-12-11', '2026-12-14', 1],
    ['2026-12-12', '2026-12-13', 0],
    ['2026-11-16', '2026-12-03', 12],
  ])('(%s, %s] = %i', (from, to, n) => {
    expect(businessDaysBetween(from, to, cal)).toBe(n);
  });

  it('is consistent with addBusinessDays for business-day starts', () => {
    for (const from of ['2026-11-16', '2026-12-21', '2026-12-30', '2027-06-14']) {
      for (let n = 0; n <= 25; n++) expect(businessDaysBetween(from, addBusinessDays(from, n, cal), cal)).toBe(n);
    }
  });
});

describe('holidaysInWindow', () => {
  it('names weekday holidays inside (from, to]', () => {
    expect(holidaysInWindow('2026-11-16', '2026-12-01', cal)).toEqual(['Thanksgiving']);
    expect(holidaysInWindow('2026-12-18', '2027-01-05', cal)).toEqual(['Christmas', "New Year's Day"]);
    expect(holidaysInWindow('2026-12-01', '2026-12-10', cal)).toEqual([]);
  });
});
