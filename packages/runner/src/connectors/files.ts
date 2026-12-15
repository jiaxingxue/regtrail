import { createReadStream } from 'node:fs';
import { access } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import type { DataConnector, PopulationSpec } from '@regtrail/contracts';
import { canonicalJson, sha256Hex } from '../canonical.js';
import { SafeRunnerError } from '../errors.js';
import { loadMapping, mappingHash, resolveColumns, type MappingFile } from './mapping.js';
import {
  COMPLAINT_FIELDS,
  DISPUTE_FIELDS,
  assertPiiFree,
  filterPopulation,
  normalizeComplaints,
  normalizeDisputes,
} from './normalize.js';
import { screenForPii } from './pii.js';

function fileSha256(p: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const h = createHash('sha256');
    createReadStream(p)
      .on('data', (chunk) => h.update(chunk))
      .on('error', reject)
      .on('end', () => resolve(h.digest('hex')));
  });
}

function readerFor(p: string): string {
  const ext = path.extname(p).toLowerCase();
  if (ext === '.parquet' || ext === '.pq') return 'read_parquet($1)';
  if (ext === '.csv' || ext === '.tsv' || ext === '.txt' || ext === '.gz') {
    // Read every column as text; the normalizer does typed, validated conversion.
    return 'read_csv_auto($1, header = true, all_varchar = true)';
  }
  throw new SafeRunnerError('CONNECTOR_CONFIG', `Unsupported file type "${ext}" (use .csv or .parquet)`);
}

/** Reads a CSV/Parquet file through DuckDB. Returns column names and JSON-safe row objects. */
async function readTable(p: string): Promise<{ columns: string[]; rows: Record<string, unknown>[] }> {
  const sql = `SELECT * FROM ${readerFor(p)}`;
  try {
    await access(p);
  } catch {
    throw new SafeRunnerError('CONNECTOR_CONFIG', `File not found: ${path.basename(p)}`);
  }
  const { DuckDBInstance } = await import('@duckdb/node-api');
  const instance = await DuckDBInstance.create(':memory:');
  const conn = await instance.connect();
  try {
    const reader = await conn.runAndReadAll(sql, [path.resolve(p)]);
    return { columns: reader.columnNames(), rows: reader.getRowObjectsJson() as Record<string, unknown>[] };
  } catch (err) {
    if (err instanceof SafeRunnerError) throw err;
    // DuckDB messages can quote cell values; report only the file name.
    throw new SafeRunnerError('CONNECTOR_ERROR', `DuckDB could not read ${path.basename(p)}`);
  } finally {
    conn.close();
  }
}

/** Files connector: CSV or Parquet (by extension) via DuckDB, mapped to the canonical schema. */
export function createFilesConnector(opts: {
  disputesPath: string;
  complaintsPath?: string;
  mappingPath?: string;
}): DataConnector {
  let mappingPromise: Promise<MappingFile> | undefined;
  const getMapping = () => (mappingPromise ??= loadMapping(opts.mappingPath));

  return {
    kind: 'files',
    async describe() {
      const mapping = await getMapping();
      const files: Record<string, { name: string; sha256: string }> = {};
      for (const [k, p] of [
        ['disputes', opts.disputesPath],
        ['complaints', opts.complaintsPath],
      ] as const) {
        if (!p) continue;
        try {
          files[k] = { name: path.basename(p), sha256: await fileSha256(p) };
        } catch {
          throw new SafeRunnerError('CONNECTOR_CONFIG', `File not found: ${path.basename(p)}`);
        }
      }
      return { sourceId: `files:${sha256Hex(canonicalJson(files))}`, mappingHash: mappingHash(mapping) };
    },
    async load(spec: PopulationSpec) {
      const mapping = await getMapping();
      const d = await readTable(opts.disputesPath);
      assertPiiFree(screenForPii(d.columns, d.rows), 'disputes');
      const disputes = normalizeDisputes(
        resolveColumns('disputes', DISPUTE_FIELDS, mapping.disputes, d.columns),
        d.rows,
      );
      let complaints: ReturnType<typeof normalizeComplaints> = [];
      if (opts.complaintsPath) {
        const c = await readTable(opts.complaintsPath);
        assertPiiFree(screenForPii(c.columns, c.rows), 'complaints');
        complaints = normalizeComplaints(
          resolveColumns('complaints', COMPLAINT_FIELDS, mapping.complaints, c.columns),
          c.rows,
        );
      }
      return filterPopulation(spec, { disputes, complaints });
    },
  };
}
