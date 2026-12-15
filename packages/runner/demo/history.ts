// Deterministic ~4-year history for Ridgeline Community Bank's three partners, with planted failures F1–F10.
import { DEMO_PARTNERS, type ComplaintRecord, type PartnerId, type Period, type RuleId } from '@regtrail/contracts';
import { addBusinessDays, businessDaysIn, dayNum, isoDate, type DayNum } from './calendar.js';
import type { ScheduledComplaint } from './asof.js';
import {
  buildCase,
  pickAmount,
  pickTransferType,
  type CaseBase,
  type Profile,
  type ScheduledCase,
} from './lifecycle.js';
import { Rng, sha256Hex } from './prng.js';

export const DEMO_SEED = 'ridgeline-2026';
/** Bump whenever generator output changes (it is part of DemoConnector.describe().sourceId). */
export const DEMO_GENERATOR_VERSION = '1.1.0';
/** First notice date in the history. */
export const HISTORY_START = '2022-12-01';
/** Last notice date in the history (inclusive). The live feed starts at LIVE_START. */
export const HISTORY_END = '2026-12-14';
/** Instant the live feed starts (history covers everything before it). */
export const LIVE_START = '2026-12-15T00:00:00.000Z';

export type PlantedFailureId = 'F1' | 'F2' | 'F3' | 'F4' | 'F5' | 'F6' | 'F7' | 'F8' | 'F9' | 'F10';

export interface PlantedFailure {
  id: PlantedFailureId;
  description: string;
  partnerId: PartnerId;
  /** Tokenized refs (case refs, or complaint refs for F7/F8) that exhibit the failure. Sorted. */
  refs: string[];
  expectedRule: RuleId | 'KRI' | 'REPEAT' | 'CP3';
  /** Notice/received-date window the refs fall in. */
  period: Period;
  /** Sum of amountCents over `refs` (dispute-based failures only). */
  totalAmountCents?: number;
  /** Supporting refs (e.g. F1 Christmas cases that only become late after the history end; F8 linked cases). */
  relatedRefs?: string[];
}

export interface DemoHistory {
  seed: string;
  disputes: ScheduledCase[];
  complaints: ScheduledComplaint[];
  planted: PlantedFailure[];
  refs: Set<string>;
}

/** Base monthly dispute volume per partner at the end of the history (growth ramps from 82%). */
const BASE_VOLUME: Record<string, number> = { kestrel: 560, pinecone: 400, larkspur: 250 };
const NEW_ACCOUNT_RATE: Record<string, number> = { kestrel: 0.045, pinecone: 0.05, larkspur: 0.08 };
const SEASONAL = [1.05, 0.95, 1.0, 0.98, 1.0, 0.97, 0.99, 1.01, 0.98, 1.0, 1.02, 1.08];
/** Fixed volume for the KRI story: Kestrel RE2 Nov 2026 ≈ 93% with 37 late cases. */
const FIXED_VOLUME: Record<string, number> = { 'kestrel|2026-11': 540 };

export const HOLIDAY_CALC = 'HOLIDAY-CALC';
const BACKGROUND_ROOT_CAUSES = ['QUEUE-BACKLOG', 'STAFFING', 'MANUAL-ENTRY', 'VENDOR-DELAY'] as const;
const NOTICE_ROOT_CAUSES = ['TEMPLATE-ERROR', 'MANUAL-ENTRY', 'VENDOR-DELAY'] as const;

/** Deterministic unique token `<PREFIX>-<6 hex>`; collisions re-hash with a counter. */
export function makeToken(prefix: string, key: string, taken: Set<string>): string {
  for (let i = 0; ; i++) {
    const ref = `${prefix}-${sha256Hex(i === 0 ? key : `${key}#${i}`).slice(0, 6)}`;
    if (!taken.has(ref)) {
      taken.add(ref);
      return ref;
    }
  }
}

function monthsBetween(start: DayNum, end: DayNum): { y: number; m: number; first: DayNum; last: DayNum }[] {
  const out = [];
  const s = new Date(start * 86_400_000);
  let y = s.getUTCFullYear();
  let m = s.getUTCMonth() + 1;
  for (;;) {
    const first = dayNum(`${y}-${String(m).padStart(2, '0')}-01`);
    if (first > end) break;
    const nextFirst = m === 12 ? dayNum(`${y + 1}-01-01`) : dayNum(`${y}-${String(m + 1).padStart(2, '0')}-01`);
    out.push({ y, m, first, last: Math.min(nextFirst - 1, end) });
    m++;
    if (m === 13) {
      m = 1;
      y++;
    }
  }
  return out;
}

