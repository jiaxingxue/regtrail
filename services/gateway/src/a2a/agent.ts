/**
 * RegTrail Test Runner agent behavior (contracts/api.md §3). Deterministic: scope grammar -> run -> template.
 * Tasks live in SQLite; tokens live only in memory for the life of the task (CLAUDE.md #1, #6).
 */
import {
  DEMO_PARTNERS,
  LABELS,
  type Artifact,
  type Message,
  type Part,
  type RuleId,
  type RulesApi,
  type RunRecord,
  type RunTrigger,
  type SendMessageParams,
  type Task,
  type TaskState,
} from '@regtrail/contracts';
import type { ForgeContext } from '../auth/fit.js';
import type { GatewayConfig } from '../config.js';
import type { Repos, TaskInput, TaskRow, TenantRow } from '../db/repos.js';
import type { Ids } from '../ids.js';
import type { JiraClientFactory } from '../jira/client.js';
import { adfToText } from '../jira/adf.js';
import { errFields, type Logger } from '../log.js';
import type { RunService } from '../runs/service.js';
import { approvedLookbackScope } from '../runs/approved-scope.js';
import { renderHelp, renderQuestion, renderRunFailure, renderRunReply, type Rendered } from '../templates.js';
import { extractInvocation } from './extract.js';
import { sendPush } from './push.js';

export interface TaskSecrets {
  userToken?: string;
  systemToken?: string;
  apiBaseUrl: string;
  pushUrl?: string;
  /**
   * Every push URL Jira gave for this task, oldest first (NEEDS-AGENTS #30): the work item's session card listens
   * on the first SendMessage's URL; a reply from Rovo Chat can bring another. The final state goes to all of them.
   */
  pushUrls?: string[];
}

export interface AgentDeps {
  repos: Repos;
  rules: RulesApi;
  runs: RunService;
  jira: JiraClientFactory;
  fetchImpl: typeof fetch;
  sleep: (ms: number) => Promise<void>;
  now: () => Date;
  ids: Ids;
  log: Logger;
  config: GatewayConfig;
  /** Base delay for push retries (tests use 0). */
  pushBaseDelayMs?: number;
}

export class A2AError extends Error {
  constructor(
    readonly code: number,
    message: string,
  ) {
    super(message);
  }
}

export const IN_REVIEW = 'In Review';
const TERMINAL: TaskState[] = [
  'TASK_STATE_COMPLETED',
  'TASK_STATE_FAILED',
  'TASK_STATE_CANCELED',
  'TASK_STATE_REJECTED',
];

/** 'YYYY-MM-DD' in the given time zone. */
export function isoDateIn(d: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}

export function ensureTenant(repos: Repos, forge: ForgeContext, at: string): TenantRow {
  return repos.tenants.ensure({
    tenantId: forge.tenantId,
    installationId: forge.installationId || forge.tenantId,
    apiBaseUrl: forge.apiBaseUrl,
    at,
  });
}

export interface Agent {
  sendMessage(forge: ForgeContext, params: SendMessageParams): { task: Task };
  getTask(forge: ForgeContext, id: string): Task;
  cancelTask(forge: ForgeContext, id: string): Task;
  /** Resolves when all in-flight background processing has settled (tests, graceful shutdown). */
  whenIdle(): Promise<void>;
  /** Stop finishing tasks (shutdown): in-flight waits return without posting. */
  close(): void;
  /** Resume WORKING tasks after a restart (no tokens survive a restart: results are recorded, not pushed). */
  resume(): void;
}

