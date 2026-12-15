// Shared by Forge functions and UI Kit frontends. No @forge imports here.

/** Same text as NOT_LEGAL_ADVICE in contracts/types.ts (kept local so the Forge bundle has no runtime workspace dep). */
export const NOT_LEGAL_ADVICE = 'Not legal advice: validate rule packs with your compliance team.';

export const ACTION_KEYS = [
  'run-test',
  'get-run',
  'get-partner-kris',
  'get-radar',
  'list-open-issues',
  'explain-rule',
  'get-context-pack',
  'record-decision',
] as const;
export type ActionKey = (typeof ACTION_KEYS)[number];

export const DECISION_TYPES = ['severity', 'escalate', 'risk-accept', 'lookback-scope', 'closure', 'retest'] as const;
export const SEVERITY_VALUES = ['low', 'medium', 'high', 'critical'] as const;
export const ESCALATE_VALUES = ['committee', 'cco'] as const;

/** Upper bound for an action's JSON result (K7: keep agent tool outputs small). */
export const ACTION_RESULT_MAX_BYTES = 4000;

/** Result of one gateway call, as returned by callGateway and passed through resolvers to the UI. */
export interface GatewayResult<T = unknown> {
  ok: boolean;
  /** HTTP status; 0 = network error or timeout (no response). */
  status: number;
  /** Parsed JSON body (success or error body, which may carry `lastKnown`); null if none. */
  data: T | null;
  error?: { code: string; message: string };
}
