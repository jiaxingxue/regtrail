/**
 * Deterministic scope grammar: turns requests like "test RE2 for Kestrel since Dec 1" into a TestScope.
 * Case-insensitive; ignores the generic Jira preamble and unknown words. No LLM, no I/O.
 *
 * Continuations: the gateway re-parses `original + '\n' + reply`, so every option offered in an `ambiguous`
 * result is itself a phrase this grammar accepts. Where two phrases conflict, the later one wins.
 */
import type {
  Partner,
  PartnerId,
  Period,
  RuleId,
  RulePackId,
  RunKind,
  ScopeContext,
  ScopeParseResult,
  TestScope,
} from '@regtrail/contracts';
import { packOf } from '../rules/meta.js';
import { findPeriods, NUM, pickPeriod, toNumber } from './periods.js';

const RULE_ORDER: RuleId[] = ['RE1', 'RE2', 'RE3', 'RE4', 'RE5', 'RE6', 'CP1', 'CP2', 'CP3'];
const DEFAULT_RADAR_WITHIN = 2;
const MONITOR_MONTHS = 13;

export const PERIOD_OPTIONS = ['Last 30 days', 'Month to date', 'Last month', 'Quarter to date'];
export const LOOKBACK_PERIOD_OPTIONS = ['Last 12 months', 'Since 2023-01-01', 'Since 2022-09-01 (4-year lookback)'];
export const PACK_OPTIONS = ['Reg E', 'CFPB complaints'];

export const SCOPE_EXAMPLES = [
  'test RE2 for Kestrel since Dec 1',
  'Reg E for all partners last month',
  'CFPB complaints for Pinecone Q4',
  'radar for Larkspur: due in 2 business days',
  'scope the lookback for RE2 Kestrel since 2023-01-01',
];

/** Generic Jira agent preambles (the quoted work-item title inside them is kept). */
const PREAMBLES: RegExp[] = [
  /you have been assigned to (?:a|the|this) work item/g,
  /analy[sz]e the details of the work item and get started\.?/g,
  /you have been mentioned in a comment(?: on (?:a|the|this) work item)?/g,
  /analy[sz]e the (?:comment|details)[^.\n]*\.?/g,
];

/** Rule names, longest phrase first; matched text is masked so "credit notice" doesn't also hit "provisional credit". */
const RULE_PHRASES: [RegExp, RuleId][] = [
  [/\bprovisional[\s-]+credit\s+notices?\b|\bcredit\s+notices?\b/g, 'RE3'],
  [/\bresults?\s+notices?\b/g, 'RE4'],
  [/\bcomplaint\s+responses?\b|\bfirst\s+responses?\b/g, 'CP1'],
  [/\bfinal\s+responses?\b/g, 'CP2'],
  [/\bprovisional[\s-]+credits?\b|\bdetermination\b/g, 'RE2'],
  [/\bcorrections?\b/g, 'RE5'],
  [/\bcoverage\b|\b60[\s-]*day(?:\s+window)?\b|\bsixty[\s-]*day\b/g, 'RE1'],
  [/\b(?:no[\s-]+error\s+)?explanations?\b|\bdocument[\s-]+rights\b/g, 'RE6'],
  [/\bcomplaint\s+link(?:ing|s)?\b|\blinked\s+(?:dispute|case)s?\b/g, 'CP3'],
];

const PACK_PHRASES: [RegExp, RulePackId][] = [
  [/\breg(?:ulation)?[\s.-]*e\b|\berror[\s-]+resolution\b|\bdisputes?\b|\b1005\.11\b/g, 'regE-1005.11'],
  [/\bcomplaints?\b|\bcfpb\b/g, 'cfpb-complaints'],
];

const PACK_LABEL: Record<RulePackId, string> = { 'regE-1005.11': 'Reg E', 'cfpb-complaints': 'CFPB complaints' };

interface Hit<T> {
  value: T;
  index: number;
}

