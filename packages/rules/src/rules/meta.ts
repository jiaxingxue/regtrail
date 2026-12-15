/**
 * Rule-pack metadata: citations, eCFR links, versions, effective dates, thresholds and deterministic playbooks.
 * Summaries are short plain-language paraphrases; they are not regulation text. Not legal advice: validate rule packs
 * with your compliance team.
 */
import type { RuleId, RuleMeta, RulePackId, RulePackMeta } from '@regtrail/contracts';

const ECFR_1005_11 = 'https://www.ecfr.gov/current/title-12/chapter-X/part-1005/subpart-A/section-1005.11';
const ecfr = (para: string) => `${ECFR_1005_11}#p-1005.11${para}`;
/** CFPB company complaint process: the clock starts when the CFPB sends the complaint to the company (Company Portal). */
const CFPB_PROCESS = 'https://www.consumerfinance.gov/compliance/consumer-complaint-program/company-process/';

export const REG_E_PACK_VERSION = 'regE-1005.11@v1.1';
export const CFPB_PACK_VERSION = 'cfpb-complaints@v1.1';
const REG_E_EFFECTIVE = '2026-01-01';
const CFPB_EFFECTIVE = '2026-01-01';

const regE = (r: Omit<RuleMeta, 'rulePackId' | 'effectiveFrom' | 'defaultThreshold' | 'availability'>): RuleMeta => ({
  ...r,
  rulePackId: 'regE-1005.11',
  availability: 'active',
  effectiveFrom: REG_E_EFFECTIVE,
  defaultThreshold: 0.98,
});

const cfpb = (r: Omit<RuleMeta, 'rulePackId' | 'effectiveFrom' | 'defaultThreshold'>): RuleMeta => ({
  ...r,
  rulePackId: 'cfpb-complaints',
  effectiveFrom: CFPB_EFFECTIVE,
  defaultThreshold: 0.95,
});

export const REG_E_RULES: readonly RuleMeta[] = [
  regE({
    ruleId: 'RE1',
    title: 'Notice coverage (60-day window from statement)',
    summary:
      'A notice of error is covered when received within 60 days after the institution sent the periodic statement first reflecting the error. The window runs from the statement date, not the transaction date.',
    citation: '12 CFR 1005.11(b)(1)(i)',
    citationUrl: ecfr('(b)(1)(i)'),
    kind: 'automated',
    playbook: {
      onFail:
        'Reopen each covered dispute denied as untimely, investigate it under 1005.11(c), and correct the partner procedure to count the 60-day window from the statement sent date.',
      onRepeat:
        'Escalate to the partner oversight committee: repeat coverage-window misapplication; require procedure re-training and a lookback of denied-untimely disputes.',
    },
  }),
  regE({
    ruleId: 'RE2',
    title: 'Determination or provisional credit timing',
    summary:
      'Determine within 10 business days of the notice (20 if the transfer was within 30 days after the first deposit), or provisionally credit within that period and finish within 45 calendar days (90 for new accounts, POS debit and foreign-initiated transfers). No provisional credit is due if requested written confirmation of an oral notice is not received within 10 business days.',
    citation: '12 CFR 1005.11(c)(1)–(3)',
    citationUrl: ecfr('(c)(1)'),
    kind: 'automated',
    playbook: {
      onFail:
        'Confirm the partner business-day calendar (holidays) and the variant applied; provisionally credit any open late cases now; open an issue with the partner for a root-cause fix.',
      onRepeat:
        'Escalate as a repeat finding: require a corrective action plan with a validation retest and scope a lookback of affected disputes.',
    },
  }),
  regE({
    ruleId: 'RE3',
    title: 'Provisional credit notice within 2 business days',
    summary:
      'When provisional credit is given, tell the consumer the amount and date of the credit within 2 business days after crediting.',
    citation: '12 CFR 1005.11(c)(2)(ii)',
    citationUrl: ecfr('(c)(2)(ii)'),
    kind: 'automated',
    playbook: {
      onFail:
        'Send any missing provisional-credit notices now and verify the partner notice trigger fires on the credit posting date.',
      onRepeat: 'Escalate as a repeat finding: require automated notice generation and a monthly evidence submission.',
    },
  }),
  regE({
    ruleId: 'RE4',
    title: 'Results reported within 3 business days',
    summary:
      'Report the investigation results to the consumer within 3 business days after completing the investigation.',
    citation: '12 CFR 1005.11(c)(1)',
    citationUrl: ecfr('(c)(1)'),
    kind: 'automated',
    playbook: {
      onFail: 'Send outstanding results notices and review the partner case-closure checklist for the notice step.',
      onRepeat:
        'Escalate as a repeat finding: require a case-closure control that blocks closing without a results notice.',
    },
  }),
  regE({
    ruleId: 'RE5',
    title: 'Error corrected within 1 business day',
    summary: 'When an error is found, correct it within 1 business day after the determination.',
    citation: '12 CFR 1005.11(c)(1)',
    citationUrl: ecfr('(c)(1)'),
    kind: 'automated',
    playbook: {
      onFail:
        'Post any outstanding corrections, including interest and fees where applicable, and confirm the correction posting workflow.',
      onRepeat: 'Escalate as a repeat finding: require same-day correction posting and a validation retest.',
    },
  }),
  regE({
    ruleId: 'RE6',
    title: 'No-error explanation and document rights (sampled)',
    summary:
      'When no error is found, the results include a written explanation and notice of the right to request the documents relied on. Judgment attribute: evaluated on a seeded, re-performable sample.',
    citation: '12 CFR 1005.11(d)',
    citationUrl: ecfr('(d)'),
    kind: 'judgment',
    playbook: {
      onFail:
        'Review the sampled letters with the partner, fix the no-error letter template and re-send where required.',
      onRepeat: 'Escalate as a repeat finding: require template governance and expand the sample in the next test.',
    },
  }),
];

