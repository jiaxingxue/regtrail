/**
 * @regtrail/rules — business-day calendar, cited rule packs, testing math, Deadline Radar, scope grammar, hashing.
 * Pure TypeScript: no Forge, database or network code. Deterministic: no clocks, no randomness, no LLM calls.
 * Not legal advice: validate rule packs with your compliance team.
 */
import type { CalendarConfig, RulesApi } from '@regtrail/contracts';
import { addBusinessDays, businessDaysBetween } from './calendar/business-days.js';
import { frbCalendar } from './calendar/frb.js';
import { evaluate } from './engine/evaluate.js';
import { mergeComputations } from './engine/merge.js';
import { CONSUMER_IMPACT_RULES, escalation, riskAssessment, riskTier } from './engine/risk.js';
import { seededSample } from './engine/sample.js';
import { parseScope } from './grammar/parse-scope.js';
import { canonicalJson, resultHash, sha256 } from './hash.js';
import { getRule, listRulePacks } from './rules/meta.js';

export const RULES_PACKAGE_VERSION = '1.2.0';

/** The default institution calendar (FRB holidays 2022–2027, America/New_York). Returns a fresh copy. */
export function defaultCalendar(): CalendarConfig {
  return frbCalendar();
}

export {
  addBusinessDays,
  businessDaysBetween,
  canonicalJson,
  evaluate,
  getRule,
  listRulePacks,
  mergeComputations,
  parseScope,
  resultHash,
  riskAssessment,
  riskTier,
  escalation,
  CONSUMER_IMPACT_RULES,
  seededSample,
  sha256,
};

export const rules: RulesApi = {
  listRulePacks,
  getRule,
  defaultCalendar,
  addBusinessDays,
  businessDaysBetween,
  parseScope,
  evaluate,
  mergeComputations,
  canonicalJson,
  sha256,
  resultHash,
  riskTier,
  riskAssessment,
  escalation,
  seededSample,
};

// Extras (not part of RulesApi) that other packages may find useful.
export {
  isBusinessDay,
  nextBusinessDayOnOrAfter,
  holidaysInWindow,
  holidayName,
  businessDaysUsed,
  receiptConvention,
  DEFAULT_NON_BUSINESS_DAY_RECEIPT,
} from './calendar/business-days.js';
export { FRB_CALENDAR_VERSION, DEFAULT_TIME_ZONE, FRB_HOLIDAYS_2022_2027 } from './calendar/frb.js';
export { dateInTimeZone, addCalendarDays, calendarDaysBetween } from './dates.js';
export {
  REG_E_PACK_VERSION,
  CFPB_PACK_VERSION,
  ALL_RULE_IDS,
  KNOWN_LIMITATIONS,
  packOf,
  packVersion,
} from './rules/meta.js';
export { deriveVariant, isCovered, writtenConfirmationException } from './rules/regE.js';
export { resolveRuleIds } from './engine/evaluate.js';
export { DEFAULT_SAMPLE_SIZE, defaultSeed } from './engine/sample.js';
export { DEFAULT_RADAR_WITHIN } from './engine/radar.js';
export { TREND_ALERT_DROP_PTS } from './engine/kri.js';
export { EXCEPTION_CAP } from './engine/summary.js';