const D = dayNum;
const inRange = (d: DayNum, from: string, to: string) => d >= D(from) && d <= D(to);

interface Slot {
  base: CaseBase;
  profile: Profile | null;
}

export function buildHistory(seed: string = DEMO_SEED): DemoHistory {
  const main = new Rng(`${seed}|main`);
  const refs = new Set<string>();
  const start = D(HISTORY_START);
  const end = D(HISTORY_END);
  const months = monthsBetween(start, end);
  const slots: Slot[] = [];

  // 1. Base records (partner, notice date, transfer type, amount, new-account flag).
  let idx = 0;
  months.forEach((mo, mi) => {
    const days = businessDaysIn(mo.first, mo.last);
    const fullMonthDays = businessDaysIn(mo.first, dayNum(isoDate(mo.first + 40).slice(0, 8) + '01') - 1).length;
    const growth = 0.82 + (0.18 * mi) / Math.max(1, months.length - 2);
    for (const p of DEMO_PARTNERS) {
      const key = `${p.id}|${mo.y}-${String(mo.m).padStart(2, '0')}`;
      const noise = 0.95 + 0.1 * main.next();
      const fixed = FIXED_VOLUME[key];
      const count =
        fixed ??
        Math.round(
          ((BASE_VOLUME[p.id] ?? 100) * Math.min(1, growth) * (SEASONAL[mo.m - 1] ?? 1) * noise * days.length) /
            fullMonthDays,
        );
      const notices: DayNum[] = [];
      for (let i = 0; i < count; i++) notices.push(main.pick(days));
      notices.sort((a, b) => a - b);
      for (const notice of notices) {
        const transferType = pickTransferType(main, p.product);
        slots.push({
          base: {
            caseRef: makeToken(p.tokenPrefix, `${seed}|case|${idx++}`, refs),
            partnerId: p.id,
            transferType,
            amountCents: pickAmount(main, transferType),
            notice,
            isNew: main.chance(NEW_ACCOUNT_RATE[p.id] ?? 0.05),
          },
          profile: null,
        });
      }
    }
  });

  // 2. Planted failures (dedicated stream so they don't shift other cases).
  const plant = new Rng(`${seed}|plant`);
  const planted: PlantedFailure[] = [];
  const choose = (partner: PartnerId, from: string, to: string, n: number, opts: { isNew?: boolean } = {}): Slot[] => {
    const pool = slots.filter(
      (s) =>
        s.profile === null &&
        s.base.partnerId === partner &&
        inRange(s.base.notice, from, to) &&
        s.base.isNew === (opts.isNew ?? false),
    );
    if (pool.length < n) throw new Error(`not enough ${partner} cases in ${from}..${to} to plant ${n}`);
    const picked = plant.shuffle(pool).slice(0, n);
    for (const s of picked) s.profile = {}; // reserve
    return picked;
  };
  const refsOf = (list: Slot[]) => list.map((s) => s.base.caseRef).sort();
  const sumOf = (list: Slot[]) => list.reduce((a, s) => a + s.base.amountCents, 0);
  const lateBd = () =>
    plant.weighted<number>([
      [1, 35],
      [2, 50],
      [3, 15],
    ]);

  // F1: Kestrel late provisional credit around holidays, Sep–Nov 2026 (41 cases, $18,240.00 total).
  const f1 = [
    ...choose('kestrel', '2026-09-01', '2026-09-04', 2), // Labor Day (Sep 7)
    ...choose('kestrel', '2026-10-05', '2026-10-09', 2), // Columbus Day (Oct 12)
    ...choose('kestrel', '2026-11-02', '2026-11-10', 4), // Veterans Day (Nov 11)
    ...choose('kestrel', '2026-11-16', '2026-11-25', 33), // Thanksgiving (Nov 26)
  ];
  const F1_TOTAL = 1_824_000;
  const raw = f1.map(() => plant.int(15_000, 90_000));
  const rawSum = raw.reduce((a, b) => a + b, 0);
  let acc = 0;
  f1.forEach((s, i) => {
    const amt = i === f1.length - 1 ? F1_TOTAL - acc : Math.round(((raw[i] ?? 0) * F1_TOTAL) / rawSum);
    acc += amt;
    s.base.amountCents = amt;
    s.profile = { pcLateBd: lateBd(), rootCause: HOLIDAY_CALC };
  });
  // F1 (Christmas 2026): notices Dec 11 and Dec 14 whose 10-BD window spans Dec 25; credit lands after the deadline.
  const f1xmas = [
    ...choose('kestrel', '2026-12-11', '2026-12-11', 3),
    ...choose('kestrel', '2026-12-14', '2026-12-14', 3),
  ];
  for (const s of f1xmas) s.profile = { pcLateBd: plant.int(1, 2), rootCause: HOLIDAY_CALC };
  planted.push({
    id: 'F1',
    description:
      'Kestrel provisional credit after the holiday-adjusted 10-business-day deadline (Labor Day, Columbus Day, Veterans Day, Thanksgiving 2026); root cause HOLIDAY-CALC. relatedRefs: Christmas 2026 cases that become late after the history end (Radar first).',
    partnerId: 'kestrel',
    refs: refsOf(f1),
    expectedRule: 'RE2',
    period: { from: '2026-09-01', to: '2026-11-30' },
    totalAmountCents: sumOf(f1),
    relatedRefs: refsOf(f1xmas),
  });

  // F2: Pinecone credit notice missing or late (Oct–Nov 2026 and since Dec 1, 2026).
  const f2early = choose('pinecone', '2026-10-01', '2026-11-20', 3);
  f2early.forEach(
    (s, i) => (s.profile = { pcNotice: i === 0 ? 'missing' : plant.int(3, 6), rootCause: 'TEMPLATE-ERROR' }),
  );
  const f2dec = choose('pinecone', '2026-12-01', '2026-12-04', 5);
  f2dec.forEach((s, i) => (s.profile = { pcAtBd: 2, pcNotice: i < 3 ? 'missing' : 4, rootCause: 'TEMPLATE-ERROR' }));
  const f2 = [...f2early, ...f2dec];
  planted.push({
    id: 'F2',
    description:
      'Pinecone provisional credit given but the credit notice is missing or sent more than 2 business days later.',
    partnerId: 'pinecone',
    refs: refsOf(f2),
    expectedRule: 'RE3',
    period: { from: '2026-10-01', to: '2026-12-04' },
    totalAmountCents: sumOf(f2),
  });

  // F3: Larkspur results notice > 3 business days after the investigation.
  const f3 = choose('larkspur', '2026-10-01', '2026-11-13', 4);
  for (const s of f3) s.profile = { path: 'quick', resultsBd: plant.int(5, 7), rootCause: 'MANUAL-ENTRY' };
  planted.push({
    id: 'F3',
    description: 'Larkspur results notice sent more than 3 business days after the investigation was completed.',
    partnerId: 'larkspur',
    refs: refsOf(f3),
    expectedRule: 'RE4',
    period: { from: '2026-10-01', to: '2026-11-13' },
    totalAmountCents: sumOf(f3),
  });

  // F4: Kestrel error found but the account corrected 3 business days later.
  const f4 = choose('kestrel', '2026-10-01', '2026-11-13', 3);
  for (const s of f4) s.profile = { path: 'quick', correctionBd: 3, rootCause: 'MANUAL-ENTRY' };
  planted.push({
    id: 'F4',
    description: 'Kestrel error determined but the account was corrected 3 business days later (limit: 1).',
    partnerId: 'kestrel',
    refs: refsOf(f4),
    expectedRule: 'RE5',
    period: { from: '2026-10-01', to: '2026-11-13' },
    totalAmountCents: sumOf(f4),
  });

  // F5: Larkspur timeline classification inconsistent with new-account status (transfer within 30 days after the
  // first deposit, 12 CFR 1005.11(c)(3)(i), (c)(3)(ii)(C)).
  const f5new = choose('larkspur', '2026-09-01', '2026-11-13', 4, { isNew: true });
  for (const s of f5new) s.profile = { timeline: 'standard', rootCause: 'ACCOUNT-CLASSIFICATION' };
  const f5old = choose('larkspur', '2026-09-01', '2026-11-13', 2);
  for (const s of f5old)
    s.profile = { timeline: 'extended', pcAtBd: plant.int(13, 16), rootCause: 'ACCOUNT-CLASSIFICATION' };
  const f5 = [...f5new, ...f5old];
  planted.push({
    id: 'F5',
    description:
      'Larkspur timelineApplied inconsistent with new-account status (transfer within 30 days after the first deposit): new-account disputes recorded as standard, and established accounts given the extended (20-business-day) timeline with late provisional credit.',
    partnerId: 'larkspur',
    refs: refsOf(f5),
    expectedRule: 'RE2',
    period: { from: '2026-09-01', to: '2026-11-13' },
    totalAmountCents: sumOf(f5),
  });

  // F6: Pinecone denied as untimely, counting 60 days from the transaction instead of the statement.
  const f6 = choose('pinecone', '2026-10-01', '2026-11-20', 3);
  for (const s of f6) s.profile = { deniedUntimely: 'misapplied', rootCause: 'WINDOW-MISAPPLIED' };
  planted.push({
    id: 'F6',
    description:
      'Pinecone disputes denied as untimely: notice > 60 days after the transaction but within 60 days after the statement was sent.',
    partnerId: 'pinecone',
    refs: refsOf(f6),
    expectedRule: 'RE1',
    period: { from: '2026-10-01', to: '2026-11-20' },
    totalAmountCents: sumOf(f6),
  });

  // F8 cases: Larkspur disputes with no investigation, long open (complaints added below).
  const f8cases = choose('larkspur', '2026-09-08', '2026-09-25', 2);
  f8cases.forEach(
    (s, i) => (s.profile = i === 0 ? { noInvestigation: true, path: 'pc' } : { noInvestigation: true, path: 'quick' }),
  );

  // F9: Pinecone November 2026 timeliness drop (~10% late provisional credit).
  const pnNov = slots.filter(
    (s) => s.base.partnerId === 'pinecone' && inRange(s.base.notice, '2026-11-01', '2026-11-30'),
  );
  const f9 = choose('pinecone', '2026-11-01', '2026-11-30', Math.round(pnNov.length * 0.1));
  for (const s of f9) s.profile = { pcLateBd: plant.int(1, 5), rootCause: 'STAFFING' };
  planted.push({
    id: 'F9',
    description:
      'Pinecone provisional-credit timeliness drops from ~99% (Oct 2026) to ~90% (Nov 2026): KRI breach and month-over-month trend alert.',
    partnerId: 'pinecone',
    refs: refsOf(f9),
    expectedRule: 'KRI',
    period: { from: '2026-11-01', to: '2026-11-30' },
    totalAmountCents: sumOf(f9),
  });

  // F10: prior-year (2025) Kestrel late credits with the same root cause as F1 → repeat finding vs MRA-3.
  const f10 = [
    ...choose('kestrel', '2025-11-17', '2025-11-26', 18), // Thanksgiving 2025 (Nov 27)
    ...choose('kestrel', '2025-12-11', '2025-12-23', 6), // Christmas 2025
  ];
  for (const s of f10) s.profile = { pcLateBd: lateBd(), rootCause: HOLIDAY_CALC };
  planted.push({
    id: 'F10',
    description:
      'Kestrel late provisional credit around Thanksgiving/Christmas 2025 with rootCauseCode HOLIDAY-CALC (the MRA-3 finding); F1 repeats the same rule + root cause in 2026.',
    partnerId: 'kestrel',
    refs: refsOf(f10),
    expectedRule: 'REPEAT',
    period: { from: '2025-11-17', to: '2025-12-23' },
    totalAmountCents: sumOf(f10),
  });

  // 3. Background noise (rare failures) for every other case; build lifecycles with per-case streams.
  const protectAll = D('2026-12-01');
  const disputes: ScheduledCase[] = slots.map((s) => {
    const rng = new Rng(`${seed}|life|${s.base.caseRef}`);
    const eventMinute = rng.int(9 * 60, 17 * 60 - 1);
    const noticeMinute = rng.int(8 * 60, 18 * 60 - 1);
    let profile = s.profile;
    if (profile === null) profile = background(rng, s.base, protectAll);
    return buildCase(rng, s.base, profile, eventMinute, noticeMinute);
  });

  // 4. Complaints (~2–3% of disputes), half linked to a clean dispute of the same partner.
  const complaints = buildComplaints(seed, disputes, months, f8cases, planted);
  disputes.sort((a, b) => cmp(a.c.noticeReceivedDate, b.c.noticeReceivedDate) || cmp(a.c.caseRef, b.c.caseRef));
  complaints.sort((a, b) => cmp(a.c.receivedDate, b.c.receivedDate) || cmp(a.c.complaintRef, b.c.complaintRef));
  planted.sort((a, b) => Number(a.id.slice(1)) - Number(b.id.slice(1)));
  return { seed, disputes, complaints, planted, refs };
}