export const CFPB_RULES: readonly RuleMeta[] = [
  cfpb({
    ruleId: 'CP1',
    title: 'Complaint response within 15 days',
    summary:
      'Respond to a complaint within 15 calendar days of the date the CFPB sent it to the company through the Company Portal.',
    citation: 'CFPB company complaint process (15-day response)',
    citationUrl: CFPB_PROCESS,
    kind: 'automated',
    availability: 'active',
    playbook: {
      onFail: 'Respond to any overdue complaints now and review the partner complaint intake queue and routing.',
      onRepeat:
        'Escalate as a repeat finding: late complaint responses can be referred to supervision; require staffing and SLA monitoring.',
    },
  }),
  cfpb({
    ruleId: 'CP2',
    title: 'Final complaint response within 60 days',
    summary:
      'When the first response says the work is in progress, send a final response within 60 calendar days of the date the CFPB sent the complaint to the company.',
    citation: 'CFPB company complaint process (60-day final response)',
    citationUrl: CFPB_PROCESS,
    kind: 'automated',
    availability: 'active',
    playbook: {
      onFail: 'Send outstanding final responses and add an aging report for in-progress complaints.',
      onRepeat: 'Escalate as a repeat finding: require weekly aging review of in-progress complaints.',
    },
  }),
  cfpb({
    ruleId: 'CP3',
    title: 'Complaint linked to dispute handled correctly',
    summary:
      'A complaint that references a dispute is linked to its case; flag it when the case is missing, failed its timing rules, or was closed without a results notice.',
    citation: 'Cross-source check (RegTrail); see 12 CFR 1005.11(c)',
    citationUrl: ecfr('(c)'),
    kind: 'automated',
    availability: 'p1',
    playbook: {
      onFail:
        'Open or reopen the linked dispute, complete the investigation and respond to the complaint with the outcome.',
      onRepeat: 'Escalate as a repeat finding: require complaint-to-dispute linking at intake.',
    },
  }),
];

export const RULE_PACKS: readonly RulePackMeta[] = [
  {
    rulePackId: 'regE-1005.11',
    version: REG_E_PACK_VERSION,
    title: 'Regulation E error resolution (12 CFR 1005.11)',
    effectiveFrom: REG_E_EFFECTIVE,
    rules: [...REG_E_RULES],
  },
  {
    rulePackId: 'cfpb-complaints',
    version: CFPB_PACK_VERSION,
    title: 'CFPB complaint response timeliness',
    effectiveFrom: CFPB_EFFECTIVE,
    rules: [...CFPB_RULES],
  },
];

/**
 * Known limitations per rule pack (domain review 2026-12-15), shown in workpapers and the README. Short plain-language
 * statements; not regulation text.
 */
export const KNOWN_LIMITATIONS: Readonly<Record<RulePackId, readonly string[]>> = {
  'regE-1005.11': [
    'Provisional credit amount (the full amount of the alleged error, including interest where applicable) is not checked; only its timing (RE2) and notice (RE3) are tested.',
    'The notice before debiting a provisional credit (12 CFR 1005.11(d)(2): date and amount; honoring items for 5 business days) is not tested.',
    'New-account test (transfer within 30 days after the first deposit): when firstDepositDate is missing, a transfer within 30 days after account opening is treated as new (certain); later transfers are reported as needs-data (first deposit date missing; cannot determine new-account status).',
    'Written-confirmation exception (12 CFR 1005.11(c)(2)(i)(A)) relies on writtenConfirmationRequested and writtenConfirmationReceivedDate; an oral notice with writtenConfirmationRequested unknown is treated as requiring provisional credit.',
    "The calendar's non-business-day receipt convention applies to every business-day window anchor (notice, provisional credit, investigation completed).",
    'Reg Z, Reg DD and BSA rule packs are on the roadmap.',
  ],
  'cfpb-complaints': [
    'CP1/CP2 clocks start on receivedDate, which must be the date the CFPB sent the complaint to the company through the Company Portal.',
    'Reg Z, Reg DD and BSA rule packs are on the roadmap.',
  ],
};

const BY_ID = new Map<RuleId, RuleMeta>([...REG_E_RULES, ...CFPB_RULES].map((r) => [r.ruleId, r]));

export const ALL_RULE_IDS: readonly RuleId[] = ['RE1', 'RE2', 'RE3', 'RE4', 'RE5', 'RE6', 'CP1', 'CP2', 'CP3'];

/** Deep copies so callers cannot mutate the packs. */
export function listRulePacks(): RulePackMeta[] {
  return RULE_PACKS.map((p) => ({ ...p, rules: p.rules.map(copyRule) }));
}

export function getRule(ruleId: RuleId): RuleMeta | undefined {
  const r = BY_ID.get(ruleId);
  return r ? copyRule(r) : undefined;
}

export function ruleMeta(ruleId: RuleId): RuleMeta {
  const r = BY_ID.get(ruleId);
  if (!r) throw new Error(`Unknown rule ${ruleId}`);
  return r;
}

export function packOf(ruleId: RuleId): RulePackId {
  return ruleMeta(ruleId).rulePackId;
}

export function packVersion(id: RulePackId): string {
  return id === 'regE-1005.11' ? REG_E_PACK_VERSION : CFPB_PACK_VERSION;
}

function copyRule(r: RuleMeta): RuleMeta {
  return { ...r, playbook: { ...r.playbook } };
}
