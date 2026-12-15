// @regtrail/runner/demo — deterministic synthetic data for Ridgeline Community Bank (fictional) and its
// fictional partners Kestrel Card, Pinecone Wallet and Larkspur Pay. Tokenized refs only; no consumer data.
import type { ComplaintRecord, DisputeCase } from '@regtrail/contracts';
import { getHistory } from './store.js';
import type { PlantedFailure } from './history.js';

export {
  DEMO_SEED,
  DEMO_GENERATOR_VERSION,
  HISTORY_START,
  HISTORY_END,
  LIVE_START,
  HOLIDAY_CALC,
  type PlantedFailure,
  type PlantedFailureId,
} from './history.js';
export { liveFeed } from './live.js';
export { DemoConnector, createDemoConnector, demoSnapshot, type SnapshotFilter } from './connector.js';
export { toCsv, complaintsToCsv, DEMO_MAPPING, DISPUTE_COLUMNS, COMPLAINT_COLUMNS } from './csv.js';
export { DEMO_SCENARIO, type DemoJiraItem } from './scenario.js';
export { PLANTED_FAILURES } from './planted-manifest.js';

/**
 * The full generated history (notices 2022-12-01 … 2026-12-14) with every lifecycle event as scheduled,
 * including events dated after the history end. Cached and frozen: do not mutate.
 * Use `demoSnapshot(asOf)` / `DemoConnector` for point-in-time views.
 */
export function generateHistory(seed?: string): { disputes: DisputeCase[]; complaints: ComplaintRecord[] } {
  const h = getHistory(seed);
  return { disputes: h.disputes.map((s) => s.c), complaints: h.complaints.map((s) => s.c) };
}

/** Planted-failure manifest computed for any seed (PLANTED_FAILURES is the static copy for DEMO_SEED). */
export function plantedFailures(seed?: string): PlantedFailure[] {
  return getHistory(seed).planted;
}
