import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { getRule, listRulePacks } from './meta.js';

const schema = JSON.parse(
  readFileSync(fileURLToPath(new URL('../../../../contracts/rulepack.schema.json', import.meta.url)), 'utf8'),
);

describe('rule-pack metadata', () => {
  const packs = listRulePacks();

  it('has both packs with versions and effective dates', () => {
    expect(packs.map((p) => p.version)).toEqual(['regE-1005.11@v1.1', 'cfpb-complaints@v1.1']);
    for (const p of packs) expect(p.effectiveFrom).toBe('2026-01-01');
  });

  it('validates against contracts/rulepack.schema.json', () => {
    const ajv = new Ajv2020({ strict: false, allErrors: true });
    addFormats(ajv);
    const validate = ajv.compile(schema);
    for (const p of packs) expect(validate(p), JSON.stringify(validate.errors)).toBe(true);
  });

  it('cites 12 CFR 1005.11 with eCFR links for Reg E rules', () => {
    for (const r of packs[0]!.rules) {
      expect(r.citation).toMatch(/^12 CFR 1005\.11/);
      expect(r.citationUrl).toMatch(
        /^https:\/\/www\.ecfr\.gov\/current\/title-12\/chapter-X\/part-1005\/subpart-A\/section-1005\.11#p-1005\.11\(/,
      );
      expect(r.defaultThreshold).toBe(0.98);
    }
    expect(getRule('RE2')!.citationUrl).toBe(
      'https://www.ecfr.gov/current/title-12/chapter-X/part-1005/subpart-A/section-1005.11#p-1005.11(c)(1)',
    );
  });

  it('marks RE6 as judgment and CP3 as P1; CP thresholds 0.95', () => {
    expect(getRule('RE6')!.kind).toBe('judgment');
    expect(getRule('CP3')!.availability).toBe('p1');
    for (const r of packs[1]!.rules) expect(r.defaultThreshold).toBe(0.95);
  });

  it('every rule has deterministic playbook steps', () => {
    for (const p of packs) for (const r of p.rules) expect(r.playbook.onFail && r.playbook.onRepeat).toBeTruthy();
  });

  it('returns copies (callers cannot mutate the packs)', () => {
    getRule('RE1')!.title = 'changed';
    listRulePacks()[0]!.rules[0]!.playbook.onFail = 'x';
    expect(getRule('RE1')!.title).not.toBe('changed');
    expect(getRule('RE1')!.playbook.onFail).not.toBe('x');
    expect(getRule('XX' as never)).toBeUndefined();
  });
});
