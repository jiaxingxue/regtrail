// Pure formatting helpers shared by actions and UI view models. No data is invented: these only format values.

/** 0.912 -> "91.2%"; null/undefined -> "n/a". */
export function pct(v: number | null | undefined, digits = 1): string {
  if (v === null || v === undefined || Number.isNaN(v)) return 'n/a';
  return `${(v * 100).toFixed(digits)}%`;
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
