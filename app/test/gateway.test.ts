import { beforeEach, describe, expect, it, vi } from 'vitest';
import { response } from './fixtures';

const invokeRemote = vi.fn();
vi.mock('@forge/api', () => ({ invokeRemote: (...a: unknown[]) => invokeRemote(...a) }));

const { callGateway, withQuery } = await import('../src/gateway');

beforeEach(() => {
  invokeRemote.mockReset();
  vi.restoreAllMocks();
});

describe('callGateway', () => {
  it('calls the gateway remote with the path appended as-is and returns parsed JSON', async () => {
    invokeRemote.mockResolvedValue(response(202, { runId: 'R-1', status: 'queued' }));
    const res = await callGateway('POST', '/api/run', { text: 'test RE2' });
    expect(invokeRemote).toHaveBeenCalledWith('gateway', {
      path: '/api/run',
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ text: 'test RE2' }),
    });
    expect(res).toEqual({ ok: true, status: 202, data: { runId: 'R-1', status: 'queued' } });
  });

  it('omits the body for GET', async () => {
    invokeRemote.mockResolvedValue(response(200, { ok: 1 }));
    await callGateway('GET', '/api/kris');
    expect(invokeRemote.mock.calls[0]![1]).not.toHaveProperty('body');
  });

  it('returns the gateway error object for 4xx and keeps lastKnown in data', async () => {
    const body = { error: { code: 'NOT_FOUND', message: 'Unknown run' }, lastKnown: { asOf: '2026-12-14T00:00:00Z' } };
    invokeRemote.mockResolvedValue(response(404, body));
    const res = await callGateway('GET', '/api/run/R-x');
    expect(res).toEqual({ ok: false, status: 404, data: body, error: { code: 'NOT_FOUND', message: 'Unknown run' } });
  });

  it('never throws on network errors', async () => {
    invokeRemote.mockRejectedValue(new Error('socket hang up'));
    const res = await callGateway('GET', '/api/kris');
    expect(res.ok).toBe(false);
    expect(res.status).toBe(0);
    expect(res.error?.code).toBe('UNAVAILABLE');
  });

  it('times out', async () => {
    invokeRemote.mockReturnValue(new Promise(() => {}));
    const res = await callGateway('GET', '/api/kris', undefined, { timeoutMs: 20 });
    expect(res.status).toBe(0);
    expect(res.error?.code).toBe('TIMEOUT');
  });

  it('handles non-JSON bodies', async () => {
    invokeRemote.mockResolvedValue({ ok: false, status: 502, text: async () => '<html>Bad gateway</html>' });
    const res = await callGateway('GET', '/api/kris');
    expect(res).toMatchObject({ ok: false, status: 502, data: null, error: { code: 'HTTP_502' } });
  });

  it('logs only method, route and status (no query values, no bodies)', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    invokeRemote.mockResolvedValue(response(200, { secretish: 'KST-2b8c44' }));
    await callGateway('POST', '/api/context-pack?issueKey=RT-7', { rationale: 'sensitive text' });
    const out = log.mock.calls.flat().join(' ');
    expect(out).toBe('gateway POST /api/context-pack -> 200');
  });
});

describe('withQuery', () => {
  it('encodes values and drops empty ones', () => {
    expect(withQuery('/api/radar', { partner: 'Kestrel Card', within: 2, x: undefined, y: '' })).toBe(
      '/api/radar?partner=Kestrel%20Card&within=2',
    );
    expect(withQuery('/api/kris', {})).toBe('/api/kris');
  });
});
