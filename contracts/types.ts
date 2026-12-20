/**
 * RegTrail shared domain types. COORDINATOR-OWNED: request changes in docs/build-log/NEEDS-CHRIS.md / from the coordinator.
 *
 * Data-direction rule (CLAUDE.md #2):
 *   - `DisputeCase` and `ComplaintRecord` exist ONLY inside a runner. They never cross the wire.
 *   - Everything in "Wire types" below may leave the runner: aggregates, rule outcomes, tokenized refs, hashes.
 *
 * Dates: `IsoDate` = 'YYYY-MM-DD' (calendar date in the institution's time zone; default America/New_York).
 *        `IsoDateTime` = full ISO-8601 UTC timestamp.
 * Money: integer cents.
 * Hashing: sha256 hex over `canonicalJson(value)` (keys sorted recursively, no whitespace, `undefined` dropped).
 */

export type IsoDate = string;
export type IsoDateTime = string;
export type Sha256Hex = string;

// ---------------------------------------------------------------------------------------------
// Tenancy and partners
// ---------------------------------------------------------------------------------------------

/** Tenant = one Atlassian site install. tenantId = cloudId (from FIT `context.cloudId`). */
export type TenantId = string;

export type PartnerId = string; // demo: 'kestrel' | 'pinecone' | 'larkspur'

export interface Partner {
  id: PartnerId;
  name: string;
  /** Case-token prefix, e.g. KST. */
  tokenPrefix: string;
  product: 'debit-card' | 'p2p-wallet' | 'prepaid' | 'other';
}

export const DEMO_INSTITUTION = 'Ridgeline Community Bank';
export const DEMO_PARTNERS: readonly Partner[] = [
  { id: 'kestrel', name: 'Kestrel Card', tokenPrefix: 'KST', product: 'debit-card' },
  { id: 'pinecone', name: 'Pinecone Wallet', tokenPrefix: 'PNC', product: 'p2p-wallet' },
  { id: 'larkspur', name: 'Larkspur Pay', tokenPrefix: 'LKS', product: 'prepaid' },
] as const;

export type AttestationLabel = 'bank-executed' | 'partner-attested' | 'demo';

// ---------------------------------------------------------------------------------------------
// Canonical population records (RUNNER-SIDE ONLY; see population.schema.json)
// ---------------------------------------------------------------------------------------------

export type TransferType = 'pos-debit' | 'atm' | 'p2p' | 'ach' | 'prepaid' | 'foreign-initiated' | 'other';

/** One Reg E error-resolution case, tokenized. No names, PANs, account numbers or emails. */
export interface DisputeCase {
  /** Tokenized case reference, e.g. 'KST-2b8c44'. */
  caseRef: string;
  partnerId: PartnerId;
  transferType: TransferType;
  amountCents: number;
  transactionDate: IsoDate;
  /** Date the periodic statement first reflecting the error was sent (RE1 window anchor). */
  statementSentDate: IsoDate | null;
  /** Date the institution received the consumer's notice of error. */
  noticeReceivedDate: IsoDate | null;
  noticeChannel: 'oral' | 'written' | null;
  /**
   * Account open date. Used for the new-account test only when `firstDepositDate` is null: a transfer within 30 days
   * after opening is new (certain); more than 30 days after opening is undecidable -> RE2 needs-data.
   */
  accountOpenedDate: IsoDate | null;
  /**
   * Date the first deposit to the account was made. New account = the disputed transfer occurred within 30 calendar
   * days after the first deposit (0 <= transactionDate − firstDepositDate <= 30): 20 business days / 90 days
   * (12 CFR 1005.11(c)(3)(i), (c)(3)(ii)(C)).
   */
  firstDepositDate: IsoDate | null;
  /** Oral notice: the institution asked the consumer for written confirmation (1005.11(b)(2), (c)(2)(i)(A)). */
  writtenConfirmationRequested: boolean | null;
  /** Date the requested written confirmation was received (null = not received / not requested). */
  writtenConfirmationReceivedDate: IsoDate | null;
  /** What the partner applied: standard (10 BD / 45 days) or extended (20 BD / 90 days). Used for F5. */
  timelineApplied: 'standard' | 'extended' | null;
  provisionalCreditDate: IsoDate | null;
  provisionalCreditAmountCents: number | null;
  provisionalCreditNoticeDate: IsoDate | null;
  investigationCompletedDate: IsoDate | null;
  determination: 'error' | 'no-error' | 'pending' | null;
  /** 'denied-untimely' = partner treated the notice as outside the 60-day window (F6). */
  disposition: 'corrected' | 'denied-no-error' | 'denied-untimely' | 'withdrawn' | 'open' | null;
  resultsNoticeDate: IsoDate | null;
  correctionDate: IsoDate | null;
  /** RE6 judgment attributes (sampled for human review). */
  writtenExplanationSent: boolean | null;
  documentRightsNoticeSent: boolean | null;
  status: 'open' | 'closed';
  /** Optional root-cause code for repeat-finding detection, e.g. 'HOLIDAY-CALC'. */
  rootCauseCode: string | null;
}

