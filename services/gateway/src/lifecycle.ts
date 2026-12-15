/** Forge lifecycle events: POST /atlassian/installed, /atlassian/uninstalled (FIT-verified). */
import express, { type Router } from 'express';
import type { InstalledEvent } from '@regtrail/contracts';
import { forgeOf } from './auth/fit.js';
import type { Repos } from './db/repos.js';
import type { Logger } from './log.js';

export function createLifecycleRouter(deps: { repos: Repos; now: () => Date; log: Logger }): Router {
  const { repos, log } = deps;
  const router = express.Router();
  router.use(express.json({ limit: '1mb' }));

  const cloudIdFrom = (ctx: unknown): string | null => {
    const m = typeof ctx === 'string' ? /site\/([^/]+)$/.exec(ctx) : null;
    return m?.[1] ?? null;
  };

  router.post('/installed', (req, res) => {
    const forge = forgeOf(res);
    const body = (req.body ?? {}) as Partial<InstalledEvent>;
    const bodyCloudId = cloudIdFrom(body.context);
    if (bodyCloudId && bodyCloudId !== forge.tenantId) {
      log.warn('install event cloudId does not match FIT', { tenantId: forge.tenantId });
      return res
        .status(403)
        .json({ error: { code: 'FORBIDDEN', message: 'install event does not match the invocation token' } });
    }
    const at = deps.now().toISOString();
    const installationId = typeof body.id === 'string' && body.id ? body.id : forge.installationId || forge.tenantId;
    const tenant = repos.tenants.upsertInstall({
      tenantId: forge.tenantId,
      installationId,
      apiBaseUrl: forge.apiBaseUrl,
      installerAccount: body.installerAccountId ?? null,
      environmentId: body.environment?.id ?? null,
      appVersion: body.app?.version ?? null,
      at,
    });
    repos.ledger.append(
      tenant.tenantId,
      'install',
      installationId,
      {
        event: body.eventType ?? 'avi:forge:installed:app',
        installationId,
        appVersion: body.app?.version ?? null,
        installerAccountId: body.installerAccountId ?? null,
        environmentId: body.environment?.id ?? null,
      },
      at,
    );
    log.info('tenant installed', { tenantId: tenant.tenantId, eventType: body.eventType ?? null });
    return res.status(200).json({ ok: true });
  });

  router.post('/uninstalled', (req, res) => {
    const forge = forgeOf(res);
    const body = (req.body ?? {}) as Partial<InstalledEvent>;
    const at = deps.now().toISOString();
    const tenant = repos.tenants.get(forge.tenantId);
    if (tenant) {
      repos.tenants.setStatus(forge.tenantId, 'uninstalled', at);
      const revoked = repos.runners.revokeTenant(forge.tenantId);
      repos.ledger.append(
        forge.tenantId,
        'install',
        tenant.installationId,
        {
          event: body.eventType ?? 'avi:forge:uninstalled:app',
          installationId: tenant.installationId,
          revokedRunners: revoked,
        },
        at,
      );
      log.info('tenant uninstalled', { tenantId: forge.tenantId, revokedRunners: revoked });
    }
    return res.status(200).json({ ok: true });
  });

  return router;
}
