/**
 * /api/* route handlers (contracts/api.md §2), owned by WP5.
 *
 * Mounted by app.ts behind FIT verification, a JSON body parser (1 MB) and tenant auto-creation:
 * every handler can use `forgeOf(res)` → { tenantId, apiBaseUrl, principal, userToken, systemToken }.
 * Known remote failures (Jira, Confluence, runner offline) never produce a 500: they return the last known data
 * with `degraded: { reason, since }` or a clear 4xx/502 error (CLAUDE.md #9).
 */
import type { Router } from 'express';
import type { GatewayContext } from '../context.js';
import { mountAdminRoutes } from './admin.js';
import { mountContextPackRoutes } from './context-pack.js';
import { mountDecisionRoutes } from './decisions.js';
import { mountInsightRoutes } from './insights.js';
import { mountRunRoutes } from './runs.js';
import { mountScheduledRoutes } from './scheduled.js';
import { mountWorkpaperRoutes } from './workpaper.js';

export { buildContextPack, runSummary, type ContextPackResponse } from './context-pack.js';
export { currentKris, latestMonitor } from './common.js';
export { latestRadar } from './insights.js';
export { DEMO_PAGES, loadDemo } from './scheduled.js';
export { monitorPeriod, startMonitor, startRadar, radarSummary } from './sweeps.js';
export { workpaperStorage, workpaperTitle } from './workpaper.js';

export function mountApi(router: Router, ctx: GatewayContext): void {
  mountRunRoutes(router, ctx);
  mountWorkpaperRoutes(router, ctx);
  mountInsightRoutes(router, ctx);
  mountContextPackRoutes(router, ctx);
  mountDecisionRoutes(router, ctx);
  mountAdminRoutes(router, ctx);
  mountScheduledRoutes(router, ctx);
}