export function createAgent(deps: AgentDeps): Agent {
  const { repos, rules, runs, log } = deps;
  const secrets = new Map<string, TaskSecrets>();
  const inflight = new Set<Promise<void>>();
  let closed = false;
  const nowIso = () => deps.now().toISOString();

  function track(p: Promise<void>) {
    const wrapped = p.catch((e) => log.error('task processing crashed', errFields(e)));
    inflight.add(wrapped);
    void wrapped.finally(() => inflight.delete(wrapped));
  }

  const agentMessage = (row: Pick<TaskRow, 'taskId' | 'contextId'>, parts: Part[]): Message => ({
    messageId: deps.ids.uuid(),
    contextId: row.contextId,
    taskId: row.taskId,
    role: 'ROLE_AGENT',
    parts,
  });

  function setState(row: TaskRow, state: TaskState, message?: Message, artifacts?: Artifact[]) {
    const timestamp = nowIso();
    row.task = {
      ...row.task,
      status: { state, ...(message ? { message } : {}), timestamp },
      ...(artifacts ? { artifacts } : {}),
    };
    row.updatedAt = timestamp;
    repos.tasks.save(row);
  }

  async function push(row: TaskRow) {
    const s = secrets.get(row.taskId);
    const urls = [...new Set([...(s?.pushUrls ?? []), s?.pushUrl ?? row.pushUrl ?? ''].filter(Boolean))];
    if (!urls.length) urls.push('');
    await Promise.all(urls.map((url) => pushTo(row, s, url)));
  }

  async function pushTo(row: TaskRow, s: TaskSecrets | undefined, url: string) {
    await sendPush({
      url,
      token: s?.userToken,
      taskId: row.taskId,
      contextId: row.contextId,
      state: row.task.status.state,
      timestamp: row.task.status.timestamp,
      fetchImpl: deps.fetchImpl,
      sleep: deps.sleep,
      log,
      ...(deps.pushBaseDelayMs !== undefined ? { baseDelayMs: deps.pushBaseDelayMs } : {}),
    });
  }

  /** Learn https://<site>.atlassian.net from the browsing URL once (used for browse links in /api responses). */
  function rememberSiteUrl(tenantId: string, browsingUrl: string | null, at: string) {
    if (!browsingUrl) return;
    try {
      const u = new URL(browsingUrl);
      if (u.protocol !== 'https:' || !/\.atlassian\.net$|\.jira\.com$/.test(u.hostname)) return;
      if (repos.tenants.getSettings(tenantId).siteUrl !== u.origin)
        repos.tenants.updateSettings(tenantId, { siteUrl: u.origin }, at);
    } catch {
      // not a URL: ignore
    }
  }

  function routeOf(row: TaskRow, labels: string[], summary: string): NonNullable<TaskInput['route']> {
    const inv = row.invocationType ?? '';
    if (/ASSIGNMENT/.test(inv)) {
      if (labels.includes(LABELS.issue)) return 'lookback';
      if (labels.includes(LABELS.testRequest) || /^\s*test\b/i.test(summary)) return 'test';
      return 'other';
    }
    if (/MENTION/.test(inv)) return 'mention';
    return 'chat';
  }

  function triggerSource(route: TaskInput['route']): RunTrigger['source'] {
    if (route === 'mention') return 'agent-mention';
    if (route === 'chat') return 'agent-chat';
    return 'agent-assignment';
  }

  function thresholdFor(tenantId: string) {
    const settings = repos.tenants.getSettings(tenantId);
    return (ruleId: RuleId) => settings.thresholds?.[ruleId] ?? rules.getRule(ruleId)?.defaultThreshold;
  }

  /**
   * Who a result comment @mentions: the work item's reporter (the person who asked) when known and not the actor,
   * because the comment is authored with the actor's own token and Jira does not notify self-mentions; else the actor.
   */
  function mentionTarget(row: TaskRow): string | undefined {
    return row.input.reporterAccountId ?? row.userAccountId ?? undefined;
  }

  /** Public comment + optional transition, idempotent via tasks.comment_posted. */
  async function postComment(row: TaskRow, rendered: Rendered, opts: { transition: boolean }) {
    const s = secrets.get(row.taskId);
    if (!row.issueKey) return;
    const tenant = repos.tenants.get(row.tenantId);
    const apiBaseUrl = s?.apiBaseUrl ?? tenant?.apiBaseUrl;
    // User token for agent-initiated calls; the system token only inside the configured space (CLAUDE.md #5).
    const spaceKey = tenant?.settings.spaceKey ?? 'RT';
    const token = s?.userToken ?? (row.issueKey.startsWith(`${spaceKey}-`) ? s?.systemToken : undefined);
    if (!apiBaseUrl || !token) {
      log.warn('comment skipped: no token', { taskId: row.taskId, issueKey: row.issueKey });
      return;
    }
    if (!repos.tasks.claimComment(row.taskId)) {
      log.info('comment already posted', { taskId: row.taskId });
      return;
    }
    row.commentPosted = true;
    const jira = deps.jira(apiBaseUrl, token);
    try {
      await jira.addComment(row.issueKey, rendered.adf);
      log.info('comment posted', { taskId: row.taskId, issueKey: row.issueKey });
    } catch (e) {
      repos.tasks.releaseComment(row.taskId);
      row.commentPosted = false;
      log.error('comment failed', { taskId: row.taskId, issueKey: row.issueKey, ...errFields(e) });
      return;
    }
    if (opts.transition) {
      try {
        const moved = await jira.transitionTo(row.issueKey, IN_REVIEW);
        log.info('transition', { taskId: row.taskId, issueKey: row.issueKey, to: IN_REVIEW, moved });
      } catch (e) {
        log.warn('transition failed', { taskId: row.taskId, issueKey: row.issueKey, ...errFields(e) });
      }
    }
  }

  async function complete(
    row: TaskRow,
    rendered: Rendered,
    data: Record<string, unknown>,
    opts: { transition: boolean },
  ) {
    const artifacts: Artifact[] = [
      { artifactId: deps.ids.uuid(), name: 'regtrail-result', parts: [{ text: rendered.text }, { data }] },
    ];
    setState(row, 'TASK_STATE_COMPLETED', agentMessage(row, [{ text: rendered.text }]), artifacts);
    // NEEDS-AGENTS #30: the final state reaches Jira first; the comment and transition follow.
    await push(row);
    await postComment(row, rendered, opts);
    secrets.delete(row.taskId);
  }

  async function finishRun(row: TaskRow, run: RunRecord | undefined) {
    const mentionAccountId = mentionTarget(row);
    if (run && run.status === 'completed' && run.result) {
      const approved =
        run.kind === 'lookback' && row.issueKey ? approvedLookbackScope(repos, row.tenantId, row.issueKey) : null;
      const usesApproved =
        approved && run.scope.period?.from === approved.period.from && run.scope.period?.to === approved.period.to;
      const rendered = renderRunReply({
        run,
        ...(approved && usesApproved
          ? {
              note: `Under the approved lookback scope ${approved.period.from} to ${approved.period.to} (approved ${approved.decision.createdAt.slice(0, 16).replace('T', ' ')} UTC, based on run ${approved.linkedRunId}).`,
            }
          : {}),
        ...(row.input.normalized ? { normalized: row.input.normalized } : {}),
        thresholdFor: thresholdFor(row.tenantId),
        ...(mentionAccountId ? { mentionAccountId } : {}),
      });
      await complete(
        row,
        rendered,
        {
          runId: run.runId,
          status: run.status,
          resultHash: run.result.resultHash,
          rulePackVersion: run.result.rulePackVersion,
          calendarVersion: run.result.calendarVersion,
        },
        // NEEDS-AGENTS #9: the same post-run step on every path (assignment, mention, after input-required):
        // comment + @mention + In Review whenever a run completed on a work item.
        { transition: true },
      );
      return;
    }
    const lastKnown = run
      ? repos.runs.list(row.tenantId, { kind: run.kind, status: 'completed', limit: 1 })[0]
      : undefined;
    const message = !run
      ? 'the run record is missing'
      : run.status === 'failed' || run.status === 'canceled'
        ? (run.error?.message ?? run.status)
        : `the run did not finish within ${Math.round(deps.config.jobTimeoutMs / 60000)} minutes`;
    const rendered = renderRunFailure({
      ...(run ? { run } : {}),
      message,
      ...(mentionAccountId ? { mentionAccountId } : {}),
      ...(lastKnown?.completedAt
        ? {
            lastKnown: {
              runId: lastKnown.runId,
              completedAt: lastKnown.completedAt,
              ...(lastKnown.result?.resultHash ? { resultHash: lastKnown.result.resultHash } : {}),
            },
          }
        : {}),
    });
    // COMPLETED (not FAILED) so Jira shows the text.
    await complete(
      row,
      rendered,
      { runId: run?.runId ?? null, status: run?.status ?? 'missing', error: run?.error ?? null },
      { transition: false },
    );
  }

  async function process(taskId: string) {
    const row = repos.tasks.get(taskId);
    if (!row || row.task.status.state !== 'TASK_STATE_WORKING') return;
    const s = secrets.get(taskId);
    try {
      // Labels (and a fuller description) come from Jira REST with the user token.
      if (row.issueKey && row.input.labels === undefined) {
        const token = s?.userToken;
        if (s?.apiBaseUrl && token) {
          try {
            const issue = await deps.jira(s.apiBaseUrl, token).getIssue(row.issueKey);
            row.input.labels = issue.fields.labels ?? [];
            const reporter =
              (issue.fields.reporter as { accountId?: unknown; accountType?: unknown } | undefined) ?? {};
            if (typeof reporter.accountId === 'string' && reporter.accountType !== 'app')
              row.input.reporterAccountId = reporter.accountId;
            const desc = issue.fields.description == null ? '' : adfToText(issue.fields.description).trim();
            const summary = issue.fields.summary ?? '';
            if (summary || desc) row.input.issueText = [summary, desc].filter(Boolean).join('\n');
          } catch (e) {
            log.warn('issue fetch failed; routing without labels', { taskId, issueKey: row.issueKey, ...errFields(e) });
          }
        }
      }
      const labels = row.input.labels ?? [];
      const summary = (row.input.issueText ?? '').split('\n')[0] ?? '';
      const route = row.input.route ?? routeOf(row, labels, summary);
      row.input.route = route;
      const isAssignment = route === 'test' || route === 'lookback' || route === 'other';
      const base = isAssignment ? row.input.issueText || row.input.text : row.input.text || row.input.issueText || '';
      let text = [base, ...(row.input.replies ?? [])].filter(Boolean).join('\n');
      // NEEDS-AGENTS #26: a lookback on a work item with an approved scope uses exactly that period (later wins
      // in the grammar), so a re-run cannot drift from what was approved.
      const approved =
        route === 'lookback' && row.issueKey ? approvedLookbackScope(repos, row.tenantId, row.issueKey) : null;
      if (approved) text += `\nfrom ${approved.period.from} to ${approved.period.to}`;
      const ctxLabels = [...new Set([...labels, ...(route === 'lookback' ? [LABELS.issue] : [])])];
      const settings = repos.tenants.getSettings(row.tenantId);
      const parsed = rules.parseScope(text, {
        today: isoDateIn(deps.now(), settings.timeZone),
        partners: [...DEMO_PARTNERS],
        ...(settings.calendar ? { calendar: settings.calendar } : {}),
        labels: ctxLabels,
      });
      row.updatedAt = nowIso();
      repos.tasks.save(row);

      if (parsed.kind === 'ambiguous') {
        row.partialScope = parsed.partial;
        row.pendingQuestion = { field: parsed.missing, question: parsed.question, options: parsed.options };
        const msg = agentMessage(row, [
          { text: renderQuestion(parsed.question, parsed.options) },
          { data: { question: parsed.question, options: parsed.options, field: parsed.missing } },
        ]);
        setState(row, 'TASK_STATE_INPUT_REQUIRED', msg);
        log.info('task input required', { taskId, field: parsed.missing });
        await push(row);
        return;
      }
      if (parsed.kind === 'unrecognized') {
        const rendered = renderHelp({
          reason: parsed.reason,
          examples: parsed.examples,
          ...(mentionTarget(row) ? { mentionAccountId: mentionTarget(row) } : {}),
        });
        await complete(row, rendered, { status: 'unrecognized', examples: parsed.examples }, { transition: false });
        return;
      }

      row.input.normalized = parsed.normalized;
      row.partialScope = null;
      row.pendingQuestion = null;
      const run = runs.createRun({
        tenantId: row.tenantId,
        scope: parsed.scope,
        trigger: {
          source: triggerSource(route),
          ...(row.userAccountId ? { actorAccountId: row.userAccountId } : {}),
          taskId: row.taskId,
        },
        ...(row.issueKey ? { issueKey: row.issueKey } : {}),
      });
      row.runId = run.runId;
      row.updatedAt = nowIso();
      repos.tasks.save(row);
      log.info('task run created', { taskId, runId: run.runId, route });
      const done = await runs.waitForRun(run.runId, deps.config.jobTimeoutMs + 60_000);
      if (closed) return; // shutting down: the task resumes on the next start
      const fresh = repos.tasks.get(taskId);
      if (!fresh || fresh.task.status.state !== 'TASK_STATE_WORKING') return; // canceled meanwhile
      await finishRun(fresh, done);
    } catch (e) {
      log.error('task processing failed', { taskId, ...errFields(e) });
      const fresh = repos.tasks.get(taskId);
      if (fresh && fresh.task.status.state === 'TASK_STATE_WORKING') {
        await complete(
          fresh,
          renderRunFailure({ message: 'an internal error occurred' }),
          { status: 'error' },
          { transition: false },
        );
      }
    }
  }

  function findContinuation(forge: ForgeContext, msg: Message): TaskRow | undefined {
    if (msg.taskId) {
      const t = repos.tasks.get(msg.taskId);
      if (t && t.tenantId === forge.tenantId && t.task.status.state === 'TASK_STATE_INPUT_REQUIRED') {
        log.info('continuation matched', { by: 'taskId', taskId: t.taskId });
        return t;
      }
      log.info('continuation not matched by taskId', {
        known: !!t && t.tenantId === forge.tenantId,
        state: t?.state ?? null,
      });
    }
    if (msg.contextId) {
      const t = repos.tasks.latestInputRequiredByContext(forge.tenantId, msg.contextId);
      if (t) {
        log.info('continuation matched', { by: 'contextId', taskId: t.taskId });
        return t;
      }
    }
    return undefined;
  }

  return {
    sendMessage(forge, params) {
      const msg = params?.message;
      if (!msg || !Array.isArray(msg.parts)) throw new A2AError(-32602, 'params.message.parts is required');
      const at = nowIso();
      ensureTenant(repos, forge, at);
      const ext = extractInvocation(msg);
      rememberSiteUrl(forge.tenantId, ext.browsingUrl, at);
      const pushUrl = params.configuration?.taskPushNotificationConfig?.url;
      const sec: TaskSecrets = {
        apiBaseUrl: forge.apiBaseUrl,
        ...(forge.userToken ? { userToken: forge.userToken } : {}),
        ...(forge.systemToken ? { systemToken: forge.systemToken } : {}),
        ...(pushUrl ? { pushUrl } : {}),
      };

      const cont = findContinuation(forge, msg);
      if (cont) {
        cont.input.replies = [...(cont.input.replies ?? []), ext.requestText || ext.issueText].filter(Boolean);
        const prev = secrets.get(cont.taskId);
        const known = [...(prev?.pushUrls ?? []), prev?.pushUrl ?? cont.pushUrl ?? '', pushUrl ?? ''].filter(Boolean);
        if (pushUrl) cont.pushUrl = pushUrl;
        secrets.set(cont.taskId, { ...sec, pushUrls: [...new Set(known)] });
        setState(cont, 'TASK_STATE_WORKING', agentMessage(cont, [{ text: 'RegTrail is working on it…' }]));
        track(
          (async () => {
            await push(cont);
            await process(cont.taskId);
          })(),
        );
        return { task: cont.task };
      }

      const taskId = deps.ids.uuid();
      const contextId = msg.contextId || deps.ids.uuid();
      const base = { taskId, contextId };
      const task: Task = {
        id: taskId,
        contextId,
        status: {
          state: 'TASK_STATE_WORKING',
          message: agentMessage(base, [{ text: 'RegTrail is working on it…' }]),
          timestamp: at,
        },
      };
      const row: TaskRow = {
        taskId,
        tenantId: forge.tenantId,
        contextId,
        state: 'TASK_STATE_WORKING',
        invocationType: ext.invocationType,
        issueKey: ext.issueKey,
        issueId: ext.issueId,
        userAccountId: ext.userAccountId ?? forge.principal ?? null,
        input: { text: ext.requestText, issueText: ext.issueText },
        partialScope: null,
        pendingQuestion: null,
        pushUrl: pushUrl ?? null,
        runId: null,
        task,
        commentPosted: false,
        createdAt: at,
        updatedAt: at,
      };
      repos.tasks.insert(row);
      secrets.set(taskId, sec);
      log.info('task created', {
        taskId,
        invocationType: ext.invocationType,
        issueKey: ext.issueKey,
        tenantId: forge.tenantId,
      });
      track(new Promise<void>((resolve) => setImmediate(resolve)).then(() => process(taskId)));
      return { task };
    },

    getTask(forge, id) {
      const t = id ? repos.tasks.get(id) : undefined;
      if (!t || t.tenantId !== forge.tenantId) throw new A2AError(-32001, 'Task not found');
      return t.task;
    },

    cancelTask(forge, id) {
      const t = id ? repos.tasks.get(id) : undefined;
      if (!t || t.tenantId !== forge.tenantId) throw new A2AError(-32001, 'Task not found');
      if (TERMINAL.includes(t.task.status.state)) throw new A2AError(-32002, 'Task cannot be canceled');
      if (t.runId) runs.cancelRun(t.runId, 'canceled by user');
      setState(t, 'TASK_STATE_CANCELED', agentMessage(t, [{ text: 'RegTrail run canceled.' }]));
      const sec = secrets.get(t.taskId);
      secrets.set(t.taskId, {
        apiBaseUrl: forge.apiBaseUrl,
        ...(forge.userToken ? { userToken: forge.userToken } : sec?.userToken ? { userToken: sec.userToken } : {}),
        ...(sec?.pushUrl ? { pushUrl: sec.pushUrl } : {}),
      });
      track(push(t).finally(() => secrets.delete(t.taskId)));
      return t.task;
    },

    close() {
      closed = true;
    },

    async whenIdle() {
      while (inflight.size) await Promise.allSettled([...inflight]);
    },

    resume() {
      for (const t of repos.tasks.listByState('TASK_STATE_WORKING')) {
        log.info('resuming task after restart', { taskId: t.taskId, runId: t.runId });
        if (t.runId) {
          const runId = t.runId;
          track(
            (async () => {
              const done = await runs.waitForRun(runId, deps.config.jobTimeoutMs + 60_000);
              if (closed) return;
              const fresh = repos.tasks.get(t.taskId);
              if (fresh && fresh.task.status.state === 'TASK_STATE_WORKING') await finishRun(fresh, done);
            })(),
          );
        } else {
          track(process(t.taskId));
        }
      }
    },
  };
}
