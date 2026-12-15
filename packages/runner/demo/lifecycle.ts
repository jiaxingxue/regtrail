// Builds one dispute case's full (scheduled) lifecycle from a base record and a timing profile.
import type { DisputeCase, PartnerId, TransferType } from '@regtrail/contracts';
import { addBusinessDays, isBusinessDay, isoDate, nextBusinessDay, type DayNum } from './calendar.js';
import type { Rng } from './prng.js';

export interface CaseBase {
  caseRef: string;
  partnerId: PartnerId;
  transferType: TransferType;
  amountCents: number;
  /** Notice received (always a business day in the demo). */
  notice: DayNum;
  /** New account: the disputed transfer occurred within 30 days after the first deposit (12 CFR 1005.11(c)(3)). */
  isNew: boolean;
}

/** Deviations from compliant handling. Empty profile = compliant case. */
export interface Profile {
  path?: 'quick' | 'pc';
  /** Provisional credit this many business days AFTER the correct deadline (RE2 late). */
  pcLateBd?: number;
  /** Provisional credit exactly this many business days after the notice. */
  pcAtBd?: number;
  /** Credit notice missing, or sent this many business days after crediting (RE3 when > 2). */
  pcNotice?: 'missing' | number;
  /** Results notice this many business days after completion (RE4 when > 3). */
  resultsBd?: number;
  /** Correction this many business days after the determination (RE5 when > 1). */
  correctionBd?: number;
  determination?: 'error' | 'no-error';
  /** Investigation never completed (F8). */
  noInvestigation?: boolean;
  /** 'legit' = notice really > 60 days after the statement; 'misapplied' = F6. */
  deniedUntimely?: 'legit' | 'misapplied';
  withdrawn?: boolean;
  /** Override what the partner recorded as the applied timeline (F5). */
  timeline?: 'standard' | 'extended';
  /** RE6 judgment attribute failure (no written explanation / no document-rights notice). */
  re6Fail?: boolean;
  rootCause?: string;
}

/** A case with its full schedule plus reveal metadata for point-in-time views. */
export interface ScheduledCase {
  c: Readonly<DisputeCase>;
  /** Local minute of day at which the notice arrives. */
  noticeMinute: number;
  /** Local minute of day at which later lifecycle events become visible on their date. */
  eventMinute: number;
  /** Day from which `rootCauseCode` is visible (null = never set). */
  rootCauseDay: DayNum | null;
  /** True when the profile planted or injected a failure (used to pick clean cases for complaint links). */
  flagged: boolean;
}

function businessDayOnOrBefore(d: DayNum): DayNum {
  let x = d;
  while (!isBusinessDay(x)) x--;
  return x;
}

const iso = (d: DayNum | null): string | null => (d === null ? null : isoDate(d));

