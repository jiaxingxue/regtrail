import type { CalendarConfig, IsoDate, RuleOutcomeStatus } from '@regtrail/contracts';
import { holidaysInWindow } from '../calendar/business-days.js';

/** Per-case, per-rule outcome (runner-internal; only tokenized refs + these fields ever leave as ExceptionRefs). */
export interface Outcome {
  status: RuleOutcomeStatus;
  dueDate: IsoDate | null;
  actualDate: IsoDate | null;
  businessDaysUsed: number | null;
  reason: string;
}

/** "today" and the calendar the case is evaluated against. */
export interface EvalContext {
  today: IsoDate;
  cal: CalendarConfig;
}

export const outcome = (
  status: Outcome['status'],
  reason: string,
  extra: Partial<Omit<Outcome, 'status' | 'reason'>> = {},
): Outcome => ({
  status,
  dueDate: extra.dueDate ?? null,
  actualDate: extra.actualDate ?? null,
  businessDaysUsed: extra.businessDaysUsed ?? null,
  reason,
});

export const NOT_YET_DUE = 'not yet due';

/** "10 business days; Thanksgiving excluded" — names holidays that fell inside the counting window (F1). */
export function bdWindowNote(n: number, from: IsoDate, due: IsoDate, cal: CalendarConfig, after = ''): string {
  const names = holidaysInWindow(from, due, cal);
  const unit = n === 1 ? 'business day' : 'business days';
  const base = `${n} ${unit}${after ? ` after ${after}` : ''}`;
  return names.length > 0 ? `${base}; ${names.join(', ')} excluded` : base;
}
