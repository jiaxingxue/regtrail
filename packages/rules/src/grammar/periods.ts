/** Period phrases for the scope grammar. Relative phrases resolve against ctx.today; ends are capped at today. */
import type { CalendarConfig, IsoDate, Period } from '@regtrail/contracts';
import { isBusinessDay } from '../calendar/business-days.js';
import { addCalendarDays, endOfMonth, isIsoDate, maxDate } from '../dates.js';

const MONTHS: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};
const NUMBER_WORDS: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  twenty: 20,
  thirty: 30,
  sixty: 60,
  ninety: 90,
};

export function toNumber(s: string): number | null {
  if (/^\d+$/.test(s)) return Number(s);
  return NUMBER_WORDS[s] ?? null;
}

export const NUM = `(?:\\d+|${Object.keys(NUMBER_WORDS).join('|')})`;
const MONTH = `(?:${Object.keys(MONTHS)
  .sort((a, b) => b.length - a.length)
  .join('|')})`;
const ISO = `\\d{4}-\\d{2}-\\d{2}`;
const US = `\\d{1,2}\\/\\d{1,2}(?:\\/\\d{2,4})?`;
const MD = `${MONTH}\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?(?:,?\\s+\\d{4})?`;
const DM = `\\d{1,2}(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTH}(?:,?\\s+\\d{4})?`;
const MY = `${MONTH}\\.?(?:,?\\s+\\d{4})?`;
/** One date expression: a day or a whole month. */
const DX = `(?:${ISO}|${US}|${MD}|${DM}|${MY})`;

interface DateExpr {
  /** First and last day the expression denotes (a single day, or a whole month). */
  start: IsoDate;
  end: IsoDate;
  explicitYear: boolean;
  kind: 'day' | 'month';
}

const pad = (n: number) => String(n).padStart(2, '0');
const mk = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;

/** Parse one date expression. Year-less expressions take the most recent occurrence on or before `today`. */
export function parseDateExpr(raw: string, today: IsoDate): DateExpr | null {
  const s = raw.trim().replace(/\s+/g, ' ');
  const ty = Number(today.slice(0, 4));
  const day = (y: number | null, m: number, d: number): DateExpr | null => {
    let yy = y ?? ty;
    let iso = mk(yy, m, d);
    if (y === null && iso > today) iso = mk((yy = ty - 1), m, d);
    return isIsoDate(iso) ? { start: iso, end: iso, explicitYear: y !== null, kind: 'day' } : null;
  };
  let m: RegExpExecArray | null;
  if ((m = new RegExp(`^${ISO}$`).exec(s)))
    return isIsoDate(s) ? { start: s, end: s, explicitYear: true, kind: 'day' } : null;
  if ((m = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?$/.exec(s))) {
    const y = m[3] ? (m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3])) : null;
    return day(y, Number(m[1]), Number(m[2]));
  }
  if ((m = new RegExp(`^(${MONTH})\\.? (\\d{1,2})(?:st|nd|rd|th)?(?:,? (\\d{4}))?$`).exec(s))) {
    return day(m[3] ? Number(m[3]) : null, MONTHS[m[1] as string] as number, Number(m[2]));
  }
  if ((m = new RegExp(`^(\\d{1,2})(?:st|nd|rd|th)? (?:of )?(${MONTH})(?:,? (\\d{4}))?$`).exec(s))) {
    return day(m[3] ? Number(m[3]) : null, MONTHS[m[2] as string] as number, Number(m[1]));
  }
  if ((m = new RegExp(`^(${MONTH})\\.?(?:,? (\\d{4}))?$`).exec(s))) {
    const mo = MONTHS[m[1] as string] as number;
    let y = m[2] ? Number(m[2]) : ty;
    if (!m[2] && mk(y, mo, 1) > today) y--;
    const start = mk(y, mo, 1);
    return { start, end: endOfMonth(start), explicitYear: !!m[2], kind: 'month' };
  }
  return null;
}

export interface PeriodMatch {
  period: Period;
  /** 2 = explicit dates (win), 1 = relative phrase. */
  priority: number;
  index: number;
  label: string;
}

function cap(p: Period, today: IsoDate): Period {
  return { from: p.from, to: p.to > today && p.from <= today ? today : p.to };
}

function shiftYears(d: IsoDate, n: number): IsoDate {
  const y = Number(d.slice(0, 4)) + n;
  const md = d.slice(5);
  const iso = `${y}-${md}`;
  return isIsoDate(iso) ? iso : `${y}-02-28`;
}

