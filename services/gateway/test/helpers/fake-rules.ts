/** Deterministic fake RulesApi for gateway tests (the real one is @regtrail/rules, WP1). */
import {
  DEMO_PARTNERS,
  type JobSpec,
  type PartnerId,
  type RuleId,
  type RuleMeta,
  type RuleSummary,
  type RulesApi,
  type RunComputation,
  type ScopeContext,
  type ScopeParseResult,
  type TestScope,
} from '@regtrail/contracts';
import { canonicalJson, sha256Hex } from '../../src/crypto.js';

const CITES: Record<RuleId, string> = {
  RE1: '12 CFR 1005.11(b)(1)',
  RE2: '12 CFR 1005.11(c)(2)(i)',
  RE3: '12 CFR 1005.11(c)(1)',
  RE4: '12 CFR 1005.11(d)(1)',
  RE5: '12 CFR 1005.11(c)(3)',
  RE6: '12 CFR 1005.11(d)(1)',
  CP1: '12 U.S.C. 5534',
  CP2: '12 U.S.C. 5534',
  CP3: '12 U.S.C. 5534',
};

export function fakeRule(ruleId: RuleId): RuleMeta {
  return {
    ruleId,
    rulePackId: ruleId.startsWith('CP') ? 'cfpb-complaints' : 'regE-1005.11',
    title: `Rule ${ruleId}`,
    summary: `Summary ${ruleId}`,
    citation: CITES[ruleId],
    citationUrl: `https://www.ecfr.gov/current/title-12/part-1005/section-1005.11#${ruleId}`,
    kind: ruleId === 'RE6' ? 'judgment' : 'automated',
    availability: 'active',
    effectiveFrom: '2026-01-01',
    defaultThreshold: 0.98,
    playbook: { onFail: 'remediate', onRepeat: 'escalate' },
  };
}

const PARTNER_WORDS: Record<string, PartnerId> = { kestrel: 'kestrel', pinecone: 'pinecone', larkspur: 'larkspur' };

export function resultHash(c: Omit<RunComputation, 'resultHash'>): string {
  const { runId: _r, ...rest } = c as RunComputation;
  delete (rest as Partial<RunComputation>).resultHash;
  return sha256Hex(canonicalJson(rest));
}

function parseScope(text: string, ctx: ScopeContext): ScopeParseResult {
  const t = text.toLowerCase();
  const ruleIds = [...new Set((text.match(/\b(RE[1-6]|CP[1-3])\b/gi) ?? []).map((s) => s.toUpperCase() as RuleId))];
  let partners: PartnerId[] = Object.entries(PARTNER_WORDS)
    .filter(([w]) => t.includes(w))
    .map(([, id]) => id);
  if (/\ball\b/.test(t)) partners = DEMO_PARTNERS.map((p) => p.id);
  const lookback = (ctx.labels ?? []).includes('regtrail-issue') || /lookback/.test(t);
  const radar = /radar/.test(t);
  if (!ruleIds.length && !partners.length && !/\btest\b|radar|lookback/.test(t)) {
    return {
      kind: 'unrecognized',
      reason: 'no rule, partner or test keyword found',
      examples: ['test RE2 for Kestrel since Dec 1'],
    };
  }
  const rulePackId = ruleIds.some((r) => r.startsWith('CP')) ? 'cfpb-complaints' : 'regE-1005.11';
  const since = /since (\d{4}-\d{2}-\d{2})/.exec(t)?.[1];
  let period = since ? { from: since, to: ctx.today } : null;
  if (!period && /last 12 months/.test(t)) period = { from: '2025-12-15', to: ctx.today };
  const partial: Partial<TestScope> = { rulePackId, ruleIds, partners };
  if (!partners.length) {
    return {
      kind: 'ambiguous',
      partial,
      missing: 'partner',
      question: 'Which partner? Kestrel / Pinecone / Larkspur / All',
      options: ['Kestrel', 'Pinecone', 'Larkspur', 'All'],
    };
  }
  if (lookback && !period) {
    return {
      kind: 'ambiguous',
      partial,
      missing: 'period',
      question: 'Which lookback period?',
      options: ['Last 12 months', 'Since 2023-01-01', 'Since 2022-09-01 (4-year lookback)'],
    };
  }
  const kind = lookback ? 'lookback' : radar ? 'radar' : 'test';
  const scope: TestScope = {
    kind,
    rulePackId,
    ruleIds,
    partners,
    period: period ?? (radar ? null : { from: '2026-12-01', to: ctx.today }),
    ...(radar ? { withinBusinessDays: 2 } : {}),
  };
  const names = partners.map((p) => DEMO_PARTNERS.find((x) => x.id === p)!.name).join(', ');
  const normalized = [
    ruleIds.join(', ') || rulePackId,
    names,
    scope.period ? `${scope.period.from} to ${scope.period.to}` : 'open cases',
  ].join(' · ');
  return { kind: 'ok', scope, normalized };
}

