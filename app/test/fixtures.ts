// Synthetic gateway responses for app tests (contracts/api.md shapes). Tokenized refs only.
import type { ContextPack, RunRecord, RuleSummary } from '@regtrail/contracts';

export const HASH = 'a'.repeat(64);

export function ruleSummary(ruleId: string, exceptions = 2): RuleSummary {
  return {
    ruleId: ruleId as RuleSummary['ruleId'],
    title: `Rule ${ruleId}`,
    citation: `12 CFR 1005.11(c)(2)(i) [${ruleId}]`,
    citationUrl: `https://www.ecfr.gov/current/title-12/part-1005/section-1005.11#${ruleId}`,
    kind: 'automated',
    evaluated: 100,
    pass: 91,
    fail: 9,
    na: 0,
    needsData: 0,
    passRate: 0.91,
    exceptions: Array.from({ length: exceptions }, (_, i) => ({
      ref: `KST-${ruleId.toLowerCase()}${String(i).padStart(4, '0')}`,
      partnerId: 'kestrel',
      ruleId: ruleId as RuleSummary['ruleId'],
      status: 'fail' as const,
      dueDate: '2026-12-01',
      actualDate: '2026-12-03',
      businessDaysUsed: 12,
      reason: 'Provisional credit 2026-12-03, due 2026-12-01 (10 business days; Thanksgiving excluded)',
      amountCents: 1234,
    })),
    exceptionsTotal: exceptions,
  };
}

export function runRecord(nRules = 2, nExceptions = 2): RunRecord {
  const rules = Array.from({ length: nRules }, (_, i) => ruleSummary(`RE${(i % 6) + 1}`, nExceptions));
  return {
    runId: 'R-7K2M9QXA',
    tenantId: 'cloud-1',
    status: 'completed',
    kind: 'test',
    scope: {
      kind: 'test',
      rulePackId: 'regE-1005.11',
      ruleIds: ['RE2'],
      partners: ['kestrel'],
      period: { from: '2026-12-01', to: '2026-12-15' },
    },
    trigger: { source: 'action', issueKey: 'RT-2' },
    createdAt: '2026-12-15T10:00:00.000Z',
    updatedAt: '2026-12-15T10:00:05.000Z',
    result: {
      runId: 'R-7K2M9QXA',
      kind: 'test',
      scope: {
        kind: 'test',
        rulePackId: 'regE-1005.11',
        ruleIds: ['RE2'],
        partners: ['kestrel'],
        period: { from: '2026-12-01', to: '2026-12-15' },
      },
      rulePackId: 'regE-1005.11',
      rulePackVersion: 'regE-1005.11@v1.1',
      calendarVersion: 'frb-2022-2027@v1.1',
      receiptConvention: 'next-is-day-1',
      asOf: '2026-12-15T10:00:00.000Z',
      populationQueryHash: 'b'.repeat(64),
      rowCount: 100,
      rules,
      partners: [],
      kris: [],
      resultHash: HASH,
    },
    runners: [{ runnerId: 'rn-demo', runnerName: 'Embedded demo runner', attestation: 'demo', partners: ['kestrel'] }],
  };
}

export const SUMMARY_TEXT =
  'Run R-7K2M9QXA · RE2 · Kestrel Card · 2026-12-01 to 2026-12-15: 91.0% pass (9 exceptions). Not legal advice: validate rule packs with your compliance team.';

export function contextPack(): ContextPack {
  return {
    issueKey: 'ISS-7',
    generatedAt: '2026-12-15T10:00:00.000Z',
    item: {
      key: 'ISS-7',
      summary: 'Late provisional credit – Kestrel',
      status: 'To Do',
      labels: ['regtrail-issue'],
      url: 'https://example.atlassian.net/browse/ISS-7',
      kind: 'issue',
    },
    rule: {
      ruleId: 'RE2',
      title: 'Provisional credit within 10 business days',
      citation: '12 CFR 1005.11(c)(2)(i)',
      citationUrl: 'https://www.ecfr.gov/current/title-12/part-1005/section-1005.11#p-1005.11(c)(2)(i)',
      rulePackVersion: 'regE-1005.11@v1.1',
    },
    procedure: {
      title: 'Reg E Dispute Procedure',
      url: 'https://example.atlassian.net/wiki/spaces/RT/pages/1',
      source: 'confluence',
      lastUpdated: '2026-12-10',
    },
    owners: [{ role: 'assignee', accountId: 'acc-1', displayName: 'Testing Owner' }],
    partner: {
      id: 'kestrel',
      name: 'Kestrel Card',
      riskTier: 'high',
      kris: [
        {
          partnerId: 'kestrel',
          metric: 'RE2.timeliness',
          ruleId: 'RE2',
          value: 0.87,
          threshold: 0.98,
          breached: true,
          period: { from: '2026-11-01', to: '2026-11-30' },
          momChangePts: -6.5,
          trendAlert: true,
        },
      ],
    },
    priorRuns: [
      {
        runId: 'R-1',
        status: 'completed',
        createdAt: '2026-12-01T00:00:00.000Z',
        resultHash: HASH,
        summary: 'RE2 87%',
      },
    ],
    openIssues: [],
    mras: [
      {
        key: 'MRA-3',
        summary: 'Reg E timeliness MRA',
        status: 'Open',
        labels: ['regtrail-mra'],
        url: 'https://example.atlassian.net/browse/MRA-3',
      },
    ],
    decisions: [],
    alerts: [],
    repeatFinding: { isRepeat: true, relatedKey: 'MRA-3', reason: 'Same rule and root cause as MRA-3' },
    recommendation: { step: 'Escalate to committee', reason: 'Repeat finding on an open MRA' },
    freshness: { lastRunAt: '2026-12-15T10:00:00.000Z', stale: false },
    disclaimer: 'Not legal advice: validate rule packs with your compliance team.',
  };
}

/** Minimal APIResponse stand-in for invokeRemote. */
export function response(status: number, body: unknown) {
  const text = body === undefined ? '' : JSON.stringify(body);
  return { ok: status >= 200 && status < 300, status, text: async () => text, json: async () => JSON.parse(text) };
}