function shiftMonths(d: IsoDate, n: number): IsoDate {
  const y = Number(d.slice(0, 4));
  const m = Number(d.slice(5, 7)) - 1 + n;
  const yy = y + Math.floor(m / 12);
  const mm = ((m % 12) + 12) % 12;
  const first = mk(yy, mm + 1, 1);
  const last = endOfMonth(first);
  const iso = mk(yy, mm + 1, Number(d.slice(8, 10)));
  return isIsoDate(iso) && iso <= last ? iso : last;
}

function quarterStart(y: number, q: number): IsoDate {
  return mk(y, (q - 1) * 3 + 1, 1);
}

function quarterOf(d: IsoDate): number {
  return Math.floor((Number(d.slice(5, 7)) - 1) / 3) + 1;
}

function mondayOf(d: IsoDate): IsoDate {
  const js = new Date(`${d}T00:00:00Z`).getUTCDay();
  return addCalendarDays(d, -((js + 6) % 7));
}

/** Earliest day of a window that contains `n` business days ending today. */
function businessDaysBack(today: IsoDate, n: number, cal?: CalendarConfig): IsoDate {
  let d = today;
  let count = isBusinessDay(d, cal) ? 1 : 0;
  while (count < n) {
    d = addCalendarDays(d, -1);
    if (isBusinessDay(d, cal)) count++;
  }
  return d;
}