const cmp = (a: string | null, b: string | null) => ((a ?? '') < (b ?? '') ? -1 : (a ?? '') > (b ?? '') ? 1 : 0);

function background(rng: Rng, base: CaseBase, protectAll: DayNum): Profile {
  const r = rng.next();
  const protectedAll = base.notice >= protectAll;
  const protectedRe2 =
    (base.partnerId === 'kestrel' && base.notice >= D('2026-09-01')) ||
    (base.partnerId === 'pinecone' && inRange(base.notice, '2026-11-01', '2026-11-30')) ||
    (base.partnerId === 'larkspur' && inRange(base.notice, '2026-09-01', '2026-11-30'));
  if (r < 0.002 && !base.isNew) return { deniedUntimely: 'legit' };
  if (r < 0.012) return { withdrawn: true };
  if (protectedAll) return {};
  if (r < 0.021) {
    if (protectedRe2 || base.isNew) return {};
    return { pcLateBd: rng.int(1, 4), rootCause: rng.pick(BACKGROUND_ROOT_CAUSES) };
  }
  if (r < 0.027) return { pcNotice: rng.int(3, 5), rootCause: rng.pick(NOTICE_ROOT_CAUSES) };
  if (r < 0.029) return { pcNotice: 'missing', rootCause: rng.pick(NOTICE_ROOT_CAUSES) };
  if (r < 0.035) return { resultsBd: rng.int(4, 8), rootCause: rng.pick(NOTICE_ROOT_CAUSES) };
  if (r < 0.04) return { correctionBd: rng.int(2, 4), rootCause: 'MANUAL-ENTRY' };
  if (r < 0.046) return { determination: 'no-error', re6Fail: true };
  return {};
}

