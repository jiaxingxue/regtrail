/** Merge computations from several runners (same runId) into one; recomputes resultHash. */
import type {
  ExceptionRef,
  LookbackSummary,
  PartnerRuleSummary,
  RuleId,
  RuleSummary,
  RunComputation,
  SampleSelection,
} from '@regtrail/contracts';
import { canonicalJson, resultHash, sha256 } from '../hash.js';
import { cmp } from './population.js';
import { compareRadar } from './radar.js';
import { compareExceptions, EXCEPTION_CAP } from './summary.js';
import { passRate } from './types.js';
import { LOOKBACK_SAMPLE_REFS } from './lookback.js';

const ORDER: RuleId[] = ['RE1', 'RE2', 'RE3', 'RE4', 'RE5', 'RE6', 'CP1', 'CP2', 'CP3'];
const byOrder = (a: RuleId, b: RuleId) => ORDER.indexOf(a) - ORDER.indexOf(b);

export function mergeComputations(parts: RunComputation[]): RunComputation {
  const first = parts[0];
  if (!first) throw new Error('mergeComputations: no parts');
  for (const p of parts) {
    if (p.runId !== first.runId) throw new Error(`mergeComputations: runId mismatch (${p.runId} vs ${first.runId})`);
    if (p.rulePackId !== first.rulePackId) throw new Error('mergeComputations: rulePackId mismatch');
    if (p.receiptConvention !== first.receiptConvention)
      throw new Error('mergeComputations: receiptConvention mismatch');
  }

  const hashes = [...new Set(parts.map((p) => p.populationQueryHash))].sort();
  const merged: Omit<RunComputation, 'resultHash'> = {
    runId: first.runId,
    kind: first.kind,
    scope: {
      ...first.scope,
      partners: [...new Set(parts.flatMap((p) => p.scope.partners))].sort(cmp),
    },
    rulePackId: first.rulePackId,
    rulePackVersion: first.rulePackVersion,
    calendarVersion: first.calendarVersion,
    receiptConvention: first.receiptConvention,
    asOf: first.asOf,
    populationQueryHash: hashes.length === 1 ? (hashes[0] as string) : sha256(canonicalJson(hashes)),
    rowCount: parts.reduce((n, p) => n + p.rowCount, 0),
    rules: mergeRules(parts.map((p) => p.rules)),
    partners: mergePartners(parts.flatMap((p) => p.partners)),
    kris: parts.flatMap((p) => p.kris).sort((a, b) => cmp(a.partnerId, b.partnerId) || byOrder(a.ruleId, b.ruleId)),
  };
  if (parts.some((p) => p.kriTrend)) {
    merged.kriTrend = parts
      .flatMap((p) => p.kriTrend ?? [])
      .sort((a, b) => cmp(a.partnerId, b.partnerId) || byOrder(a.ruleId, b.ruleId) || cmp(a.month, b.month));
  }
  if (parts.some((p) => p.radar)) merged.radar = parts.flatMap((p) => p.radar ?? []).sort(compareRadar);
  const lookbacks = parts.map((p) => p.lookback).filter((l): l is LookbackSummary => !!l);
  if (lookbacks.length > 0) merged.lookback = mergeLookbacks(lookbacks);
  const samples = parts.map((p) => p.sample).filter((s): s is SampleSelection => !!s);
  if (samples.length > 0) merged.sample = mergeSamples(samples);
  return { ...merged, resultHash: resultHash(merged) };
}

function mergeRules(lists: RuleSummary[][]): RuleSummary[] {
  const by = new Map<RuleId, RuleSummary[]>();
  for (const list of lists) for (const r of list) by.set(r.ruleId, [...(by.get(r.ruleId) ?? []), r]);
  return [...by.keys()].sort(byOrder).map((ruleId) => {
    const rs = by.get(ruleId) as RuleSummary[];
    const base = rs[0] as RuleSummary;
    const sum = (k: 'evaluated' | 'pass' | 'fail' | 'na' | 'needsData' | 'exceptionsTotal') =>
      rs.reduce((n, r) => n + r[k], 0);
    const exceptions: ExceptionRef[] = rs.flatMap((r) => r.exceptions).sort(compareExceptions);
    const pass = sum('pass');
    const fail = sum('fail');
    return {
      ruleId,
      title: base.title,
      citation: base.citation,
      citationUrl: base.citationUrl,
      kind: base.kind,
      evaluated: sum('evaluated'),
      pass,
      fail,
      na: sum('na'),
      needsData: sum('needsData'),
      passRate: passRate(pass, fail),
      exceptions: exceptions.slice(0, EXCEPTION_CAP),
      exceptionsTotal: sum('exceptionsTotal'),
    };
  });
}

