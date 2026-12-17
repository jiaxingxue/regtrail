// RegTrail Hub (jira:globalPage): partner KRIs, trends, Deadline Radar, recent runs, Run now, freshness, runners.
import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Box,
  Button,
  Heading,
  Inline,
  LineChart,
  Lozenge,
  SectionMessage,
  Stack,
  Text,
  Textfield,
  xcss,
} from '@forge/react';
import { invoke } from '@forge/bridge';
import type { RunRecord } from '@regtrail/contracts';
import type { GatewayResult } from '../shared/constants';
import { radarAsOf, type KrisResponse, type RadarResponse, type RunPostResponse } from '../actions/map';
import { isSyntheticDemo, runnersOffline, selectState, type RunnerLite } from '../view/state';
import {
  chartPoints,
  freshnessText,
  kriRows,
  LOW_VOLUME_N,
  partnerTiers,
  RISK_TIER_BASIS,
  trendAlerts,
  partnerNames,
  radarView,
  recentRunRows,
  riskTierAppearance,
  runNowOutcome,
  runStatusAppearance,
  trendPoints,
  trendTable,
  withChosenOption,
  type RunNowOutcome,
} from '../view/hub';
import { fmtDateTime } from '../shared/format';
import { ChartBoundary, Disclaimer, Section, SyntheticBadge, Table } from './common';

interface HubData {
  kris: GatewayResult<KrisResponse>;
  radar: GatewayResult<RadarResponse>;
  runs: GatewayResult<{ runs: RunRecord[] }>;
  radarRuns?: GatewayResult<{ runs: RunRecord[] }>;
  status: GatewayResult<{ runners?: { online: number; offline: number }; gateway?: { version: string; time: string } }>;
  runners: GatewayResult<{ runners: RunnerLite[] }>;
  fetchedAt: string;
}

const inputBox = xcss({ width: '420px' });

