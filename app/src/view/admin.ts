// Pure view model for the RegTrail admin page.
import type { CalendarConfig, JiraItemRef, RuleId } from '@regtrail/contracts';
import { fmtDateTime } from '../shared/format';
import type { RunnerLite } from './state';

export interface SettingsResponse {
  spaceKey: string;
  confluenceSpaceKey: string;
  procedurePages?: Partial<Record<RuleId, { pageId: string; title: string; url: string }>>;
  timeZone: string;
  thresholds: Partial<Record<RuleId, number>>;
  radarWithinBusinessDays: number;
  demoRunnerEnabled: boolean;
  procedureUrl?: string;
  calendar: CalendarConfig;
  calendarPreview?: { date: string; name: string }[];
}

export interface DemoLoadResponse {
  created: JiraItemRef[];
  existing: JiraItemRef[];
  confluencePages?: { title: string; url: string; status: 'created' | 'existing' | 'skipped' }[];
  monitorRunId?: string;
  radarRunId?: string;
}

export const ALL_RULES: RuleId[] = ['RE1', 'RE2', 'RE3', 'RE4', 'RE5', 'RE6', 'CP1', 'CP2', 'CP3'];
export const PARTNER_OPTIONS = [
  { label: 'Kestrel Card', value: 'kestrel' },
  { label: 'Pinecone Wallet', value: 'pinecone' },
  { label: 'Larkspur Pay', value: 'larkspur' },
];

export function runnerRows(runners: RunnerLite[] | null | undefined) {
  return (runners ?? []).map((r) => ({
    key: r.runnerId,
    runnerId: r.runnerId,
    name: r.name,
    attestation: r.attestation,
    partners: (r.partners ?? []).join(', '),
    status: r.status,
    lastSeen: fmtDateTime(r.lastSeenAt ?? null),
    embedded: !!r.embedded,
    canRevoke: r.status !== 'revoked' && !r.embedded,
  }));
}

/** Threshold text fields show percentages ("98"); the gateway stores pass rates (0.98). */
export function thresholdsToForm(t: Partial<Record<RuleId, number>> | undefined): Record<string, string> {
  return Object.fromEntries(
    ALL_RULES.map((r) => [r, t?.[r] === undefined ? '' : String(Math.round(t[r]! * 1000) / 10)]),
  );
}

export function parseThresholds(
  form: Record<string, string>,
): { ok: true; thresholds: Partial<Record<RuleId, number>> } | { ok: false; error: string } {
  const out: Partial<Record<RuleId, number>> = {};
  for (const r of ALL_RULES) {
    const raw = (form[r] ?? '').trim().replace(/%$/, '');
    if (!raw) continue;
    const n = Number(raw);
    if (!Number.isFinite(n) || n <= 0 || n > 100)
      return { ok: false, error: `${r}: enter a percentage between 0 and 100.` };
    out[r] = Math.round(n * 10) / 1000;
  }
  return { ok: true, thresholds: out };
}

/** Holidays in the next 12 months from the gateway preview (falls back to filtering the calendar). */
export function calendarRows(s: SettingsResponse | null, today: string) {
  if (!s) return [];
  const end = `${Number(today.slice(0, 4)) + 1}${today.slice(4)}`;
  const list = s.calendarPreview ?? s.calendar?.holidays ?? [];
  return list
    .filter((h) => h.date >= today && h.date < end)
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((h) => ({ key: h.date, date: h.date, name: h.name }));
}

export function demoLoadRows(d: DemoLoadResponse | null) {
  if (!d) return [];
  return [
    ...d.created.map((i) => ({ key: `c-${i.key}`, item: `${i.key} · ${i.summary}`, url: i.url, status: 'created' })),
    ...d.existing.map((i) => ({ key: `e-${i.key}`, item: `${i.key} · ${i.summary}`, url: i.url, status: 'existing' })),
    ...(d.confluencePages ?? []).map((p) => ({
      key: `p-${p.title}`,
      item: `Confluence: ${p.title}`,
      url: p.url,
      status: p.status,
    })),
    ...(d.monitorRunId ? [{ key: 'm', item: `Monitor run ${d.monitorRunId}`, url: '', status: 'queued' }] : []),
    ...(d.radarRunId ? [{ key: 'r', item: `Radar sweep ${d.radarRunId}`, url: '', status: 'queued' }] : []),
  ];
}
