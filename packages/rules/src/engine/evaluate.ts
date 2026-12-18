/** Pure, deterministic evaluation of a job over a population (runs inside a runner). */
import type {
  ComplaintRecord,
  DisputeCase,
  IsoDate,
  IsoDateTime,
  JobSpec,
  PartnerId,
  Period,
  RuleId,
  RulePackId,
  RunComputation,
  SampleSelection,
  Sha256Hex,
  TestScope,
} from '@regtrail/contracts';
import { receiptConvention, sharedDefaultCalendar } from '../calendar/business-days.js';
import { dateInTimeZone, monthOf } from '../dates.js';
import { resultHash, sha256 } from '../hash.js';
import { evalCP1, evalCP2 } from '../rules/cfpb.js';
import { evalCP3 } from '../rules/cp3.js';
import { CFPB_RULES, packVersion, REG_E_RULES } from '../rules/meta.js';
import type { EvalContext, Outcome } from '../rules/outcome.js';
import { evalRE1, evalRE2, evalRE3, evalRE4, evalRE5, evalRE6, isRE6Eligible } from '../rules/regE.js';
import { buildKris, buildTrend, monthly, monthsInData, MONITOR_TREND_MONTHS, trailingMonths } from './kri.js';
import { buildLookback } from './lookback.js';
import { cmp, disputeAnchor, disputeAsOf, filterComplaints, filterDisputes } from './population.js';
import { buildRadar, DEFAULT_RADAR_WITHIN } from './radar.js';
import { DEFAULT_SAMPLE_SIZE, defaultSeed, seededSample } from './sample.js';
import { partnerSummary, ruleSummary } from './summary.js';
import type { CaseResult } from './types.js';

export interface EvaluateData {
  disputes: DisputeCase[];
  complaints: ComplaintRecord[];
  populationQueryHash: Sha256Hex;
}

const ORDER: RuleId[] = ['RE1', 'RE2', 'RE3', 'RE4', 'RE5', 'RE6', 'CP1', 'CP2', 'CP3'];

/** Scoped rules within the pack, in canonical order; empty scope = every active rule of the pack. */
export function resolveRuleIds(scope: Pick<TestScope, 'ruleIds'>, packId: RulePackId): RuleId[] {
  const pack = packId === 'regE-1005.11' ? REG_E_RULES : CFPB_RULES;
  const inPack = new Set(pack.map((r) => r.ruleId));
  const requested = scope.ruleIds.filter((r) => inPack.has(r));
  const ids = requested.length > 0 ? requested : pack.filter((r) => r.availability === 'active').map((r) => r.ruleId);
  return ORDER.filter((r) => ids.includes(r));
}

/** "Today" for the evaluation: the as-of watermark's date in the calendar time zone. */
export function evaluationDate(asOf: IsoDateTime | undefined, timeZone: string, now?: IsoDateTime): IsoDate {
  const instant = asOf || now;
  if (!instant) throw new Error('evaluate: population.asOf is required');
  return dateInTimeZone(instant, timeZone);
}