const RunNow = ({ onQueued }: { onQueued: () => void }) => {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<RunNowOutcome | null>(null);

  const submit = async (t: string) => {
    if (!t.trim()) return;
    setBusy(true);
    try {
      const res = await invoke<GatewayResult<RunPostResponse>>('runNow', { text: t });
      const o = runNowOutcome(res);
      setOutcome(o);
      if (o.kind === 'queued') onQueued();
    } catch {
      setOutcome({ kind: 'error', text: 'Could not reach the RegTrail app backend. Try again.' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Stack space="space.100">
      <Heading size="small">Run now</Heading>
      <Inline space="space.100" alignBlock="center">
        <Box xcss={inputBox}>
          <Textfield
            placeholder="e.g. test RE2 for Kestrel since Dec 1"
            value={text}
            onChange={(e) => setText(String(e.target.value ?? ''))}
          />
        </Box>
        <Button appearance="primary" isDisabled={busy || !text.trim()} onClick={() => submit(text)}>
          {busy ? 'Starting…' : 'Run'}
        </Button>
      </Inline>
      {outcome?.kind === 'queued' ? (
        <SectionMessage appearance="success" title={`Run ${outcome.runId} queued`}>
          <Text>{outcome.text}. Refresh to see it under Recent runs.</Text>
        </SectionMessage>
      ) : null}
      {outcome?.kind === 'needs-input' ? (
        <SectionMessage appearance="information" title="RegTrail needs one more detail">
          <Text>{outcome.question}</Text>
          <Inline space="space.100" shouldWrap>
            {outcome.options.map((o) => (
              <Button
                key={o}
                isDisabled={busy}
                onClick={() => {
                  const next = withChosenOption(text, o);
                  setText(next);
                  void submit(next);
                }}
              >
                {o}
              </Button>
            ))}
          </Inline>
        </SectionMessage>
      ) : null}
      {outcome?.kind === 'error' ? (
        <SectionMessage appearance="error" title="Run not started">
          <Text>{outcome.text}</Text>
          {outcome.examples?.length ? <Text>Try: {outcome.examples.join(' · ')}</Text> : null}
        </SectionMessage>
      ) : null}
    </Stack>
  );
};

const RunsTable = ({ runs }: { runs: RunRecord[] }) => (
  <Table
    columns={['Run ID', 'Kind', 'Pack', 'Status', 'Created', 'Work item', 'Result hash', 'Attestation']}
    rows={recentRunRows(runs).map((r) => ({
      key: r.key,
      cells: [
        r.runId,
        r.kind,
        r.pack,
        <Lozenge appearance={runStatusAppearance(r.status)}>{r.status}</Lozenge>,
        r.createdAt,
        r.issueKey,
        r.resultHash,
        r.attestation,
      ],
    }))}
  />
);

const App = () => {
  const [data, setData] = useState<HubData | null>(null);
  const [failed, setFailed] = useState(false);

  const load = async () => {
    setFailed(false);
    try {
      setData(await invoke<HubData>('getHub'));
    } catch {
      setFailed(true);
    }
  };
  useEffect(() => {
    void load();
  }, []);

  if (failed)
    return (
      <SectionMessage appearance="error" title="RegTrail Hub could not load">
        <Text>The app backend did not respond. Refresh the page to try again.</Text>
        <Disclaimer />
      </SectionMessage>
    );

  const kris = selectState(data?.kris, (d) => d.partners.length === 0);
  const radar = selectState(data?.radar, (d) => d.items.length === 0 && d.counts.every((c) => c.count === 0));
  const runs = selectState(data?.runs, (d) => d.runs.length === 0);
  const radarRuns = selectState(data?.radarRuns ?? null, (d) => d.runs.length === 0);
  const runners = data?.runners.ok ? (data.runners.data?.runners ?? []) : null;
  const status = data?.status.ok ? data.status.data : null;
  const names = partnerNames(kris.data);
  const fresh = freshnessText(kris.data);
  const offline = data ? runnersOffline(runners, status) : false;
  const gatewayDown = data
    ? [data.kris, data.radar, data.runs, data.status].every((r) => !r.ok && (r.status === 0 || r.status >= 500))
    : false;

  return (
    <Stack space="space.300">
      <Inline space="space.100" alignBlock="center" spread="space-between">
        {/* P2 #15: Jira already shows the page title; keep only the synthetic-data badge here. */}
        <SyntheticBadge show={isSyntheticDemo(runners)} />
        <Button iconBefore="refresh" onClick={() => void load()}>
          Refresh
        </Button>
      </Inline>
      <Text size="small">
        {data ? `${fresh.text} · loaded ${fmtDateTime(data.fetchedAt)}` : 'Loading…'}
        {status?.runners ? ` · runners online ${status.runners.online}, offline ${status.runners.offline}` : ''}
      </Text>
      {gatewayDown ? (
        <SectionMessage appearance="warning" title="RegTrail gateway unavailable">
          <Text>New runs can't start right now. Sections below show any last known data the gateway returned.</Text>
        </SectionMessage>
      ) : null}
      {offline && !gatewayDown ? (
        <SectionMessage appearance="warning" title="No runner online">
          <Text>Runs will queue until a runner reconnects. Results below are the last known, as of {fresh.text}.</Text>
        </SectionMessage>
      ) : null}
      {fresh.stale ? (
        <SectionMessage appearance="warning" title="Monitoring data is stale">
          <Text>The latest monitor run is older than 26 hours.</Text>
        </SectionMessage>
      ) : null}

      <RunNow onQueued={() => void load()} />

      <Stack space="space.100">
        <Heading size="medium">Partner KRIs</Heading>
        <Section view={kris} emptyText="No monitoring results yet. Load the demo scenario from RegTrail Admin.">
          {(d) => (
            <Stack space="space.100">
              <Table
                columns={['Partner', 'Risk tier', 'Basis']}
                rows={partnerTiers(d).map((t) => ({
                  key: t.key,
                  cells: [
                    t.partner,
                    <Lozenge appearance={riskTierAppearance(t.tier)} isBold={t.tier === 'critical'}>
                      {t.tier}
                    </Lozenge>,
                    t.watch ? `${t.basis} · ${t.watch}` : t.basis,
                  ],
                }))}
              />
              <Text size="small">{RISK_TIER_BASIS}</Text>
              {d.tierNote ? (
                <SectionMessage appearance="warning" title="Risk tiers may be understated">
                  <Text>{d.tierNote}</Text>
                </SectionMessage>
              ) : null}
              {trendAlerts(d).map((a) => (
                <SectionMessage key={a.key} appearance="warning" title="Trend alert">
                  <Text>{a.text}</Text>
                </SectionMessage>
              ))}
              <Table
                columns={['Partner', 'Rule', 'Value', 'Threshold', 'Status', 'MoM']}
                rows={kriRows(d).map((r) => ({
                  key: r.key,
                  cells: [
                    r.partner,
                    r.ruleId,
                    r.value,
                    r.threshold,
                    <Lozenge appearance={r.status === 'Breach' ? 'removed' : r.status === 'OK' ? 'success' : 'default'}>
                      {r.status}
                    </Lozenge>,
                    r.trendAlert ? `${r.momChange} ⚠` : r.momChange,
                  ],
                }))}
              />
            </Stack>
          )}
        </Section>
      </Stack>

      <Stack space="space.100">
        <Heading size="medium">Trend (monthly pass rate)</Heading>
        <Section view={kris} emptyText="No trend data yet.">
          {(d) => {
            const pts = trendPoints(d);
            const table = trendTable(pts);
            if (!pts.length) return <Text>No monthly history yet.</Text>;
            return (
              <Stack space="space.100">
                <Text size="small">
                  {`Complete months only (the current month is left out until it closes). Months with fewer than ${LOW_VOLUME_N} cases are listed in the table with n but not charted.`}
                </Text>
                <ChartBoundary>
                  <LineChart
                    data={chartPoints(pts)}
                    xAccessor="month"
                    yAccessor="passRate"
                    colorAccessor="series"
                    height={280}
                    title="Pass rate %"
                  />
                </ChartBoundary>
                <Table
                  columns={['Month', ...table.series]}
                  rows={table.rows.map((r) => ({ key: r.month, cells: [r.month, ...r.values] }))}
                  rowsPerPage={13}
                />
              </Stack>
            );
          }}
        </Section>
      </Stack>

      <Stack space="space.100">
        <Heading size="medium">Deadline Radar</Heading>
        <Section view={radar} emptyText="No open cases are about to miss a deadline.">
          {(d) => {
            const v = radarView(d, names);
            return (
              <Stack space="space.100">
                <Text>
                  {`${v.total} open case(s) due within ${v.within} business day(s) with the required action missing · as of ${radarAsOf(d)}`}
                </Text>
                <Inline space="space.100" shouldWrap>
                  {v.byPartner.map((p) => (
                    <Lozenge key={p.partner} appearance={p.count ? 'moved' : 'success'}>
                      {`${p.partner}: ${p.count}`}
                    </Lozenge>
                  ))}
                </Inline>
                <Table
                  columns={['Case ref', 'Partner', 'Rule', 'Missing action', 'Due', 'Business days left']}
                  rows={v.items.map((i) => ({
                    key: i.key,
                    cells: [i.ref, i.partner, i.ruleId, i.missingAction, i.dueDate, i.daysLeft],
                  }))}
                  rowsPerPage={10}
                />
              </Stack>
            );
          }}
        </Section>
      </Stack>

      <Stack space="space.100">
        <Heading size="medium">Recent runs</Heading>
        <Text size="small">Tests, lookbacks and monitor runs. Hourly radar sweeps are listed separately below.</Text>
        <Section view={runs} emptyText="No runs yet. Use Run now or assign a Test Request to RegTrail Test Runner.">
          {(d) => <RunsTable runs={d.runs} />}
        </Section>
        <Text weight="medium">Latest radar sweeps</Text>
        <Section view={radarRuns} emptyText="No radar sweeps yet.">
          {(d) => <RunsTable runs={d.runs} />}
        </Section>
      </Stack>

      <Disclaimer />
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
