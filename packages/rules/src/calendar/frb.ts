/**
 * Default institution calendar: Federal Reserve Bank holidays 2022–2027 (demo history goes back 4 years).
 *
 * FRB observance rules (domain review):
 *   - A holiday falling on a Sunday is observed the following Monday.
 *   - A holiday falling on a Saturday is NOT observed: Federal Reserve Banks are open the Friday before.
 *   - Business days are Monday–Friday excluding the holidays below. Time zone America/New_York.
 * Non-business-day receipt convention: 'next-is-day-1' (v1.1; conservative default per the 2026-12-15 domain review).
 * Reg E business days depend on the institution (12 CFR 1005.2(d)); banks can replace this calendar.
 * Source: https://www.federalreserve.gov/aboutthefed/k8.htm
 */
import type { CalendarConfig } from '@regtrail/contracts';

export const FRB_CALENDAR_VERSION = 'frb-2022-2027@v1.1';
export const DEFAULT_TIME_ZONE = 'America/New_York';

export const FRB_HOLIDAYS_2022_2027: readonly { date: string; name: string }[] = [
  // 2022-01-01 New Year's Day falls on a Saturday: not observed (FRB open the Friday before)
  { date: '2022-01-17', name: 'Martin Luther King Jr. Day' },
  { date: '2022-02-21', name: "Washington's Birthday" },
  { date: '2022-05-30', name: 'Memorial Day' },
  { date: '2022-06-20', name: 'Juneteenth (observed)' },
  { date: '2022-07-04', name: 'Independence Day' },
  { date: '2022-09-05', name: 'Labor Day' },
  { date: '2022-10-10', name: 'Columbus Day' },
  { date: '2022-11-11', name: 'Veterans Day' },
  { date: '2022-11-24', name: 'Thanksgiving' },
  { date: '2022-12-26', name: 'Christmas (observed)' },
  { date: '2023-01-02', name: "New Year's Day (observed)" },
  { date: '2023-01-16', name: 'Martin Luther King Jr. Day' },
  { date: '2023-02-20', name: "Washington's Birthday" },
  { date: '2023-05-29', name: 'Memorial Day' },
  { date: '2023-06-19', name: 'Juneteenth' },
  { date: '2023-07-04', name: 'Independence Day' },
  { date: '2023-09-04', name: 'Labor Day' },
  { date: '2023-10-09', name: 'Columbus Day' },
  // 2023-11-11 Veterans Day falls on a Saturday: not observed (FRB open the Friday before)
  { date: '2023-11-23', name: 'Thanksgiving' },
  { date: '2023-12-25', name: 'Christmas' },
  { date: '2024-01-01', name: "New Year's Day" },
  { date: '2024-01-15', name: 'Martin Luther King Jr. Day' },
  { date: '2024-02-19', name: "Washington's Birthday" },
  { date: '2024-05-27', name: 'Memorial Day' },
  { date: '2024-06-19', name: 'Juneteenth' },
  { date: '2024-07-04', name: 'Independence Day' },
  { date: '2024-09-02', name: 'Labor Day' },
  { date: '2024-10-14', name: 'Columbus Day' },
  { date: '2024-11-11', name: 'Veterans Day' },
  { date: '2024-11-28', name: 'Thanksgiving' },
  { date: '2024-12-25', name: 'Christmas' },
  { date: '2025-01-01', name: "New Year's Day" },
  { date: '2025-01-20', name: 'Martin Luther King Jr. Day' },
  { date: '2025-02-17', name: "Washington's Birthday" },
  { date: '2025-05-26', name: 'Memorial Day' },
  { date: '2025-06-19', name: 'Juneteenth' },
  { date: '2025-07-04', name: 'Independence Day' },
  { date: '2025-09-01', name: 'Labor Day' },
  { date: '2025-10-13', name: 'Columbus Day' },
  { date: '2025-11-11', name: 'Veterans Day' },
  { date: '2025-11-27', name: 'Thanksgiving' },
  { date: '2025-12-25', name: 'Christmas' },
  { date: '2026-01-01', name: "New Year's Day" },
  { date: '2026-01-19', name: 'Martin Luther King Jr. Day' },
  { date: '2026-02-16', name: "Washington's Birthday" },
  { date: '2026-05-25', name: 'Memorial Day' },
  { date: '2026-06-19', name: 'Juneteenth' },
  // 2026-07-04 Independence Day falls on a Saturday: not observed (FRB open the Friday before)
  { date: '2026-09-07', name: 'Labor Day' },
  { date: '2026-10-12', name: 'Columbus Day' },
  { date: '2026-11-11', name: 'Veterans Day' },
  { date: '2026-11-26', name: 'Thanksgiving' },
  { date: '2026-12-25', name: 'Christmas' },
  { date: '2027-01-01', name: "New Year's Day" },
  { date: '2027-01-18', name: 'Martin Luther King Jr. Day' },
  { date: '2027-02-15', name: "Washington's Birthday" },
  { date: '2027-05-31', name: 'Memorial Day' },
  // 2027-06-19 Juneteenth falls on a Saturday: not observed (FRB open the Friday before)
  { date: '2027-07-05', name: 'Independence Day (observed)' },
  { date: '2027-09-06', name: 'Labor Day' },
  { date: '2027-10-11', name: 'Columbus Day' },
  { date: '2027-11-11', name: 'Veterans Day' },
  { date: '2027-11-25', name: 'Thanksgiving' },
  // 2027-12-25 Christmas falls on a Saturday: not observed (FRB open the Friday before)
];

/** A fresh copy of the default calendar (callers may mutate their copy). */
export function frbCalendar(): CalendarConfig {
  return {
    version: FRB_CALENDAR_VERSION,
    timeZone: DEFAULT_TIME_ZONE,
    businessWeekdays: [1, 2, 3, 4, 5],
    holidays: FRB_HOLIDAYS_2022_2027.map((h) => ({ ...h })),
    nonBusinessDayReceipt: 'next-is-day-1',
  };
}
