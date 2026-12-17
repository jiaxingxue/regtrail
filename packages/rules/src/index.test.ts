import { describe, expect, it } from 'vitest';
import * as pkg from './index.js';
import { rules } from './index.js';

describe('@regtrail/rules public API', () => {
  it('implements every RulesApi member and exports each as a named function', () => {
    const names = [
      'listRulePacks',
      'getRule',
      'defaultCalendar',
      'addBusinessDays',
      'businessDaysBetween',
      'parseScope',
      'evaluate',
      'mergeComputations',
      'canonicalJson',
      'sha256',
      'resultHash',
      'riskTier',
      'riskAssessment',
      'escalation',
      'seededSample',
    ] as const;
    for (const n of names) {
      expect(typeof rules[n], n).toBe('function');
      expect((pkg as Record<string, unknown>)[n], n).toBe(rules[n]);
    }
  });

  it('defaultCalendar returns a fresh copy', () => {
    const a = rules.defaultCalendar();
    a.holidays.length = 0;
    expect(rules.defaultCalendar().holidays.length).toBeGreaterThan(50);
    expect(rules.addBusinessDays('2026-11-16', 10)).toBe('2026-12-01');
  });
});