/** One CFPB complaint record, tokenized. */
export interface ComplaintRecord {
  /** e.g. 'CMP-81f0a2' */
  complaintRef: string;
  partnerId: PartnerId;
  /** Date the CFPB sent the complaint to the company through the Company Portal; CP1/CP2 clocks start here. */
  receivedDate: IsoDate;
  firstResponseDate: IsoDate | null;
  firstResponseType: 'closed' | 'in-progress' | null;
  finalResponseDate: IsoDate | null;
  /** Tokenized dispute case ref the complaint mentions (CP3, P1). */
  linkedCaseRef: string | null;
  issueCategory: string;
  status: 'open' | 'closed';
}

// ---------------------------------------------------------------------------------------------
// Rule metadata
// ---------------------------------------------------------------------------------------------

export type RulePackId = 'regE-1005.11' | 'cfpb-complaints';
export type RuleId = 'RE1' | 'RE2' | 'RE3' | 'RE4' | 'RE5' | 'RE6' | 'CP1' | 'CP2' | 'CP3';
export type RuleOutcomeStatus = 'pass' | 'fail' | 'n/a' | 'needs-data';

export interface RuleMeta {
  ruleId: RuleId;
  rulePackId: RulePackId;
  title: string;
  /** Short plain-language summary; never paste regulation text. */
  summary: string;
  /** e.g. '12 CFR 1005.11(c)(2)(i)' */
  citation: string;
  /** eCFR link, e.g. https://www.ecfr.gov/current/title-12/part-1005/section-1005.11#p-1005.11(c)(2)(i) */
  citationUrl: string;
  kind: 'automated' | 'judgment';
  /** P0 rules are 'active'; CP3 is 'p1'. */
  availability: 'active' | 'p1';
  effectiveFrom: IsoDate;
  /** Default KRI threshold (pass rate), e.g. 0.98. */
  defaultThreshold: number;
  /** Deterministic playbook step used by context-pack recommendations. */
  playbook: { onFail: string; onRepeat: string };
}

export interface RulePackMeta {
  rulePackId: RulePackId;
  /** e.g. 'regE-1005.11@v1' */
  version: string;
  title: string;
  effectiveFrom: IsoDate;
  rules: RuleMeta[];
}

/**
 * How a business-day window is counted when its anchor date (e.g. a notice received on a Saturday) is not a business
 * day. 'next-is-day-0': the next business day is day 0 (counting starts after it). 'next-is-day-1' (default,
 * conservative): the next business day is day 1, so the deadline is one business day earlier.
 */
export type NonBusinessDayReceipt = 'next-is-day-0' | 'next-is-day-1';

export interface CalendarConfig {
  /** e.g. 'frb-2022-2027@v1.1' */
  version: string;
  timeZone: string;
  /** ISO weekday numbers that are business days (1 = Mon … 7 = Sun). Default [1,2,3,4,5]. */
  businessWeekdays: number[];
  holidays: { date: IsoDate; name: string }[];
  /** Non-business-day receipt convention; absent = 'next-is-day-1'. */
  nonBusinessDayReceipt?: NonBusinessDayReceipt;
}

// ---------------------------------------------------------------------------------------------
// Scope (output of the deterministic scope grammar)
// ---------------------------------------------------------------------------------------------

export type RunKind = 'test' | 'monitor' | 'radar' | 'lookback';

export interface Period {
  from: IsoDate;
  to: IsoDate;
}

