// Issue panel (jira:issuePanel) resolver: Context Pack, latest run, decisions.
// The issue key always comes from the Forge resolver context, never from the frontend payload.
import Resolver from '@forge/resolver';
import type { RunRecord } from '@regtrail/contracts';
import { callGateway, withQuery } from '../gateway';
import { validateDecisionInput } from '../actions/map';
import { localError, str, UI_TIMEOUT_MS, type ResolverContext } from './shared';

const issueKeyOf = (ctx: ResolverContext | undefined) => str(ctx?.extension?.issue?.key);

export async function getPanel(ctx: ResolverContext | undefined) {
  const issueKey = issueKeyOf(ctx);
  if (!issueKey) return { issueKey: null, error: 'This panel only works on a Jira work item.' };
  const t = { timeoutMs: UI_TIMEOUT_MS };
  const [contextPack, runs, status] = await Promise.all([
    callGateway('GET', withQuery('/api/context-pack', { issueKey }), undefined, t),
    callGateway<{ runs: RunRecord[] }>('GET', withQuery('/api/runs', { issueKey, limit: 5 }), undefined, t),
    callGateway('GET', '/api/status', undefined, t),
  ]);
  const latestId = runs.ok ? runs.data?.runs?.[0]?.runId : undefined;
  const latestRun = latestId
    ? await callGateway('GET', `/api/run/${encodeURIComponent(latestId)}`, undefined, t)
    : null;
  return { issueKey, contextPack, runs, latestRun, status, fetchedAt: new Date().toISOString() };
}

export async function recordDecision(ctx: ResolverContext | undefined, payload: Record<string, unknown> = {}) {
  const issueKey = issueKeyOf(ctx);
  const input = {
    issueKey,
    type: str(payload.type),
    value: str(payload.value),
    rationale: str(payload.rationale),
    expiresAt: str(payload.expiresAt),
    linkedRunId: str(payload.linkedRunId),
  };
  const invalid = validateDecisionInput(input);
  if (invalid) return localError(invalid.message);
  const body = Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined));
  return callGateway('POST', '/api/decisions', body, { timeoutMs: UI_TIMEOUT_MS });
}

export const panelResolver = new Resolver()
  .define('getPanel', ({ context }) => getPanel(context as ResolverContext))
  .define('recordDecision', ({ context, payload }) => recordDecision(context as ResolverContext, payload))
  .getDefinitions();
