// RegTrail issue panel (jira:issuePanel): Context Pack, latest run for this item, decision buttons.
import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Button,
  ButtonGroup,
  DatePicker,
  Heading,
  Inline,
  Link,
  Lozenge,
  SectionMessage,
  Spinner,
  Stack,
  Text,
  TextArea,
} from '@forge/react';
import { invoke } from '@forge/bridge';
import type { ContextPack, Decision, RunRecord } from '@regtrail/contracts';
import type { GatewayResult } from '../shared/constants';
import type { RunGetResponse } from '../actions/map';
import { selectState } from '../view/state';
import { contextPackView, DECISION_CHOICES, decisionFormError, latestRunView, type DecisionForm } from '../view/panel';
import { riskTierAppearance, runStatusAppearance } from '../view/hub';
import { shortHash } from '../shared/format';
import { Disclaimer, Section, Table } from './common';

interface PanelData {
  issueKey: string | null;
  error?: string;
  contextPack?: GatewayResult<ContextPack>;
  runs?: GatewayResult<{ runs: RunRecord[] }>;
  latestRun?: GatewayResult<RunGetResponse> | null;
  fetchedAt?: string;
}

const todayIso = () => new Date().toISOString().slice(0, 10);

const DecisionPanel = ({ linkedRunId, onRecorded }: { linkedRunId?: string; onRecorded: () => void }) => {
  const [form, setForm] = useState<DecisionForm | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  const start = (type: string, value: string) => {
    setResult(null);
    setForm({ type, value, rationale: '', ...(linkedRunId ? { linkedRunId } : {}) });
  };
  const err = form ? decisionFormError(form, todayIso()) : null;

  const submit = async () => {
    if (!form || err) return;
    setBusy(true);
    try {
      const res = await invoke<GatewayResult<{ decision: Decision }>>('recordDecision', { ...form });
      if (res.ok && res.data?.decision) {
        const d = res.data.decision;
        setResult({ ok: true, text: `Decision recorded: ${d.type} = ${d.value} (ledger ${shortHash(d.ledgerHash)}).` });
        setForm(null);
        onRecorded();
      } else {
        setResult({ ok: false, text: res.error?.message || `Not recorded (${res.status}).` });
      }
    } catch {
      setResult({ ok: false, text: 'Could not reach the RegTrail app backend. Not recorded.' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Stack space="space.100">
      <Heading size="small">Record a decision</Heading>
      {DECISION_CHOICES.map((c) => (
        <Inline key={c.type} space="space.100" alignBlock="center" shouldWrap>
          <Text weight="medium">{c.label}</Text>
          <ButtonGroup>
            {c.values.map((v) => (
              <Button
                key={v}
                spacing="compact"
                isSelected={form?.type === c.type && form.value === v}
                onClick={() => start(c.type, v)}
              >
                {v}
              </Button>
            ))}
          </ButtonGroup>
        </Inline>
      ))}
      {form ? (
        <Stack space="space.100">
          <Text>{`${form.type} = ${form.value}. Rationale (required):`}</Text>
          <TextArea
            value={form.rationale}
            placeholder="Why? This is written to the decision log and the work item."
            onChange={(e) => setForm({ ...form, rationale: String(e.target.value ?? '') })}
          />
          {form.type === 'risk-accept' ? (
            <Stack space="space.050">
              <Text>Expires on (required):</Text>
              <DatePicker
                value={form.expiresAt ?? ''}
                minDate={todayIso()}
                onChange={(v) => setForm({ ...form, expiresAt: v })}
              />
            </Stack>
          ) : null}
          {err ? <Text size="small">{err}</Text> : null}
          <ButtonGroup>
            <Button appearance="primary" isDisabled={busy || !!err} onClick={() => void submit()}>
              {busy ? 'Recording…' : 'Record decision'}
            </Button>
            <Button appearance="subtle" onClick={() => setForm(null)}>
              Cancel
            </Button>
          </ButtonGroup>
        </Stack>
      ) : null}
      {result ? (
        <SectionMessage appearance={result.ok ? 'success' : 'error'}>
          <Text>{result.text}</Text>
        </SectionMessage>
      ) : null}
    </Stack>
  );
};

const App = () => {
  const [data, setData] = useState<PanelData | null>(null);
  const [failed, setFailed] = useState(false);
  const load = async () => {
    setFailed(false);
    try {
      setData(await invoke<PanelData>('getPanel'));
    } catch {
      setFailed(true);
    }
  };
  useEffect(() => {
    void load();
  }, []);

  if (failed)
    return (
      <SectionMessage appearance="error" title="RegTrail panel could not load">
        <Text>The app backend did not respond. Reopen the work item to try again.</Text>
      </SectionMessage>
    );
  if (!data) return <Spinner label="Loading RegTrail context" />;
  if (!data.issueKey) return <Text>{data.error ?? 'Open a work item to see its RegTrail context.'}</Text>;

  const cp = selectState(data.contextPack);
  const latest = data.latestRun ? selectState(data.latestRun) : null;
  const lr = latest?.data ? latestRunView(latest.data) : null;

  return (
    <Stack space="space.200">
      <Inline spread="space-between" alignBlock="center">
        <Heading size="small">Context Pack</Heading>
        <Button spacing="compact" iconBefore="refresh" onClick={() => void load()}>
          Refresh
        </Button>
      </Inline>
      <Section view={cp} emptyText="No RegTrail context for this work item yet.">
        {(pack) => {
          const v = contextPackView(pack);
          return (
            <Stack space="space.150">
              <Text>{`${v.title} · ${v.status}`}</Text>
              {v.recommendation ? (
                <SectionMessage appearance="discovery" title={`Recommended: ${v.recommendation.step}`}>
                  <Text>{v.recommendation.reason}</Text>
                </SectionMessage>
              ) : null}
              {v.repeat ? (
                <Lozenge appearance="removed" isBold>
                  Repeat finding
                </Lozenge>
              ) : null}
              {v.repeat ? <Text>{v.repeat}</Text> : null}
              {v.alerts.map((a) => (
                <SectionMessage key={a} appearance="warning">
                  <Text>{a}</Text>
                </SectionMessage>
              ))}
              {v.rule ? (
                <Text>
                  {`Rule ${v.rule.label} · `}
                  <Link href={v.rule.url} openNewTab>
                    {v.rule.citation}
                  </Link>
                  {` · ${v.rule.version}`}
                </Text>
              ) : (
                <Text>No rule linked.</Text>
              )}
              <Text>
                {'Procedure: '}
                <Link href={v.procedure.url} openNewTab>
                  {v.procedure.title}
                </Link>
                {` · ${v.procedure.note}`}
              </Text>
              {v.owners.length ? (
                <Text>{`Owners: ${v.owners.map((o) => `${o.name} (${o.role})`).join(', ')}`}</Text>
              ) : null}
              {v.partner ? (
                <Stack space="space.050">
                  <Inline space="space.100" alignBlock="center">
                    <Text weight="medium">{v.partner.name}</Text>
                    <Lozenge appearance={riskTierAppearance(v.partner.riskTier)}>{v.partner.riskTier}</Lozenge>
                  </Inline>
                  <Text size="small">
                    {v.partner.kris
                      .map((k) => `${k.ruleId} ${k.value} vs ${k.threshold}${k.breached ? ' (breach)' : ''}`)
                      .join(' · ') || 'No KRIs yet'}
                  </Text>
                </Stack>
              ) : null}
              <Text weight="medium">Open issues and MRAs</Text>
              {v.openIssues.length + v.mras.length === 0 ? <Text size="small">None open.</Text> : null}
              {[...v.mras.map((i) => ({ ...i, tag: 'MRA' })), ...v.openIssues.map((i) => ({ ...i, tag: 'Issue' }))].map(
                (i) => (
                  <Text key={i.key} size="small">
                    {`${i.tag} `}
                    <Link href={i.url} openNewTab>
                      {i.key}
                    </Link>
                    {` ${i.summary} · ${i.status}`}
                  </Text>
                ),
              )}
              <Text weight="medium">Prior runs</Text>
              {v.priorRuns.length ? (
                <Table
                  columns={['Run', 'Status', 'Created', 'Hash', 'Summary']}
                  rows={v.priorRuns.map((r) => ({
                    key: r.key,
                    cells: [r.runId, r.status, r.createdAt, r.resultHash, r.summary],
                  }))}
                />
              ) : (
                <Text size="small">No prior runs.</Text>
              )}
              <Text weight="medium">Decision log</Text>
              {v.decisions.length ? (
                <Table
                  columns={['When', 'Type', 'Value', 'Expires', 'Rationale', 'Ledger']}
                  rows={v.decisions.map((d) => ({
                    key: d.key,
                    cells: [d.createdAt, d.type, d.value, d.expiresAt, d.rationale, d.ledgerHash],
                  }))}
                />
              ) : (
                <Text size="small">No decisions recorded yet.</Text>
              )}
              <Text size="small">{`${v.freshness} · generated ${v.generatedAt}`}</Text>
            </Stack>
          );
        }}
      </Section>

      <Heading size="small">Latest run for this item</Heading>
      {latest === null ? (
        <Text size="small">No runs for this work item yet. Assign it to RegTrail Test Runner to start one.</Text>
      ) : (
        <Section view={latest} emptyText="No run details.">
          {() =>
            lr ? (
              <Stack space="space.100">
                <Inline space="space.100" alignBlock="center">
                  <Text weight="medium">{lr.runId}</Text>
                  <Lozenge appearance={runStatusAppearance(lr.status)}>{lr.status}</Lozenge>
                  {lr.attestation ? <Lozenge appearance="new">{lr.attestation}</Lozenge> : null}
                </Inline>
                <Text>{lr.summaryText}</Text>
                {lr.rows.length ? (
                  <Table
                    columns={['Rule', 'Citation', 'Pass rate', 'Fail', 'Evaluated']}
                    rows={lr.rows.map((r) => ({
                      key: r.key,
                      cells: [
                        r.ruleId,
                        <Link href={r.url} openNewTab>
                          {r.citation}
                        </Link>,
                        r.passRate,
                        String(r.fail),
                        String(r.evaluated),
                      ],
                    }))}
                  />
                ) : null}
                {lr.exceptions.length ? (
                  <Table
                    columns={['Case ref', 'Rule', 'Reason']}
                    rows={lr.exceptions.map((e) => ({ key: e.key, cells: [e.ref, e.ruleId, e.reason] }))}
                  />
                ) : null}
                {lr.resultHash ? (
                  <Text size="small">{`Result hash ${lr.resultHash} · rule pack ${lr.rulePackVersion ?? '—'}`}</Text>
                ) : null}
                {lr.error ? <Text size="small">{`Error: ${lr.error}`}</Text> : null}
              </Stack>
            ) : (
              <Text size="small">No run details.</Text>
            )
          }
        </Section>
      )}

      <DecisionPanel linkedRunId={lr?.runId} onRecorded={() => void load()} />
      <Disclaimer />
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
