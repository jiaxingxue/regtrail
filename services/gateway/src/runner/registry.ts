/**
 * Runner registry: registration tokens (hashed, single use, 24 h), registration, revocation, key derivation
 * (contracts/job-protocol.md §1). Runner keys are derived from RUNNER_KEY and never stored.
 */
import type { AttestationLabel, PartnerId } from '@regtrail/contracts';
import type { GatewayConfig } from '../config.js';
import { deriveRunnerKey, newRegistrationToken, sha256Hex } from '../crypto.js';
import type { Repos, RunnerRow } from '../db/repos.js';
import type { Ids } from '../ids.js';
import type { Logger } from '../log.js';

export const REGISTRATION_TTL_MS = 24 * 60 * 60 * 1000;

export class RegistryError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'RegistryError';
  }
}

export interface RunnerRegistry {
  /** Admin creates a token (WP5 `POST /api/runners`). The plain token is returned once and never stored. */
  createRegistrationToken(o: {
    tenantId: string;
    name: string;
    partners: PartnerId[];
    attestation: Exclude<AttestationLabel, 'demo'>;
    createdBy?: string | null;
  }): { registrationToken: string; expiresAt: string; command: string };
  /** `POST /runner/register`. */
  register(o: {
    registrationToken: string;
    name?: string;
    version?: string;
    attestation?: AttestationLabel;
    connector?: string;
  }): {
    runnerId: string;
    runnerKey: string;
    tenantId: string;
    partners: PartnerId[];
    pollIntervalMs: number;
    leaseMs: number;
  };
  /** WP5 `DELETE /api/runners/:id`. Returns false if not found in this tenant (or embedded). */
  revokeRunner(tenantId: string, runnerId: string, actor?: string | null): boolean;
  keyFor(runner: Pick<RunnerRow, 'runnerId' | 'keyVersion'>): string;
}

export function createRunnerRegistry(deps: {
  repos: Repos;
  config: GatewayConfig;
  now: () => Date;
  ids: Ids;
  log: Logger;
}): RunnerRegistry {
  const { repos, config, log } = deps;
  const ATT: Record<AttestationLabel, number> = { demo: 0, 'partner-attested': 1, 'bank-executed': 2 };
  return {
    createRegistrationToken(o) {
      if (!['bank-executed', 'partner-attested'].includes(o.attestation)) {
        throw new RegistryError(400, 'BAD_REQUEST', 'attestation must be bank-executed or partner-attested');
      }
      if (!o.name || !Array.isArray(o.partners) || o.partners.length === 0) {
        throw new RegistryError(400, 'BAD_REQUEST', 'name and at least one partner are required');
      }
      const token = newRegistrationToken();
      const expiresAt = new Date(deps.now().getTime() + REGISTRATION_TTL_MS).toISOString();
      repos.registrationTokens.insert({
        tokenHash: sha256Hex(token),
        tenantId: o.tenantId,
        name: o.name.slice(0, 80),
        attestation: o.attestation,
        partners: [...new Set(o.partners)],
        createdBy: o.createdBy ?? null,
        expiresAt,
      });
      log.info('registration token created', { tenantId: o.tenantId, name: o.name, partners: o.partners });
      return {
        registrationToken: token,
        expiresAt,
        command: `node packages/runner/dist/src/cli.js register --gateway ${config.publicUrl} --token ${token} --name "${o.name.slice(0, 80).replace(/"/g, "'")}"`,
      };
    },

    register(o) {
      const token = typeof o.registrationToken === 'string' ? o.registrationToken : '';
      const row = token ? repos.registrationTokens.get(sha256Hex(token)) : undefined;
      const now = deps.now();
      if (!row || row.usedAt || Date.parse(row.expiresAt) < now.getTime()) {
        throw new RegistryError(401, 'UNAUTHENTICATED', 'registration token is invalid, used or expired');
      }
      const requested = (o.attestation ?? row.attestation) as AttestationLabel;
      if (requested === 'demo' || !(requested in ATT) || ATT[requested] > ATT[row.attestation]) {
        throw new RegistryError(401, 'UNAUTHENTICATED', 'attestation exceeds what the registration token allows');
      }
      const runnerId = deps.ids.id('rnr');
      if (!repos.registrationTokens.markUsed(row.tokenHash, runnerId, now.toISOString())) {
        throw new RegistryError(401, 'UNAUTHENTICATED', 'registration token is invalid, used or expired');
      }
      const runner: RunnerRow = {
        runnerId,
        tenantId: row.tenantId,
        name: (o.name || row.name).slice(0, 80),
        attestation: requested,
        partners: row.partners,
        connector: o.connector ?? null,
        version: o.version ?? null,
        keyVersion: 1,
        priority: 0,
        embedded: false,
        status: 'active',
        lastSeenAt: now.toISOString(),
        createdAt: now.toISOString(),
      };
      repos.runners.insert(runner);
      repos.ledger.append(
        row.tenantId,
        'runner',
        runnerId,
        {
          event: 'registered',
          runnerId,
          name: runner.name,
          attestation: requested,
          partners: row.partners,
          connector: runner.connector,
        },
        now.toISOString(),
      );
      log.info('runner registered', {
        tenantId: row.tenantId,
        runnerId,
        attestation: requested,
        partners: row.partners,
      });
      return {
        runnerId,
        runnerKey: deriveRunnerKey(config.runnerKey, runnerId, runner.keyVersion),
        tenantId: row.tenantId,
        partners: row.partners,
        pollIntervalMs: 1000,
        leaseMs: config.leaseMs,
      };
    },

    revokeRunner(tenantId, runnerId, actor = null) {
      const ok = repos.runners.revoke(tenantId, runnerId);
      if (ok) {
        repos.ledger.append(
          tenantId,
          'runner',
          runnerId,
          { event: 'revoked', runnerId, actor },
          deps.now().toISOString(),
        );
        log.info('runner revoked', { tenantId, runnerId });
      }
      return ok;
    },

    keyFor: (runner) => deriveRunnerKey(config.runnerKey, runner.runnerId, runner.keyVersion),
  };
}