export function evaluate(job: JobSpec, data: EvaluateData, opts?: { now?: IsoDateTime }): RunComputation {
  const cal = job.calendar ?? sharedDefaultCalendar();
  const today = evaluationDate(job.population.asOf, cal.timeZone, opts?.now);
  const ctx: EvalContext = { today, cal };
  const scope = job.scope;
  const packId = scope.rulePackId ?? job.population.rulePackId;
  const ruleIds = resolveRuleIds(scope, packId);
  const period = job.population.period ?? scope.period ?? null;
  const spec = job.population;

  const results: CaseResult[] = [];
  let sample: SampleSelection | undefined;
  let rowCount: number;
  let disputes: DisputeCase[] = [];
  let complaints: ComplaintRecord[] = [];
  const anchors: IsoDate[] = [];

  if (packId === 'regE-1005.11') {
    disputes = filterDisputes(data.disputes, spec, period, today);
    rowCount = disputes.length;
    const evaluators: Partial<Record<RuleId, (c: DisputeCase) => Outcome>> = {
      RE1: (c) => evalRE1(c),
      RE2: (c) => evalRE2(c, ctx),
      RE3: (c) => evalRE3(c, ctx),
      RE4: (c) => evalRE4(c, ctx),
      RE5: (c) => evalRE5(c, ctx),
    };
    for (const c of disputes) {
      const anchor = disputeAnchor(c);
      anchors.push(anchor);
      for (const ruleId of ruleIds) {
        const fn = evaluators[ruleId];
        if (fn)
          results.push({
            ref: c.caseRef,
            partnerId: c.partnerId,
            ruleId,
            anchor,
            amountCents: c.amountCents,
            outcome: fn(c),
          });
      }
    }
    if (ruleIds.includes('RE6')) {
      // #37: a sample can be restricted to one closed month, and a stored sample is reused instead of re-drawn.
      const month = scope.sample?.month;
      const eligible = disputes.filter((c) => isRE6Eligible(c) && (!month || monthOf(disputeAnchor(c)) === month));
      const seed = scope.sample?.seed || defaultSeed(data.populationQueryHash);
      const size = scope.sample?.size || DEFAULT_SAMPLE_SIZE;
      const popRefs = [...new Set(eligible.map((c) => c.caseRef))].sort();
      const stored = scope.sample?.refs;
      const inPop = new Set(popRefs);
      const refs = stored ? [...new Set(stored)].filter((r) => inPop.has(r)).sort() : seededSample(popRefs, size, seed);
      sample = {
        seed,
        size,
        populationSize: (stored && scope.sample?.populationSize) || eligible.length,
        refs,
        ...(month ? { month } : {}),
        // A reused sample keeps the hash of the population it was drawn from.
        populationHash: (stored && scope.sample?.populationHash) || sha256(popRefs.join('\n')),
        ...(stored ? { reused: true } : {}),
      };
      const picked = new Set(refs);
      for (const c of eligible) {
        if (!picked.has(c.caseRef)) continue;
        results.push({
          ref: c.caseRef,
          partnerId: c.partnerId,
          ruleId: 'RE6',
          anchor: disputeAnchor(c),
          amountCents: c.amountCents,
          outcome: evalRE6(c),
        });
      }
    }
  } else {
    complaints = filterComplaints(data.complaints, spec, period, today);
    rowCount = complaints.length;
    const linked = ruleIds.includes('CP3') ? linkedCaseIndex(data.disputes, today) : new Map<string, DisputeCase>();
    for (const c of complaints) {
      anchors.push(c.receivedDate);
      for (const ruleId of ruleIds) {
        const o = ruleId === 'CP1' ? evalCP1(c, ctx) : ruleId === 'CP2' ? evalCP2(c, ctx) : evalCP3(c, linked, ctx);
        results.push({
          ref: c.complaintRef,
          partnerId: c.partnerId,
          ruleId,
          anchor: c.receivedDate,
          amountCents: null,
          outcome: o,
        });
      }
    }
  }

  results.sort((a, b) => cmp(a.ref, b.ref) || cmp(a.ruleId, b.ruleId));
  const byRule = new Map<RuleId, CaseResult[]>();
  for (const r of results) {
    let l = byRule.get(r.ruleId);
    if (!l) byRule.set(r.ruleId, (l = []));
    l.push(r);
  }

  const partners = partnerList(spec.partners.length > 0 ? spec.partners : scope.partners, [
    ...disputes.map((d) => d.partnerId),
    ...complaints.map((c) => c.partnerId),
  ]);
  const rowsByPartner = new Map<PartnerId, number>();
  for (const d of disputes) rowsByPartner.set(d.partnerId, (rowsByPartner.get(d.partnerId) ?? 0) + 1);
  for (const c of complaints) rowsByPartner.set(c.partnerId, (rowsByPartner.get(c.partnerId) ?? 0) + 1);

  const kriPeriod = resolveKriPeriod(period, anchors, today);
  const todayMonth = monthOf(today);
  const monthlyCells = monthly(results);
  const kris = buildKris({
    results,
    partners,
    ruleIds,
    period: kriPeriod,
    todayMonth,
    thresholds: job.thresholds,
    monthlyCells,
  });

  const computation: Omit<RunComputation, 'resultHash'> = {
    runId: job.runId,
    kind: job.kind,
    scope,
    rulePackId: packId,
    rulePackVersion: packVersion(packId),
    calendarVersion: cal.version,
    receiptConvention: receiptConvention(cal),
    asOf: job.population.asOf,
    populationQueryHash: data.populationQueryHash,
    rowCount,
    rules: ruleIds.map((id) => ruleSummary(id, byRule.get(id) ?? [])),
    partners: partners.map((p) => partnerSummary(p, rowsByPartner.get(p) ?? 0, ruleIds, byRule)),
    kris,
  };
  if (job.kind !== 'radar') {
    const months =
      job.kind === 'monitor' ? trailingMonths(todayMonth, MONITOR_TREND_MONTHS) : monthsInData(monthlyCells);
    computation.kriTrend = buildTrend({ monthlyCells, partners, ruleIds, months });
  }
  if (job.kind === 'radar') {
    computation.radar = buildRadar({
      disputes: disputes.filter((d) => d.status === 'open'),
      complaints: complaints.filter((c) => c.status === 'open'),
      ruleIds,
      today,
      within: scope.withinBusinessDays ?? DEFAULT_RADAR_WITHIN,
      cal,
    });
  }
  if (job.kind === 'lookback') computation.lookback = buildLookback(results, ruleIds, kriPeriod);
  if (sample) computation.sample = sample;
  return { ...computation, resultHash: resultHash(computation) };
}

function linkedCaseIndex(disputes: DisputeCase[], today: IsoDate): Map<string, DisputeCase> {
  const m = new Map<string, DisputeCase>();
  for (const d of disputes) if (disputeAnchor(d) <= today) m.set(d.caseRef, disputeAsOf(d, today));
  return m;
}

function partnerList(requested: PartnerId[], seen: PartnerId[]): PartnerId[] {
  return [...new Set([...requested, ...seen])].sort(cmp);
}

function resolveKriPeriod(period: Period | null, anchors: IsoDate[], today: IsoDate): Period {
  if (period) return { from: period.from, to: period.to };
  let from = today;
  for (const a of anchors) if (a < from) from = a;
  return { from, to: today };
}