export interface TestScope {
  kind: RunKind;
  rulePackId: RulePackId;
  /** Empty = every active rule in the pack. */
  ruleIds: RuleId[];
  /** Explicit partner list; 'all' is expanded by the parser using ScopeContext.partners. */
  partners: PartnerId[];
  /** Population period by notice/complaint received date. Required for 'test' and 'lookback'. */
  period: Period | null;
  /** Radar horizon in business days (kind 'radar'), default 2. */
  withinBusinessDays?: number;
  /** Seeded sample for judgment rules (RE6). seed '' or size 0 = default (first 12 hex of populationQueryHash, size 25).
   *  `month` (#37): draw only from cases whose anchor date is in that closed month. `refs` (#37): a sample already drawn
   *  and stored; evaluate exactly these refs (those still in the population) instead of drawing again, and report the
   *  stored draw's `populationHash` (the population the sample was drawn from). */
  /** #37: `refs`, `populationHash` and `populationSize` given = a stored (frozen) sample to reuse, not re-draw. */
  sample?: {
    size: number;
    seed: string;
    month?: string;
    refs?: string[];
    populationHash?: Sha256Hex;
    populationSize?: number;
  };
}

export interface ScopeContext {
  /** "Today" in the institution's time zone; the grammar resolves relative dates against it. */
  today: IsoDate;
  partners: Partner[];
  /** Calendar for phrases like "last 7 business days". */
  calendar?: CalendarConfig;
  /** Labels on the Jira work item, e.g. ['regtrail-test-request'] or ['regtrail-issue']. */
  labels?: string[];
}

export type AmbiguityField = 'partner' | 'period' | 'rule' | 'rulePack';

export type ScopeParseResult =
  | {
      kind: 'ok';
      scope: TestScope;
      /** canonical echo, e.g. "RE2 · Kestrel Card · 2026-12-01 to 2026-12-15" */ normalized: string;
    }
  | {
      kind: 'ambiguous';
      /** Partial scope parsed so far. */
      partial: Partial<TestScope>;
      missing: AmbiguityField;
      /** Template question, e.g. "Which partner? Kestrel / Pinecone / Larkspur / All" */
      question: string;
      /** Explicit options the user can reply with (exact strings the grammar accepts). */
      options: string[];
    }
  | { kind: 'unrecognized'; reason: string; examples: string[] };

// ---------------------------------------------------------------------------------------------
// Jobs (gateway -> runner) — see job-protocol.md
// ---------------------------------------------------------------------------------------------

export interface PopulationSpec {
  rulePackId: RulePackId;
  partners: PartnerId[];
  period: Period | null;
  /** Point-in-time watermark: rows are evaluated as the data stood at this instant. */
  asOf: IsoDateTime;
  /** 'all' for tests/lookbacks; 'open' for radar. */
  status: 'all' | 'open';
}

export interface JobSpec {
  jobId: string;
  runId: string;
  tenantId: TenantId;
  kind: RunKind;
  scope: TestScope;
  population: PopulationSpec;
  /** Institution calendar; the runner falls back to the rules package default when absent. */
  calendar?: CalendarConfig;
  /** Per-tenant KRI thresholds by ruleId (pass rate). */
  thresholds?: Partial<Record<RuleId, number>>;
  issuedAt: IsoDateTime;
  attempt: number;
}

// ---------------------------------------------------------------------------------------------
// Wire types: results (may leave the runner)
// ---------------------------------------------------------------------------------------------

export interface ExceptionRef {
  /** Tokenized ref only. */
  ref: string;
  partnerId: PartnerId;
  ruleId: RuleId;
  status: Extract<RuleOutcomeStatus, 'fail' | 'needs-data'>;
  dueDate: IsoDate | null;
  actualDate: IsoDate | null;
  businessDaysUsed: number | null;
  /** Template reason, e.g. "Provisional credit 2026-12-03, due 2026-12-01 (10 business days; Thanksgiving excluded)". */
  reason: string;
  amountCents: number | null;
}

export interface RuleSummary {
  ruleId: RuleId;
  title: string;
  citation: string;
  citationUrl: string;
  kind: 'automated' | 'judgment';
  evaluated: number;
  pass: number;
  fail: number;
  na: number;
  needsData: number;
  /** pass / (pass + fail); null when nothing was decidable. */
  passRate: number | null;
  /** Capped at 50 per rule, sorted by ref; `exceptionsTotal` has the true count. */
  exceptions: ExceptionRef[];
  exceptionsTotal: number;
}