export function buildCase(
  rng: Rng,
  base: CaseBase,
  profile: Profile,
  eventMinute: number,
  noticeMinute: number,
): ScheduledCase {
  const { notice, isNew } = base;
  const channel = rng.chance(0.45) ? 'oral' : 'written';

  // --- statement / transaction / account-open dates -------------------------------------------
  let statement: DayNum;
  let transaction: DayNum;
  let opened: DayNum;
  if (profile.deniedUntimely === 'legit') {
    statement = notice - rng.int(62, 110);
    transaction = statement - rng.int(3, 28);
    opened = transaction - rng.int(60, 2400);
  } else if (profile.deniedUntimely === 'misapplied') {
    // F6: <= 60 days after the statement, but > 60 days after the transaction.
    statement = notice - rng.int(28, 52);
    transaction = Math.min(statement - rng.int(12, 30), notice - 61 - rng.int(0, 9));
    opened = transaction - rng.int(60, 2400);
  } else if (isNew) {
    opened = notice - rng.int(12, 29);
    const span = notice - opened; // 12..29
    transaction = opened + rng.int(1, span - 8);
    statement = transaction + rng.int(1, Math.max(1, notice - transaction - 2));
  } else {
    const gap = rng.weighted<[number, number]>([
      [[5, 15], 40],
      [[16, 30], 35],
      [[31, 50], 22],
      [[51, 58], 3],
    ]);
    statement = notice - rng.int(gap[0], gap[1]);
    transaction = statement - rng.int(1, 30);
    opened = transaction - rng.int(45, 2400);
  }

  const timelineApplied = profile.timeline ?? (isNew ? 'extended' : 'standard');
  const pcLimitBd = isNew ? 20 : 10;
  const completionLimitDays = isNew ? 90 : 45;

  let path: 'quick' | 'pc' = profile.path ?? (rng.chance(0.35) ? 'quick' : 'pc');
  if (profile.pcLateBd !== undefined || profile.pcAtBd !== undefined || profile.pcNotice !== undefined) path = 'pc';
  if (profile.deniedUntimely || profile.withdrawn) path = 'quick';

  let pc: DayNum | null = null;
  let pcNotice: DayNum | null = null;
  let completed: DayNum | null = null;

  if (path === 'quick' && profile.noInvestigation) {
    // no provisional credit and no investigation recorded (F8)
  } else if (path === 'quick') {
    const bd = profile.deniedUntimely
      ? rng.int(1, 4)
      : isNew
        ? rng.int(3, 18)
        : rng.weighted<number>([
            [2, 8],
            [3, 18],
            [4, 20],
            [5, 18],
            [6, 14],
            [7, 10],
            [8, 7],
            [9, 5],
          ]);
    completed = addBusinessDays(notice, bd);
  } else {
    if (profile.pcLateBd !== undefined) {
      pc = addBusinessDays(addBusinessDays(notice, pcLimitBd), profile.pcLateBd);
    } else if (profile.pcAtBd !== undefined) {
      pc = addBusinessDays(notice, profile.pcAtBd);
    } else {
      const bd = isNew
        ? rng.int(2, 15)
        : rng.weighted<number>([
            [1, 10],
            [2, 22],
            [3, 24],
            [4, 18],
            [5, 12],
            [6, 7],
            [7, 4],
            [8, 3],
          ]);
      pc = addBusinessDays(notice, bd);
    }
    if (profile.pcNotice === 'missing') pcNotice = null;
    else if (typeof profile.pcNotice === 'number') pcNotice = addBusinessDays(pc, profile.pcNotice);
    else
      pcNotice = addBusinessDays(
        pc,
        rng.weighted<number>([
          [0, 30],
          [1, 55],
          [2, 15],
        ]),
      );
    if (!profile.noInvestigation) {
      const earliest = Math.max(pc, pcNotice ?? pc) + 3;
      const latest = businessDayOnOrBefore(notice + (isNew ? 85 : completionLimitDays));
      const target = notice + (isNew ? rng.int(20, 80) : rng.int(14, 42));
      let c = nextBusinessDay(Math.max(earliest, target));
      if (c > latest) c = Math.max(businessDayOnOrBefore(latest), nextBusinessDay(earliest));
      completed = c;
    }
  }

  let determination: DisputeCase['determination'];
  let disposition: DisputeCase['disposition'];
  let results: DayNum | null = null;
  let correction: DayNum | null = null;
  let written: boolean | null = null;
  let docRights: boolean | null = null;

  if (completed === null) {
    determination = 'pending';
    disposition = 'open';
  } else {
    if (profile.withdrawn) {
      determination = null;
      disposition = 'withdrawn';
    } else if (profile.deniedUntimely) {
      determination = 'no-error';
      disposition = 'denied-untimely';
    } else {
      determination =
        profile.correctionBd !== undefined
          ? 'error'
          : (profile.determination ?? (rng.chance(0.6) ? 'error' : 'no-error'));
      disposition = determination === 'error' ? 'corrected' : 'denied-no-error';
    }
    const resultsBd =
      profile.resultsBd ??
      (profile.withdrawn
        ? rng.int(0, 1)
        : rng.weighted<number>([
            [0, 15],
            [1, 55],
            [2, 20],
            [3, 10],
          ]));
    results = addBusinessDays(completed, resultsBd);
    if (determination === 'error') {
      const corrBd = profile.correctionBd ?? (path === 'quick' ? (rng.chance(0.6) ? 0 : 1) : 0);
      correction = corrBd === 0 ? completed : addBusinessDays(completed, corrBd);
    }
    if (determination === 'no-error') {
      const fail = profile.re6Fail === true;
      const which = fail ? rng.int(0, 2) : -1;
      written = !(which === 0 || which === 2);
      docRights = !(which === 1 || which === 2);
    }
  }

  // --- v1.1 fields (drawn last, so every earlier draw — and every v1.0 number — is unchanged) ------------------
  // First deposit: on the opening day or a few days later, never after the disputed transfer. New accounts stay new
  // (transfer 1..21 days after opening → within 30 days of the first deposit); established ones stay > 30 days.
  const firstDeposit =
    opened +
    Math.min(
      rng.weighted<number>([
        [0, 60],
        [1, 20],
        [2, 10],
        [3, 10],
      ]),
      transaction - opened,
    );
  // Written confirmation of oral notices (1005.11(b)(2), (c)(2)(i)(A)). The exception (confirmation requested and not
  // received within 10 business days) is only given to compliant, established-account cases: their provisional
  // credit or determination is always within 10 business days, so it never changes an RE2 outcome or radar item.
  let confRequested: boolean | null = null;
  let confReceived: DayNum | null = null;
  if (channel === 'oral') {
    confRequested = rng.chance(0.4);
    if (confRequested) {
      const lateOk = !isNew && !flaggedProfile(profile) && !profile.deniedUntimely;
      const r = rng.next();
      if (lateOk && r < 0.1)
        confReceived = null; // never received
      else if (lateOk && r < 0.2)
        confReceived = addBusinessDays(notice, rng.int(11, 15)); // received late
      else confReceived = addBusinessDays(notice, rng.int(2, 9));
    }
  }

  const events = [pc, pcNotice, completed, results, correction].filter((d): d is DayNum => d !== null);
  const lastEvent = events.length ? Math.max(...events) : notice;
  const rootCauseDay = profile.rootCause ? (profile.pcLateBd !== undefined && pc !== null ? pc : lastEvent) : null;

  const c: DisputeCase = {
    caseRef: base.caseRef,
    partnerId: base.partnerId,
    transferType: base.transferType,
    amountCents: base.amountCents,
    transactionDate: isoDate(transaction),
    statementSentDate: isoDate(statement),
    noticeReceivedDate: isoDate(notice),
    noticeChannel: channel,
    accountOpenedDate: isoDate(opened),
    firstDepositDate: isoDate(firstDeposit),
    writtenConfirmationRequested: confRequested,
    writtenConfirmationReceivedDate: iso(confReceived),
    timelineApplied,
    provisionalCreditDate: iso(pc),
    provisionalCreditAmountCents: pc === null ? null : base.amountCents,
    provisionalCreditNoticeDate: iso(pcNotice),
    investigationCompletedDate: iso(completed),
    determination,
    disposition,
    resultsNoticeDate: iso(results),
    correctionDate: iso(correction),
    writtenExplanationSent: written,
    documentRightsNoticeSent: docRights,
    status: completed === null ? 'open' : 'closed',
    rootCauseCode: profile.rootCause ?? null,
  };
  const flagged = flaggedProfile(profile);
  return { c: Object.freeze(c), noticeMinute, eventMinute, rootCauseDay, flagged };
}

