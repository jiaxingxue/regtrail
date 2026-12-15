import { describe, expect, it, beforeAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Ajv2020 from 'ajv/dist/2020.js';
import * as prettier from 'prettier';
import { DEMO_INSTITUTION, DEMO_PARTNERS, LABELS, type DisputeCase } from '@regtrail/contracts';
import {
  createDemoConnector,
  demoSnapshot,
  generateHistory,
  liveFeed,
  plantedFailures,
  toCsv,
  complaintsToCsv,
  DEMO_GENERATOR_VERSION,
  DEMO_MAPPING,
  DEMO_SCENARIO,
  DEMO_SEED,
  HISTORY_END,
  LIVE_START,
  PLANTED_FAILURES,
  type PlantedFailure,
} from '@regtrail/runner/demo';
import { buildHistory } from './history.js';
import { resetHistoryCache } from './store.js';
import { resetLiveCache } from './live.js';
import { canonicalJson, sha256Hex } from './prng.js';
import { frbHolidays, isBusinessDay, isoDate } from './calendar.js';
import { localInstant } from './clock.js';
import {
  addBusinessDays,
  businessDaysBetween,
  cp1Days,
  cp2Days,
  dayNum,
  isNewAccount,
  re1Misapplied,
  re2,
  re3,
  re4,
  re5,
} from './verify.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '../../..');
const dataDir = path.join(here, 'data');
const WRITE = process.env.REGTRAIL_WRITE_DEMO_FILES === '1';

/** History as it stood at the end of Dec 14, 2026 (ET). */
const AS_OF_END = LIVE_START;
const END_DAY = dayNum(HISTORY_END) + 1;

let snapshot: ReturnType<typeof demoSnapshot>;
let byRef: Map<string, DisputeCase>;
beforeAll(() => {
  snapshot = demoSnapshot(AS_OF_END);
  byRef = new Map(snapshot.disputes.map((c) => [c.caseRef, c]));
});

function planted(id: PlantedFailure['id']): PlantedFailure {
  const f = PLANTED_FAILURES.find((p) => p.id === id);
  if (!f) throw new Error(`missing ${id}`);
  return f;
}
const caseOf = (ref: string): DisputeCase => {
  const c = byRef.get(ref);
  if (!c) throw new Error(`missing case ${ref}`);
  return c;
};
const month = (c: DisputeCase) => c.noticeReceivedDate!.slice(0, 7);

function passRate(cases: DisputeCase[], rule: typeof re2, asOfDay: number) {
  let pass = 0;
  let fail = 0;
  for (const c of cases) {
    const r = rule(c, asOfDay);
    if (r === 'pass') pass++;
    else if (r === 'fail') fail++;
  }
  return { pass, fail, rate: pass / (pass + fail) };
}

describe('private calendar helper', () => {
  it('computes FRB holidays with Sunday→Monday and no Saturday observance', () => {
    const y26 = frbHolidays(2026).map((h) => isoDate(h.day));
    expect(y26).toContain('2026-11-26'); // Thanksgiving
    expect(y26).toContain('2026-12-25');
    expect(y26).toContain('2026-11-11');
    expect(y26).not.toContain('2026-07-03'); // Jul 4 2026 is a Saturday: not observed
    expect(frbHolidays(2023).map((h) => isoDate(h.day))).toContain('2023-01-02'); // Sunday → Monday
    expect(frbHolidays(2022).map((h) => isoDate(h.day))).toContain('2022-12-26');
    expect(frbHolidays(2027).map((h) => isoDate(h.day))).not.toContain('2027-12-24');
    for (let y = 2022; y <= 2027; y++) expect(frbHolidays(y).length).toBeGreaterThanOrEqual(9);
  });

  it('adds business days across Thanksgiving and Christmas 2026', () => {
    expect(isoDate(addBusinessDays(dayNum('2026-11-16'), 10))).toBe('2026-12-01');
    expect(isoDate(addBusinessDays(dayNum('2026-12-14'), 10))).toBe('2026-12-29');
    expect(isoDate(addBusinessDays(dayNum('2026-12-31'), 1))).toBe('2027-01-04');
    expect(businessDaysBetween(dayNum('2026-11-16'), dayNum('2026-12-03'))).toBe(12);
    expect(isBusinessDay(dayNum('2026-11-26'))).toBe(false);
  });
});

describe('history generator', () => {
  it('is deterministic: same seed → byte-identical canonical JSON hash', () => {
    const a = buildHistory(DEMO_SEED);
    const b = buildHistory(DEMO_SEED);
    const ha = sha256Hex(canonicalJson({ d: a.disputes.map((s) => s.c), c: a.complaints.map((s) => s.c) }));
    const hb = sha256Hex(canonicalJson({ d: b.disputes.map((s) => s.c), c: b.complaints.map((s) => s.c) }));
    expect(ha).toBe(hb);
    const viaApi = generateHistory();
    expect(sha256Hex(canonicalJson({ d: viaApi.disputes, c: viaApi.complaints }))).toBe(ha);
    // Pinned for generator version 1.1.0 — bump DEMO_GENERATOR_VERSION and this hash together.
    expect(DEMO_GENERATOR_VERSION).toBe('1.1.0');
    expect(ha).toBe(GOLDEN_HASH);
  });

  it('a different seed gives different data', () => {
    const other = buildHistory('another-seed');
    expect(other.disputes[0]!.c.caseRef).not.toBe(generateHistory().disputes[0]!.caseRef);
  });

  it('generates ≥ 50k disputes in < 5 s, Kestrel largest, ~2–3% complaints', () => {
    const t0 = performance.now();
    const h = buildHistory('timing-seed');
    const ms = performance.now() - t0;
    expect(ms).toBeLessThan(5000);
    const { disputes, complaints } = generateHistory();
    expect(disputes.length).toBeGreaterThanOrEqual(50_000);
    expect(h.disputes.length).toBeGreaterThanOrEqual(50_000);
    const count = (id: string) => disputes.filter((c) => c.partnerId === id).length;
    expect(count('kestrel')).toBeGreaterThan(count('pinecone'));
    expect(count('pinecone')).toBeGreaterThan(count('larkspur'));
    const ratio = complaints.length / disputes.length;
    expect(ratio).toBeGreaterThan(0.02);
    expect(ratio).toBeLessThan(0.03);
    expect(complaints.filter((c) => c.linkedCaseRef !== null).length).toBeGreaterThan(200);
    const notices = disputes.map((c) => c.noticeReceivedDate!).sort();
    expect(notices[0]! >= '2022-12-01').toBe(true);
    expect(notices[0]! <= '2022-12-02').toBe(true);
    expect(notices.at(-1)).toBe(HISTORY_END);
  });

  it('uses unique tokenized refs and no consumer identifiers', () => {
    const { disputes, complaints } = generateHistory();
    const refs = new Set(disputes.map((c) => c.caseRef));
    expect(refs.size).toBe(disputes.length);
    expect(new Set(complaints.map((c) => c.complaintRef)).size).toBe(complaints.length);
    const prefix = Object.fromEntries(DEMO_PARTNERS.map((p) => [p.id, p.tokenPrefix]));
    for (const c of disputes) expect(c.caseRef.startsWith(`${prefix[c.partnerId]}-`)).toBe(true);
    for (const c of complaints) {
      expect(c.complaintRef).toMatch(/^CMP-[0-9a-f]{6}$/);
      if (c.linkedCaseRef) expect(refs.has(c.linkedCaseRef)).toBe(true);
    }
    const blob = JSON.stringify({ disputes, complaints });
    expect(blob).not.toMatch(/\d{13,19}/); // PAN-like
    expect(blob).not.toMatch(/@/); // emails
    expect(DEMO_INSTITUTION).toBe('Ridgeline Community Bank');
  });

  it('has a realistic mix (new accounts ~5%, channels, determinations ~60/40, statement gaps)', () => {
    const { disputes } = generateHistory();
    const n = disputes.length;
    const newRate = disputes.filter(isNewAccount).length / n;
    expect(newRate).toBeGreaterThan(0.03);
    expect(newRate).toBeLessThan(0.08);
    const oral = disputes.filter((c) => c.noticeChannel === 'oral').length / n;
    expect(oral).toBeGreaterThan(0.35);
    expect(oral).toBeLessThan(0.55);
    const decided = disputes.filter((c) => c.disposition === 'corrected' || c.disposition === 'denied-no-error');
    const err = decided.filter((c) => c.determination === 'error').length / decided.length;
    expect(err).toBeGreaterThan(0.55);
    expect(err).toBeLessThan(0.65);
    const gaps = disputes
      .filter((c) => !isNewAccount(c))
      .map((c) => dayNum(c.noticeReceivedDate!) - dayNum(c.statementSentDate!));
    const typical = gaps.filter((g) => g >= 5 && g <= 50).length / gaps.length;
    expect(typical).toBeGreaterThan(0.9);
    for (const c of disputes) {
      expect(c.transactionDate <= c.statementSentDate!).toBe(true);
      expect(c.statementSentDate! < c.noticeReceivedDate!).toBe(true);
      expect(isBusinessDay(dayNum(c.noticeReceivedDate!))).toBe(true);
      expect(c.timelineApplied === 'extended').toBe(isNewAccount(c) !== PLANTED_F5_REFS.has(c.caseRef));
    }
    const types = new Set(disputes.filter((c) => c.partnerId === 'pinecone').map((c) => c.transferType));
    expect(types.has('p2p')).toBe(true);
  });

  it('v1.1 fields: first deposit on/after opening and before the transfer; written confirmation only for oral notices', () => {
    const { disputes } = generateHistory();
    const flagged = new Set(PLANTED_FAILURES.flatMap((f) => f.refs));
    let exceptionCases = 0;
    for (const c of disputes) {
      expect(c.firstDepositDate! >= c.accountOpenedDate!).toBe(true);
      expect(c.firstDepositDate! <= c.transactionDate).toBe(true);
      if (c.noticeChannel !== 'oral') {
        expect(c.writtenConfirmationRequested).toBeNull();
        expect(c.writtenConfirmationReceivedDate).toBeNull();
        continue;
      }
      expect(typeof c.writtenConfirmationRequested).toBe('boolean');
      if (!c.writtenConfirmationRequested) expect(c.writtenConfirmationReceivedDate).toBeNull();
      const n = dayNum(c.noticeReceivedDate!);
      const got = c.writtenConfirmationReceivedDate;
      const late = c.writtenConfirmationRequested && (got === null || dayNum(got) > addBusinessDays(n, 10));
      if (!late) continue;
      // Written-confirmation exception cases are compliant established-account cases only, so the exception never
      // changes an RE2 outcome (provisional credit or determination is within 10 business days anyway).
      exceptionCases++;
      expect(isNewAccount(c)).toBe(false);
      expect(flagged.has(c.caseRef)).toBe(false);
      const pc = c.provisionalCreditDate ? dayNum(c.provisionalCreditDate) : null;
      const done = c.investigationCompletedDate ? dayNum(c.investigationCompletedDate) : null;
      const due = addBusinessDays(n, 10);
      expect((pc !== null && pc <= due) || (done !== null && done <= due)).toBe(true);
    }
    expect(exceptionCases).toBeGreaterThan(100);
  });

  it('is mostly compliant outside the planted windows (97–99.5% on time)', () => {
    const asOf = END_DAY;
    const normal = snapshot.disputes.filter(
      (c) => c.noticeReceivedDate! >= '2023-01-01' && c.noticeReceivedDate! < '2025-10-01',
    );
    for (const rule of [re2, re3, re4, re5]) {
      const r = passRate(normal, rule, asOf);
      expect(r.rate).toBeGreaterThan(0.97);
      expect(r.rate).toBeLessThan(0.997);
    }
  });

  it('validates against contracts/population.schema.json (history, snapshot and live feed)', () => {
    const schema = JSON.parse(fs.readFileSync(path.join(repoRoot, 'contracts/population.schema.json'), 'utf8'));
    const ajv = new Ajv2020({ strict: false, allErrors: true });
    const validate = ajv.compile(schema);
    const h = generateHistory();
    const sets = [
      h,
      snapshot,
      demoSnapshot('2025-06-01T15:00:00Z'),
      { disputes: liveFeed('2026-12-21T18:00:00Z'), complaints: [] },
    ];
    for (const s of sets) {
      const ok = validate({ disputes: s.disputes, complaints: s.complaints });
      expect(validate.errors ?? []).toEqual([]);
      expect(ok).toBe(true);
    }
  });
});

const PLANTED_F5_REFS = new Set(PLANTED_FAILURES.find((p) => p.id === 'F5')?.refs ?? []);

describe('planted failures F1–F10', () => {
  it('manifest is complete and matches the generator (static copy for DEMO_SEED)', () => {
    expect(PLANTED_FAILURES.map((f) => f.id)).toEqual(['F1', 'F2', 'F3', 'F4', 'F5', 'F6', 'F7', 'F8', 'F9', 'F10']);
    expect(JSON.parse(JSON.stringify(plantedFailures()))).toEqual(JSON.parse(JSON.stringify(PLANTED_FAILURES)));
    for (const f of PLANTED_FAILURES) expect(f.refs.length).toBeGreaterThan(0);
  });

  it('F1: 41 Kestrel late provisional credits Sep–Nov 2026, $18,240.00, holiday-adjusted deadline missed', () => {
    const f = planted('F1');
    expect(f.refs).toHaveLength(41);
    expect(f.totalAmountCents).toBe(1_824_000);
    let sum = 0;
    for (const ref of f.refs) {
      const c = caseOf(ref);
      sum += c.amountCents;
      expect(c.partnerId).toBe('kestrel');
      expect(c.noticeReceivedDate! >= '2026-09-01' && c.noticeReceivedDate! <= '2026-11-30').toBe(true);
      const due = addBusinessDays(dayNum(c.noticeReceivedDate!), 10);
      const pc = dayNum(c.provisionalCreditDate!);
      expect(pc).toBeGreaterThan(due);
      expect(c.provisionalCreditAmountCents).toBe(c.amountCents);
      expect(re2(c, END_DAY)).toBe('fail');
      expect(re3(c, END_DAY)).not.toBe('fail');
      expect(c.rootCauseCode).toBe('HOLIDAY-CALC');
      // a holiday falls inside the 10-business-day window
      const window = frbHolidays(2026).filter((h) => h.day > dayNum(c.noticeReceivedDate!) && h.day <= due);
      expect(window.length).toBeGreaterThan(0);
    }
    expect(sum).toBe(1_824_000);
    const thanksgiving = f.refs.filter((r) => {
      const n = caseOf(r).noticeReceivedDate!;
      return n >= '2026-11-16' && n <= '2026-11-25';
    });
    expect(thanksgiving.length).toBe(33);
  });

  it('F1 lookback: Kestrel RE2 failures with notices Sep–Nov 2026 are exactly the F1 refs', () => {
    const kst = snapshot.disputes.filter(
      (c) =>
        c.partnerId === 'kestrel' && c.noticeReceivedDate! >= '2026-09-01' && c.noticeReceivedDate! <= '2026-11-30',
    );
    const fails = kst
      .filter((c) => re2(c, END_DAY) === 'fail')
      .map((c) => c.caseRef)
      .sort();
    expect(fails).toEqual(planted('F1').refs);
  });

  it('F1 Christmas 2026 cases: open on Dec 15, late after the holiday-adjusted deadline as the clock runs', () => {
    const f = planted('F1');
    expect(f.relatedRefs?.length).toBe(6);
    const full = new Map(generateHistory().disputes.map((c) => [c.caseRef, c]));
    for (const ref of f.relatedRefs!) {
      const sched = full.get(ref)!;
      const due = addBusinessDays(dayNum(sched.noticeReceivedDate!), 10);
      expect(frbHolidays(2026).some((h) => isoDate(h.day) === '2026-12-25' && h.day <= due)).toBe(true);
      expect(dayNum(sched.provisionalCreditDate!)).toBeGreaterThan(due);
      const now = caseOf(ref);
      expect(now.provisionalCreditDate).toBeNull();
      expect(now.status).toBe('open');
      expect(now.rootCauseCode).toBeNull();
      const later = demoSnapshot('2027-01-08T20:00:00Z', DEMO_SEED, { partners: ['kestrel'] }).disputes.find(
        (c) => c.caseRef === ref,
      )!;
      expect(re2(later, dayNum('2027-01-08'))).toBe('fail');
      expect(later.rootCauseCode).toBe('HOLIDAY-CALC');
    }
  });

  it('F2: provisional credit notice missing or > 2 business days late (Pinecone, incl. since Dec 1)', () => {
    const f = planted('F2');
    for (const ref of f.refs) {
      const c = caseOf(ref);
      expect(c.partnerId).toBe('pinecone');
      expect(re3(c, END_DAY)).toBe('fail');
      expect(re2(c, END_DAY)).not.toBe('fail');
    }
    expect(f.refs.filter((r) => caseOf(r).noticeReceivedDate! >= '2026-12-01').length).toBe(5);
    expect(f.refs.some((r) => caseOf(r).provisionalCreditNoticeDate === null)).toBe(true);
    expect(f.refs.some((r) => caseOf(r).provisionalCreditNoticeDate !== null)).toBe(true);
    // Since Dec 1, the only Pinecone RE3 failures are the planted ones.
    const dec = snapshot.disputes.filter((c) => c.partnerId === 'pinecone' && c.noticeReceivedDate! >= '2026-12-01');
    expect(
      dec
        .filter((c) => re3(c, END_DAY) === 'fail')
        .map((c) => c.caseRef)
        .sort(),
    ).toEqual(f.refs.filter((r) => caseOf(r).noticeReceivedDate! >= '2026-12-01'));
  });

  it('F3: results notice > 3 business days after completion', () => {
    for (const ref of planted('F3').refs) {
      const c = caseOf(ref);
      expect(businessDaysBetween(dayNum(c.investigationCompletedDate!), dayNum(c.resultsNoticeDate!))).toBeGreaterThan(
        3,
      );
      expect(re4(c, END_DAY)).toBe('fail');
    }
  });

  it('F4: error corrected 3 business days after the determination', () => {
    for (const ref of planted('F4').refs) {
      const c = caseOf(ref);
      expect(c.determination).toBe('error');
      expect(businessDaysBetween(dayNum(c.investigationCompletedDate!), dayNum(c.correctionDate!))).toBe(3);
      expect(re5(c, END_DAY)).toBe('fail');
      expect(re2(c, END_DAY)).toBe('pass');
    }
  });

  it('F5: timelineApplied inconsistent with new-account status', () => {
    const f = planted('F5');
    let newStd = 0;
    let oldExt = 0;
    for (const ref of f.refs) {
      const c = caseOf(ref);
      const isNew = isNewAccount(c);
      expect(isNew).toBe(c.timelineApplied !== 'extended');
      if (isNew) newStd++;
      else {
        oldExt++;
        expect(re2(c, END_DAY)).toBe('fail'); // extended timeline used on an established account → late credit
      }
    }
    expect(newStd).toBe(4);
    expect(oldExt).toBe(2);
  });

  it('F6: denied untimely though within 60 days of the statement (> 60 days after the transaction)', () => {
    for (const ref of planted('F6').refs) {
      const c = caseOf(ref);
      expect(c.disposition).toBe('denied-untimely');
      expect(re1Misapplied(c)).toBe(true);
    }
    const legit = snapshot.disputes.filter((c) => c.disposition === 'denied-untimely' && !re1Misapplied(c));
    expect(legit.length).toBeGreaterThan(0);
    const misapplied = snapshot.disputes
      .filter(re1Misapplied)
      .map((c) => c.caseRef)
      .sort();
    expect(misapplied).toEqual(planted('F6').refs);
  });

  it('F7: CFPB first response on day 19 and final response on day 75 (plus day 17 / day 68)', () => {
    const all = generateHistory().complaints;
    const f = planted('F7');
    const recs = f.refs.map((r) => all.find((c) => c.complaintRef === r)!);
    const days = recs.map((c) => [cp1Days(c), cp2Days(c)]);
    expect(days).toContainEqual([19, 75]);
    expect(days).toContainEqual([17, 17]);
    expect(days).toContainEqual([9, 68]);
    for (const c of recs)
      expect(cp1Days(c)! > 15 || (c.firstResponseType === 'in-progress' && cp2Days(c)! > 60)).toBe(true);
    // Q4 2026: the planted complaints are the only late ones.
    const q4 = snapshot.complaints.filter((c) => c.receivedDate >= '2026-10-01');
    const late = q4.filter(
      (c) =>
        (cp1Days(c) ?? 0) > 15 ||
        (c.firstResponseType === 'in-progress' && c.finalResponseDate !== null && cp2Days(c)! > 60),
    );
    expect(late.map((c) => c.complaintRef).sort()).toEqual(
      f.refs.filter((r) => late.some((c) => c.complaintRef === r)),
    );
    expect(late.length).toBeGreaterThanOrEqual(2);
  });

  it('F8: complaint linked to a dispute with no investigation, long open', () => {
    const f = planted('F8');
    for (const ref of f.refs) {
      const cmp = snapshot.complaints.find((c) => c.complaintRef === ref)!;
      expect(cmp.linkedCaseRef).not.toBeNull();
      const c = caseOf(cmp.linkedCaseRef!);
      expect(c.investigationCompletedDate).toBeNull();
      expect(c.status).toBe('open');
      expect(END_DAY - dayNum(c.noticeReceivedDate!)).toBeGreaterThan(60);
      expect(f.relatedRefs).toContain(c.caseRef);
    }
  });

  it('F9 / KRI story: Pinecone RE2 Oct ~99% → Nov ~90%; Kestrel Nov ≈ 93% vs 98%', () => {
    const rate = (partner: string, m: string) =>
      passRate(
        snapshot.disputes.filter((c) => c.partnerId === partner && month(c) === m),
        re2,
        END_DAY,
      );
    const pOct = rate('pinecone', '2026-10');
    const pNov = rate('pinecone', '2026-11');
    expect(pOct.rate).toBeGreaterThan(0.985);
    expect(pNov.rate).toBeGreaterThan(0.88);
    expect(pNov.rate).toBeLessThan(0.92);
    expect((pOct.rate - pNov.rate) * 100).toBeGreaterThan(5);
    const kNov = rate('kestrel', '2026-11');
    expect(kNov.fail).toBe(37);
    expect(kNov.rate).toBeGreaterThan(0.925);
    expect(kNov.rate).toBeLessThan(0.935);
    for (const m of ['2026-09', '2026-10']) expect(rate('kestrel', m).rate).toBeGreaterThan(0.98);
    for (const ref of planted('F9').refs) {
      const c = caseOf(ref);
      expect(month(c)).toBe('2026-11');
      expect(re2(c, END_DAY)).toBe('fail');
    }
    const pnFails = snapshot.disputes
      .filter((c) => c.partnerId === 'pinecone' && month(c) === '2026-11' && re2(c, END_DAY) === 'fail')
      .map((c) => c.caseRef)
      .sort();
    expect(pnFails).toEqual(planted('F9').refs);
  });

  it('F10: 2025 Kestrel late credits share HOLIDAY-CALC with F1 (repeat finding)', () => {
    const f = planted('F10');
    for (const ref of f.refs) {
      const c = caseOf(ref);
      expect(c.partnerId).toBe('kestrel');
      expect(c.noticeReceivedDate!.startsWith('2025-')).toBe(true);
      expect(re2(c, END_DAY)).toBe('fail');
      expect(c.rootCauseCode).toBe('HOLIDAY-CALC');
    }
    // HOLIDAY-CALC appears only on F1/F10 cases (history) in both years.
    const holiday = snapshot.disputes
      .filter((c) => c.rootCauseCode === 'HOLIDAY-CALC')
      .map((c) => c.caseRef)
      .sort();
    expect(holiday).toEqual([...planted('F1').refs, ...f.refs].sort());
  });
});

describe('point-in-time (asOf) views', () => {
  it('hides lifecycle events dated after asOf', () => {
    const ref = planted('F1').refs.find((r) => caseOf(r).noticeReceivedDate === '2026-11-16') ?? planted('F1').refs[0]!;
    const final = caseOf(ref);
    const pcDay = dayNum(final.provisionalCreditDate!);
    const before = demoSnapshot(`${isoDate(pcDay - 1)}T23:00:00Z`, DEMO_SEED, { partners: ['kestrel'] }).disputes.find(
      (c) => c.caseRef === ref,
    )!;
    expect(before.provisionalCreditDate).toBeNull();
    expect(before.status).toBe('open');
    expect(before.determination).toBe('pending');
    expect(before.rootCauseCode).toBeNull();
    const after = demoSnapshot(`${isoDate(pcDay + 1)}T23:00:00Z`, DEMO_SEED, { partners: ['kestrel'] }).disputes.find(
      (c) => c.caseRef === ref,
    )!;
    expect(after.provisionalCreditDate).toBe(final.provisionalCreditDate);
    expect(after.rootCauseCode).toBe('HOLIDAY-CALC');
    // cases noticed after asOf don't exist yet
    const early = demoSnapshot('2023-01-01T12:00:00Z');
    expect(early.disputes.every((c) => c.noticeReceivedDate! <= '2023-01-01')).toBe(true);
    expect(early.disputes.length).toBeGreaterThan(500);
  });
});

describe('live feed', () => {
  it('is empty before the history end and grows with the clock', () => {
    expect(liveFeed('2026-12-14T20:00:00Z')).toEqual([]);
    expect(liveFeed(LIVE_START)).toEqual([]);
    const a = liveFeed('2026-12-15T15:00:00Z'); // 10:00 ET
    const b = liveFeed('2026-12-15T20:00:00Z'); // 15:00 ET
    const c = liveFeed('2026-12-18T21:00:00Z');
    expect(a.length).toBeGreaterThan(5);
    expect(b.length).toBeGreaterThan(a.length);
    expect(c.length).toBeGreaterThan(b.length);
    // earlier arrivals are a prefix (by ref) of later ones
    const bRefs = new Set(b.map((x) => x.caseRef));
    for (const x of a) expect(bRefs.has(x.caseRef)).toBe(true);
    for (const x of c) {
      const li = localInstant(`${x.noticeReceivedDate}T17:00:00Z`);
      expect(isBusinessDay(li.day)).toBe(true);
      expect(x.noticeReceivedDate! >= '2026-12-15').toBe(true);
    }
    // weekend: nothing new arrives
    expect(liveFeed('2026-12-19T20:00:00Z').length).toBe(liveFeed('2026-12-21T05:00:00Z').length);
  });

  it('same instant → same output, also after a simulated restart', () => {
    const t = '2026-12-17T19:37:00Z';
    const first = canonicalJson(liveFeed(t));
    expect(canonicalJson(liveFeed(new Date(t)))).toBe(first);
    resetLiveCache();
    resetHistoryCache();
    expect(canonicalJson(liveFeed(t))).toBe(first);
  });

  it('fills lifecycle fields over time and produces Radar candidates (Pinecone slow credits)', () => {
    const early = liveFeed('2026-12-15T22:00:00Z');
    const later = new Map(liveFeed('2027-01-15T22:00:00Z').map((c) => [c.caseRef, c]));
    expect(early.every((c) => c.provisionalCreditDate === null && c.investigationCompletedDate === null)).toBe(true);
    const progressed = early.filter(
      (c) => later.get(c.caseRef)?.provisionalCreditDate || later.get(c.caseRef)?.investigationCompletedDate,
    );
    expect(progressed.length / early.length).toBeGreaterThan(0.9);
    // On Dec 29 (ET midday), some Pinecone cases still lack provisional credit with ≤ 2 business days left (or overdue).
    const at = localInstant('2026-12-29T17:00:00Z');
    const open = liveFeed('2026-12-29T17:00:00Z').filter(
      (c) => c.partnerId === 'pinecone' && c.provisionalCreditDate === null && c.investigationCompletedDate === null,
    );
    const radar = open.filter((c) => {
      const due = addBusinessDays(dayNum(c.noticeReceivedDate!), isNewAccount(c) ? 20 : 10);
      return businessDaysBetween(at.day, due) <= 2;
    });
    expect(radar.length).toBeGreaterThan(0);
  });
});

describe('DemoConnector', () => {
  it('describes itself and loads filtered populations', async () => {
    const conn = createDemoConnector();
    expect(conn.kind).toBe('demo');
    const d = await conn.describe();
    expect(d.sourceId).toBe(`demo:ridgeline:${DEMO_GENERATOR_VERSION}:${DEMO_SEED}`);
    expect(d.mappingHash).toMatch(/^[0-9a-f]{64}$/);
    const spec = {
      rulePackId: 'regE-1005.11' as const,
      partners: ['kestrel'],
      period: { from: '2026-11-01', to: '2026-11-30' },
      asOf: AS_OF_END,
      status: 'all' as const,
    };
    const t0 = performance.now();
    const pop = await conn.load(spec);
    expect(performance.now() - t0).toBeLessThan(3000);
    expect(pop.disputes.length).toBe(540);
    expect(pop.disputes.every((c) => c.partnerId === 'kestrel' && month(c) === '2026-11')).toBe(true);
    expect(pop.complaints.every((c) => c.partnerId === 'kestrel' && c.receivedDate.startsWith('2026-11'))).toBe(true);
    const open = await conn.load({ ...spec, partners: [], period: null, status: 'open', asOf: '2026-12-16T18:00:00Z' });
    expect(open.disputes.length).toBeGreaterThan(100);
    expect(open.disputes.every((c) => c.status === 'open')).toBe(true);
    expect(open.disputes.some((c) => c.noticeReceivedDate === '2026-12-16')).toBe(true); // live arrivals included
    expect(new Set(open.disputes.map((c) => c.partnerId)).size).toBe(3);
    const again = await conn.load(spec);
    expect(canonicalJson(again)).toBe(canonicalJson(pop));
  });
});

describe('demo files and scenario', () => {
  const csvPath = path.join(dataDir, 'kestrel-disputes-nov2026.csv');
  const cmpPath = path.join(dataDir, 'kestrel-complaints-q4-2026.csv');
  const mapPath = path.join(dataDir, 'mapping.example.json');
  const manifestPath = path.join(here, 'planted-manifest.ts');

  it('committed CSV sample, mapping and planted manifest match the generator', async () => {
    const kst = demoSnapshot(AS_OF_END, DEMO_SEED, {
      partners: ['kestrel'],
      period: { from: '2026-11-01', to: '2026-11-30' },
    });
    const kstCmp = demoSnapshot(AS_OF_END, DEMO_SEED, {
      partners: ['kestrel'],
      period: { from: '2026-10-01', to: '2026-12-31' },
    });
    const csv = toCsv(kst.disputes);
    const cmpCsv = complaintsToCsv(kstCmp.complaints);
    const mapping = JSON.stringify(DEMO_MAPPING, null, 2) + '\n';
    const prettierConfig = (await prettier.resolveConfig(manifestPath)) ?? {};
    const manifest = await prettier.format(renderManifest(plantedFailures()), {
      ...prettierConfig,
      filepath: manifestPath,
    });
    if (WRITE) {
      fs.mkdirSync(dataDir, { recursive: true });
      fs.writeFileSync(csvPath, csv);
      fs.writeFileSync(cmpPath, cmpCsv);
      fs.writeFileSync(mapPath, mapping);
      fs.writeFileSync(manifestPath, manifest);
    }
    expect(fs.readFileSync(csvPath, 'utf8')).toBe(csv);
    expect(fs.readFileSync(cmpPath, 'utf8')).toBe(cmpCsv);
    expect(JSON.parse(fs.readFileSync(mapPath, 'utf8'))).toEqual(DEMO_MAPPING);
    expect(fs.readFileSync(manifestPath, 'utf8')).toBe(manifest);
    const lines = csv.trim().split('\n');
    expect(lines[0]!.split(',')).toEqual(Object.keys(DEMO_MAPPING.disputes));
    expect(lines.length - 1).toBeGreaterThan(500);
    expect(lines.length - 1).toBeLessThan(700);
  });

  it('DEMO_SCENARIO has the demo Jira items with contract labels', () => {
    const items = DEMO_SCENARIO.items;
    const tr = items.filter((i) => i.labels.includes(LABELS.testRequest));
    expect(tr.map((i) => i.summary)).toEqual([
      'Test RE2 provisional credit – Kestrel – Nov 2026',
      'Test CFPB complaint response timeliness – all partners – Q4 2026',
      'Test RE3 credit notices – Pinecone – since Dec 1',
    ]);
    const iss = items.find((i) => i.ref === 'ISS-7')!;
    expect(iss.summary).toBe('Late provisional credit – Kestrel');
    expect(iss.labels).toEqual([LABELS.issue]);
    expect(iss.rootCauseCode).toBe('HOLIDAY-CALC');
    expect(iss.description).toMatch(/RE2/);
    expect(iss.description).toMatch(/Kestrel/);
    // no period in the issue text, so the M5 lookback must ask for one
    expect(`${iss.summary} ${iss.description}`).not.toMatch(
      /\b(19|20)\d{2}\b|\b\d+\s+(business\s+)?(days?|months?)\b/i,
    );
    expect(`${iss.summary} ${iss.description}`).not.toMatch(
      /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b|\bsince\b|\blast\b|\bQ[1-4]\b/i,
    );
    expect(iss.links).toContainEqual({ type: 'Relates', targetRef: 'MRA-3' });
    const mra = items.find((i) => i.ref === 'MRA-3')!;
    expect(mra.summary).toBe('Prior-year MRA: Reg E provisional credit timing (Kestrel)');
    expect(mra.labels).toEqual([LABELS.mra]);
    expect(mra.dueDate).toBe('2027-01-31');
    const proc = items.find((i) => i.kind === 'procedure')!;
    expect(proc.labels).toEqual([LABELS.procedure]);
    expect(proc.description).toContain('Not legal advice');
  });
});

function renderManifest(list: PlantedFailure[]): string {
  return `// GENERATED from the demo generator (seed '${DEMO_SEED}', version ${DEMO_GENERATOR_VERSION}) — do not edit by hand.
// Regenerate: REGTRAIL_WRITE_DEMO_FILES=1 npx vitest run packages/runner/demo
import type { PlantedFailure } from './history.js';

export const PLANTED_FAILURES: readonly PlantedFailure[] = ${JSON.stringify(list, null, 2)};
`;
}

const GOLDEN_HASH = '682f20cb11e908e5f6f4552eade04812dd62ea399e361a96092c5fd6bd38da1a';