export interface PartnerRuleSummary {
  partnerId: PartnerId;
  rowCount: number;
  rules: Pick<RuleSummary, 'ruleId' | 'evaluated' | 'pass' | 'fail' | 'na' | 'needsData' | 'passRate'>[];
}

export interface Kri {
  partnerId: PartnerId;
  /** e.g. 'RE2.timeliness' */
  metric: string;
  ruleId: RuleId;
  value: number | null;
  threshold: number;
  breached: boolean;
  period: Period;
  /** Month-over-month change in percentage points (F9 trend alert), null if no prior month. */
  momChangePts: number | null;
  trendAlert: boolean;
  /** #37: cases evaluated for this KRI's period (n), when known. */
  n?: number;
  /** #37: n below KRI_MIN_N: never a breach or trend alert ("insufficient volume"). */
  insufficientVolume?: boolean;
  /** #37: judgment (sampled) rule: no automatic pass rate, breach, tier or escalation input; a reviewer tests the sample. */
  sampleReview?: {
    /** Sample size actually selected (e.g. 25), tenant-wide for the sampled month; 0 before the first draw. */
    selected: number;
    /** Size of the closed month's population the sample was drawn from (e.g. 480). */
    populationSize: number;
    /** Of the selected cases, how many belong to this partner. */
    partnerSelected: number;
    /** Random seed recorded once at draw time (null before the first draw). */
    seed: string | null;
    /** The closed month the sample was drawn from, and the hash of that population (re-performable). */
    month: string | null;
    populationHash: string | null;
    /** The current (open) month: its sample is drawn when the month closes. */
    nextMonth: string;
    /** Cases a reviewer has recorded as reviewed (no per-case review recording yet: 0). */
    reviewed: number;
    status: 'pending-reviewer' | 'awaiting-month-close';
  };
}

/** #37: minimum evaluated cases for a KRI to count as a breach or trend alert (same as the trend chart's minimum). */
export const KRI_MIN_N = 10;

export interface KriMonthPoint {
  partnerId: PartnerId;
  ruleId: RuleId;
  month: string; // 'YYYY-MM'
  passRate: number | null;
  evaluated: number;
}

/**
 * normal < elevated < high < critical. critical (Run 4): a breached rule's open MRA is past its commitment date.
 * Not legal advice: validate the tier rule with your compliance team.
 */
export type RiskTier = 'normal' | 'elevated' | 'high' | 'critical';

/** An open MRA (Jira item labelled regtrail-mra whose status is not Done), parsed for partner, rule and commitment. */
export interface OpenMra {
  key: string;
  partnerId: PartnerId | null;
  ruleId: RuleId | null;
  /** Commitment date (Jira due date, else "Commitment due YYYY-MM-DD" in the text). */
  dueDate: IsoDate | null;
}

/** Deterministic risk tier with its stated basis (Run 4: open-MRA aware). Text is display-ready; quote it verbatim. */
export interface RiskAssessment {
  tier: RiskTier;
  /** Why the partner has this tier, e.g. "RE2 89.8% vs 98.0% threshold", "breached RE2 has open MRA RT-13 (due 2027-01-31)". */
  basis: string[];
  /** What would raise the tier next, e.g. "Becomes critical if RT-13 isn't remediated by 2027-01-31". */
  watch: string | null;
}

export interface EscalationInput {
  partnerName: string;
  /** The partner's KRIs. */
  kris: Kri[];
  assessment: RiskAssessment;
  /** The partner's open MRAs. */
  openMras: OpenMra[];
  /** Existing RegTrail KRI-breach work items for this partner, by rule (e.g. RE2 → RT-5). */
  breachIssues: { ruleId: RuleId; key: string }[];
  repeatFinding?: { isRepeat: boolean; relatedKey: string | null; reason: string } | null;
  /** An `escalate` decision already on record for the work item. */
  escalatedAlready?: { value: string; createdAt: IsoDateTime } | null;
  /** Run ID of a completed lookback already on record for the work item. */
  lookbackOnRecord?: string | null;
}

/** Deterministic escalation answer (Run 4, #32): the agent states `answer` and `conditionsMet` verbatim. */
export interface Escalation {
  escalate: boolean;
  /** e.g. "Yes, escalate (consumer impact on RE2) and scope a lookback." */
  answer: string;
  /** Each condition from the escalation procedure that holds, in plain language. Empty when none holds. */
  conditionsMet: string[];
  scopeLookback: boolean;
  /** The decision to propose to the user (never recorded without their confirmation). */
  suggestedDecision: { type: 'escalate'; value: 'committee' | 'cco' } | null;
  /** Existing work items to update instead of opening new ones (e.g. RT-5, RT-13). */
  updateItems: string[];
  nextSteps: string[];
}

