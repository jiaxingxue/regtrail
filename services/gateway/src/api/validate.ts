/** Small input validators for /api bodies. */
import { DEMO_PARTNERS, type CalendarConfig, type PartnerId, type RuleId } from '@regtrail/contracts';

export const ALL_RULE_IDS_FALLBACK: RuleId[] = ['RE1', 'RE2', 'RE3', 'RE4', 'RE5', 'RE6', 'CP1', 'CP2', 'CP3'];
export const DEMO_PARTNERS_IDS: PartnerId[] = DEMO_PARTNERS.map((p) => p.id);

export function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export function isHttpsUrl(s: string): boolean {
  try {
    return new URL(s).protocol === 'https:';
  } catch {
    return false;
  }
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export function isCalendarConfig(v: unknown): v is CalendarConfig {
  if (!v || typeof v !== 'object') return false;
  const c = v as Partial<CalendarConfig>;
  return (
    typeof c.version === 'string' &&
    c.version.length > 0 &&
    c.version.length <= 80 &&
    typeof c.timeZone === 'string' &&
    isValidTimeZone(c.timeZone) &&
    Array.isArray(c.businessWeekdays) &&
    c.businessWeekdays.length > 0 &&
    c.businessWeekdays.every((d) => Number.isInteger(d) && d >= 1 && d <= 7) &&
    Array.isArray(c.holidays) &&
    c.holidays.length <= 500 &&
    c.holidays.every(
      (h) =>
        !!h &&
        typeof h.date === 'string' &&
        ISO_DATE.test(h.date) &&
        typeof h.name === 'string' &&
        h.name.length <= 100,
    ) &&
    (c.nonBusinessDayReceipt === undefined ||
      c.nonBusinessDayReceipt === 'next-is-day-0' ||
      c.nonBusinessDayReceipt === 'next-is-day-1')
  );
}
