// Time-driven live feed: cases "arrive" at deterministic instants after the history end, as a pure
// function of the clock. Each business hour (9:00–17:00 America/New_York) is a slot seeded by
// (seed, partner, slot start), so any instant can be recomputed after a restart.
import { DEMO_PARTNERS, type DisputeCase } from '@regtrail/contracts';
import { addBusinessDays, isBusinessDay, isHoliday } from './calendar.js';
import { disputeAsOf } from './asof.js';
import { localInstant } from './clock.js';
import { buildCase, pickAmount, pickTransferType, type Profile, type ScheduledCase } from './lifecycle.js';
import { DEMO_SEED, HOLIDAY_CALC, LIVE_START, makeToken } from './history.js';
import { getHistory } from './store.js';
import { Rng } from './prng.js';

const HOUR = 3_600_000;
/** Seconds between arrivals per partner (min, max). */
const GAP_SECONDS: Record<string, readonly [number, number]> = {
  kestrel: [180, 420],
  pinecone: [240, 540],
  larkspur: [360, 720],
};

interface LiveState {
  /** Generated slots in chronological order. */
  slots: { startMs: number; cases: ScheduledCase[] }[];
  nextSlotMs: number;
  taken: Set<string>;
}

const states = new Map<string, LiveState>();

function state(seed: string): LiveState {
  let s = states.get(seed);
  if (!s) {
    s = { slots: [], nextSlotMs: Date.parse(LIVE_START), taken: new Set(getHistory(seed).refs) };
    states.set(seed, s);
  }
  return s;
}

function windowSpansHoliday(notice: number, due: number): boolean {
  for (let d = notice + 1; d <= due; d++) if (isHoliday(d)) return true;
  return false;
}

function liveProfile(rng: Rng, partnerId: string, notice: number, isNew: boolean): Profile {
  if (partnerId === 'pinecone' && rng.chance(0.12)) {
    // Deliberately slow: provisional credit near or after day 10 → Deadline Radar items.
    const bd = rng.weighted<number>([
      [9, 50],
      [10, 20],
      [11, 15],
      [12, 15],
    ]);
    return bd > (isNew ? 20 : 10) ? { pcAtBd: bd, rootCause: 'STAFFING' } : { pcAtBd: bd };
  }
  if (
    partnerId === 'kestrel' &&
    !isNew &&
    windowSpansHoliday(notice, addBusinessDays(notice, 10)) &&
    rng.chance(0.05)
  ) {
    // The HOLIDAY-CALC defect is still live around Christmas / New Year.
    return { pcLateBd: rng.int(1, 2), rootCause: HOLIDAY_CALC };
  }
  return {};
}

function computeSlot(seed: string, st: LiveState, startMs: number): ScheduledCase[] {
  const local = localInstant(startMs);
  if (!isBusinessDay(local.day) || local.minute < 9 * 60 || local.minute >= 17 * 60) return [];
  const arrivals: { t: number; partnerId: string; prefix: string; product: string }[] = [];
  for (const p of DEMO_PARTNERS) {
    const [lo, hi] = GAP_SECONDS[p.id] ?? [600, 1200];
    const rng = new Rng(`${seed}|live|${p.id}|${startMs}`);
    for (let t = startMs + rng.int(0, hi) * 1000; t < startMs + HOUR; t += rng.int(lo, hi) * 1000) {
      arrivals.push({ t, partnerId: p.id, prefix: p.tokenPrefix, product: p.product });
    }
  }
  arrivals.sort((a, b) => a.t - b.t || (a.partnerId < b.partnerId ? -1 : 1));
  return arrivals.map((a) => {
    const rng = new Rng(`${seed}|live-case|${a.partnerId}|${a.t}`);
    const transferType = pickTransferType(rng, a.product);
    const isNew = rng.chance(0.05);
    const base = {
      caseRef: makeToken(a.prefix, `${seed}|live|${a.partnerId}|${a.t}`, st.taken),
      partnerId: a.partnerId,
      transferType,
      amountCents: pickAmount(rng, transferType),
      notice: local.day,
      isNew,
    };
    const noticeMinute = local.minute + Math.floor((a.t - startMs) / 60_000);
    const eventMinute = rng.int(9 * 60, 17 * 60 - 1);
    return buildCase(rng, base, liveProfile(rng, a.partnerId, base.notice, isNew), eventMinute, noticeMinute);
  });
}

/** All scheduled live cases with arrival slot starting at or before `untilMs` (cached, chronological). */
export function liveScheduled(untilMs: number, seed: string = DEMO_SEED): ScheduledCase[] {
  const st = state(seed);
  while (st.nextSlotMs <= untilMs) {
    st.slots.push({ startMs: st.nextSlotMs, cases: computeSlot(seed, st, st.nextSlotMs) });
    st.nextSlotMs += HOUR;
  }
  const out: ScheduledCase[] = [];
  for (const slot of st.slots) {
    if (slot.startMs > untilMs) break;
    out.push(...slot.cases);
  }
  return out;
}

/**
 * Cases that arrived between LIVE_START and `asOf`, with lifecycle fields filled only for events
 * dated on or before `asOf` (pure function of the clock; same instant → same output).
 */
export function liveFeed(asOf: Date | string, seed: string = DEMO_SEED): DisputeCase[] {
  const at = localInstant(asOf);
  const out: DisputeCase[] = [];
  for (const s of liveScheduled(at.ms, seed)) {
    const v = disputeAsOf(s, at);
    if (v) out.push(v);
  }
  return out;
}

/** Test hook: drop cached live slots (simulates a process restart). */
export function resetLiveCache(): void {
  states.clear();
}