function mergePartners(list: PartnerRuleSummary[]): PartnerRuleSummary[] {
  const by = new Map<string, PartnerRuleSummary>();
  for (const p of list) {
    const cur = by.get(p.partnerId);
    if (!cur) {
      by.set(p.partnerId, { partnerId: p.partnerId, rowCount: p.rowCount, rules: p.rules.map((r) => ({ ...r })) });
      continue;
    }
    cur.rowCount += p.rowCount;
    for (const r of p.rules) {
      const c = cur.rules.find((x) => x.ruleId === r.ruleId);
      if (!c) cur.rules.push({ ...r });
      else {
        c.evaluated += r.evaluated;
        c.pass += r.pass;
        c.fail += r.fail;
        c.na += r.na;
        c.needsData += r.needsData;
        c.passRate = passRate(c.pass, c.fail);
      }
    }
    cur.rules.sort((a, b) => byOrder(a.ruleId, b.ruleId));
  }
  return [...by.values()].sort((a, b) => cmp(a.partnerId, b.partnerId));
}

function mergeLookbacks(ls: LookbackSummary[]): LookbackSummary {
  const first = ls[0] as LookbackSummary;
  const byYear = new Map<string, LookbackSummary['byYear'][number]>();
  for (const l of ls) {
    for (const y of l.byYear) {
      const k = `${y.year}|${y.partnerId}`;
      const cur = byYear.get(k);
      if (cur) {
        cur.cases += y.cases;
        cur.amountCents += y.amountCents;
      } else byYear.set(k, { ...y });
    }
  }
  const affectedCases = ls.reduce((n, l) => n + l.affectedCases, 0);
  const allRefs = ls.flatMap((l) => l.sampleRefs).sort();
  // When every part listed all of its refs, the merged hash is exactly sha256 of the full sorted list;
  // otherwise it is the hash of the parts' sorted hashes (each part's full list stays on its runner).
  const complete = allRefs.length === affectedCases;
  return {
    ruleIds: [...new Set(ls.flatMap((l) => l.ruleIds))].sort(byOrder),
    period: { ...first.period },
    affectedCases,
    affectedAmountCents: ls.reduce((n, l) => n + l.affectedAmountCents, 0),
    byYear: [...byYear.values()].sort((a, b) => a.year - b.year || cmp(a.partnerId, b.partnerId)),
    affectedRefsHash: complete
      ? sha256(canonicalJson(allRefs))
      : sha256(canonicalJson(ls.map((l) => l.affectedRefsHash).sort())),
    sampleRefs: allRefs.slice(0, LOOKBACK_SAMPLE_REFS),
  };
}

function mergeSamples(ss: SampleSelection[]): SampleSelection {
  const first = ss[0] as SampleSelection;
  // #37: a reused (frozen) sample: every runner echoes the stored size, population size and hash; don't sum them.
  if (ss.every((s) => s.reused)) return { ...first, refs: [...new Set(ss.flatMap((s) => s.refs))].sort() };
  return {
    seed: first.seed,
    size: ss.reduce((n, s) => n + s.size, 0),
    populationSize: ss.reduce((n, s) => n + s.populationSize, 0),
    refs: ss.flatMap((s) => s.refs).sort(),
    ...(first.month ? { month: first.month } : {}),
    // Each runner hashes only its own partners' population; the merged hash covers the sorted per-runner hashes.
    ...(ss.every((s) => s.populationHash)
      ? {
          populationHash:
            ss.length === 1
              ? first.populationHash
              : sha256(
                  ss
                    .map((s) => s.populationHash!)
                    .sort()
                    .join('\n'),
                ),
        }
      : {}),
    ...(ss.every((s) => s.reused) ? { reused: true } : {}),
  };
}
