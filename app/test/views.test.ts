import { describe, expect, it } from 'vitest';
import { selectState, isSyntheticDemo, runnersOffline } from '../src/view/state';
import {
  kriRows,
  trendPoints,
  trendTable,
  radarView,
  recentRunRows,
  runNowOutcome,
  freshnessText,
  withChosenOption,
} from '../src/view/hub';
import { contextPackView, latestRunView, decisionFormError } from '../src/view/panel';
import { parseThresholds, thresholdsToForm, calendarRows, demoLoadRows, runnerRows } from '../src/view/admin';
import { pct, shortHash, fmtDateTime } from '../src/shared/format';
import { contextPack, HASH, runRecord, SUMMARY_TEXT } from './fixtures';
import type { KrisResponse } from '../src/actions/map';

const kri = contextPack().partner!.kris[0]!;
const kris: KrisResponse = {
  asOf: '2026-12-15T06:00:00.000Z',
  lastRunId: 'R-MON1',
  partners: [
    {
      partnerId: 'kestrel',
      name: 'Kestrel Card',
      riskTier: 'high',
      kris: [kri],
      trend: [
        { partnerId: 'kestrel', ruleId: 'RE2', month: '2026-11', passRate: 0.87, evaluated: 100 },
        { partnerId: 'kestrel', ruleId: 'RE2', month: '2026-10', passRate: 0.935, evaluated: 100 },
        { partnerId: 'kestrel', ruleId: 'RE1', month: '2026-10', passRate: 1, evaluated: 100 },
      ],
    },
    {
      partnerId: 'pinecone',
      name: 'Pinecone Wallet',
      riskTier: 'normal',
      kris: [{ ...kri, partnerId: 'pinecone', value: 0.99, breached: false, trendAlert: false }],
      trend: [],
    },
  ],
  freshness: { lastRunAt: '2026-12-15T06:00:00.000Z', stale: true },
};

describe('selectState', () => {
  it('covers loading / ready / empty / degraded / unavailable / error', () => {
    expect(selectState(undefined).state).toBe('loading');
    expect(selectState({ ok: true, status: 200, data: { runs: [] } }, (d) => d.runs.length === 0).state).toBe('empty');
    expect(selectState({ ok: true, status: 200, data: { runs: [1] } }, (d) => d.runs.length === 0).state).toBe('ready');
    const deg = selectState({
      ok: true,
      status: 200,
      data: { x: 1, degraded: { reason: 'runner offline', since: '2026-12-15T01:00:00Z' } },
    });
    expect(deg.state).toBe('degraded');
    expect(deg.message).toContain('runner offline');
    const lk = selectState({
      ok: false,
      status: 502,
      data: { error: { code: 'X', message: 'm' }, lastKnown: { asOf: '2026-12-14T00:00:00Z', y: 2 } },
    });
    expect(lk.state).toBe('degraded');
    expect(lk.data).toMatchObject({ y: 2 });
    expect(lk.message).toContain('2026-12-14 00:00 UTC');
    expect(
      selectState({ ok: false, status: 0, data: null, error: { code: 'TIMEOUT', message: 'No response' } }).state,
    ).toBe('unavailable');
    const e = selectState({ ok: false, status: 403, data: null, error: { code: 'FORBIDDEN', message: 'Nope' } });
    expect(e).toMatchObject({ state: 'error', message: 'Nope' });
  });
  it('synthetic badge and runner offline', () => {
    expect(isSyntheticDemo([{ runnerId: '1', name: 'd', attestation: 'demo', status: 'online' }])).toBe(true);
    expect(isSyntheticDemo([{ runnerId: '1', name: 'd', attestation: 'demo', status: 'revoked' }])).toBe(false);
    expect(runnersOffline(null, { runners: { online: 0, offline: 2 } })).toBe(true);
    expect(runnersOffline([{ runnerId: '1', name: 'a', attestation: 'bank-executed', status: 'offline' }])).toBe(true);
    expect(runnersOffline([])).toBe(false);
  });
});