function flaggedProfile(profile: Profile): boolean {
  return (
    profile.pcLateBd !== undefined ||
    profile.pcAtBd !== undefined ||
    profile.pcNotice !== undefined ||
    profile.resultsBd !== undefined ||
    profile.correctionBd !== undefined ||
    profile.noInvestigation === true ||
    profile.deniedUntimely !== undefined ||
    profile.timeline !== undefined ||
    profile.re6Fail === true ||
    profile.withdrawn === true
  );
}

// --- base attribute distributions -------------------------------------------------------------

const TRANSFER_MIX: Record<string, readonly (readonly [TransferType, number])[]> = {
  'debit-card': [
    ['pos-debit', 70],
    ['atm', 18],
    ['ach', 5],
    ['foreign-initiated', 5],
    ['other', 2],
  ],
  'p2p-wallet': [
    ['p2p', 75],
    ['ach', 15],
    ['pos-debit', 7],
    ['other', 3],
  ],
  prepaid: [
    ['prepaid', 55],
    ['pos-debit', 25],
    ['atm', 12],
    ['foreign-initiated', 3],
    ['other', 5],
  ],
  other: [['other', 1]],
};

export function pickTransferType(rng: Rng, product: string): TransferType {
  return rng.weighted(TRANSFER_MIX[product] ?? TRANSFER_MIX.other!);
}

type Bucket = readonly [readonly [number, number], number];
const AMOUNTS: Record<TransferType, readonly Bucket[]> = {
  'pos-debit': [
    [[500, 2500], 25],
    [[2500, 7500], 35],
    [[7500, 20000], 25],
    [[20000, 60000], 13],
    [[60000, 150000], 2],
  ],
  atm: [], // multiples of $20, handled below
  p2p: [
    [[1000, 5000], 30],
    [[5000, 20000], 40],
    [[20000, 80000], 25],
    [[80000, 250000], 5],
  ],
  ach: [
    [[2500, 20000], 35],
    [[20000, 100000], 45],
    [[100000, 400000], 20],
  ],
  prepaid: [
    [[500, 3000], 40],
    [[3000, 10000], 40],
    [[10000, 50000], 20],
  ],
  'foreign-initiated': [
    [[1500, 10000], 50],
    [[10000, 60000], 40],
    [[60000, 150000], 10],
  ],
  other: [[[1000, 30000], 1]],
};

export function pickAmount(rng: Rng, t: TransferType): number {
  if (t === 'atm') {
    const band = rng.weighted<[number, number]>([
      [[1, 5], 50],
      [[6, 15], 35],
      [[16, 40], 15],
    ]);
    return rng.int(band[0], band[1]) * 2000;
  }
  const [lo, hi] = rng.weighted(AMOUNTS[t]);
  return rng.int(lo, hi);
}
