// Rovo action handlers (contracts/actions.json). Each returns a small structured object (K7 fix), built only from
// the gateway response. One handler per action is exported so the manifest can bind them one-to-one; the shared
// `actionHandler` dispatches by action key when Forge tells us which action was invoked.
import { ACTION_KEYS, type ActionKey } from '../shared/constants';
import { callGateway, withQuery } from '../gateway';
import {
  asInt,
  asString,
  mapContextPack,
  mapDecision,
  mapGetRun,
  mapIssues,
  mapKris,
  mapRadar,
  mapRule,
  mapRunTest,
  validateDecisionInput,
  type ActionResult,
} from './map';

/** Rovo passes the inputs plus (sometimes) `context` with product identifiers inside the payload. */
export type ActionPayload = Record<string, unknown> & {
  context?: { moduleKey?: string; jira?: { issueKey?: string }; [k: string]: unknown };
};
export type ActionContext = { moduleKey?: string; [k: string]: unknown } | undefined;

/** Forge action functions run with a 55 s limit; keep a margin. */
const ACTION_TIMEOUT_MS = 25_000;

function issueKeyFrom(p: ActionPayload): string | undefined {
  return asString(p.issueKey) ?? asString(p.context?.jira?.issueKey);
}

export async function runTest(payload: ActionPayload = {}): Promise<ActionResult> {
  const request = asString(payload.request);
  const issueKey = issueKeyFrom(payload);
  if (!request)
    return {
      status: 'needs-input',
      question: 'What should RegTrail test?',
      options: [],
      message: 'What should RegTrail test? For example: test RE2 for Kestrel since Dec 1.',
    };
  const res = await callGateway(
    'POST',
    '/api/run',
    { text: request, ...(issueKey ? { issueKey } : {}), source: 'action' },
    { timeoutMs: ACTION_TIMEOUT_MS },
  );
  return mapRunTest(res as Parameters<typeof mapRunTest>[0], issueKey);
}

export async function getRun(payload: ActionPayload = {}): Promise<ActionResult> {
  const runId = asString(payload.runId);
  if (!runId)
    return {
      status: 'needs-input',
      question: 'Which run ID?',
      options: [],
      message: 'Which run ID (e.g. R-7K2M9QXA)?',
    };
  const res = await callGateway('GET', `/api/run/${encodeURIComponent(runId)}`, undefined, {
    timeoutMs: ACTION_TIMEOUT_MS,
  });
  return mapGetRun(res as Parameters<typeof mapGetRun>[0]);
}

export async function getPartnerKris(payload: ActionPayload = {}): Promise<ActionResult> {
  const res = await callGateway('GET', withQuery('/api/kris', { partner: asString(payload.partner) }), undefined, {
    timeoutMs: ACTION_TIMEOUT_MS,
  });
  return mapKris(res as Parameters<typeof mapKris>[0]);
}

export async function getRadar(payload: ActionPayload = {}): Promise<ActionResult> {
  const path = withQuery('/api/radar', {
    partner: asString(payload.partner),
    within: asInt(payload.withinBusinessDays),
  });
  const res = await callGateway('GET', path, undefined, { timeoutMs: ACTION_TIMEOUT_MS });
  return mapRadar(res as Parameters<typeof mapRadar>[0]);
}

export async function listOpenIssues(payload: ActionPayload = {}): Promise<ActionResult> {
  const path = withQuery('/api/issues', { partner: asString(payload.partner), includeMras: true });
  const res = await callGateway('GET', path, undefined, { timeoutMs: ACTION_TIMEOUT_MS });
  return mapIssues(res as Parameters<typeof mapIssues>[0]);
}

export async function explainRule(payload: ActionPayload = {}): Promise<ActionResult> {
  const ruleId = asString(payload.ruleId)?.toUpperCase();
  if (!ruleId)
    return {
      status: 'needs-input',
      question: 'Which rule?',
      options: ['RE1', 'RE2', 'RE3', 'RE4', 'RE5', 'RE6', 'CP1', 'CP2', 'CP3'],
      message: 'Which rule? RE1-RE6 or CP1-CP3.',
    };
  const res = await callGateway('GET', `/api/rules/${encodeURIComponent(ruleId)}`, undefined, {
    timeoutMs: ACTION_TIMEOUT_MS,
  });
  return mapRule(res as Parameters<typeof mapRule>[0]);
}