describe('hub view', () => {
  it('KRI rows format values from data', () => {
    const rows = kriRows(kris);
    expect(rows[0]).toMatchObject({
      partner: 'Kestrel Card',
      ruleId: 'RE2',
      value: '87.0%',
      threshold: '98.0%',
      breached: true,
      momChange: '-6.5 pts',
    });
  });
  it('trend: only breached/alerted series, sorted, pivoted', () => {
    const pts = trendPoints(kris);
    expect(pts).toEqual([
      { month: '2026-10', series: 'Kestrel Card RE2', passRate: 93.5 },
      { month: '2026-11', series: 'Kestrel Card RE2', passRate: 87 },
    ]);
    expect(trendTable(pts)).toEqual({
      series: ['Kestrel Card RE2'],
      rows: [
        { month: '2026-10', values: ['93.5%'] },
        { month: '2026-11', values: ['87.0%'] },
      ],
    });
  });
  it('radar totals by partner', () => {
    const v = radarView({
      asOf: 'x',
      lastRunId: null,
      withinBusinessDays: 2,
      counts: [
        { partnerId: 'kestrel', ruleId: 'RE2', count: 2 },
        { partnerId: 'kestrel', ruleId: 'RE3', count: 1 },
      ],
      items: [
        {
          ref: 'KST-1',
          partnerId: 'kestrel',
          ruleId: 'RE2',
          missingAction: 'provisional-credit',
          dueDate: '2026-12-16',
          businessDaysRemaining: 1,
          amountCents: null,
        },
      ],
    });
    expect(v.total).toBe(3);
    expect(v.byPartner).toEqual([{ partner: 'Kestrel Card', count: 3 }]);
    expect(v.items[0]).toMatchObject({ ref: 'KST-1', daysLeft: 1 });
  });
  it('recent runs', () => {
    expect(recentRunRows([runRecord()])[0]).toMatchObject({
      runId: 'R-7K2M9QXA',
      resultHash: shortHash(HASH),
      attestation: 'demo',
      issueKey: 'RT-2',
    });
  });
  it('freshness', () => {
    expect(freshnessText(kris)).toEqual({
      text: 'Data as of 2026-12-15 06:00 UTC · monitor run R-MON1 · stale (older than 26 h)',
      stale: true,
    });
    expect(freshnessText(null).stale).toBe(false);
  });
  it('run now outcomes', () => {
    expect(
      runNowOutcome({
        ok: true,
        status: 202,
        data: { runId: 'R-1', status: 'queued', normalized: 'RE2 · Kestrel Card' },
      }),
    ).toEqual({ kind: 'queued', runId: 'R-1', text: 'Run R-1 queued: RE2 · Kestrel Card' });
    expect(
      runNowOutcome({
        ok: true,
        status: 200,
        data: { status: 'needs-input', question: 'Which partner?', options: ['Kestrel', 'All'] },
      }),
    ).toEqual({ kind: 'needs-input', question: 'Which partner?', options: ['Kestrel', 'All'] });
    expect(runNowOutcome({ ok: false, status: 502, data: null }).kind).toBe('error');
    expect(withChosenOption('test RE2 since Dec 1 ', 'Kestrel')).toBe('test RE2 since Dec 1 Kestrel');
  });
});

describe('panel view', () => {
  it('context pack view', () => {
    const v = contextPackView(contextPack());
    expect(v.procedure.note).toBe('Confluence · last updated 2026-12-10');
    expect(v.repeat).toBe('Repeat finding of MRA-3: Same rule and root cause as MRA-3');
    expect(v.rule?.url).toContain('ecfr.gov');
    expect(
      contextPackView({ ...contextPack(), procedure: { title: 't', url: 'u', source: 'citation', lastUpdated: null } })
        .procedure.note,
    ).toMatch(/Regulation citation/);
  });
  it('latest run view', () => {
    const v = latestRunView({ run: runRecord(1, 12), summaryText: SUMMARY_TEXT })!;
    expect(v.resultHash).toBe(HASH);
    expect(v.exceptions).toHaveLength(10);
    expect(v.rows[0]).toMatchObject({ ruleId: 'RE1', passRate: '91.0%' });
    expect(latestRunView(null)).toBeNull();
  });
  it('decision form validation', () => {
    expect(decisionFormError({ type: 'severity', value: 'high', rationale: '  ' })).toMatch(/rationale/i);
    expect(decisionFormError({ type: 'severity', value: 'high', rationale: 'Repeat' })).toBeNull();
    expect(decisionFormError({ type: 'risk-accept', value: 'accepted', rationale: 'x' })).toMatch(/expiry/);
    expect(
      decisionFormError(
        { type: 'risk-accept', value: 'accepted', rationale: 'x', expiresAt: '2026-12-01' },
        '2026-12-15',
      ),
    ).toMatch(/future/);
    expect(
      decisionFormError(
        { type: 'risk-accept', value: 'accepted', rationale: 'x', expiresAt: '2027-03-01' },
        '2026-12-15',
      ),
    ).toBeNull();
  });
});

describe('admin view', () => {
  it('thresholds round-trip percent <-> rate', () => {
    expect(thresholdsToForm({ RE2: 0.98 }).RE2).toBe('98');
    expect(parseThresholds({ RE2: '98', RE3: '97.5%', RE1: '' })).toEqual({
      ok: true,
      thresholds: { RE2: 0.98, RE3: 0.975 },
    });
    expect(parseThresholds({ RE2: '120' }).ok).toBe(false);
    expect(parseThresholds({ RE2: 'abc' }).ok).toBe(false);
  });
  it('calendar shows the next 12 months only', () => {
    const s = {
      calendarPreview: [
        { date: '2027-12-25', name: 'Christmas Day' },
        { date: '2026-12-25', name: 'Christmas Day' },
        { date: '2026-11-26', name: 'Thanksgiving Day' },
      ],
    } as Parameters<typeof calendarRows>[0];
    expect(calendarRows(s, '2026-12-15').map((r) => r.date)).toEqual(['2026-12-25']);
  });
  it('demo load rows and runner rows', () => {
    const rows = demoLoadRows({
      created: [{ key: 'RT-7', summary: 'ISS-7', status: 'To Do', labels: [], url: 'u' }],
      existing: [],
      confluencePages: [{ title: 'Reg E Dispute Procedure', url: 'p', status: 'skipped' }],
      monitorRunId: 'R-M',
    });
    expect(rows.map((r) => r.status)).toEqual(['created', 'skipped', 'queued']);
    expect(
      runnerRows([{ runnerId: 'r', name: 'n', attestation: 'demo', status: 'online', embedded: true }])[0]!.canRevoke,
    ).toBe(false);
  });
});

describe('format', () => {
  it('formats', () => {
    expect(pct(null)).toBe('n/a');
    expect(pct(0.9123)).toBe('91.2%');
    expect(fmtDateTime('2026-12-15T14:03:22.000Z')).toBe('2026-12-15 14:03 UTC');
  });
});