export interface RadarItem {
  ref: string;
  partnerId: PartnerId;
  ruleId: RuleId;
  /** e.g. 'provisional-credit' | 'credit-notice' | 'results-notice' | 'correction' | 'determination' | 'cfpb-response' */
  missingAction: string;
  dueDate: IsoDate;
  businessDaysRemaining: number;
  amountCents: number | null;
}

export interface LookbackSummary {
  ruleIds: RuleId[];
  period: Period;
  affectedCases: number;
  affectedAmountCents: number;
  byYear: { year: number; partnerId: PartnerId; cases: number; amountCents: number }[];
  /** sha256 of the tokenized affected-ref list (the list itself stays on the runner / in an attachment). */
  affectedRefsHash: Sha256Hex;
  /** First 100 tokenized refs, sorted. */
  sampleRefs: string[];
}

export interface SampleSelection {
  seed: string;
  size: number;
  populationSize: number;
  refs: string[];
  /** #37: the closed month the sample population was taken from ('YYYY-MM'), when restricted. */
  month?: string;
  /** #37: sha256 of the sample population's sorted, de-duplicated case refs (one per line). */
  populationHash?: Sha256Hex;
  /** #37: true when `refs` were reused from a stored sample rather than drawn in this run. */
  reused?: boolean;
}

/** What @regtrail/rules computes for a job. Pure, deterministic. */
export interface RunComputation {
  runId: string;
  kind: RunKind;
  scope: TestScope;
  rulePackId: RulePackId;
  rulePackVersion: string;
  calendarVersion: string;
  /** Non-business-day receipt convention the business-day windows were counted with (shown in replies/workpapers). */
  receiptConvention: NonBusinessDayReceipt;
  asOf: IsoDateTime;
  populationQueryHash: Sha256Hex;
  rowCount: number;
  rules: RuleSummary[];
  partners: PartnerRuleSummary[];
  kris: Kri[];
  kriTrend?: KriMonthPoint[];
  radar?: RadarItem[];
  lookback?: LookbackSummary;
  sample?: SampleSelection;
  /**
   * sha256(canonicalJson(this object without `resultHash` and `runId`)), so re-performing the same scope at the
   * same `asOf` over the same population reproduces the same hash under a new run ID.
   */
  resultHash: Sha256Hex;
}

/** What a runner sends back (signed). */
export interface RunnerResult {
  jobId: string;
  runnerId: string;
  runnerName: string;
  attestation: AttestationLabel;
  runnerVersion: string;
  /** Connector that produced the population, e.g. 'demo', 'files', 'postgres'. */
  connector: string;
  startedAt: IsoDateTime;
  completedAt: IsoDateTime;
  computation: RunComputation;
}

export interface SignedRunnerResult {
  result: RunnerResult;
  /** hex HMAC-SHA256(runnerKey, canonicalJson(result)). */
  signature: string;
}

// ---------------------------------------------------------------------------------------------
// Runs, decisions, ledger (gateway records)
// ---------------------------------------------------------------------------------------------

export type RunStatus = 'queued' | 'running' | 'completed' | 'failed' | 'needs-input' | 'canceled';

export interface RunTrigger {
  source: 'agent-assignment' | 'agent-mention' | 'agent-chat' | 'action' | 'hub' | 'monitor' | 'radar-sweep';
  issueKey?: string;
  /** accountId of the invoking user (not a secret; not consumer data). */
  actorAccountId?: string;
  taskId?: string;
}

export interface RunRecord {
  runId: string;
  tenantId: TenantId;
  status: RunStatus;
  kind: RunKind;
  scope: TestScope;
  trigger: RunTrigger;
  createdAt: IsoDateTime;
  updatedAt: IsoDateTime;
  /** Merged over all jobs of the run (one job per runner). */
  result?: RunComputation;
  /** One entry per runner that contributed. */
  runners?: { runnerId: string; runnerName: string; attestation: AttestationLabel; partners: PartnerId[] }[];
  error?: { code: ErrorCode; message: string };
  ledgerHash?: Sha256Hex;
}

