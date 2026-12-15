/**
 * /api/* route handlers (contracts/api.md §2). WP5 OWNS THIS DIRECTORY next wave and extends it.
 * WP4 provides only the minimal `POST /api/run` and `GET /api/run/:runId` so the action path works end-to-end.
 *
 * Mounted by app.ts behind FIT verification, a JSON body parser (1 MB) and tenant auto-creation:
 * every handler can use `forgeOf(res)` → { tenantId, apiBaseUrl, principal, userToken, systemToken }.
 */
import type { Router } from 'express';
import { DEMO_PARTNERS, NOT_LEGAL_ADVICE, type RunRecord, type RunTrigger, type TestScope } from '@regtrail/contracts';
import { forgeOf } from '../auth/fit.js';
import { isoDateIn } from '../a2a/agent.js';
import type { GatewayContext } from '../context.js';
import { errFields } from '../log.js';
import { renderRunFailure, renderRunReply } from '../templates.js';

const SOURCES: RunTrigger['source'][] = [
  'agent-assignment',
  'agent-mention',
  'agent-chat',
  'action',
  'hub',
  'monitor',
  'radar-sweep',
];

export function mountApi(router: Router, ctx: GatewayContext): void {
  const { repos, rules, runs, log } = ctx;
  const err = (code: string, message: string, extra: Record<string, unknown> = {}) => ({
    error: { code, message },
    ...extra,
  });

  const summaryFor = (run: RunRecord) => {
    const settings = repos.tenants.getSettings(run.tenantId);
    return run.status === 'completed' && run.result
      ? renderRunReply({ run, thresholdFor: (r) => settings.thresholds?.[r] ?? rules.getRule(r)?.defaultThreshold })
      : run.status === 'failed' || run.status === 'canceled'
        ? renderRunFailure({ run, message: run.error?.message ?? run.status })
        : { text: `Run ${run.runId} is ${run.status}.\n${NOT_LEGAL_ADVICE}`, adf: undefined };
  };

  router.post('/run', (req, res) => {
    const forge = forgeOf(res);
    const body = (req.body ?? {}) as { text?: unknown; scope?: TestScope; issueKey?: unknown; source?: unknown };
    const issueKey = typeof body.issueKey === 'string' && body.issueKey ? body.issueKey : undefined;
    const source = SOURCES.includes(body.source as RunTrigger['source'])
      ? (body.source as RunTrigger['source'])
      : 'action';
    let scope: TestScope;
    let normalized: string;
    if (typeof body.text === 'string' && body.text.trim()) {
      const settings = repos.tenants.getSettings(forge.tenantId);
      const parsed = rules.parseScope(body.text, {
        today: isoDateIn(ctx.now(), settings.timeZone),
        partners: [...DEMO_PARTNERS],
        ...(settings.calendar ? { calendar: settings.calendar } : {}),
      });
      if (parsed.kind === 'ambiguous') {
        return res
          .status(200)
          .json({ status: 'needs-input', question: parsed.question, options: parsed.options, partial: parsed.partial });
      }
      if (parsed.kind === 'unrecognized') {
        return res.status(400).json(err('SCOPE_UNRECOGNIZED', parsed.reason, { examples: parsed.examples }));
      }
      scope = parsed.scope;
      normalized = parsed.normalized;
    } else if (body.scope && typeof body.scope === 'object' && typeof body.scope.kind === 'string') {
      scope = body.scope;
      normalized = '';
    } else {
      return res.status(400).json(err('BAD_REQUEST', 'one of text or scope is required'));
    }
    const run = runs.createRun({
      tenantId: forge.tenantId,
      scope,
      trigger: { source, ...(forge.principal ? { actorAccountId: forge.principal } : {}) },
      ...(issueKey ? { issueKey } : {}),
    });
    // Post the result comment on completion with the user token (held in memory only).
    if (issueKey && forge.userToken) {
      const token = forge.userToken;
      ctx.background(
        runs.waitForRun(run.runId, ctx.config.jobTimeoutMs + 60_000).then(async (done) => {
          if (!done || !['completed', 'failed', 'canceled'].includes(done.status)) return;
          const s = summaryFor(done);
          if (!s.adf) return;
          try {
            await ctx.jira(forge.apiBaseUrl, token).addComment(issueKey, s.adf);
          } catch (e) {
            log.warn('api run comment failed', { runId: run.runId, issueKey, ...errFields(e) });
          }
        }),
      );
    }
    return res.status(202).json({
      runId: run.runId,
      status: run.status,
      normalized,
      runners: run.runners ?? [],
      ...(run.error ? { error: run.error } : {}),
    });
  });

  router.get('/run/:runId', (req, res) => {
    const forge = forgeOf(res);
    const run = runs.getForTenant(forge.tenantId, req.params.runId);
    if (!run) return res.status(404).json(err('NOT_FOUND', 'unknown run'));
    return res.json({ run, summaryText: summaryFor(run).text, disclaimer: NOT_LEGAL_ADVICE });
  });
}
