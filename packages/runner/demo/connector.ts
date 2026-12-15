// DemoConnector: the embedded runner's data source (history as of `asOf` + live feed).
import type {
  ComplaintRecord,
  DataConnector,
  DisputeCase,
  PartnerId,
  Period,
  PopulationSpec,
} from '@regtrail/contracts';
import { complaintAsOf, disputeAsOf } from './asof.js';
import { localInstant } from './clock.js';
import { DEMO_GENERATOR_VERSION, DEMO_SEED } from './history.js';
import { liveScheduled } from './live.js';
import { DEMO_MAPPING } from './csv.js';
import { canonicalJson, sha256Hex } from './prng.js';
import { getHistory } from './store.js';

export interface SnapshotFilter {
  /** Empty or omitted = all partners. */
  partners?: readonly PartnerId[];
  /** Inclusive window on noticeReceivedDate (disputes) / receivedDate (complaints). */
  period?: Period | null;
  status?: 'all' | 'open';
}

/** History + live feed as the data stood at `asOf`, filtered. Pure function of (asOf, seed, filter). */
export function demoSnapshot(
  asOf: Date | string,
  seed: string = DEMO_SEED,
  filter: SnapshotFilter = {},
): { disputes: DisputeCase[]; complaints: ComplaintRecord[] } {
  const at = localInstant(asOf);
  const partners = filter.partners && filter.partners.length ? new Set(filter.partners) : null;
  const from = filter.period?.from ?? null;
  const to = filter.period?.to ?? null;
  const openOnly = filter.status === 'open';
  const keep = (partnerId: string, date: string | null, status: string) =>
    (!partners || partners.has(partnerId)) &&
    (from === null || (date !== null && date >= from)) &&
    (to === null || (date !== null && date <= to)) &&
    (!openOnly || status === 'open');

  const history = getHistory(seed);
  const disputes: DisputeCase[] = [];
  for (const s of history.disputes) {
    if (partners && !partners.has(s.c.partnerId)) continue;
    const v = disputeAsOf(s, at);
    if (v && keep(v.partnerId, v.noticeReceivedDate, v.status)) disputes.push(v);
  }
  for (const s of liveScheduled(at.ms, seed)) {
    if (partners && !partners.has(s.c.partnerId)) continue;
    const v = disputeAsOf(s, at);
    if (v && keep(v.partnerId, v.noticeReceivedDate, v.status)) disputes.push(v);
  }
  const complaints: ComplaintRecord[] = [];
  for (const s of history.complaints) {
    const v = complaintAsOf(s, at);
    if (v && keep(v.partnerId, v.receivedDate, v.status)) complaints.push(v);
  }
  return { disputes, complaints };
}

export class DemoConnector implements DataConnector {
  readonly kind = 'demo' as const;

  constructor(readonly seed: string = DEMO_SEED) {}

  async describe(): Promise<{ sourceId: string; mappingHash: string }> {
    return {
      sourceId: `demo:ridgeline:${DEMO_GENERATOR_VERSION}:${this.seed}`,
      mappingHash: sha256Hex(canonicalJson(DEMO_MAPPING)),
    };
  }

  async load(spec: PopulationSpec): Promise<{ disputes: DisputeCase[]; complaints: ComplaintRecord[] }> {
    return demoSnapshot(spec.asOf, this.seed, { partners: spec.partners, period: spec.period, status: spec.status });
  }

  async close(): Promise<void> {}
}

export function createDemoConnector({ seed = DEMO_SEED }: { seed?: string } = {}): DemoConnector {
  return new DemoConnector(seed);
}
