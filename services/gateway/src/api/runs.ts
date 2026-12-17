/** POST /api/run, GET /api/run/:runId, GET /api/runs (contracts/api.md §2). */
import type { Router } from 'express';
import {
  DEMO_PARTNERS,
  NOT_LEGAL_ADVICE,
  type RunKind,
  type RunRecord,
  type RunTrigger,
  type TestScope,
} from '@regtrail/contracts';
import { forgeOf } from '../auth/fit.js';
import { IN_REVIEW, isoDateIn } from '../a2a/agent.js';
import type { GatewayContext } from '../context.js';
import { withoutExceptions } from './common.js';
import { approvedLookbackScope } from '../runs/approved-scope.js';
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

export function mountRunRoutes(router: Router, ctx: GatewayContext): void {
  const { repos, rules, runs, log } = ctx;
  const err = (code: string, message: string, extra: Record<string, unknown> = {}) => ({
    error: { code, message },
    ...extra,
  });

  const summaryFor = (run: RunRecord, mentionAccountId?: string) => {
    const settings = repos.tenants.getSettings(run.tenantId);
    const m = mentionAccountId ? { mentionAccountId } : {};
    return run.status === 'completed' && run.result
      ? renderRunReply({
          run,
          thresholdFor: (r) => settings.thresholds?.[r] ?? rules.getRule(r)?.defaultThreshold,
          ...m,
        })
      : run.status === 'failed' || run.status === 'canceled'
        ? renderRunFailure({ run, message: run.error?.message ?? run.status, ...m })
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
    // NEEDS-AGENTS #26: a lookback on a work item with an approved scope uses exactly the approved period.
    if (scope.kind === 'lookback' && issueKey) {
      const approved = approvedLookbackScope(repos, forge.tenantId, issueKey);
      if (approved) {
        scope = { ...scope, period: approved.period };
        normalized = `${normalized ? `${normalized} → ` : ''}approved scope ${approved.period.from} to ${approved.period.to}`;
      }
    }
    const run = runs.createRun({
      tenantId: forge.tenantId,
      scope,
      trigger: { source, ...(forge.principal ? { actorAccountId: forge.principal } : {}) },
      ...(issueKey ? { issueKey } : {}),
    });
    // NEEDS-AGENTS #9: the same post-run step as the agent paths — comment with an @mention of the reporter (else the
    // actor) and In Review when the run completed — with the user token (held in memory only).
    if (issueKey && forge.userToken) {
      const token = forge.userToken;
      const actor = forge.principal;
      ctx.background(
        runs.waitForRun(run.runId, ctx.config.jobTimeoutMs + 60_000).then(async (done) => {
          if (!done || !['completed', 'failed', 'canceled'].includes(done.status)) return;
          const jira = ctx.jira(forge.apiBaseUrl, token);
          let mentionAccountId = actor;
          try {
            const reporter = (await jira.getIssue(issueKey, ['reporter'])).fields.reporter as
              { accountId?: unknown; accountType?: unknown } | null | undefined;
            if (typeof reporter?.accountId === 'string' && reporter.accountType !== 'app')
              mentionAccountId = reporter.accountId;
          } catch (e) {
            log.warn('api run reporter lookup failed', { runId: run.runId, issueKey, ...errFields(e) });
          }
          const s = summaryFor(done, mentionAccountId);
          if (!s.adf) return;
          try {
            await jira.addComment(issueKey, s.adf);
          } catch (e) {
            log.warn('api run comment failed', { runId: run.runId, issueKey, ...errFields(e) });
            return;
          }
          if (done.status !== 'completed') return;
          try {
            const moved = await jira.transitionTo(issueKey, IN_REVIEW);
            log.info('transition', { runId: run.runId, issueKey, to: IN_REVIEW, moved });
          } catch (e) {
            log.warn('api run transition failed', { runId: run.runId, issueKey, ...errFields(e) });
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

  router.get('/runs', (req, res) => {
    const forge = forgeOf(res);
    const issueKey = typeof req.query.issueKey === 'string' && req.query.issueKey ? req.query.issueKey : undefined;
    const limit = Math.min(Math.max(Number(req.query.limit ?? 20) || 20, 1), 100);
    // P2 #14: ?kind=test,lookback,monitor keeps hourly radar sweeps from crowding out the Hub's recent runs.
    const KINDS: RunKind[] = ['test', 'monitor', 'radar', 'lookback'];
    const kinds =
      typeof req.query.kind === 'string'
        ? req.query.kind
            .split(',')
            .map((k) => k.trim())
            .filter((k): k is RunKind => (KINDS as string[]).includes(k))
        : [];
    if (typeof req.query.kind === 'string' && !kinds.length)
      return res.status(400).json(err('BAD_REQUEST', `kind must be one or more of ${KINDS.join(', ')}`));
    const list = repos.runs.list(forge.tenantId, {
      ...(issueKey ? { issueKey } : {}),
      ...(kinds.length ? { kinds } : {}),
      limit,
    });
    return res.json({ runs: list.map(withoutExceptions), disclaimer: NOT_LEGAL_ADVICE });
  });
}
