// Pure formatting helpers shared by actions and UI view models. No data is invented: these only format values.

/** 0.912 -> "91.2%"; null/undefined -> "n/a". */
export function pct(v: number | null | undefined, digits = 1): string {
  if (v === null || v === undefined || Number.isNaN(v)) return 'n/a';
  return `${(v * 100).toFixed(digits)}%`;
}

/** Month-over-month change: -9.2 -> "-9.2 pts", 1.5 -> "+1.5 pts", null -> "—". The Hub, trend alerts and the
 *  get-partner-kris action all use this one formatter so the agent and the UI quote the same figure (#31). */
export function momText(pts: number | null | undefined): string {
  if (pts === null || pts === undefined || Number.isNaN(pts)) return '—';
  return `${pts > 0 ? '+' : ''}${pts.toFixed(1)} pts`;
}

type KriLike = {
  value: number | null;
  n?: number;
  insufficientVolume?: boolean;
  sampleReview?: {
    selected: number;
    populationSize?: number;
    partnerSelected?: number;
    seed: string | null;
    month?: string | null;
    nextMonth?: string;
    reviewed?: number;
    status?: string;
  };
  breached: boolean;
};

/**
 * #37: KRI value text: the pass rate, "(n=…, insufficient volume)", or the sampled rule's pending review, e.g.
 * "2026-11 sample: 25 of 480 cases across partners (seed 3f9c1a7be204), 9 from Kestrel Card, pending reviewer ·
 * 2026-12 sample drawn when the month closes".
 */
export function kriValueText(k: KriLike, partnerName?: string): string {
  if (k.sampleReview) {
    const sr = k.sampleReview;
    const later = `${sr.nextMonth ? `${sr.nextMonth} ` : ''}sample drawn when the month closes`;
    if (!sr.month || !sr.seed) return later.charAt(0).toUpperCase() + later.slice(1);
    // #37: never a pass rate: the frozen sample's size, its population, seed and review state.
    const reviewed = sr.reviewed ? `${sr.reviewed} reviewed` : 'pending reviewer';
    const partner =
      sr.partnerSelected !== undefined ? `, ${sr.partnerSelected} from ${partnerName ?? 'this partner'}` : '';
    return `${sr.month} sample: ${sr.selected} of ${sr.populationSize ?? '?'} cases across partners (seed ${sr.seed})${partner}, ${reviewed} · ${later}`;
  }
  return `${pct(k.value)}${k.insufficientVolume ? ` (n=${k.n ?? '?'}, insufficient volume)` : ''}`;
}

/** #38: a sampled rule (RE6) has no pass-rate threshold: "—"; otherwise the threshold as a percentage. */
export function kriThresholdText(k: { threshold: number; sampleReview?: unknown }): string {
  return k.sampleReview ? '—' : pct(k.threshold);
}

/** #37: KRI status label shared by the Hub table and get-partner-kris. */
export function kriStatus(k: KriLike): 'Breach' | 'OK' | 'Insufficient volume' | 'Sample review' {
  if (k.sampleReview) return 'Sample review';
  if (k.insufficientVolume) return 'Insufficient volume';
  return k.breached ? 'Breach' : 'OK';
}

/** Trend-alert sentence shared by the Hub and get-partner-kris. */
export function trendAlertText(
  partner: string,
  k: {
    ruleId: string;
    value: number | null;
    threshold: number;
    breached: boolean;
    momChangePts: number | null;
    period: { from: string };
  },
): string {
  return `${partner} ${k.ruleId}: ${k.momChangePts !== null ? momText(k.momChangePts) : 'drop'} month over month to ${pct(k.value)} (${k.period.from.slice(0, 7)})${k.breached ? `, below the ${pct(k.threshold)} threshold` : ''}.`;
}

/** First 12 hex chars + ellipsis, for display only (the full hash stays in the data). */
export function shortHash(h: string | null | undefined, n = 12): string {
  if (!h) return '—';
  return h.length > n ? `${h.slice(0, n)}…` : h;
}

/** "2026-12-15T14:03:00.000Z" -> "2026-12-15 14:03 UTC". Leaves other strings unchanged. */
export function fmtDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/.exec(iso);
  return m ? `${m[1]} ${m[2]} UTC` : iso;
}

export function cents(v: number | null | undefined): string {
  if (v === null || v === undefined) return '—';
  return `${v < 0 ? '-' : ''}$${(Math.abs(v) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function truncate(s: string, max: number): string {
  return s.length <= max ? s : `${s.slice(0, Math.max(0, max - 1))}…`;
}

export function byteLength(s: string): number {
  return new TextEncoder().encode(s).length;
}

/** Partner display name for a partner ID, falling back to the ID itself. */
export function partnerName(id: string, names: Record<string, string> = {}): string {
  return names[id] ?? DEMO_PARTNER_NAMES[id] ?? id;
}

const DEMO_PARTNER_NAMES: Record<string, string> = {
  kestrel: 'Kestrel Card',
  pinecone: 'Pinecone Wallet',
  larkspur: 'Larkspur Pay',
};