function evaluate(job: JobSpec): RunComputation {
  const ruleIds: RuleId[] = job.scope.ruleIds.length ? job.scope.ruleIds : ['RE1', 'RE2'];
  const rows = 100 * job.scope.partners.length;
  const rules: RuleSummary[] = ruleIds.map((id) => {
    const m = fakeRule(id);
    const fail = id === 'RE2' ? 7 * job.scope.partners.length : 0;
    return {
      ruleId: id,
      title: m.title,
      citation: m.citation,
      citationUrl: m.citationUrl,
      kind: m.kind,
      evaluated: rows,
      pass: rows - fail,
      fail,
      na: 0,
      needsData: 0,
      passRate: (rows - fail) / rows,
      exceptions: fail
        ? job.scope.partners.map((p) => ({
            ref: `${p.slice(0, 3).toUpperCase()}-2b8c44`,
            partnerId: p,
            ruleId: id,
            status: 'fail' as const,
            dueDate: '2026-12-01',
            actualDate: '2026-12-03',
            businessDaysUsed: 12,
            reason: 'late',
            amountCents: 12345,
          }))
        : [],
      exceptionsTotal: fail,
    };
  });
  const c: Omit<RunComputation, 'resultHash'> = {
    runId: job.runId,
    kind: job.kind,
    scope: job.scope,
    rulePackId: job.scope.rulePackId,
    rulePackVersion: `${job.scope.rulePackId}@v1`,
    calendarVersion: 'frb-2026-2027@v1',
    receiptConvention: 'next-is-day-1',
    asOf: job.population.asOf,
    populationQueryHash: sha256Hex(canonicalJson(job.population)),
    rowCount: rows,
    rules,
    partners: job.scope.partners.map((p) => ({ partnerId: p, rowCount: 100, rules: [] })),
    kris: [],
  };
  return { ...c, resultHash: resultHash(c) };
}

function mergeComputations(parts: RunComputation[]): RunComputation {
  const first = parts[0]!;
  const partners = parts.flatMap((p) => p.scope.partners);
  const byRule = new Map<RuleId, RuleSummary>();
  for (const p of parts)
    for (const r of p.rules) {
      const cur = byRule.get(r.ruleId);
      if (!cur) byRule.set(r.ruleId, { ...r, exceptions: [...r.exceptions] });
      else {
        cur.evaluated += r.evaluated;
        cur.pass += r.pass;
        cur.fail += r.fail;
        cur.exceptions.push(...r.exceptions);
        cur.exceptionsTotal += r.exceptionsTotal;
        cur.passRate = cur.pass / (cur.pass + cur.fail);
      }
    }
  const c: Omit<RunComputation, 'resultHash'> = {
    ...first,
    scope: { ...first.scope, partners },
    rowCount: parts.reduce((s, p) => s + p.rowCount, 0),
    rules: [...byRule.values()],
    partners: parts.flatMap((p) => p.partners),
    populationQueryHash: sha256Hex(parts.map((p) => p.populationQueryHash).join('')),
  };
  delete (c as Partial<RunComputation>).resultHash;
  return { ...c, resultHash: resultHash(c) };
}

export function createFakeRules(): RulesApi {
  return {
    listRulePacks: () => [],
    getRule: (id) => fakeRule(id),
    defaultCalendar: () => ({
      version: 'frb-2026-2027@v1',
      timeZone: 'America/New_York',
      businessWeekdays: [1, 2, 3, 4, 5],
      holidays: [],
    }),
    addBusinessDays: (from) => from,
    businessDaysBetween: () => 0,
    parseScope,
    evaluate,
    mergeComputations,
    canonicalJson,
    sha256: (t) => sha256Hex(t),
    resultHash,
    riskTier: () => 'normal',
    riskAssessment: () => ({
      tier: 'normal',
      basis: ['no KRI breach, trend alert or open MRA on a breached rule'],
      watch: null,
    }),
    escalation: () => ({
      escalate: false,
      answer: 'No: no escalation condition is met. Keep monitoring.',
      conditionsMet: [],
      scopeLookback: false,
      suggestedDecision: null,
      updateItems: [],
      nextSteps: [],
    }),
    seededSample: (refs, size) => [...refs].sort().slice(0, size),
  };
}