/** Finds every period phrase in `t` (lower-cased), masking consumed text. */
export function findPeriods(input: string, today: IsoDate, cal?: CalendarConfig): PeriodMatch[] {
  let t = input;
  const out: PeriodMatch[] = [];
  const consume = (re: RegExp, fn: (m: RegExpExecArray) => Omit<PeriodMatch, 'index'> | null) => {
    t = t.replace(re, (...args) => {
      const match = args[0] as string;
      const index = args[args.length - 2] as number;
      const groups = args.slice(0, -2) as string[];
      const m = Object.assign(groups, { index, input: t }) as unknown as RegExpExecArray;
      const r = fn(m);
      if (!r) return match;
      out.push({ ...r, period: cap(r.period, today), index });
      return ' '.repeat(match.length);
    });
  };
  const ty = Number(today.slice(0, 4));

  // Explicit ranges: "from Nov 1 to Nov 30", "Sep–Nov", "between 2026-10-01 and 2026-10-31".
  consume(
    new RegExp(`\\b(?:from\\s+|between\\s+)?(${DX})\\s*(?:to|through|thru|until|till|and|-|–|—)\\s*(${DX})\\b`, 'g'),
    (m) => {
      const b = parseDateExpr(m[2] as string, today);
      if (!b) return null;
      const aRaw = m[1] as string;
      let a = parseDateExpr(aRaw, b.end > today ? today : b.end);
      if (!a) return null;
      if (!a.explicitYear && a.start > b.start) a = parseDateExpr(aRaw, addCalendarDays(b.start, -1));
      if (!a) return null;
      if (a.start > b.end) return null;
      return { period: { from: a.start, to: b.end }, priority: 2, label: 'range' };
    },
  );
  // "since Dec 1", "since 2026-12-01", "from Nov 1", "after Oct 3", "since November".
  consume(new RegExp(`\\b(since|from|after|starting)\\s+(${DX})\\b`, 'g'), (m) => {
    const a = parseDateExpr(m[2] as string, today);
    if (!a) return null;
    const from = m[1] === 'after' && a.kind === 'day' ? addCalendarDays(a.end, 1) : a.start;
    return { period: { from, to: maxDate(today, from) }, priority: 2, label: 'since' };
  });
  // Quarters: "Q4 2026", "Q4", "2026 Q4".
  consume(/\b(?:(\d{4})\s*)?q([1-4])(?:\s*(\d{4}))?\b/g, (m) => {
    const q = Number(m[2]);
    const explicit = m[3] ?? m[1];
    let y = explicit ? Number(explicit) : ty;
    if (!explicit && quarterStart(y, q) > today) y--;
    const from = quarterStart(y, q);
    return { period: { from, to: addCalendarDays(shiftMonths(from, 3), -1) }, priority: 2, label: 'quarter' };
  });
  // N-year lookback: "4-year lookback", "four year look-back".
  consume(new RegExp(`\\b(${NUM})[\\s-]*years?[\\s-]*look[\\s-]?back\\b`, 'g'), (m) => {
    const n = toNumber(m[1] as string);
    if (!n) return null;
    return { period: { from: shiftYears(today, -n), to: today }, priority: 1, label: 'n-year lookback' };
  });
  // "last 7 business days", "last 30 days", "past 2 weeks", "last 12 months", "last 3 years".
  consume(
    new RegExp(
      `\\b(?:last|past|previous|trailing)\\s+(${NUM})\\s+(business\\s+days?|days?|weeks?|months?|years?)\\b`,
      'g',
    ),
    (m) => {
      const n = toNumber(m[1] as string);
      if (!n) return null;
      const unit = m[2] as string;
      let from: IsoDate;
      if (unit.startsWith('business')) from = businessDaysBack(today, n, cal);
      else if (unit.startsWith('day')) from = addCalendarDays(today, -(n - 1));
      else if (unit.startsWith('week')) from = addCalendarDays(today, -(7 * n - 1));
      else if (unit.startsWith('month')) from = addCalendarDays(shiftMonths(today, -n), 1);
      else from = addCalendarDays(shiftYears(today, -n), 1);
      return { period: { from, to: today }, priority: 1, label: 'last n' };
    },
  );
  const rel: [RegExp, () => Period][] = [
    [/\b(?:this|current)\s+week\b|\bweek\s+to\s+date\b|\bwtd\b/g, () => ({ from: mondayOf(today), to: today })],
    [
      /\b(?:last|previous|prior)\s+week\b/g,
      () => ({ from: addCalendarDays(mondayOf(today), -7), to: addCalendarDays(mondayOf(today), -1) }),
    ],
    [
      /\b(?:this|current)\s+month\b|\bmonth\s+to\s+date\b|\bmtd\b/g,
      () => ({ from: `${today.slice(0, 7)}-01`, to: today }),
    ],
    [
      /\b(?:last|previous|prior)\s+month\b/g,
      () => {
        const from = shiftMonths(`${today.slice(0, 7)}-01`, -1);
        return { from, to: endOfMonth(from) };
      },
    ],
    [
      /\b(?:this|current)\s+quarter\b|\bquarter\s+to\s+date\b|\bqtd\b/g,
      () => ({ from: quarterStart(ty, quarterOf(today)), to: today }),
    ],
    [
      /\b(?:last|previous|prior)\s+quarter\b/g,
      () => {
        const from = shiftMonths(quarterStart(ty, quarterOf(today)), -3);
        return { from, to: addCalendarDays(quarterStart(ty, quarterOf(today)), -1) };
      },
    ],
    [/\b(?:this|current)\s+year\b|\byear\s+to\s+date\b|\bytd\b/g, () => ({ from: `${ty}-01-01`, to: today })],
    [/\b(?:last|previous|prior)\s+year\b/g, () => ({ from: `${ty - 1}-01-01`, to: `${ty - 1}-12-31` })],
    [/\btoday\b/g, () => ({ from: today, to: today })],
    [/\byesterday\b/g, () => ({ from: addCalendarDays(today, -1), to: addCalendarDays(today, -1) })],
  ];
  for (const [re, fn] of rel) consume(re, () => ({ period: fn(), priority: 1, label: 'relative' }));

  // Stand-alone dates and months: "2026-12-01", "Nov 2026", "November", "in May". Bare "may"/"mar" need context.
  consume(new RegExp(`(\\b(?:in|for|during|of|on)\\s+)?\\b(${DX})\\b`, 'g'), (m) => {
    const raw = m[2] as string;
    const word = raw.replace(/[.,]/g, ' ').trim();
    if (/^(may|mar)$/.test(word) && !m[1]) return null;
    const a = parseDateExpr(raw, today);
    if (!a) return null;
    return { period: { from: a.start, to: a.end }, priority: 2, label: a.kind };
  });
  // A bare calendar year: "2025", "in 2026" (capped at today).
  consume(/(?<![\w-])(20\d{2})(?![\w-])/g, (m) => {
    const y = m[1] as string;
    return { period: { from: `${y}-01-01`, to: `${y}-12-31` }, priority: 2, label: 'year' };
  });
  return out;
}

/** Highest priority wins; among equals, the last mention wins (so a continuation reply overrides). */
export function pickPeriod(matches: PeriodMatch[]): PeriodMatch | null {
  let best: PeriodMatch | null = null;
  for (const m of matches) {
    if (!best || m.priority > best.priority || (m.priority === best.priority && m.index >= best.index)) best = m;
  }
  return best;
}