const CATEGORIES_LINKED = [
  'Unauthorized transactions or other transaction problem',
  'Problem with a purchase shown on your statement',
  'Problem with a company investigation into an existing problem',
] as const;
const CATEGORIES_OTHER = [
  'Managing an account',
  'Fraud or scam',
  'Trouble using your card',
  'Problem getting a card or closing an account',
  'Money was not available when promised',
  'Fees or interest',
] as const;

function buildComplaints(
  seed: string,
  disputes: ScheduledCase[],
  months: { y: number; m: number; first: DayNum; last: DayNum }[],
  f8cases: Slot[],
  planted: PlantedFailure[],
): ScheduledComplaint[] {
  const rng = new Rng(`${seed}|complaints`);
  const taken = new Set<string>();
  const linkedCases = new Set<string>();
  const end = D(HISTORY_END);
  const out: ScheduledComplaint[] = [];
  let idx = 0;
  const byPartnerMonth = new Map<string, ScheduledCase[]>();
  for (const s of disputes) {
    const k = `${s.c.partnerId}|${s.c.noticeReceivedDate?.slice(0, 7)}`;
    let arr = byPartnerMonth.get(k);
    if (!arr) byPartnerMonth.set(k, (arr = []));
    arr.push(s);
  }
  const add = (c: Omit<ComplaintRecord, 'complaintRef'>, minute: number): ComplaintRecord => {
    const rec: ComplaintRecord = { complaintRef: makeToken('CMP', `${seed}|complaint|${idx++}`, taken), ...c };
    out.push({ c: Object.freeze(rec), minute });
    return rec;
  };
  const protectCp = D('2026-09-01');

  for (const mo of months) {
    for (const p of DEMO_PARTNERS) {
      const pool = byPartnerMonth.get(`${p.id}|${isoDate(mo.first).slice(0, 7)}`) ?? [];
      const n = Math.round(pool.length * (0.02 + 0.01 * rng.next()));
      for (let i = 0; i < n; i++) {
        let received: DayNum;
        let linked: string | null = null;
        let category: string;
        const cand = rng.pick(pool);
        if (
          rng.chance(0.5) &&
          !cand.flagged &&
          cand.c.resultsNoticeDate !== null &&
          !linkedCases.has(cand.c.caseRef) &&
          D(cand.c.resultsNoticeDate) + 30 <= end
        ) {
          linked = cand.c.caseRef;
          linkedCases.add(linked);
          received = D(cand.c.resultsNoticeDate) + rng.int(2, 30);
          category = rng.pick(CATEGORIES_LINKED);
        } else {
          received = rng.int(mo.first, mo.last);
          category = rng.pick(CATEGORIES_OTHER);
        }
        const minute = rng.int(8 * 60, 20 * 60 - 1);
        const fail = received < protectCp ? rng.next() : 1;
        let fd: number;
        if (fail < 0.005) fd = rng.int(16, 20);
        else {
          const band = rng.weighted<[number, number]>([
            [[1, 7], 60],
            [[8, 12], 30],
            [[13, 15], 10],
          ]);
          fd = rng.int(band[0], band[1]);
        }
        const type: 'closed' | 'in-progress' = rng.chance(0.55) ? 'closed' : 'in-progress';
        const finalDays =
          type === 'closed' ? fd : fail >= 0.005 && fail < 0.01 ? rng.int(61, 70) : rng.int(Math.max(fd + 1, 20), 58);
        add(
          {
            partnerId: p.id,
            receivedDate: isoDate(received),
            firstResponseDate: isoDate(received + fd),
            firstResponseType: type,
            finalResponseDate: isoDate(received + finalDays),
            linkedCaseRef: linked,
            issueCategory: category,
            status: 'closed',
          },
          minute,
        );
      }
    }
  }

  // F7: Kestrel CFPB complaints answered late (CP1 day 19; CP2 final day 75 / day 68).
  const f7: ComplaintRecord[] = [];
  const at = (from: string, days: number) => isoDate(D(from) + days);
  f7.push(
    add(
      {
        partnerId: 'kestrel',
        receivedDate: '2026-10-01',
        firstResponseDate: at('2026-10-01', 19),
        firstResponseType: 'in-progress',
        finalResponseDate: at('2026-10-01', 75),
        linkedCaseRef: null,
        issueCategory: 'Problem with a company investigation into an existing problem',
        status: 'closed',
      },
      9 * 60 + 30,
    ),
    add(
      {
        partnerId: 'kestrel',
        receivedDate: '2026-10-19',
        firstResponseDate: at('2026-10-19', 17),
        firstResponseType: 'closed',
        finalResponseDate: at('2026-10-19', 17),
        linkedCaseRef: null,
        issueCategory: 'Trouble using your card',
        status: 'closed',
      },
      11 * 60,
    ),
    add(
      {
        partnerId: 'kestrel',
        receivedDate: '2026-10-06',
        firstResponseDate: at('2026-10-06', 9),
        firstResponseType: 'in-progress',
        finalResponseDate: at('2026-10-06', 68),
        linkedCaseRef: null,
        issueCategory: 'Managing an account',
        status: 'closed',
      },
      14 * 60,
    ),
  );
  planted.push({
    id: 'F7',
    description:
      'Kestrel CFPB complaints: first response on day 19 and final response on day 75 (CP1 + CP2), first response on day 17 (CP1), final response on day 68 (CP2).',
    partnerId: 'kestrel',
    refs: f7.map((c) => c.complaintRef).sort(),
    expectedRule: 'CP1',
    period: { from: '2026-10-01', to: '2026-10-19' },
  });

  // F8: Larkspur complaints about disputes whose case shows no investigation (long open).
  const f8: ComplaintRecord[] = f8cases.map((s, i) =>
    add(
      {
        partnerId: 'larkspur',
        receivedDate: i === 0 ? '2026-10-26' : '2026-11-09',
        firstResponseDate: i === 0 ? '2026-11-03' : '2026-11-16',
        firstResponseType: 'in-progress',
        finalResponseDate: null,
        linkedCaseRef: s.base.caseRef,
        issueCategory: 'Problem with a company investigation into an existing problem',
        status: 'open',
      },
      10 * 60,
    ),
  );
  planted.push({
    id: 'F8',
    description:
      'Larkspur CFPB complaints linked to dispute cases with no investigation recorded (investigationCompletedDate null, open well past 45 days).',
    partnerId: 'larkspur',
    refs: f8.map((c) => c.complaintRef).sort(),
    expectedRule: 'CP3',
    period: { from: '2026-10-26', to: '2026-11-09' },
    relatedRefs: f8cases.map((s) => s.base.caseRef).sort(),
  });
  return out;
}

/** Due date helper used by the live feed and tests: notice + n business days. */
export function dueAfter(notice: DayNum, bd: number): DayNum {
  return addBusinessDays(notice, bd);
}
