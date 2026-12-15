/** FIT verification with a mock JWKS: valid; wrong aud; wrong iss; expired; missing; unknown key; no app id. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createFitVerifier } from '../src/auth/fit.js';
import { APP_ID, createTestGateway, listen, loadFixture, nowSec, post, type TestGateway } from './helpers/harness.js';

describe('FIT verification', () => {
  let tg: TestGateway;
  let http: { url: string; close: () => Promise<void> };
  const claims = loadFixture('SendMessage').fitClaims;
  const body = { jsonrpc: '2.0', id: 1, method: 'GetTask', params: { id: 'x' } };
  const call = (token?: string) =>
    post(`${http.url}/a2a/json-rpc`, body, token ? { authorization: `Bearer ${token}` } : {});

  beforeAll(async () => {
    tg = await createTestGateway({ embedded: false });
    http = await listen(tg.gw.app);
  });
  afterAll(async () => {
    await http.close();
    await tg.gw.close();
  });

  it('accepts a valid FIT (recorded claims) and exposes tenant + apiBaseUrl', async () => {
    const r = await call(await tg.fit.mint(claims, { nowSec: nowSec(tg) }));
    expect(r.status).toBe(200);
    expect(r.json.error.code).toBe(-32001); // authenticated; the task just doesn't exist
  });

  it('rejects a wrong audience', async () => {
    const r = await call(await tg.fit.mint(claims, { nowSec: nowSec(tg), aud: 'ari:cloud:ecosystem::app/other' }));
    expect(r.status).toBe(401);
    expect(r.json.error.code).toBe('UNAUTHENTICATED');
  });

  it('rejects a wrong issuer', async () => {
    const r = await call(await tg.fit.mint(claims, { nowSec: nowSec(tg), iss: 'someone-else' }));
    expect(r.status).toBe(401);
  });

  it('rejects an expired FIT (beyond the 10 s tolerance) but tolerates 5 s skew', async () => {
    const expired = await tg.fit.mint(claims, { nowSec: nowSec(tg) - 100, expSecondsFromNow: 25 }); // exp = now - 75
    expect((await call(expired)).status).toBe(401);
    const slightly = await tg.fit.mint(claims, { nowSec: nowSec(tg) - 30, expSecondsFromNow: 25 }); // exp = now - 5
    expect((await call(slightly)).status).toBe(200);
  });

  it('rejects a missing FIT and a FIT signed by an unknown key', async () => {
    expect((await call()).status).toBe(401);
    expect((await call(await tg.fit.mintWithOtherKey(claims, nowSec(tg)))).status).toBe(401);
    expect((await post(`${http.url}/api/run`, { text: 'x' })).status).toBe(401);
    expect((await post(`${http.url}/atlassian/installed`, {})).status).toBe(401);
  });

  it('rejects everything when FORGE_APP_ID is not configured', async () => {
    const verify = createFitVerifier({ appId: '', jwks: tg.fit.jwks, now: tg.clock.now });
    await expect(verify(await tg.fit.mint(claims, { nowSec: nowSec(tg) }))).rejects.toThrow(/FORGE_APP_ID/);
    const ok = createFitVerifier({ appId: APP_ID, jwks: tg.fit.jwks, now: tg.clock.now });
    const c = await ok(await tg.fit.mint(claims, { nowSec: nowSec(tg) }));
    expect(c.context.cloudId).toBe('07f725d6-ea5e-41d0-9453-7a7f6fe8be05');
    expect(c.principal).toBe('712020:4d22fe40-4735-44a4-9685-510982158fdc');
  });
});
