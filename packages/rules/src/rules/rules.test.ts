import { describe, expect, it } from 'vitest';
import type { DisputeCase, RuleOutcomeStatus } from '@regtrail/contracts';
import { complaint, ctx, dispute, openDispute } from '../testing/fixtures.js';
import { evalCP1, evalCP2 } from './cfpb.js';
import { evalCP3 } from './cp3.js';
import type { Outcome } from './outcome.js';
import { disputePending } from '../engine/radar.js';
import { deriveVariant, evalRE1, evalRE2, evalRE3, evalRE4, evalRE5, evalRE6 } from './regE.js';

type Row = [name: string, input: DisputeCase, status: RuleOutcomeStatus, reason?: RegExp | string];

function check(fn: (c: DisputeCase) => Outcome, rows: Row[]) {
  it.each(rows)('%s', (_name, input, status, reason) => {
    const o = fn(input);
    expect(o.status).toBe(status);
    if (typeof reason === 'string') expect(o.reason).toBe(reason);
    else if (reason) expect(o.reason).toMatch(reason);
  });
}

// Base fixture: transactionDate 2026-10-10, notice 2026-11-02.
const NEW_ACCT = { firstDepositDate: '2026-09-27' } as const; // transfer 13 days after the first deposit

describe('variant selection (1005.11(c)(3)(i), (c)(3)(ii)(A)–(C))', () => {
  it.each([
    ['standard', dispute(), false, 10, 45],
    ['new account: transfer 13 days after first deposit', dispute(NEW_ACCT), true, 20, 90],
    [
      'boundary: transfer exactly 30 days after first deposit',
      dispute({ firstDepositDate: '2026-09-10' }),
      true,
      20,
      90,
    ],
    ['31 days after first deposit is not new', dispute({ firstDepositDate: '2026-09-09' }), false, 10, 45],
    ['transfer on the first-deposit day is new (day 0)', dispute({ firstDepositDate: '2026-10-10' }), true, 20, 90],
    ['transfer before the first deposit is not new', dispute({ firstDepositDate: '2026-10-11' }), false, 10, 45],
    [
      'old account, recent first deposit: new (anchors on first deposit, not account opening)',
      dispute({ accountOpenedDate: '2025-03-01', firstDepositDate: '2026-09-20' }),
      true,
      20,
      90,
    ],
    [
      'notice within 30 days of opening but transfer 39 days after first deposit: not new',
      dispute({ accountOpenedDate: '2026-10-05', firstDepositDate: '2026-09-01' }),
      false,
      10,
      45,
    ],
    ['POS debit: 90-day outer limit', dispute({ transferType: 'pos-debit' }), false, 10, 90],
    ['foreign-initiated: 90-day outer limit', dispute({ transferType: 'foreign-initiated' }), false, 10, 90],
  ])('%s', (_n, c, isNew, n, outer) => {
    const v = deriveVariant(c);
    expect(v.newAccount).toBe(isNew);
    expect(v.newAccountBasis).toBe('first-deposit');
    expect(v.determinationBusinessDays).toBe(n);
    expect(v.outerLimitDays).toBe(outer);
  });
  it('first deposit missing, transfer within 30 days after account opening -> new account (certain)', () => {
    const v = deriveVariant(dispute({ firstDepositDate: null, accountOpenedDate: '2026-09-27' }));
    expect(v).toMatchObject({ newAccount: true, newAccountBasis: 'account-opened', daysAfterFirstDeposit: 13 });
    expect(v.determinationBusinessDays).toBe(20);
    expect(v.outerLimitDays).toBe(90);
  });
  it('first deposit missing, transfer more than 30 days after opening -> undecidable', () => {
    const v = deriveVariant(dispute({ firstDepositDate: null, accountOpenedDate: '2026-08-01' }));
    expect(v).toMatchObject({ newAccount: null, derived: null, newAccountBasis: 'account-opened' });
  });
  it('first deposit missing, transfer before account opening -> not new (certain)', () => {
    const v = deriveVariant(dispute({ firstDepositDate: null, accountOpenedDate: '2026-10-20' }));
    expect(v).toMatchObject({ newAccount: false, derived: 'standard' });
  });
  it('both dates unknown -> undecidable', () => {
    const v = deriveVariant(dispute({ accountOpenedDate: null, firstDepositDate: null }));
    expect(v.newAccount).toBeNull();
    expect(v.derived).toBeNull();
    expect(v.newAccountBasis).toBeNull();
  });
});

