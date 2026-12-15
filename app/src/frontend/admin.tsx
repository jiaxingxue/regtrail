// RegTrail admin page (jira:adminPage): runners, thresholds, calendar, settings, Load demo scenario.
import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Button,
  Code,
  Heading,
  Inline,
  Link,
  Lozenge,
  Select,
  SectionMessage,
  Stack,
  Text,
  Textfield,
  Toggle,
} from '@forge/react';
import { invoke } from '@forge/bridge';
import type { GatewayResult } from '../shared/constants';
import { NOT_LEGAL_ADVICE } from '../shared/constants';
import { isSyntheticDemo, runnersOffline, selectState, type RunnerLite } from '../view/state';
import {
  ALL_RULES,
  calendarRows,
  demoLoadRows,
  parseThresholds,
  PARTNER_OPTIONS,
  runnerRows,
  thresholdsToForm,
  type DemoLoadResponse,
  type SettingsResponse,
} from '../view/admin';
import { fmtDateTime } from '../shared/format';
import { Section, SyntheticBadge, Table } from './common';

interface AdminData {
  runners: GatewayResult<{ runners: RunnerLite[] }>;
  settings: GatewayResult<SettingsResponse>;
  status: GatewayResult<{ runners?: { online: number; offline: number }; gateway?: { version: string; time: string } }>;
  fetchedAt: string;
}

type Msg = { ok: boolean; text: string } | null;
const Result = ({ msg }: { msg: Msg }) =>
  msg ? (
    <SectionMessage appearance={msg.ok ? 'success' : 'error'}>
      <Text>{msg.text}</Text>
    </SectionMessage>
  ) : null;

const errText = (r: GatewayResult, fallback: string) =>
  r.error?.message || `${fallback} (${r.status || 'no response'}).`;

