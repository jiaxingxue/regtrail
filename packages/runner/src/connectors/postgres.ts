import type { DataConnector, PopulationSpec } from '@regtrail/contracts';
import pg from 'pg';
import { canonicalJson, sha256Hex } from '../canonical.js';
import { SafeRunnerError } from '../errors.js';
import { loadMapping, mappingHash, resolveColumns, type MappingFile, type ResolvedColumn } from './mapping.js';
import {
  COMPLAINT_FIELDS,
  DISPUTE_FIELDS,
  assertPiiFree,
  filterPopulation,
  normalizeComplaints,
  normalizeDisputes,
} from './normalize.js';
import { screenForPii } from './pii.js';

const IDENT = /^[A-Za-z_][A-Za-z0-9_]{0,62}$/;
// Keep date/timestamp columns as text (pg would otherwise build local-time Date objects).
const TEXT_OIDS = new Set([1082, 1114, 1184, 1083, 1266]);

function quoteIdent(id: string): string {
  return '"' + id.replace(/"/g, '""') + '"';
}

/** 'schema.table' or 'table' -> quoted identifier. Rejects anything else (no SQL injection via config). */
export function quoteTableName(name: string): string {
  const parts = name.split('.');
  if (parts.length < 1 || parts.length > 2 || !parts.every((p) => IDENT.test(p))) {
    throw new SafeRunnerError('CONNECTOR_CONFIG', `Invalid table name "${name}" (use table or schema.table)`);
  }
  return parts.map(quoteIdent).join('.');
}

/** Connection description without credentials: host/db only. */
function describeConnection(connectionString: string): string {
  try {
    const u = new URL(connectionString);
    return `${u.hostname}${u.port ? ':' + u.port : ''}${u.pathname}`;
  } catch {
    return 'unparsed';
  }
}

const types = {
  getTypeParser(oid: number, format?: 'text' | 'binary') {
    if (TEXT_OIDS.has(oid)) return (v: string) => v;
    return pg.types.getTypeParser(oid, format ?? 'text');
  },
};

/** Postgres connector: read-only transaction, parameterized queries, mapped to the canonical schema. */
export function createPostgresConnector(opts: {
  connectionString: string;
  disputesTable: string;
  complaintsTable?: string;
  mappingPath?: string;
}): DataConnector {
  const disputesTable = quoteTableName(opts.disputesTable);
  const complaintsTable = opts.complaintsTable ? quoteTableName(opts.complaintsTable) : undefined;
  let mappingPromise: Promise<MappingFile> | undefined;
  const getMapping = () => (mappingPromise ??= loadMapping(opts.mappingPath));

  async function readSection(
    client: pg.Client,
    table: string,
    section: 'disputes' | 'complaints',
    mapping: MappingFile,
    spec: PopulationSpec,
  ): Promise<{ columns: ResolvedColumn[]; rows: Record<string, unknown>[] }> {
    const probe = await client.query({ text: `SELECT * FROM ${table} LIMIT 0`, types });
    const columnNames = probe.fields.map((f) => f.name);
    assertPiiFree(screenForPii(columnNames, []), section);
    const fields = section === 'disputes' ? DISPUTE_FIELDS : COMPLAINT_FIELDS;
    const resolved = resolveColumns(section, fields, mapping[section], columnNames);
    const selected = [...new Set(resolved.map((r) => r.column).filter((c): c is string => c !== null))];
    const where: string[] = [];
    const params: unknown[] = [];
    const partnerCol = resolved.find((r) => r.field === 'partnerId')?.column;
    if (partnerCol && spec.partners.length > 0) {
      params.push(spec.partners);
      where.push(`lower(trim(${quoteIdent(partnerCol)}::text)) = ANY($${params.length}::text[])`);
    }
    const statusCol = resolved.find((r) => r.field === 'status')?.column;
    if (statusCol && spec.status === 'open') {
      params.push('open');
      where.push(`lower(trim(${quoteIdent(statusCol)}::text)) = $${params.length}`);
    }
    const text =
      `SELECT ${selected.map(quoteIdent).join(', ')} FROM ${table}` +
      (where.length ? ` WHERE ${where.join(' AND ')}` : '');
    const res = await client.query({ text, values: params, types });
    const rows = res.rows as Record<string, unknown>[];
    assertPiiFree(screenForPii(selected, rows), section);
    return { columns: resolved, rows };
  }

  return {
    kind: 'postgres',
    async describe() {
      const mapping = await getMapping();
      const sourceId =
        'postgres:' +
        sha256Hex(
          canonicalJson({
            db: describeConnection(opts.connectionString),
            disputes: opts.disputesTable,
            complaints: opts.complaintsTable ?? null,
          }),
        );
      return { sourceId, mappingHash: mappingHash(mapping) };
    },
    async load(spec: PopulationSpec) {
      const mapping = await getMapping();
      const client = new pg.Client({ connectionString: opts.connectionString, application_name: 'regtrail-runner' });
      try {
        await client.connect();
      } catch {
        // pg errors can include the connection string; report a fixed message.
        throw new SafeRunnerError('CONNECTOR_ERROR', 'Could not connect to Postgres');
      }
      try {
        await client.query('BEGIN TRANSACTION READ ONLY');
        await client.query("SET LOCAL statement_timeout = '300s'");
        const d = await readSection(client, disputesTable, 'disputes', mapping, spec);
        const c = complaintsTable ? await readSection(client, complaintsTable, 'complaints', mapping, spec) : undefined;
        await client.query('COMMIT');
        const disputes = normalizeDisputes(d.columns, d.rows);
        const complaints = c ? normalizeComplaints(c.columns, c.rows) : [];
        return filterPopulation(spec, { disputes, complaints });
      } catch (err) {
        await client.query('ROLLBACK').catch(() => undefined);
        if (err instanceof SafeRunnerError) throw err;
        const code = (err as { code?: unknown }).code;
        throw new SafeRunnerError(
          'CONNECTOR_ERROR',
          `Postgres query failed${typeof code === 'string' && /^[0-9A-Z]{5}$/.test(code) ? ` (SQLSTATE ${code})` : ''}`,
        );
      } finally {
        await client.end().catch(() => undefined);
      }
    },
  };
}
