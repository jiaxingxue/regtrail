import type { GatewayResult } from '../shared/constants';

/** Resolver context (subset) that UI Kit passes to backend resolvers. */
export interface ResolverContext {
  extension?: { issue?: { key?: string; id?: string }; type?: string };
  accountId?: string;
  cloudId?: string;
}

/** UI resolvers have a 25 s budget; several calls run in parallel, so each gets less. */
export const UI_TIMEOUT_MS = 12_000;
/** Long-running admin calls (demo load) get the most we can afford. */
export const LONG_TIMEOUT_MS = 23_000;

export function localError(message: string, code = 'BAD_REQUEST'): GatewayResult<never> {
  return { ok: false, status: 400, data: null, error: { code, message } };
}

export const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
