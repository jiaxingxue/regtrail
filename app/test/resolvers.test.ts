import { beforeEach, describe, expect, it, vi } from 'vitest';
import { response } from './fixtures';

const invokeRemote = vi.fn();
vi.mock('@forge/api', () => ({ invokeRemote: (...a: unknown[]) => invokeRemote(...a) }));

const panel = await import('../src/resolvers/panel');
const admin = await import('../src/resolvers/admin');
const hub = await import('../src/resolvers/hub');
const index = await import('../src/index');

const paths = () =>
  invokeRemote.mock.calls.map((c) => `${(c[1] as { method: string }).method} ${(c[1] as { path: string }).path}`);

beforeEach(() => {
  invokeRemote.mockReset();
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

describe('resolver exports', () => {
  it('index exports the manifest handlers', () => {
    for (const k of ['actionHandler', 'hubResolver', 'panelResolver', 'adminResolver', 'runTestAction', 'getRunAction'])
      expect(typeof (index as Record<string, unknown>)[k]).toBe('function');
  });
});

describe('hub resolver', () => {
  it('getHub calls the read routes (radar sweeps listed separately)', async () => {
    invokeRemote.mockResolvedValue(response(200, {}));
    const r = await hub.getHub();
    expect(paths().sort()).toEqual([
      'GET /api/kris',
      'GET /api/radar',
      'GET /api/runners',
      'GET /api/runs?kind=radar&limit=3',
      'GET /api/runs?kind=test%2Clookback%2Cmonitor&limit=10',
      'GET /api/status',
    ]);
    expect(r.kris.ok).toBe(true);
  });
  it('runNow requires text and tags source hub', async () => {
    expect((await hub.runNow({ text: ' ' })).ok).toBe(false);
    invokeRemote.mockResolvedValue(response(202, { runId: 'R-1' }));
    await hub.runNow({ text: 'test RE2 for Kestrel' });
    expect(JSON.parse((invokeRemote.mock.calls[0]![1] as { body: string }).body)).toEqual({
      text: 'test RE2 for Kestrel',
      source: 'hub',
    });
  });
  it('a dead gateway yields unavailable results, not exceptions', async () => {
    invokeRemote.mockRejectedValue(new Error('down'));
    const r = await hub.getHub();
    expect(r.kris).toMatchObject({ ok: false, status: 0 });
  });
});

describe('panel resolver', () => {
  it('uses the issue key from the Forge context and fetches the latest run', async () => {
    invokeRemote.mockImplementation(async (_k: string, o: { path: string }) =>
      o.path.startsWith('/api/runs') ? response(200, { runs: [{ runId: 'R-9' }] }) : response(200, {}),
    );
    const r = await panel.getPanel({ extension: { issue: { key: 'ISS-7' } } });
    expect(r.issueKey).toBe('ISS-7');
    expect(paths()).toContain('GET /api/context-pack?issueKey=ISS-7');
    expect(paths()).toContain('GET /api/runs?issueKey=ISS-7&limit=5');
    expect(paths()).toContain('GET /api/run/R-9');
  });
  it('without an issue context it does not call the gateway', async () => {
    const r = await panel.getPanel({});
    expect(r.issueKey).toBeNull();
    expect(invokeRemote).not.toHaveBeenCalled();
  });
  it('recordDecision ignores any issueKey in the payload and validates', async () => {
    const bad = await panel.recordDecision(
      { extension: { issue: { key: 'ISS-7' } } },
      { type: 'severity', value: 'high' },
    );
    expect(bad.ok).toBe(false);
    expect(invokeRemote).not.toHaveBeenCalled();
    invokeRemote.mockResolvedValue(response(201, { decision: {} }));
    await panel.recordDecision(
      { extension: { issue: { key: 'ISS-7' } } },
      { issueKey: 'OTHER-1', type: 'escalate', value: 'committee', rationale: 'Repeat MRA', linkedRunId: 'R-9' },
    );
    expect(JSON.parse((invokeRemote.mock.calls[0]![1] as { body: string }).body)).toEqual({
      issueKey: 'ISS-7',
      type: 'escalate',
      value: 'committee',
      rationale: 'Repeat MRA',
      linkedRunId: 'R-9',
    });
  });
});

describe('admin resolver', () => {
  it('createRunner validates input', async () => {
    expect((await admin.createRunner({ name: 'x', partners: [], attestation: 'bank-executed' })).ok).toBe(false);
    expect((await admin.createRunner({ name: 'x', partners: ['kestrel'], attestation: 'demo' })).ok).toBe(false);
    invokeRemote.mockResolvedValue(response(201, { registrationToken: 't', command: 'c', expiresAt: 'e' }));
    const r = await admin.createRunner({
      name: 'Kestrel laptop',
      partners: ['kestrel'],
      attestation: 'partner-attested',
    });
    expect(r.ok).toBe(true);
    expect(paths()).toEqual(['POST /api/runners']);
  });
  it('revoke, settings whitelist, demo load', async () => {
    invokeRemote.mockResolvedValue(response(200, {}));
    await admin.revokeRunner({ runnerId: 'rn 1' });
    await admin.saveSettings({ thresholds: { RE2: 0.97 }, evil: true });
    await admin.loadDemo();
    expect(paths()).toEqual(['DELETE /api/runners/rn%201', 'PUT /api/settings', 'POST /api/demo/load']);
    expect(JSON.parse((invokeRemote.mock.calls[1]![1] as { body: string }).body)).toEqual({
      thresholds: { RE2: 0.97 },
    });
    expect((await admin.saveSettings({})).ok).toBe(false);
  });
});
