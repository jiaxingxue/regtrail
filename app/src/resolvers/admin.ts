// Admin page (jira:adminPage) resolver: runners, settings/thresholds/calendar, demo loader.
import Resolver from '@forge/resolver';
import { callGateway } from '../gateway';
import { LONG_TIMEOUT_MS, localError, str, UI_TIMEOUT_MS } from './shared';

const ATTESTATIONS = ['bank-executed', 'partner-attested'];

export async function getAdmin() {
  const t = { timeoutMs: UI_TIMEOUT_MS };
  const [runners, settings, status] = await Promise.all([
    callGateway('GET', '/api/runners', undefined, t),
    callGateway('GET', '/api/settings', undefined, t),
    callGateway('GET', '/api/status', undefined, t),
  ]);
  return { runners, settings, status, fetchedAt: new Date().toISOString() };
}

export async function createRunner(payload: Record<string, unknown> = {}) {
  const name = str(payload.name);
  const partners = Array.isArray(payload.partners) ? payload.partners.filter((p) => typeof p === 'string') : [];
  const attestation = str(payload.attestation);
  if (!name) return localError('Runner name is required.');
  if (!partners.length) return localError('Pick at least one partner.');
  if (!attestation || !ATTESTATIONS.includes(attestation))
    return localError('Attestation must be bank-executed or partner-attested.');
  return callGateway('POST', '/api/runners', { name, partners, attestation }, { timeoutMs: UI_TIMEOUT_MS });
}

export async function revokeRunner(payload: Record<string, unknown> = {}) {
  const runnerId = str(payload.runnerId);
  if (!runnerId) return localError('Missing runner ID.');
  return callGateway('DELETE', `/api/runners/${encodeURIComponent(runnerId)}`, undefined, { timeoutMs: UI_TIMEOUT_MS });
}

const SETTINGS_KEYS = [
  'spaceKey',
  'confluenceSpaceKey',
  'thresholds',
  'radarWithinBusinessDays',
  'demoRunnerEnabled',
  'procedureUrl',
];

export async function saveSettings(payload: Record<string, unknown> = {}) {
  const patch = Object.fromEntries(
    Object.entries(payload).filter(([k, v]) => SETTINGS_KEYS.includes(k) && v !== undefined),
  );
  if (!Object.keys(patch).length) return localError('Nothing to save.');
  return callGateway('PUT', '/api/settings', patch, { timeoutMs: UI_TIMEOUT_MS });
}

export async function loadDemo() {
  return callGateway('POST', '/api/demo/load', {}, { timeoutMs: LONG_TIMEOUT_MS });
}

export const adminResolver = new Resolver()
  .define('getAdmin', () => getAdmin())
  .define('createRunner', ({ payload }) => createRunner(payload))
  .define('revokeRunner', ({ payload }) => revokeRunner(payload))
  .define('saveSettings', ({ payload }) => saveSettings(payload))
  .define('loadDemo', () => loadDemo())
  .getDefinitions();
