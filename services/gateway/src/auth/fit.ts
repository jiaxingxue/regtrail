/**
 * Forge Invocation Token (FIT) verification (contracts/api.md §0, CLAUDE.md #4).
 * Production: jose createRemoteJWKSet(FORGE_JWKS_URL). Tests inject a local JWKS. There is no skip flag.
 */
import type { NextFunction, Request, Response } from 'express';
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';
import { FORGE_FIT_ISSUER, FORGE_JWKS_URL, FORGE_TOKEN_HEADERS, type ForgeInvocationClaims } from '@regtrail/contracts';
import type { Logger } from '../log.js';

export interface ForgeContext {
  claims: ForgeInvocationClaims;
  tenantId: string;
  apiBaseUrl: string;
  installationId: string;
  /** Invoking user's accountId (absent for install/scheduled triggers). */
  principal: string | undefined;
  /** x-forge-oauth-user (memory only; never persist or log). */
  userToken: string | undefined;
  /** x-forge-oauth-system (memory only; never persist or log). */
  systemToken: string | undefined;
}

export type FitVerifier = (token: string) => Promise<ForgeInvocationClaims>;

export class FitError extends Error {
  constructor(
    message: string,
    readonly reason: string,
  ) {
    super(message);
    this.name = 'FitError';
  }
}

export function createFitVerifier(opts: { appId: string; jwks?: JWTVerifyGetKey; now?: () => Date }): FitVerifier {
  const jwks = opts.jwks ?? createRemoteJWKSet(new URL(FORGE_JWKS_URL));
  return async (token: string) => {
    if (!opts.appId) throw new FitError('FORGE_APP_ID not configured', 'no-app-id');
    if (!token) throw new FitError('missing FIT', 'missing');
    try {
      const { payload } = await jwtVerify(token, jwks, {
        issuer: FORGE_FIT_ISSUER,
        audience: opts.appId,
        clockTolerance: 10,
        ...(opts.now ? { currentDate: opts.now() } : {}),
      });
      const claims = payload as unknown as ForgeInvocationClaims;
      if (!claims.context?.cloudId) throw new FitError('FIT has no context.cloudId', 'no-cloud-id');
      return claims;
    } catch (e) {
      if (e instanceof FitError) throw e;
      const code = (e as { code?: string }).code ?? 'invalid';
      throw new FitError('invalid FIT', code);
    }
  };
}

function header(req: Request, name: string): string | undefined {
  const v = req.headers[name];
  if (Array.isArray(v)) return v[0];
  return v || undefined;
}

/** Express middleware: 401 UNAUTHENTICATED unless the FIT verifies. Puts a ForgeContext on res.locals.forge. */
export function requireFit(verify: FitVerifier, log: Logger) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const auth = header(req, 'authorization') ?? '';
    const token = /^Bearer\s+/i.test(auth) ? auth.replace(/^Bearer\s+/i, '').trim() : '';
    try {
      const claims = await verify(token);
      const cloudId = claims.context.cloudId;
      const forge: ForgeContext = {
        claims,
        tenantId: cloudId,
        apiBaseUrl: claims.app?.apiBaseUrl || `https://api.atlassian.com/ex/jira/${cloudId}`,
        installationId: claims.app?.installationId ?? '',
        principal: claims.principal,
        userToken: header(req, FORGE_TOKEN_HEADERS.user),
        systemToken: header(req, FORGE_TOKEN_HEADERS.system),
      };
      res.locals.forge = forge;
      next();
    } catch (e) {
      const reason = e instanceof FitError ? e.reason : 'invalid';
      log.warn('FIT verification failed', { path: req.path, reason });
      res
        .status(401)
        .json({ error: { code: 'UNAUTHENTICATED', message: 'Invalid or missing Forge invocation token' } });
    }
  };
}

export function forgeOf(res: Response): ForgeContext {
  const f = res.locals.forge as ForgeContext | undefined;
  if (!f) throw new Error('FIT middleware not applied');
  return f;
}
