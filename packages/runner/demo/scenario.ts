// Demo Jira items for the WP5 loader (`POST /api/demo/load`). Data only — no Jira calls here.
import { LABELS, NOT_LEGAL_ADVICE, type IsoDate, type PartnerId, type RuleId } from '@regtrail/contracts';

export interface DemoJiraItem {
  /** Stable local reference used for links and idempotency (not a Jira key). */
  ref: 'TR-1' | 'TR-2' | 'TR-3' | 'ISS-7' | 'MRA-3' | 'PROC-1';
  kind: 'test-request' | 'issue' | 'mra' | 'procedure';
  /** Jira work type to create (team-managed RT space). */
  issueType: 'Task';
  summary: string;
  /** Plain text; the loader converts it to ADF. */
  description: string;
  labels: string[];
  /** "relates to" links to other items, by local ref. */
  links: { type: 'Relates'; targetRef: DemoJiraItem['ref'] }[];
  partnerId: PartnerId | null;
  ruleIds: RuleId[];
  rootCauseCode: string | null;
  /** Jira due date (MRA commitment). */
  dueDate: IsoDate | null;
}

const ECFR_1005_11 = 'https://www.ecfr.gov/current/title-12/chapter-X/part-1005/subpart-A/section-1005.11';

export const DEMO_SCENARIO: { version: string; items: readonly DemoJiraItem[] } = {
  version: '1.0.0',
  items: [
    {
      ref: 'TR-1',
      kind: 'test-request',
      issueType: 'Task',
      summary: 'Test RE2 provisional credit – Kestrel – Nov 2026',
      description:
        'Test request: run rule RE2 (provisional credit timing) on the full population of Kestrel Card disputes with notices received in November 2026. Assign this work item to RegTrail Test Runner to run it.',
      labels: [LABELS.testRequest],
      links: [{ type: 'Relates', targetRef: 'PROC-1' }],
      partnerId: 'kestrel',
      ruleIds: ['RE2'],
      rootCauseCode: null,
      dueDate: null,
    },
    {
      ref: 'TR-2',
      kind: 'test-request',
      issueType: 'Task',
      summary: 'Test CFPB complaint response timeliness – all partners – Q4 2026',
      description:
        'Test request: run CP1 (first response) and CP2 (final response) on CFPB complaints for all partners received in Q4 2026. Assign this work item to RegTrail Test Runner to run it.',
      labels: [LABELS.testRequest],
      links: [{ type: 'Relates', targetRef: 'PROC-1' }],
      partnerId: null,
      ruleIds: ['CP1', 'CP2'],
      rootCauseCode: null,
      dueDate: null,
    },
    {
      ref: 'TR-3',
      kind: 'test-request',
      issueType: 'Task',
      summary: 'Test RE3 credit notices – Pinecone – since Dec 1',
      description:
        'Test request: run rule RE3 (provisional credit notice) on Pinecone Wallet disputes with notices received since Dec 1. Assign this work item to RegTrail Test Runner to run it.',
      labels: [LABELS.testRequest],
      links: [{ type: 'Relates', targetRef: 'PROC-1' }],
      partnerId: 'pinecone',
      ruleIds: ['RE3'],
      rootCauseCode: null,
      dueDate: null,
    },
    {
      // No period on purpose: assigning ISS-7 to the Test Runner triggers the M5 lookback, which asks for one.
      ref: 'ISS-7',
      kind: 'issue',
      issueType: 'Task',
      summary: 'Late provisional credit – Kestrel',
      description:
        'Issue: Kestrel Card posted provisional credit after the holiday-adjusted deadline (rule RE2, Reg E provisional credit timing). Partner: Kestrel. Root cause: HOLIDAY-CALC (the partner business-day calculator mishandles federal holidays). Related prior finding: MRA-3. Assign to RegTrail Test Runner to scope the lookback.',
      labels: [LABELS.issue],
      links: [
        { type: 'Relates', targetRef: 'MRA-3' },
        { type: 'Relates', targetRef: 'PROC-1' },
      ],
      partnerId: 'kestrel',
      ruleIds: ['RE2'],
      rootCauseCode: 'HOLIDAY-CALC',
      dueDate: null,
    },
    {
      ref: 'MRA-3',
      kind: 'mra',
      issueType: 'Task',
      summary: 'Prior-year MRA: Reg E provisional credit timing (Kestrel)',
      description:
        'Matter requiring attention from the prior-year examination: Kestrel Card posted provisional credit late around the Thanksgiving and Christmas 2025 holidays (rule RE2). Root cause: HOLIDAY-CALC. Commitment to examiners: correct the partner business-day calendar, validate with a full-population retest, and report to the compliance committee. Commitment due 2027-01-31.',
      labels: [LABELS.mra],
      links: [],
      partnerId: 'kestrel',
      ruleIds: ['RE2'],
      rootCauseCode: 'HOLIDAY-CALC',
      dueDate: '2027-01-31',
    },
    {
      ref: 'PROC-1',
      kind: 'procedure',
      issueType: 'Task',
      summary: 'Procedure: Reg E error resolution testing (reference)',
      description: `Procedure reference for Reg E error resolution testing (rules RE1–RE6) and CFPB complaint timeliness (CP1–CP3). Regulation: 12 CFR 1005.11 (${ECFR_1005_11}). Business days follow the bank calendar configured in RegTrail Admin (Federal Reserve holidays by default). ${NOT_LEGAL_ADVICE}`,
      labels: [LABELS.procedure],
      links: [],
      partnerId: null,
      ruleIds: ['RE1', 'RE2', 'RE3', 'RE4', 'RE5', 'RE6', 'CP1', 'CP2', 'CP3'],
      rootCauseCode: null,
      dueDate: null,
    },
  ],
};