export async function getContextPack(payload: ActionPayload = {}): Promise<ActionResult> {
  const issueKey = issueKeyFrom(payload);
  if (!issueKey)
    return {
      status: 'needs-input',
      question: 'Which work item?',
      options: [],
      message: 'Which work item key (e.g. RT-7)?',
    };
  const res = await callGateway('GET', withQuery('/api/context-pack', { issueKey }), undefined, {
    timeoutMs: ACTION_TIMEOUT_MS,
  });
  return mapContextPack(res as Parameters<typeof mapContextPack>[0]);
}

export async function recordDecision(payload: ActionPayload = {}): Promise<ActionResult> {
  const input = {
    issueKey: issueKeyFrom(payload),
    type: asString(payload.type)?.toLowerCase(),
    value: asString(payload.value),
    rationale: asString(payload.rationale),
    expiresAt: asString(payload.expiresAt),
  };
  const invalid = validateDecisionInput(input);
  if (invalid) return invalid;
  const body = {
    issueKey: input.issueKey,
    type: input.type,
    value: input.value,
    rationale: input.rationale,
    ...(input.expiresAt ? { expiresAt: input.expiresAt } : {}),
  };
  const res = await callGateway('POST', '/api/decisions', body, { timeoutMs: ACTION_TIMEOUT_MS });
  return mapDecision(res as Parameters<typeof mapDecision>[0]);
}

export const ACTION_HANDLERS: Record<ActionKey, (p: ActionPayload) => Promise<ActionResult>> = {
  'run-test': runTest,
  'get-run': getRun,
  'get-partner-kris': getPartnerKris,
  'get-radar': getRadar,
  'list-open-issues': listOpenIssues,
  'explain-rule': explainRule,
  'get-context-pack': getContextPack,
  'record-decision': recordDecision,
};

const isActionKey = (k: unknown): k is ActionKey =>
  typeof k === 'string' && (ACTION_KEYS as readonly string[]).includes(k);

/**
 * Works out which action was invoked when one function serves all actions.
 * 1. An explicit action key in the invocation context (`moduleKey`, `actionKey`), if Forge provides it.
 * 2. Otherwise the input shape, which is unique for 5 of 8 actions. `partner`-only / empty payloads are ambiguous
 *    (get-partner-kris vs list-open-issues vs get-radar) → null; bind one function per action to avoid this.
 */
export function resolveActionKey(payload: ActionPayload, context?: ActionContext): ActionKey | null {
  for (const k of [
    context?.moduleKey,
    (context as { actionKey?: unknown } | undefined)?.actionKey,
    payload.context?.moduleKey,
    (payload.context as { actionKey?: unknown } | undefined)?.actionKey,
    payload.actionKey,
  ])
    if (isActionKey(k)) return k;
  const has = (k: string) => payload[k] !== undefined && payload[k] !== null && payload[k] !== '';
  if (has('request')) return 'run-test';
  if (has('runId')) return 'get-run';
  if (has('ruleId')) return 'explain-rule';
  if (has('type') || has('rationale') || has('value')) return 'record-decision';
  if (has('withinBusinessDays')) return 'get-radar';
  if (has('issueKey') && !has('partner')) return 'get-context-pack';
  return null;
}

/** Shared entry point (manifest function `action-fn`, handler `index.actionHandler`). Never throws. */
export async function actionHandler(payload: ActionPayload = {}, context?: ActionContext): Promise<ActionResult> {
  const key = resolveActionKey(payload ?? {}, context);
  // Log the routing decision and input names only (never values, tokens or context bodies).
  console.log(
    `action dispatch key=${key ?? 'unknown'} moduleKey=${String(context?.moduleKey ?? payload?.context?.moduleKey ?? '-')} inputs=${Object.keys(
      payload ?? {},
    )
      .filter((k) => k !== 'context')
      .join(',')}`,
  );
  if (!key)
    return {
      status: 'error',
      message:
        'RegTrail could not tell which action was invoked. Ask for partner KRIs, the Deadline Radar or open issues explicitly.',
    };
  try {
    return await ACTION_HANDLERS[key](payload ?? {});
  } catch (e) {
    console.error(`action ${key} failed: ${e instanceof Error ? e.name : 'error'}`);
    return { status: 'error', message: 'RegTrail action failed unexpectedly. No results were produced; try again.' };
  }
}

/** Wraps a single-action handler so it never throws (for one-function-per-action manifest bindings). */
export function safe(fn: (p: ActionPayload) => Promise<ActionResult>, key: ActionKey) {
  return async (payload: ActionPayload = {}): Promise<ActionResult> => {
    try {
      return await fn(payload ?? {});
    } catch (e) {
      console.error(`action ${key} failed: ${e instanceof Error ? e.name : 'error'}`);
      return { status: 'error', message: 'RegTrail action failed unexpectedly. No results were produced; try again.' };
    }
  };
}
