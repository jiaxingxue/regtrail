/** GET /api/rules(/:ruleId), GET/POST/DELETE /api/runners, GET/PUT /api/settings, GET /api/status (api.md §2). */
import type { Router } from 'express';
import { ALL_RULE_IDS_FALLBACK, DEMO_PARTNERS_IDS, isCalendarConfig, isHttpsUrl, isValidTimeZone } from './validate.js';
import { NOT_LEGAL_ADVICE, type AttestationLabel, type PartnerId, type RuleId } from '@regtrail/contracts';
import { GATEWAY_VERSION } from '../app.js';
import { forgeOf } from '../auth/fit.js';
import type { GatewayContext } from '../context.js';
import type { ProcedurePageRef, RunnerRow, TenantSettings } from '../db/repos.js';
import { RegistryError } from '../runner/registry.js';
import { EMBEDDED_RUNNER_ID } from '../runs/service.js';
import { addMonthsIso, isoDateIn, sendError } from './common.js';

type RunnerStatus = 'online' | 'offline' | 'revoked';

export function mountAdminRoutes(router: Router, ctx: GatewayContext): void {
  const { repos, rules } = ctx;

  // ---------------------------------------------------------------- rules
  router.get('/rules', (_req, res) => {
    res.json({
      rulePacks: rules.listRulePacks(),
      calendarVersion: rules.defaultCalendar().version,
      disclaimer: NOT_LEGAL_ADVICE,
    });
  });

  router.get('/rules/:ruleId', (req, res) => {
    const forge = forgeOf(res);
    const id = req.params.ruleId.toUpperCase() as RuleId;
    const rule = rules.getRule(id);
    if (!rule) return sendError(res, 404, 'NOT_FOUND', `unknown rule ${req.params.ruleId}`);
    const pack = rules.listRulePacks().find((p) => p.rulePackId === rule.rulePackId);
    const settings = repos.tenants.getSettings(forge.tenantId);
    return res.json({
      rule,
      rulePackVersion: pack?.version ?? '',
      calendarVersion: (settings.calendar ?? rules.defaultCalendar()).version,
      threshold: settings.thresholds?.[rule.ruleId] ?? rule.defaultThreshold,
      ...(settings.procedurePages?.[rule.ruleId] ? { procedure: settings.procedurePages[rule.ruleId] } : {}),
      disclaimer: NOT_LEGAL_ADVICE,
    });
  });

  // ---------------------------------------------------------------- runners
  const runnerStatus = (r: RunnerRow): RunnerStatus => {
    if (r.status === 'revoked') return 'revoked';
    if (r.embedded) return ctx.embeddedRunnerStatus() === 'running' ? 'online' : 'offline';
    if (!r.lastSeenAt) return 'offline';
    return ctx.now().getTime() - Date.parse(r.lastSeenAt) <= ctx.config.runnerOfflineMs ? 'online' : 'offline';
  };
  const runnerView = (r: RunnerRow) => ({
    runnerId: r.runnerId,
    name: r.name,
    attestation: r.attestation,
    partners: r.embedded ? DEMO_PARTNERS_IDS : r.partners,
    connector: r.connector ?? (r.embedded ? 'demo' : null),
    status: runnerStatus(r),
    lastSeenAt: r.lastSeenAt,
    version: r.version,
    embedded: r.embedded,
  });
  const listRunners = (tenantId: string) => {
    const settings = repos.tenants.getSettings(tenantId);
    const embedded = settings.demoRunnerEnabled ? repos.runners.listEmbedded() : [];
    return [...embedded, ...repos.runners.listByTenant(tenantId, { includeRevoked: true })].map(runnerView);
  };

  router.get('/runners', (_req, res) => {
    res.json({ runners: listRunners(forgeOf(res).tenantId) });
  });

  router.post('/runners', (req, res) => {
    const forge = forgeOf(res);
    const b = (req.body ?? {}) as { name?: unknown; partners?: unknown; attestation?: unknown };
    const name = typeof b.name === 'string' ? b.name.trim() : '';
    const partners = Array.isArray(b.partners) ? (b.partners as unknown[]) : [];
    if (!name || name.length > 80) return sendError(res, 400, 'BAD_REQUEST', 'name is required (max 80 chars)');
    if (!partners.length || partners.some((p) => typeof p !== 'string' || !DEMO_PARTNERS_IDS.includes(p as PartnerId)))
      return sendError(
        res,
        400,
        'BAD_REQUEST',
        `partners must be a non-empty subset of ${DEMO_PARTNERS_IDS.join(', ')}`,
      );
    if (b.attestation !== 'bank-executed' && b.attestation !== 'partner-attested')
      return sendError(res, 400, 'BAD_REQUEST', 'attestation must be bank-executed or partner-attested');
    try {
      const t = ctx.runners.createRegistrationToken({
        tenantId: forge.tenantId,
        name,
        partners: partners as PartnerId[],
        attestation: b.attestation as Exclude<AttestationLabel, 'demo'>,
        createdBy: forge.principal ?? null,
      });
      return res.status(201).json(t);
    } catch (e) {
      if (e instanceof RegistryError) return sendError(res, e.status, e.code, e.message);
      throw e;
    }
  });

  router.delete('/runners/:runnerId', (req, res) => {
    const forge = forgeOf(res);
    const id = req.params.runnerId;
    if (id === EMBEDDED_RUNNER_ID)
      return sendError(res, 400, 'BAD_REQUEST', 'the demo runner cannot be revoked; disable it in settings');
    if (!ctx.runners.revokeRunner(forge.tenantId, id, forge.principal ?? null))
      return sendError(res, 404, 'NOT_FOUND', 'unknown runner');
    return res.json({ runnerId: id, status: 'revoked' });
  });

  // ---------------------------------------------------------------- settings
  const settingsView = (s: TenantSettings) => {
    const calendar = s.calendar ?? rules.defaultCalendar();
    const today = isoDateIn(ctx.now(), s.timeZone);
    const until = addMonthsIso(today, 12);
    return {
      ...s,
      calendar,
      calendarPreview: calendar.holidays
        .filter((h) => h.date >= today && h.date < until)
        .sort((a, b) => a.date.localeCompare(b.date))
        .map((h) => ({ date: h.date, name: h.name })),
      disclaimer: NOT_LEGAL_ADVICE,
    };
  };

  router.get('/settings', (_req, res) => {
    res.json(settingsView(repos.tenants.getSettings(forgeOf(res).tenantId)));
  });

  router.put('/settings', (req, res) => {
    const forge = forgeOf(res);
    const b = (req.body ?? {}) as Record<string, unknown>;
    const patch: Partial<TenantSettings> = {};
    const bad = (m: string) => sendError(res, 400, 'BAD_REQUEST', m);
    const KEY = /^[A-Z][A-Z0-9_]{1,9}$/;
    if ('spaceKey' in b) {
      if (typeof b.spaceKey !== 'string' || !KEY.test(b.spaceKey)) return bad('spaceKey must be a Jira project key');
      patch.spaceKey = b.spaceKey;
    }
    if ('confluenceSpaceKey' in b) {
      if (typeof b.confluenceSpaceKey !== 'string' || !/^[A-Za-z0-9~_]{1,255}$/.test(b.confluenceSpaceKey))
        return bad('confluenceSpaceKey must be a Confluence space key');
      patch.confluenceSpaceKey = b.confluenceSpaceKey;
    }
    if ('timeZone' in b) {
      if (typeof b.timeZone !== 'string' || !isValidTimeZone(b.timeZone)) return bad('timeZone must be an IANA zone');
      patch.timeZone = b.timeZone;
    }
    if ('thresholds' in b) {
      const t = b.thresholds;
      if (!t || typeof t !== 'object' || Array.isArray(t)) return bad('thresholds must be an object');
      const out: Partial<Record<RuleId, number>> = {};
      for (const [k, v] of Object.entries(t)) {
        if (!ALL_RULE_IDS_FALLBACK.includes(k as RuleId)) return bad(`unknown rule ${k}`);
        if (typeof v !== 'number' || !(v > 0 && v <= 1)) return bad(`threshold for ${k} must be in (0, 1]`);
        out[k as RuleId] = v;
      }
      patch.thresholds = out;
    }
    if ('radarWithinBusinessDays' in b) {
      const v = b.radarWithinBusinessDays;
      if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > 30)
        return bad('radarWithinBusinessDays must be an integer 0–30');
      patch.radarWithinBusinessDays = v;
    }
    if ('demoRunnerEnabled' in b) {
      if (typeof b.demoRunnerEnabled !== 'boolean') return bad('demoRunnerEnabled must be a boolean');
      patch.demoRunnerEnabled = b.demoRunnerEnabled;
    }
    if ('procedureUrl' in b) {
      if (b.procedureUrl === null || b.procedureUrl === '') patch.procedureUrl = undefined;
      else if (typeof b.procedureUrl !== 'string' || !isHttpsUrl(b.procedureUrl))
        return bad('procedureUrl must be https');
      else patch.procedureUrl = b.procedureUrl;
    }
    if ('siteUrl' in b) {
      if (typeof b.siteUrl !== 'string' || !isHttpsUrl(b.siteUrl)) return bad('siteUrl must be https');
      patch.siteUrl = new URL(b.siteUrl).origin;
    }
    if ('procedurePages' in b) {
      const pp = b.procedurePages;
      if (!pp || typeof pp !== 'object' || Array.isArray(pp)) return bad('procedurePages must be an object');
      const out: Partial<Record<RuleId, ProcedurePageRef>> = {};
      for (const [k, v] of Object.entries(pp as Record<string, unknown>)) {
        if (!ALL_RULE_IDS_FALLBACK.includes(k as RuleId)) return bad(`unknown rule ${k}`);
        const r = v as Partial<ProcedurePageRef> | null;
        if (!r || typeof r.pageId !== 'string' || !/^\d{1,20}$/.test(r.pageId) || typeof r.title !== 'string')
          return bad(`procedurePages.${k} needs a numeric pageId and a title`);
        out[k as RuleId] = {
          pageId: r.pageId,
          title: r.title.slice(0, 200),
          url: typeof r.url === 'string' ? r.url : '',
        };
      }
      patch.procedurePages = out;
    }
    if ('calendar' in b) {
      if (b.calendar === null) patch.calendar = undefined;
      else if (!isCalendarConfig(b.calendar)) return bad('calendar must be a CalendarConfig');
      else patch.calendar = b.calendar;
    }
    const next = repos.tenants.updateSettings(forge.tenantId, patch, ctx.now().toISOString());
    ctx.log.info('settings updated', { tenantId: forge.tenantId, fields: Object.keys(patch) });
    return res.json(settingsView(next));
  });

  // ---------------------------------------------------------------- status
  router.get('/status', (_req, res) => {
    const forge = forgeOf(res);
    const tenant = repos.tenants.get(forge.tenantId);
    const runners = listRunners(forge.tenantId).filter((r) => r.status !== 'revoked');
    res.json({
      gateway: { version: GATEWAY_VERSION, time: ctx.now().toISOString() },
      runners: {
        online: runners.filter((r) => r.status === 'online').length,
        offline: runners.filter((r) => r.status === 'offline').length,
      },
      lastMonitorAt: repos.runs.latestCompleted(forge.tenantId, 'monitor')?.completedAt ?? null,
      lastRadarAt: repos.runs.latestCompleted(forge.tenantId, 'radar')?.completedAt ?? null,
      tenant: {
        installed: tenant?.status !== 'uninstalled',
        spaceKey: tenant?.settings.spaceKey ?? 'RT',
        confluenceSpaceKey: tenant?.settings.confluenceSpaceKey ?? 'RT',
      },
      disclaimer: NOT_LEGAL_ADVICE,
    });
  });
}