export type DecisionType = 'severity' | 'escalate' | 'risk-accept' | 'lookback-scope' | 'closure' | 'retest';

export interface Decision {
  id: string;
  tenantId: TenantId;
  issueKey: string;
  type: DecisionType;
  /** severity: 'low'|'medium'|'high'|'critical'; escalate: 'committee'|'cco'; lookback-scope: 'approved' etc. */
  value: string;
  rationale: string;
  actorAccountId: string;
  createdAt: IsoDateTime;
  /** Required for risk-accept. */
  expiresAt?: IsoDate;
  linkedRunId?: string;
  ledgerHash: Sha256Hex;
}

export interface LedgerEntry {
  seq: number;
  tenantId: TenantId;
  kind: 'run' | 'decision' | 'runner' | 'install';
  refId: string;
  payloadHash: Sha256Hex;
  prevHash: Sha256Hex; // '0'.repeat(64) for the first entry per tenant
  /** sha256(prevHash + payloadHash + kind + refId + at) */
  hash: Sha256Hex;
  at: IsoDateTime;
}

// ---------------------------------------------------------------------------------------------
// Context Pack (v9 §3)
// ---------------------------------------------------------------------------------------------

export interface JiraItemRef {
  key: string;
  summary: string;
  status: string;
  labels: string[];
  url: string;
}

export interface ContextPack {
  issueKey: string;
  generatedAt: IsoDateTime;
  item: JiraItemRef & { kind: 'test-request' | 'issue' | 'mra' | 'radar' | 'other' };
  rule: (Pick<RuleMeta, 'ruleId' | 'title' | 'citation' | 'citationUrl'> & { rulePackVersion: string }) | null;
  /** Confluence procedure page linked to the rule (read via api.atlassian.com/ex/confluence/<cloudId>), else the eCFR citation. */
  procedure: { title: string; url: string; source: 'confluence' | 'citation'; lastUpdated: IsoDate | null };
  owners: {
    role: 'requester' | 'assignee' | 'reporter' | 'partner-ops' | 'testing-owner';
    accountId: string | null;
    displayName: string;
  }[];
  partner: {
    id: PartnerId;
    name: string;
    riskTier: RiskTier;
    kris: Kri[];
    /** Run 4: the tier's stated basis and what would raise it next (RiskAssessment). */
    riskBasis?: string[];
    riskWatch?: string | null;
  } | null;
  /** Run 4 (#32): deterministic escalation answer for the partner (and this work item). */
  escalation?: Escalation | null;
  priorRuns: (Pick<RunRecord, 'runId' | 'status' | 'createdAt'> & { resultHash?: Sha256Hex; summary: string })[];
  openIssues: JiraItemRef[];
  mras: JiraItemRef[];
  decisions: Decision[];
  /** Active risk acceptances expiring within 14 days, etc. */
  alerts: string[];
  repeatFinding: { isRepeat: boolean; relatedKey: string | null; reason: string };
  /** Deterministic: rule outcome + context -> playbook step. */
  recommendation: { step: string; reason: string } | null;
  freshness: { lastRunAt: IsoDateTime | null; stale: boolean };
  /** Latest completed lookback for this issue (or rule + partner), for the issue panel. */
  latestLookback?: {
    runId: string;
    period: Period;
    affectedCases: number;
    affectedAmountCents: number;
    affectedRefsHash: Sha256Hex;
  };
  /** Present when Jira (or another source) was unavailable; the pack then carries the last known data (CLAUDE.md #9). */
  degraded?: { reason: string; since: IsoDateTime };
  disclaimer: typeof NOT_LEGAL_ADVICE;
}

// ---------------------------------------------------------------------------------------------
// Errors and constants
// ---------------------------------------------------------------------------------------------

export type ErrorCode =
  | 'UNAUTHENTICATED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'BAD_REQUEST'
  | 'SCOPE_AMBIGUOUS'
  | 'SCOPE_UNRECOGNIZED'
  | 'RUNNER_OFFLINE'
  | 'RUNNER_TIMEOUT'
  | 'SIGNATURE_INVALID'
  | 'SCOPE_MISMATCH'
  | 'RESULT_HASH_MISMATCH'
  | 'ATTESTATION_INVALID'
  | 'LEASE_LOST'
  | 'JIRA_ERROR'
  | 'INTERNAL';