describe('RE2 when the first deposit date is missing (Chris review, Dec 15)', () => {
  check(
    (c) => evalRE2(c, ctx),
    [
      [
        'within 30 days after opening: new-account timelines apply (20 BD) -> pass at business day 15',
        dispute({
          firstDepositDate: null,
          accountOpenedDate: '2026-09-27',
          timelineApplied: 'extended',
          noticeReceivedDate: '2026-10-12',
          provisionalCreditDate: null,
          investigationCompletedDate: '2026-11-02',
        }),
        'pass',
      ],
      [
        'more than 30 days after opening: needs-data, never assume standard',
        dispute({ firstDepositDate: null, accountOpenedDate: '2026-08-01' }),
        'needs-data',
        'First deposit date missing; cannot determine new-account status',
      ],
      [
        'neither date: needs-data',
        dispute({ firstDepositDate: null, accountOpenedDate: null }),
        'needs-data',
        'First deposit date missing; cannot determine new-account status',
      ],
    ],
  );
});

describe('RE1 coverage (1005.11(b)(1)(i))', () => {
  check(evalRE1, [
    ['pass: covered and investigated', dispute(), 'pass'],
    [
      'fail (F6): covered but denied as untimely (window counted from transaction date)',
      dispute({
        transactionDate: '2026-08-20',
        statementSentDate: '2026-09-15',
        noticeReceivedDate: '2026-11-10',
        disposition: 'denied-untimely',
        determination: null,
      }),
      'fail',
      /^Denied as untimely, but notice 2026-11-10 is within 60 days of statement 2026-09-15 \(window ends 2026-11-14/,
    ],
    [
      'pass: not covered and denied as untimely',
      dispute({ statementSentDate: '2026-08-01', disposition: 'denied-untimely' }),
      'pass',
    ],
    ['pass: boundary day 60 is covered', dispute({ statementSentDate: '2026-09-03' }), 'pass', 'Covered notice'],
    [
      'needs-data: statement date missing',
      dispute({ statementSentDate: null }),
      'needs-data',
      'Statement sent date missing',
    ],
    [
      'needs-data: notice date missing',
      dispute({ noticeReceivedDate: null }),
      'needs-data',
      'Notice received date missing',
    ],
    ['n/a: withdrawn', dispute({ disposition: 'withdrawn' }), 'n/a'],
  ]);
});

describe('RE2 determination / provisional credit (1005.11(c)(1)–(3))', () => {
  const re2 = (c: DisputeCase) => evalRE2(c, ctx);
  check(re2, [
    ['pass: determination within 10 business days', dispute(), 'pass'],
    [
      'pass: provisional credit in time, investigation within 45 days',
      dispute({ provisionalCreditDate: '2026-11-16', investigationCompletedDate: '2026-12-10' }),
      'pass',
    ],
    [
      'pass: provisional credit in time, still open within the outer limit',
      openDispute({ provisionalCreditDate: '2026-11-10' }),
      'pass',
    ],
    [
      'fail: provisional credit in time but investigation after 45 days',
      dispute({
        noticeReceivedDate: '2026-10-01',
        provisionalCreditDate: '2026-10-05',
        investigationCompletedDate: '2026-11-20',
      }),
      'fail',
      'Investigation completed 2026-11-20, due 2026-11-15 (45 calendar days)',
    ],
    [
      'pass: POS debit gets the 90-day outer limit',
      dispute({
        transferType: 'pos-debit',
        noticeReceivedDate: '2026-10-01',
        provisionalCreditDate: '2026-10-05',
        investigationCompletedDate: '2026-11-20',
      }),
      'pass',
    ],
    [
      'fail: still open past the outer limit',
      openDispute({ noticeReceivedDate: '2026-10-01', provisionalCreditDate: '2026-10-05' }),
      'fail',
      'Investigation still open past 2026-11-15 (45 calendar days)',
    ],
    [
      'fail (F1): provisional credit late; Thanksgiving excluded',
      dispute({
        noticeReceivedDate: '2026-11-16',
        provisionalCreditDate: '2026-12-03',
        investigationCompletedDate: '2026-12-10',
        determination: 'error',
      }),
      'fail',
      'Provisional credit 2026-12-03, due 2026-12-01 (10 business days; Thanksgiving excluded)',
    ],
    [
      'fail: late determination without provisional credit',
      dispute({ investigationCompletedDate: '2026-11-20', resultsNoticeDate: '2026-11-20' }),
      'fail',
      'Determination 2026-11-20, due 2026-11-17 (10 business days; Veterans Day excluded); no provisional credit',
    ],
    [
      'fail: open, nothing done, past due',
      openDispute(),
      'fail',
      'No determination or provisional credit by 2026-11-17 (10 business days; Veterans Day excluded)',
    ],
    ['n/a: open and not yet due', openDispute({ noticeReceivedDate: '2026-12-10' }), 'n/a', 'not yet due'],
    ['needs-data: notice date missing', dispute({ noticeReceivedDate: null }), 'needs-data'],
    [
      'needs-data: closed without investigation date',
      dispute({ investigationCompletedDate: null }),
      'needs-data',
      'Closed case missing investigation completed date',
    ],
    ['n/a: withdrawn', dispute({ disposition: 'withdrawn' }), 'n/a'],
    ['n/a: notice outside coverage window', dispute({ statementSentDate: '2026-08-01' }), 'n/a'],
    [
      'pass: new account, extended 20 business days applied',
      dispute({
        ...NEW_ACCT,
        timelineApplied: 'extended',
        investigationCompletedDate: '2026-11-25',
      }),
      'pass',
    ],
    [
      'needs-data (F5): new account handled on standard timelines',
      dispute({
        ...NEW_ACCT,
        timelineApplied: 'standard',
        investigationCompletedDate: '2026-11-25',
      }),
      'needs-data',
      'Classification: partner applied standard timelines but transfer 2026-10-10 occurred 13 days after the first deposit 2026-09-27, within 30 days, so new-account timelines apply (20 business days / 90 days; 1005.11(c)(3)(i), (c)(3)(ii)(C))',
    ],
    [
      'needs-data (F5): extended timelines applied to a non-new account',
      dispute({ timelineApplied: 'extended' }),
      'needs-data',
      'Classification: partner applied extended timelines but transfer 2026-10-10 occurred 1011 days after the first deposit 2024-01-03, not within 30 days, so standard timelines apply (10 business days / 45 days)',
    ],
    [
      'needs-data (F5): first deposit missing, transfer within 30 days after account opening',
      dispute({ firstDepositDate: null, accountOpenedDate: '2026-09-27', timelineApplied: 'standard' }),
      'needs-data',
      /^Classification: partner applied standard timelines but transfer 2026-10-10 occurred 13 days after the account opening 2026-09-27 \(first deposit date missing; the first deposit cannot precede opening\), within 30 days/,
    ],
    [
      'needs-data (F5): transfer before the first deposit',
      dispute({ firstDepositDate: '2026-10-11', timelineApplied: 'extended' }),
      'needs-data',
      /transfer 2026-10-10 occurred before the first deposit 2026-10-11, not within 30 days/,
    ],
    [
      'fail wins over F5 classification',
      dispute({
        ...NEW_ACCT,
        timelineApplied: 'standard',
        investigationCompletedDate: '2026-12-10',
      }),
      'fail',
      /^Determination 2026-12-10, due 2026-12-02 \(20 business days; Veterans Day, Thanksgiving excluded\)/,
    ],
  ]);

  it('reports due date, actual date and business days used (F1)', () => {
    const o = re2(
      dispute({
        noticeReceivedDate: '2026-11-16',
        provisionalCreditDate: '2026-12-03',
        investigationCompletedDate: '2026-12-10',
      }),
    );
    expect(o).toMatchObject({ dueDate: '2026-12-01', actualDate: '2026-12-03', businessDaysUsed: 12 });
  });
});

describe('RE3 provisional credit notice (1005.11(c)(2)(ii))', () => {
  const re3 = (c: DisputeCase) => evalRE3(c, ctx);
  const credited = { provisionalCreditDate: '2026-11-10', investigationCompletedDate: '2026-12-01' };
  check(re3, [
    ['n/a: no provisional credit', dispute(), 'n/a', 'No provisional credit'],
    [
      'pass: notice within 2 business days',
      dispute({ ...credited, provisionalCreditNoticeDate: '2026-11-13' }),
      'pass',
    ],
    [
      'fail (F2): late credit notice',
      dispute({ ...credited, provisionalCreditNoticeDate: '2026-11-16' }),
      'fail',
      'Credit notice 2026-11-16, due 2026-11-13 (2 business days after credit 2026-11-10; Veterans Day excluded)',
    ],
    [
      'fail (F2): credit notice missing',
      dispute(credited),
      'fail',
      'Provisional credit notice missing, due 2026-11-13 (2 business days after credit 2026-11-10; Veterans Day excluded)',
    ],
    ['n/a: notice not yet due', openDispute({ provisionalCreditDate: '2026-12-14' }), 'n/a', 'not yet due'],
    ['n/a: withdrawn', dispute({ ...credited, disposition: 'withdrawn' }), 'n/a'],
    [
      'needs-data: credit notice without a credit date',
      dispute({ provisionalCreditNoticeDate: '2026-11-12' }),
      'needs-data',
      'Credit notice recorded without a provisional credit date',
    ],
  ]);
});

describe('RE4 results notice (1005.11(c)(1))', () => {
  const re4 = (c: DisputeCase) => evalRE4(c, ctx);
  check(re4, [
    ['pass: results within 3 business days', dispute(), 'pass'],
    [
      'fail (F3): late results notice',
      dispute({ resultsNoticeDate: '2026-11-16' }),
      'fail',
      'Results notice 2026-11-16, due 2026-11-13 (3 business days after investigation 2026-11-09; Veterans Day excluded)',
    ],
    [
      'fail: results notice missing',
      dispute({ resultsNoticeDate: null }),
      'fail',
      /^Results notice missing, due 2026-11-13/,
    ],
    ['n/a: investigation not complete', openDispute({ provisionalCreditDate: '2026-11-10' }), 'n/a'],
    ['needs-data: closed without investigation date', dispute({ investigationCompletedDate: null }), 'needs-data'],
    [
      'n/a: not yet due',
      openDispute({ noticeReceivedDate: '2026-12-07', investigationCompletedDate: '2026-12-14' }),
      'n/a',
      'not yet due',
    ],
  ]);
});

describe('RE5 correction (1005.11(c)(1))', () => {
  const re5 = (c: DisputeCase) => evalRE5(c, ctx);
  const err: Partial<DisputeCase> = { determination: 'error', disposition: 'corrected' };
  check(re5, [
    ['n/a: no error found', dispute(), 'n/a'],
    ['pass: corrected next business day', dispute({ ...err, correctionDate: '2026-11-10' }), 'pass'],
    [
      'fail (F4): corrected 3 days later',
      dispute({ ...err, correctionDate: '2026-11-12' }),
      'fail',
      'Correction 2026-11-12, due 2026-11-10 (1 business day after determination 2026-11-09)',
    ],
    ['fail: correction missing', dispute({ ...err, correctionDate: null }), 'fail', /^Correction missing/],
    [
      'needs-data: error without investigation date',
      dispute({ ...err, investigationCompletedDate: null }),
      'needs-data',
    ],
    [
      'n/a: not yet due',
      openDispute({ ...err, noticeReceivedDate: '2026-12-07', investigationCompletedDate: '2026-12-15' }),
      'n/a',
      'not yet due',
    ],
  ]);
});

describe('RE6 no-error explanation (1005.11(d), judgment)', () => {
  check(evalRE6, [
    ['pass: explanation and document-rights notice sent', dispute(), 'pass'],
    ['fail: explanation not sent', dispute({ writtenExplanationSent: false }), 'fail', 'Written explanation not sent'],
    [
      'fail: both missing',
      dispute({ writtenExplanationSent: false, documentRightsNoticeSent: false }),
      'fail',
      'Written explanation not sent; document-rights notice not sent',
    ],
    ['needs-data: attributes not recorded', dispute({ documentRightsNoticeSent: null }), 'needs-data'],
    ['n/a: error determination', dispute({ determination: 'error' }), 'n/a'],
  ]);
});

describe('CP1 / CP2 complaint timeliness', () => {
  it.each([
    ['CP1 pass: day 9', evalCP1, complaint(), 'pass'],
    ['CP1 pass: day 15 boundary', evalCP1, complaint({ firstResponseDate: '2026-10-16' }), 'pass'],
    [
      'CP1 fail (F7): day 19',
      evalCP1,
      complaint({ firstResponseDate: '2026-10-20' }),
      'fail',
      'First response 2026-10-20, due 2026-10-16 (day 19 of 15)',
    ],
    [
      'CP1 fail: no response',
      evalCP1,
      complaint({ firstResponseDate: null, firstResponseType: null, status: 'open' }),
      'fail',
    ],
    [
      'CP1 n/a: not yet due',
      evalCP1,
      complaint({ receivedDate: '2026-12-10', firstResponseDate: null, firstResponseType: null, status: 'open' }),
      'n/a',
      'not yet due',
    ],
    ['CP1 needs-data: response type without a date', evalCP1, complaint({ firstResponseDate: null }), 'needs-data'],
    ['CP2 n/a: closed at first response', evalCP2, complaint(), 'n/a'],
    [
      'CP2 pass: final on day 59',
      evalCP2,
      complaint({ firstResponseType: 'in-progress', finalResponseDate: '2026-11-29' }),
      'pass',
    ],
    [
      'CP2 fail (F7): final on day 75',
      evalCP2,
      complaint({ firstResponseType: 'in-progress', finalResponseDate: '2026-12-15' }),
      'fail',
      'Final response 2026-12-15, due 2026-11-30 (day 75 of 60)',
    ],
    ['CP2 fail: no final response', evalCP2, complaint({ firstResponseType: 'in-progress', status: 'open' }), 'fail'],
    [
      'CP2 n/a: final not yet due',
      evalCP2,
      complaint({
        receivedDate: '2026-11-01',
        firstResponseDate: '2026-11-05',
        firstResponseType: 'in-progress',
        status: 'open',
      }),
      'n/a',
      'not yet due',
    ],
    ['CP2 needs-data: first response type missing', evalCP2, complaint({ firstResponseType: null }), 'needs-data'],
  ] as const)('%s', (_n, fn, c, status, reason?: string) => {
    const o = fn(c, ctx);
    expect(o.status).toBe(status);
    if (reason) expect(o.reason).toBe(reason);
  });
});

describe('CP3 complaint ↔ dispute link (P1)', () => {
  const cases = new Map<string, DisputeCase>([
    ['KST-000001', dispute()],
    ['KST-000002', openDispute({ caseRef: 'KST-000002' })],
    ['KST-000003', dispute({ caseRef: 'KST-000003', resultsNoticeDate: null })],
    ['KST-000004', dispute({ caseRef: 'KST-000004', noticeReceivedDate: null })],
  ]);
  it.each([
    ['n/a: no linked case', null, 'n/a'],
    ['pass: linked case handled in time', 'KST-000001', 'pass'],
    ['fail (F8): linked case missing', 'KST-999999', 'fail'],
    ['fail: linked case fails RE2', 'KST-000002', 'fail'],
    ['fail: linked case closed without results notice', 'KST-000003', 'fail'],
    ['needs-data: linked case missing dates', 'KST-000004', 'needs-data'],
  ] as const)('%s', (_n, link, status) => {
    expect(evalCP3(complaint({ linkedCaseRef: link }), cases, ctx).status).toBe(status);
  });
});

describe('RE2 written-confirmation exception (1005.11(c)(2)(i)(A))', () => {
  // Notice Mon 2026-11-02: 10-business-day window (and confirmation window) ends 2026-11-17 (Veterans Day skipped);
  // 45-day outer limit 2026-12-17. Today 2026-12-15.
  const oral = {
    noticeChannel: 'oral',
    writtenConfirmationRequested: true,
    writtenConfirmationReceivedDate: null,
    investigationCompletedDate: '2026-12-10',
  } as const;
  check(
    (c) => evalRE2(c, ctx),
    [
      [
        'pass: oral, confirmation requested, never received; no provisional credit; investigation within 45 days',
        dispute(oral),
        'pass',
        'Investigation within the outer limit; written confirmation of the oral notice requested and not received, after 2026-11-17 (10 business days), so provisional credit was not required (1005.11(c)(2)(i)(A))',
      ],
      [
        'pass: confirmation received after the 10 business days',
        dispute({ ...oral, writtenConfirmationReceivedDate: '2026-11-18' }),
        'pass',
        /received 2026-11-18, after 2026-11-17/,
      ],
      [
        'pass: late provisional credit is not a failure under the exception',
        dispute({ ...oral, provisionalCreditDate: '2026-11-25' }),
        'pass',
        /^Investigation within the outer limit/,
      ],
      [
        'fail: the outer limit still applies',
        dispute({ ...oral, investigationCompletedDate: '2026-12-18' }),
        'fail',
        /^Investigation completed 2026-12-18, due 2026-12-17 \(45 calendar days\); written confirmation/,
      ],
      [
        'fail: confirmation received within 10 business days → provisional credit required',
        dispute({ ...oral, writtenConfirmationReceivedDate: '2026-11-17' }),
        'fail',
        /^Determination 2026-12-10, due 2026-11-17 .*no provisional credit$/,
      ],
      [
        'fail: written notice → exception does not apply',
        dispute({ ...oral, noticeChannel: 'written' }),
        'fail',
        /no provisional credit$/,
      ],
      [
        'fail: confirmation not requested (null) → exception does not apply',
        dispute({ ...oral, writtenConfirmationRequested: null }),
        'fail',
        /no provisional credit$/,
      ],
      [
        'pass: open, confirmation window passed, still within the outer limit',
        openDispute({ ...oral, investigationCompletedDate: null }),
        'pass',
        /^Investigation open within the outer limit; written confirmation/,
      ],
      [
        'fail: open past the outer limit',
        openDispute({
          ...oral,
          investigationCompletedDate: null,
          noticeReceivedDate: '2026-10-26',
          statementSentDate: '2026-10-15',
        }),
        'fail',
        /^Investigation still open past 2026-12-10 \(45 calendar days\)/,
      ],
      [
        'n/a: open, confirmation window not over yet (receipt still possible)',
        openDispute({ ...oral, investigationCompletedDate: null, noticeReceivedDate: '2026-12-10' }),
        'n/a',
        'not yet due',
      ],
    ],
  );

  it('the 10-business-day confirmation window does not stretch for new accounts', () => {
    const c = dispute({
      ...oral,
      firstDepositDate: '2026-09-27',
      timelineApplied: 'extended',
      writtenConfirmationReceivedDate: '2026-11-18',
      investigationCompletedDate: '2027-01-20',
    });
    // New account: 20 business days / 90-day outer limit (2027-01-31); confirmation still due in 10 business days.
    const o = evalRE2(c, ctx);
    expect(o.status).toBe('pass');
    expect(o.dueDate).toBe('2027-01-31');
  });

  it('radar: no provisional-credit item once the exception applies; the outer limit remains', () => {
    const c = openDispute({ ...oral, investigationCompletedDate: null });
    expect(disputePending(c, ctx.cal, ctx.today)).toEqual([
      { ruleId: 'RE2', missingAction: 'determination', dueDate: '2026-12-17' },
    ]);
    const withoutException = openDispute({ investigationCompletedDate: null, noticeReceivedDate: '2026-12-10' });
    expect(disputePending(withoutException, ctx.cal, ctx.today)[0]).toMatchObject({
      missingAction: 'determination/provisional-credit',
    });
  });
});

describe('RE2 non-business-day receipt convention', () => {
  // Notice received Saturday 2026-11-14. next-is-day-1: Mon 11-16 is day 1 → due 2026-11-30.
  // next-is-day-0: Mon 11-16 is day 0 → due 2026-12-01.
  const sat = dispute({
    noticeReceivedDate: '2026-11-14',
    provisionalCreditDate: '2026-12-01',
    provisionalCreditNoticeDate: '2026-12-01',
    investigationCompletedDate: '2026-12-10',
  });
  it.each([
    ['next-is-day-1', 'fail', '2026-11-30', 11],
    ['next-is-day-0', 'pass', '2026-12-29', 10],
  ] as const)('%s → %s', (conv, status, due, used) => {
    const o = evalRE2(sat, { ...ctx, cal: { ...ctx.cal, nonBusinessDayReceipt: conv } });
    expect(o.status).toBe(status);
    expect(o.dueDate).toBe(due);
    expect(o.businessDaysUsed).toBe(used);
  });
  it('default calendar uses next-is-day-1', () => {
    expect(evalRE2(sat, ctx).status).toBe('fail');
  });
});