const NewRunner = ({ onCreated }: { onCreated: () => void }) => {
  const [name, setName] = useState('');
  const [partners, setPartners] = useState<string[]>([]);
  const [attestation, setAttestation] = useState('bank-executed');
  const [created, setCreated] = useState<{ command: string; expiresAt: string } | null>(null);
  const [msg, setMsg] = useState<Msg>(null);
  const [busy, setBusy] = useState(false);

  const create = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const res = await invoke<GatewayResult<{ registrationToken: string; expiresAt: string; command: string }>>(
        'createRunner',
        { name, partners, attestation },
      );
      if (res.ok && res.data) {
        // Shown once; never stored or logged by the app.
        setCreated({ command: res.data.command, expiresAt: res.data.expiresAt });
        setName('');
        onCreated();
      } else setMsg({ ok: false, text: errText(res, 'Runner not created') });
    } catch {
      setMsg({ ok: false, text: 'Could not reach the RegTrail app backend.' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Stack space="space.100">
      <Heading size="small">Register a runner</Heading>
      <Inline space="space.100" alignBlock="center" shouldWrap>
        <Textfield
          placeholder="Runner name, e.g. Kestrel laptop"
          value={name}
          onChange={(e) => setName(String(e.target.value ?? ''))}
        />
        <Select
          isMulti
          placeholder="Partners"
          options={PARTNER_OPTIONS}
          onChange={(v: { value: string }[] | null) => setPartners((v ?? []).map((o) => o.value))}
        />
        <Select
          options={[
            { label: 'Bank-executed', value: 'bank-executed' },
            { label: 'Partner-attested', value: 'partner-attested' },
          ]}
          defaultValue={{ label: 'Bank-executed', value: 'bank-executed' }}
          onChange={(v: { value: string } | null) => setAttestation(v?.value ?? 'bank-executed')}
        />
        <Button
          appearance="primary"
          isDisabled={busy || !name.trim() || !partners.length}
          onClick={() => void create()}
        >
          Create registration token
        </Button>
      </Inline>
      {created ? (
        <SectionMessage appearance="information" title="Run this on the runner machine (shown once)">
          <Code>{created.command}</Code>
          <Text size="small">{`The token expires ${fmtDateTime(created.expiresAt)}. It is not shown again.`}</Text>
        </SectionMessage>
      ) : null}
      <Result msg={msg} />
    </Stack>
  );
};

const SettingsEditor = ({ s, onSaved }: { s: SettingsResponse; onSaved: () => void }) => {
  const [thr, setThr] = useState<Record<string, string>>(thresholdsToForm(s.thresholds));
  const [spaceKey, setSpaceKey] = useState(s.spaceKey);
  const [confluenceSpaceKey, setConfluenceSpaceKey] = useState(s.confluenceSpaceKey);
  const [demoRunnerEnabled, setDemo] = useState(s.demoRunnerEnabled);
  const [msg, setMsg] = useState<Msg>(null);
  const [busy, setBusy] = useState(false);

  const save = async () => {
    const parsed = parseThresholds(thr);
    if (!parsed.ok) return setMsg({ ok: false, text: parsed.error });
    setBusy(true);
    try {
      const res = await invoke<GatewayResult>('saveSettings', {
        thresholds: parsed.thresholds,
        spaceKey: spaceKey.trim(),
        confluenceSpaceKey: confluenceSpaceKey.trim(),
        demoRunnerEnabled,
      });
      setMsg(res.ok ? { ok: true, text: 'Settings saved.' } : { ok: false, text: errText(res, 'Not saved') });
      if (res.ok) onSaved();
    } catch {
      setMsg({ ok: false, text: 'Could not reach the RegTrail app backend.' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Stack space="space.150">
      <Heading size="medium">Settings</Heading>
      <Inline space="space.200" alignBlock="center" shouldWrap>
        <Text>Jira space key</Text>
        <Textfield value={spaceKey} onChange={(e) => setSpaceKey(String(e.target.value ?? ''))} width={100} />
        <Text>Confluence space key</Text>
        <Textfield
          value={confluenceSpaceKey}
          onChange={(e) => setConfluenceSpaceKey(String(e.target.value ?? ''))}
          width={100}
        />
        <Toggle isChecked={demoRunnerEnabled} onChange={() => setDemo(!demoRunnerEnabled)} label="Demo runner" />
        <Text>{demoRunnerEnabled ? 'Demo runner on' : 'Demo runner off'}</Text>
      </Inline>
      <Heading size="small">KRI thresholds (pass rate, %)</Heading>
      <Inline space="space.100" shouldWrap>
        {ALL_RULES.map((r) => (
          <Stack key={r} space="space.050">
            <Text size="small">{r}</Text>
            <Textfield
              width={70}
              value={thr[r] ?? ''}
              placeholder="default"
              onChange={(e) => setThr({ ...thr, [r]: String(e.target.value ?? '') })}
            />
          </Stack>
        ))}
      </Inline>
      <Button appearance="primary" isDisabled={busy} onClick={() => void save()}>
        Save settings
      </Button>
      <Result msg={msg} />
      <Text size="small">{`Time zone ${s.timeZone} · radar horizon ${s.radarWithinBusinessDays} business days · calendar ${s.calendar?.version ?? '—'}`}</Text>
    </Stack>
  );
};

const App = () => {
  const [data, setData] = useState<AdminData | null>(null);
  const [failed, setFailed] = useState(false);
  const [demo, setDemo] = useState<{ busy: boolean; msg: Msg; result: DemoLoadResponse | null }>({
    busy: false,
    msg: null,
    result: null,
  });
  const [revokeMsg, setRevokeMsg] = useState<Msg>(null);

  const load = async () => {
    setFailed(false);
    try {
      setData(await invoke<AdminData>('getAdmin'));
    } catch {
      setFailed(true);
    }
  };
  useEffect(() => {
    void load();
  }, []);

  const loadDemo = async () => {
    setDemo({ busy: true, msg: null, result: null });
    try {
      const res = await invoke<GatewayResult<DemoLoadResponse>>('loadDemo');
      setDemo(
        res.ok && res.data
          ? { busy: false, msg: { ok: true, text: 'Demo scenario loaded.' }, result: res.data }
          : { busy: false, msg: { ok: false, text: errText(res, 'Demo scenario not loaded') }, result: null },
      );
      if (res.ok) void load();
    } catch {
      setDemo({ busy: false, msg: { ok: false, text: 'Could not reach the RegTrail app backend.' }, result: null });
    }
  };

  const revoke = async (runnerId: string) => {
    try {
      const res = await invoke<GatewayResult>('revokeRunner', { runnerId });
      setRevokeMsg(
        res.ok ? { ok: true, text: `Runner ${runnerId} revoked.` } : { ok: false, text: errText(res, 'Not revoked') },
      );
      if (res.ok) void load();
    } catch {
      setRevokeMsg({ ok: false, text: 'Could not reach the RegTrail app backend.' });
    }
  };

  const runners = selectState(data?.runners);
  const settings = selectState(data?.settings);
  const runnerList = runners.data?.runners ?? null;
  const status = data?.status.ok ? data.status.data : null;

  return (
    <Stack space="space.300">
      <Inline space="space.100" alignBlock="center">
        <Heading size="large">RegTrail Admin</Heading>
        <SyntheticBadge show={isSyntheticDemo(runnerList)} />
      </Inline>
      <SectionMessage appearance="warning" title="Not legal advice">
        <Text>{NOT_LEGAL_ADVICE}</Text>
      </SectionMessage>
      {failed ? (
        <SectionMessage appearance="error" title="Admin page could not load">
          <Text>The app backend did not respond. Refresh to try again.</Text>
        </SectionMessage>
      ) : null}
      {status?.gateway ? (
        <Text size="small">{`Gateway ${status.gateway.version} · ${fmtDateTime(status.gateway.time)}`}</Text>
      ) : null}

      <Stack space="space.100">
        <Heading size="medium">Demo scenario</Heading>
        <Text>
          Creates Test Requests, ISS-7, MRA-3, a procedure reference and three Confluence procedure pages (synthetic),
          then runs one monitor run and one radar sweep. Safe to run again.
        </Text>
        <Inline>
          <Button appearance="primary" isDisabled={demo.busy} onClick={() => void loadDemo()}>
            {demo.busy ? 'Loading demo scenario…' : 'Load demo scenario'}
          </Button>
        </Inline>
        <Result msg={demo.msg} />
        {demo.result ? (
          <Table
            columns={['Item', 'Status']}
            rows={demoLoadRows(demo.result).map((r) => ({
              key: r.key,
              cells: [
                r.url ? (
                  <Link href={r.url} openNewTab>
                    {r.item}
                  </Link>
                ) : (
                  r.item
                ),
                <Lozenge appearance={r.status === 'skipped' ? 'moved' : 'success'}>{r.status}</Lozenge>,
              ],
            }))}
          />
        ) : null}
      </Stack>

      <Stack space="space.100">
        <Heading size="medium">Runners</Heading>
        {data && runnersOffline(runnerList, status) ? (
          <SectionMessage appearance="warning" title="No runner online">
            <Text>Runs queue until a runner reconnects.</Text>
          </SectionMessage>
        ) : null}
        <Section view={runners} emptyText="No runners registered yet.">
          {(d) => (
            <Table
              columns={['Name', 'Partners', 'Attestation', 'Status', 'Last seen', '']}
              rows={runnerRows(d.runners).map((r) => ({
                key: r.key,
                cells: [
                  r.embedded ? `${r.name} (embedded)` : r.name,
                  r.partners,
                  r.attestation,
                  <Lozenge
                    appearance={r.status === 'online' ? 'success' : r.status === 'revoked' ? 'removed' : 'default'}
                  >
                    {r.status}
                  </Lozenge>,
                  r.lastSeen,
                  r.canRevoke ? (
                    <Button spacing="compact" appearance="danger" onClick={() => void revoke(r.runnerId)}>
                      Revoke
                    </Button>
                  ) : (
                    ''
                  ),
                ],
              }))}
            />
          )}
        </Section>
        <Result msg={revokeMsg} />
        <NewRunner onCreated={() => void load()} />
      </Stack>

      <Section view={settings} emptyText="No settings yet.">
        {(s) => (
          <Stack space="space.200">
            <SettingsEditor s={s} onSaved={() => void load()} />
            <Heading size="medium">Business-day calendar (next 12 months)</Heading>
            <Table
              columns={['Date', 'Holiday']}
              rows={calendarRows(s, new Date().toISOString().slice(0, 10)).map((h) => ({
                key: h.key,
                cells: [h.date, h.name],
              }))}
              rowsPerPage={15}
            />
          </Stack>
        )}
      </Section>
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