export const NOT_LEGAL_ADVICE = 'Not legal advice: validate rule packs with your compliance team.' as const;

/** Jira labels used by the demo scenario and the agent's routing. */
export const LABELS = {
  testRequest: 'regtrail-test-request',
  issue: 'regtrail-issue',
  mra: 'regtrail-mra',
  radar: 'regtrail-radar',
  procedure: 'regtrail-procedure',
  monitor: 'regtrail-monitor',
} as const;

// ---------------------------------------------------------------------------------------------
// @regtrail/rules public API (WP1 implements; WP2/WP4/WP5 code against these signatures)
// ---------------------------------------------------------------------------------------------

export interface RulesApi {
  listRulePacks(): RulePackMeta[];
  getRule(ruleId: RuleId): RuleMeta | undefined;
  defaultCalendar(): CalendarConfig;
  /**
   * Adds n business days. If `from` is not a business day: with `cal.nonBusinessDayReceipt` 'next-is-day-0' the next
   * business day is day 0; with 'next-is-day-1' (default) it is day 1.
   */
  addBusinessDays(from: IsoDate, n: number, cal?: CalendarConfig): IsoDate;
  /** Business days strictly after `from` up to and including `to` (0 if to <= from). */
  businessDaysBetween(from: IsoDate, to: IsoDate, cal?: CalendarConfig): number;
  parseScope(text: string, ctx: ScopeContext): ScopeParseResult;
  /** Pure evaluation of a job over a population. `now` only matters for radar/open-case logic. */
  evaluate(
    job: JobSpec,
    data: { disputes: DisputeCase[]; complaints: ComplaintRecord[]; populationQueryHash: Sha256Hex },
    opts?: { now?: IsoDateTime },
  ): RunComputation;
  /** Merge computations from several runners (same runId) into one; recomputes resultHash. */
  mergeComputations(parts: RunComputation[]): RunComputation;
  canonicalJson(value: unknown): string;
  sha256(text: string): Sha256Hex;
  /** Hash of a computation excluding `runId` and `resultHash`. */
  resultHash(c: Omit<RunComputation, 'resultHash'>): Sha256Hex;
  /** high: any breach > 10 pts below threshold or >= 2 breached KRIs; elevated: any breach or trend alert; else normal.
   *  Same as riskAssessment(kris).tier with no open MRAs. */
  riskTier(kris: Kri[]): RiskTier;
  /** Run 4: riskTier plus open MRAs. high also when a breached rule has an open MRA; critical when that MRA's
   *  commitment date is before `today` (bank-local date). */
  riskAssessment(kris: Kri[], opts?: { openMras?: OpenMra[]; today?: IsoDate }): RiskAssessment;
  /** Run 4 (#32): deterministic escalation answer from the conditions in the Reg E testing procedure. */
  escalation(input: EscalationInput): Escalation;
  /** Seeded, re-performable sample (same seed + same refs -> same selection, independent of input order).
   *  Default seed when scope.sample is absent: first 12 hex chars of populationQueryHash. Default RE6 sample size 25. */
  seededSample(refs: string[], size: number, seed: string): string[];
}

// ---------------------------------------------------------------------------------------------
// Runner job source (job-protocol.md §6) — implemented by HttpJobSource (runner) and the gateway queue
// ---------------------------------------------------------------------------------------------

export interface JobLease {
  job: JobSpec;
  leaseId: string;
  leaseExpiresAt: IsoDateTime;
}

export interface JobSource {
  claim(runnerId: string, waitMs: number): Promise<JobLease | null>;
  heartbeat(jobId: string, leaseId: string): Promise<{ leaseExpiresAt: IsoDateTime }>;
  submit(jobId: string, leaseId: string, signed: SignedRunnerResult): Promise<{ accepted: true; runId: string }>;
  fail(jobId: string, leaseId: string, code: string, message: string): Promise<void>;
}

/** Runner data connector (files | postgres | demo). Rows never leave the runner. */
export interface DataConnector {
  readonly kind: 'files' | 'postgres' | 'demo';
  /** Stable identifier of the source (file set hash, db/schema/view name) — goes into populationQueryHash. */
  describe(): Promise<{ sourceId: string; mappingHash: Sha256Hex }>;
  load(spec: PopulationSpec): Promise<{ disputes: DisputeCase[]; complaints: ComplaintRecord[] }>;
  close?(): Promise<void>;
}
