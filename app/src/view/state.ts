// Pure UI state selection shared by Hub, issue panel and admin page.
import type { GatewayResult } from '../shared/constants';
import { fmtDateTime } from '../shared/format';

export type ViewState = 'loading' | 'ready' | 'empty' | 'degraded' | 'unavailable' | 'error';

export interface SectionView<T> {
  state: ViewState;
  /** Data to render: the live response, or the gateway's `lastKnown` snapshot when degraded. */
  data: T | null;
  /** Banner text for degraded / unavailable / error states. */
  message?: string;
  /** Timestamp of the last known data shown in a degraded state. */
  asOf?: string;
}

interface WithDegraded {
  degraded?: { reason: string; since: string };
  lastKnown?: { asOf?: string } & Record<string, unknown>;
}

/**
 * Chooses the state for one section from its gateway result.
 * - no result yet → loading
 * - success with `degraded` → degraded (data shown + banner)
 * - 5xx / no response with `lastKnown` → degraded using lastKnown
 * - 5xx / no response → unavailable
 * - 4xx → error (gateway's message)
 * - success but `isEmpty(data)` → empty
 */
export function selectState<T>(
  res: GatewayResult<T> | null | undefined,
  isEmpty: (d: T) => boolean = () => false,
): SectionView<T> {
  if (!res) return { state: 'loading', data: null };
  const body = res.data as (T & WithDegraded) | null;
  if (res.ok && body) {
    if (body.degraded) {
      return {
        state: 'degraded',
        data: body,
        message: `Runner or Jira unavailable since ${fmtDateTime(body.degraded.since)} (${body.degraded.reason}). Showing last known data.`,
        asOf: body.degraded.since,
      };
    }
    return { state: isEmpty(body) ? 'empty' : 'ready', data: body };
  }
  if (res.ok && !body) return { state: 'empty', data: null };
  const unavailable = res.status === 0 || res.status >= 500;
  const lastKnown = body?.lastKnown;
  if (unavailable && lastKnown) {
    return {
      state: 'degraded',
      data: lastKnown as unknown as T,
      message: `RegTrail gateway unavailable (${res.status || 'no response'}). Showing last known data from ${fmtDateTime(lastKnown.asOf)}.`,
      asOf: lastKnown.asOf,
    };
  }
  if (unavailable) {
    return {
      state: 'unavailable',
      data: null,
      message:
        `RegTrail gateway unavailable (${res.status || res.error?.code || 'no response'}). ${res.error?.message ?? ''}`.trim(),
    };
  }
  return { state: 'error', data: null, message: res.error?.message || `Request failed (${res.status}).` };
}

export interface RunnerLite {
  runnerId: string;
  name: string;
  attestation: string;
  status: string;
  partners?: string[];
  lastSeenAt?: string | null;
  embedded?: boolean;
}

/** "Synthetic demo data" badge: shown when any non-revoked runner is attested `demo`. */
export function isSyntheticDemo(runners: RunnerLite[] | null | undefined): boolean {
  return (runners ?? []).some((r) => r.attestation === 'demo' && r.status !== 'revoked');
}

/** Runner-offline banner: true when no runner is online (or the status endpoint says 0 online). */
export function runnersOffline(
  runners: RunnerLite[] | null | undefined,
  status?: { runners?: { online: number; offline: number } } | null,
): boolean {
  if (status?.runners) return status.runners.online === 0;
  const active = (runners ?? []).filter((r) => r.status !== 'revoked');
  return active.length > 0 && active.every((r) => r.status !== 'online');
}