function scan<T>(t: string, re: RegExp, value: (m: RegExpExecArray) => T | null, hits: Hit<T>[]): string {
  return t.replace(re, (...args) => {
    const match = args[0] as string;
    const index = args[args.length - 2] as number;
    const m = Object.assign(args.slice(0, -2) as string[], { index, input: t }) as unknown as RegExpExecArray;
    const v = value(m);
    if (v === null) return match;
    hits.push({ value: v, index });
    return ' '.repeat(match.length);
  });
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Short display name: first word of the partner name ("Kestrel"). */
function shortName(p: Partner): string {
  return p.name.split(/\s+/)[0] ?? p.name;
}

export function parseScope(text: string, ctx: ScopeContext): ScopeParseResult {
  const original = text ?? '';
  let t = ` ${original.toLowerCase().replace(/[‘’]/g, "'")} `;
  for (const re of PREAMBLES) t = t.replace(re, (m) => ' '.repeat(m.length));

  // Sample: "sample 25 seed abc", "sample of 10", "seed abc".
  let sample: TestScope['sample'];
  {
    const re = new RegExp(
      `\\bsample(?:\\s+(?:size|of))?\\s+(${NUM})(?:\\s+(?:cases\\s+)?(?:with\\s+|using\\s+)?seed\\s+([a-z0-9_-]+))?`,
      'gi',
    );
    let m: RegExpExecArray | null;
    while ((m = re.exec(t))) {
      const size = toNumber((m[1] as string).toLowerCase());
      if (size) {
        const seed = m[2] ? original.slice(m.index - 1 + m[0].length - m[2].length, m.index - 1 + m[0].length) : '';
        sample = { size, seed: seed || (sample?.seed ?? '') };
      }
      t = t.slice(0, m.index) + ' '.repeat(m[0].length) + t.slice(m.index + m[0].length);
    }
    const sre = /\bseed\s+([a-z0-9_-]+)/g;
    while ((m = sre.exec(t))) {
      const seed = original.slice(m.index - 1 + m[0].length - (m[1] as string).length, m.index - 1 + m[0].length);
      sample = { size: sample?.size ?? 25, seed };
      t = t.slice(0, m.index) + ' '.repeat(m[0].length) + t.slice(m.index + m[0].length);
    }
  }

  // Kind / intent.
  let within: number | undefined;
  const radarHits: Hit<true>[] = [];
  t = scan(
    t,
    new RegExp(
      `\\b(?:due|deadlines?)\\s+(?:in|within)\\s+(${NUM})\\s+business\\s+days?\\b|\\bwithin\\s+(${NUM})\\s+business\\s+days?\\b`,
      'g',
    ),
    (m) => {
      const n = toNumber((m[1] ?? m[2]) as string);
      if (n === null) return null;
      within = n;
      return true;
    },
    radarHits,
  );
  t = scan(
    t,
    /\bradar\b|\bapproaching\s+deadlines?\b|\bat[\s-]risk\b|\bdue\s+soon\b|\bupcoming\s+deadlines?\b/g,
    () => true,
    radarHits,
  );
  const lookbackHits: Hit<true>[] = [];
  // Don't mask "N-year lookback": the period finder needs it.
  for (const m of t.matchAll(/\blook[\s-]?backs?\b/g)) lookbackHits.push({ value: true, index: m.index ?? 0 });
  const monitorHits: Hit<true>[] = [];
  t = scan(t, /\bmonitor(?:ing)?\b/g, () => true, monitorHits);
  const testWord = /\btest(?:s|ing)?\b|\bcheck\b|\bre-?perform\b/.test(t);

  // Rules.
  const ruleHits: Hit<RuleId>[] = [];
  t = scan(
    t,
    /\b(re|cp)\s?-?([1-9])\b/g,
    (m) => {
      const id = `${(m[1] as string).toUpperCase()}${m[2]}`;
      return (RULE_ORDER as string[]).includes(id) ? (id as RuleId) : null;
    },
    ruleHits,
  );
  for (const [re, id] of RULE_PHRASES) t = scan(t, re, () => id, ruleHits);

  // Packs.
  const packHits: Hit<RulePackId>[] = [];
  for (const [re, id] of PACK_PHRASES) t = scan(t, re, () => id, packHits);

  // Partners.
  const partnerHits: Hit<PartnerId | 'all'>[] = [];
  t = scan(
    t,
    /\ball\s+(?:the\s+)?partners\b|\bevery\s+partner\b|\bacross\s+all\b|\bfor\s+all\b|^\s*all\s*$/gm,
    () => 'all',
    partnerHits,
  );
  for (const p of ctx.partners) {
    const names = [p.name, p.id, shortName(p), p.tokenPrefix].map((s) => s.toLowerCase()).filter((s) => s.length >= 3);
    const alts = [...new Set(names)].sort((a, b) => b.length - a.length).map(escapeRe);
    t = scan(t, new RegExp(`\\b(?:${alts.join('|')})\\b`, 'g'), () => p.id, partnerHits);
  }

  // Periods (on the masked text, so rule/partner words can't be mistaken for dates).
  const periodHit = pickPeriod(findPeriods(t, ctx.today, ctx.calendar));

  // --- Resolve -----------------------------------------------------------------------------------------------
  const last = <T>(hits: Hit<T>[]): Hit<T> | undefined =>
    hits.reduce<Hit<T> | undefined>((a, h) => (!a || h.index >= a.index ? h : a), undefined);
  const lastAny = (...lists: Hit<unknown>[][]) => Math.max(-1, ...lists.flat().map((h) => h.index));

  let kind: RunKind = 'test';
  const labelLookback = (ctx.labels ?? []).some((l) => l.toLowerCase() === 'regtrail-issue');
  if (radarHits.length > 0 || lookbackHits.length > 0 || monitorHits.length > 0) {
    const r = lastAny(radarHits);
    const l = lastAny(lookbackHits);
    const mo = lastAny(monitorHits);
    kind = r >= l && r >= mo ? 'radar' : l >= mo ? 'lookback' : 'monitor';
  } else if (labelLookback) kind = 'lookback';

  // Pack: the last explicit pack phrase wins; otherwise the pack of the rules mentioned.
  const explicitPack = last(packHits)?.value;
  const rulePacks = [...new Set(ruleHits.map((h) => packOf(h.value)))];
  const rulePackId: RulePackId | undefined = explicitPack ?? (rulePacks.length === 1 ? rulePacks[0] : undefined);
  const ruleIds = RULE_ORDER.filter(
    (r) => ruleHits.some((h) => h.value === r) && (!rulePackId || packOf(r) === rulePackId),
  );

  let partners: PartnerId[] = [];
  if (partnerHits.some((h) => h.value === 'all')) partners = ctx.partners.map((p) => p.id);
  else partners = [...new Set(partnerHits.map((h) => h.value as PartnerId))];
  if (partners.length === 0 && ctx.partners.length === 1) partners = [ctx.partners[0]!.id];
  partners = ctx.partners.map((p) => p.id).filter((id) => partners.includes(id));

  let period: Period | null = periodHit?.period ?? null;
  if (kind === 'radar') period = null;
  if (kind === 'monitor' && !period) {
    period = { from: `${shiftMonth(ctx.today.slice(0, 7), -(MONITOR_MONTHS - 1))}-01`, to: ctx.today };
  }

  const somethingTestable =
    ruleHits.length +
      packHits.length +
      partnerHits.length +
      radarHits.length +
      lookbackHits.length +
      monitorHits.length >
      0 ||
    periodHit !== null ||
    testWord ||
    labelLookback;
  if (!somethingTestable) {
    return {
      kind: 'unrecognized',
      reason: 'No rule, rule pack, partner or period found in the request.',
      examples: [...SCOPE_EXAMPLES],
    };
  }

  const partial: Partial<TestScope> = { kind, ruleIds, partners, period };
  if (rulePackId) partial.rulePackId = rulePackId;
  if (kind === 'radar') partial.withinBusinessDays = within ?? DEFAULT_RADAR_WITHIN;
  if (sample) partial.sample = sample;

  if (partners.length === 0) {
    const names = ctx.partners.map(shortName);
    // NEEDS-AGENTS P2 #6: when the period is missing too, ask for both in one question (never guess either).
    if (!period && kind === 'test' && rulePackId) {
      const periodHint = PERIOD_OPTIONS.join(' / ');
      return {
        kind: 'ambiguous',
        partial,
        missing: 'partner',
        question: `Which partner and period? Partner: ${[...names, 'All'].join(' / ')}. Period: ${periodHint}. Reply with both, e.g. "${names[0] ?? 'All partners'} last month".`,
        options: [...names, 'All partners'].map((n) => `${n} · Last month`),
      };
    }
    return {
      kind: 'ambiguous',
      partial,
      missing: 'partner',
      question: `Which partner? ${[...names, 'All'].join(' / ')}`,
      options: [...names, 'All partners'],
    };
  }
  if (!rulePackId) {
    return {
      kind: 'ambiguous',
      partial,
      missing: 'rulePack',
      question: `Which rules? ${PACK_OPTIONS.join(' / ')}`,
      options: [...PACK_OPTIONS],
    };
  }
  if (!period && (kind === 'test' || kind === 'lookback')) {
    const options = kind === 'lookback' ? LOOKBACK_PERIOD_OPTIONS : PERIOD_OPTIONS;
    return {
      kind: 'ambiguous',
      partial,
      missing: 'period',
      question: `${kind === 'lookback' ? 'Which lookback period?' : 'Which period?'} ${options.join(' / ')}`,
      options: [...options],
    };
  }

  const scope: TestScope = { kind, rulePackId, ruleIds, partners, period };
  if (kind === 'radar') scope.withinBusinessDays = within ?? DEFAULT_RADAR_WITHIN;
  // An empty seed means "use the default seed" (first 12 hex chars of the population query hash).
  if (sample) scope.sample = sample;
  return { kind: 'ok', scope, normalized: normalizeScope(scope, ctx.partners) };
}

function shiftMonth(month: string, n: number): string {
  const y = Number(month.slice(0, 4));
  const m = Number(month.slice(5, 7)) - 1 + n;
  const yy = y + Math.floor(m / 12);
  return `${yy}-${String((((m % 12) + 12) % 12) + 1).padStart(2, '0')}`;
}

/** Canonical echo, e.g. "RE2 · Kestrel Card · 2026-12-01 to 2026-12-15". */
export function normalizeScope(scope: TestScope, partners: Partner[]): string {
  const parts: string[] = [];
  if (scope.kind !== 'test') parts.push(scope.kind.charAt(0).toUpperCase() + scope.kind.slice(1));
  parts.push(scope.ruleIds.length > 0 ? scope.ruleIds.join(', ') : PACK_LABEL[scope.rulePackId]);
  const all = partners.length > 1 && partners.every((p) => scope.partners.includes(p.id));
  parts.push(
    all ? 'All partners' : scope.partners.map((id) => partners.find((p) => p.id === id)?.name ?? id).join(', '),
  );
  if (scope.kind === 'radar')
    parts.push(`due within ${scope.withinBusinessDays ?? DEFAULT_RADAR_WITHIN} business days`);
  else if (scope.period) parts.push(`${scope.period.from} to ${scope.period.to}`);
  if (scope.sample) parts.push(`sample ${scope.sample.size}${scope.sample.seed ? ` seed ${scope.sample.seed}` : ''}`);
  return parts.join(' · ');
}
