/** GET/POST /api/decisions (contracts/api.md §2): stored in SQLite, hash-chained in the ledger, ADF comment on the issue. */
import type { Router } from 'express';
import { NOT_LEGAL_ADVICE, type Decision, type DecisionType } from '@regtrail/contracts';
import { forgeOf } from '../auth/fit.js';
import type { GatewayContext } from '../context.js';
import { doc, mention, p, strong, text } from '../jira/adf.js';
import { shortHash } from '../templates.js';
import { logRemoteFailure, sendError } from './common.js';

export const DECISION_TYPES: DecisionType[] = [
  'severity',
  'escalate',
  'risk-accept',
  'lookback-scope',
  'closure',
  'retest',
];
const ISSUE_KEY_RE = /^[A-Z][A-Z0-9_]{0,19}-\d{1,9}$/;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const TYPE_LABEL: Record<DecisionType, string> = {
  severity: 'Severity',
  escalate: 'Escalation',
  'risk-accept': 'Risk acceptance',
  'lookback-scope': 'Lookback scope',
  closure: 'Closure',
  retest: 'Retest',
};

export function decisionCommentAdf(d: Decision) {
  return doc(
    p(
      mention(d.actorAccountId),
      text(' '),
      strong('Decision recorded: '),
      text(`${TYPE_LABEL[d.type]} = ${d.value}${d.expiresAt ? ` (expires ${d.expiresAt})` : ''}.`),
    ),
    p(text(`Rationale: ${d.rationale}`)),
    p(
      text(
        `Decision ${d.id}${d.linkedRunId ? ` · run ${d.linkedRunId}` : ''} · ledger hash ${shortHash(d.ledgerHash)}`,
      ),
    ),
    p(text(NOT_LEGAL_ADVICE, [{ type: 'em' }])),
  );
}

export function mountDecisionRoutes(router: Router, ctx: GatewayContext): void {
  const { repos } = ctx;

  router.get('/decisions', (req, res) => {
    const forge = forgeOf(res);
    const issueKey = typeof req.query.issueKey === 'string' ? req.query.issueKey.trim().toUpperCase() : '';
    const decisions = issueKey
      ? repos.decisions.listByIssue(forge.tenantId, issueKey)
      : repos.decisions.listByTenant(forge.tenantId);
    return res.json({ decisions });
  });

  router.post('/decisions', async (req, res) => {
    const forge = forgeOf(res);
    const b = (req.body ?? {}) as Record<string, unknown>;
    if (!forge.principal) return sendError(res, 400, 'BAD_REQUEST', 'a signed-in user (FIT principal) is required');
    const issueKey = typeof b.issueKey === 'string' ? b.issueKey.trim().toUpperCase() : '';
    if (!ISSUE_KEY_RE.test(issueKey)) return sendError(res, 400, 'BAD_REQUEST', 'issueKey is required');
    if (!DECISION_TYPES.includes(b.type as DecisionType))
      return sendError(res, 400, 'BAD_REQUEST', `type must be one of ${DECISION_TYPES.join(', ')}`);
    const type = b.type as DecisionType;
    const value = typeof b.value === 'string' ? b.value.trim() : '';
    const rationale = typeof b.rationale === 'string' ? b.rationale.trim() : '';
    if (!value || value.length > 200) return sendError(res, 400, 'BAD_REQUEST', 'value is required (max 200 chars)');
    if (!rationale || rationale.length > 2000)
      return sendError(res, 400, 'BAD_REQUEST', 'rationale is required (max 2000 chars)');
    const expiresAt = typeof b.expiresAt === 'string' && b.expiresAt ? b.expiresAt : undefined;
    if (expiresAt !== undefined && (!ISO_DATE_RE.test(expiresAt) || Number.isNaN(Date.parse(expiresAt))))
      return sendError(res, 400, 'BAD_REQUEST', 'expiresAt must be YYYY-MM-DD');
    if (type === 'risk-accept' && !expiresAt)
      return sendError(res, 400, 'BAD_REQUEST', 'risk-accept requires expiresAt (YYYY-MM-DD)');
    const linkedRunId = typeof b.linkedRunId === 'string' && b.linkedRunId ? b.linkedRunId : undefined;
    if (linkedRunId && !repos.runs.getForTenant(forge.tenantId, linkedRunId))
      return sendError(res, 400, 'BAD_REQUEST', 'linkedRunId is not a run of this site');

    const at = ctx.now().toISOString();
    const id = ctx.ids.id('dec');
    const base = {
      id,
      tenantId: forge.tenantId,
      issueKey,
      type,
      value,
      rationale,
      actorAccountId: forge.principal,
      createdAt: at,
      ...(expiresAt ? { expiresAt } : {}),
      ...(linkedRunId ? { linkedRunId } : {}),
    };
    let decision!: Decision;
    ctx.db.transaction(() => {
      const entry = repos.ledger.append(forge.tenantId, 'decision', id, base, at);
      decision = { ...base, ledgerHash: entry.hash };
      repos.decisions.insert(decision);
    })();
    ctx.log.info('decision recorded', { tenantId: forge.tenantId, id, issueKey, type });

    let commentPosted = false;
    if (forge.userToken) {
      try {
        await ctx.jira(forge.apiBaseUrl, forge.userToken).addComment(issueKey, decisionCommentAdf(decision));
        commentPosted = true;
      } catch (e) {
        logRemoteFailure(ctx, 'decision comment', e, { issueKey, id });
      }
    }
    return res.status(201).json({ decision, commentPosted });
  });
}
