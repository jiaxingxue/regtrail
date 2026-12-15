/** Small hand-built synthetic fixtures for tests (tokenized refs only; fictional partners). */
import type { ComplaintRecord, DisputeCase, JobSpec, TestScope } from '@regtrail/contracts';
import { frbCalendar } from '../calendar/frb.js';
import type { EvalContext } from '../rules/outcome.js';

export const TODAY = '2026-12-15';
export const ctx: EvalContext = { today: TODAY, cal: frbCalendar() };

/** A clean, closed, compliant no-error Kestrel dispute; override fields per test. */
export function dispute(o: Partial<DisputeCase> = {}): DisputeCase {
  return {
    caseRef: 'KST-000001',
    partnerId: 'kestrel',
    transferType: 'atm',
    amountCents: 12_500,
    transactionDate: '2026-10-10',
    statementSentDate: '2026-10-15',
    noticeReceivedDate: '2026-11-02',
    noticeChannel: 'written',
    accountOpenedDate: '2024-01-01',
    firstDepositDate: '2024-01-03',
    writtenConfirmationRequested: null,
    writtenConfirmationReceivedDate: null,
    timelineApplied: 'standard',
    provisionalCreditDate: null,
    provisionalCreditAmountCents: null,
    provisionalCreditNoticeDate: null,
    investigationCompletedDate: '2026-11-09',
    determination: 'no-error',
    disposition: 'denied-no-error',
    resultsNoticeDate: '2026-11-10',
    correctionDate: null,
    writtenExplanationSent: true,
    documentRightsNoticeSent: true,
    status: 'closed',
    rootCauseCode: null,
    ...o,
  };
}

/** Open dispute with nothing done yet. */
export function openDispute(o: Partial<DisputeCase> = {}): DisputeCase {
  return dispute({
    investigationCompletedDate: null,
    determination: 'pending',
    disposition: 'open',
    resultsNoticeDate: null,
    writtenExplanationSent: null,
    documentRightsNoticeSent: null,
    status: 'open',
    ...o,
  });
}

export function complaint(o: Partial<ComplaintRecord> = {}): ComplaintRecord {
  return {
    complaintRef: 'CMP-000001',
    partnerId: 'kestrel',
    receivedDate: '2026-10-01',
    firstResponseDate: '2026-10-10',
    firstResponseType: 'closed',
    finalResponseDate: null,
    linkedCaseRef: null,
    issueCategory: 'Problem with a purchase shown on your statement',
    status: 'closed',
    ...o,
  };
}

export function job(o: Partial<JobSpec> & { scope?: Partial<TestScope> } = {}): JobSpec {
  const scope: TestScope = {
    kind: 'test',
    rulePackId: 'regE-1005.11',
    ruleIds: [],
    partners: ['kestrel', 'pinecone', 'larkspur'],
    period: { from: '2026-01-01', to: '2026-12-15' },
    ...o.scope,
  };
  return {
    jobId: 'job-1',
    runId: 'run-1',
    tenantId: 'tenant-1',
    kind: scope.kind,
    issuedAt: '2026-12-15T17:00:00Z',
    attempt: 1,
    ...o,
    scope,
    population: o.population ?? {
      rulePackId: scope.rulePackId,
      partners: scope.partners,
      period: scope.period,
      asOf: '2026-12-15T17:00:00Z',
      status: scope.kind === 'radar' ? 'open' : 'all',
    },
  };
}

export const PQH = 'ab12cd34ef56'.padEnd(64, '0');
