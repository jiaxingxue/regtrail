// As-of handling: converts an instant to the institution's local date + minute (America/New_York).
import { dayNum, type DayNum } from './calendar.js';

export const TIME_ZONE = 'America/New_York';

const fmt = new Intl.DateTimeFormat('en-US', {
  timeZone: TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

export interface LocalInstant {
  /** Epoch milliseconds. */
  ms: number;
  /** Local calendar day (America/New_York). */
  day: DayNum;
  /** Minute of the local day, 0–1439. */
  minute: number;
}

export function toMs(asOf: Date | string | number): number {
  const ms = asOf instanceof Date ? asOf.getTime() : typeof asOf === 'number' ? asOf : Date.parse(asOf);
  if (!Number.isFinite(ms)) throw new Error(`Invalid asOf: ${String(asOf)}`);
  return ms;
}

export function localInstant(asOf: Date | string | number): LocalInstant {
  const ms = toMs(asOf);
  const parts: Record<string, string> = {};
  for (const p of fmt.formatToParts(new Date(ms))) parts[p.type] = p.value;
  const day = dayNum(`${parts.year}-${parts.month}-${parts.day}`);
  const minute = Number(parts.hour) * 60 + Number(parts.minute);
  return { ms, day, minute };
}
