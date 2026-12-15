import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

export type Db = Database.Database;

export const SCHEMA_VERSION = '1';

/**
 * The schema is read from the @regtrail/contracts package (contracts/sql-schema.sql), which the Docker image
 * ships alongside the gateway (see Dockerfile). REGTRAIL_SCHEMA_PATH overrides it.
 */
export function resolveSchemaPath(env: Record<string, string | undefined> = process.env): string {
  if (env.REGTRAIL_SCHEMA_PATH) return env.REGTRAIL_SCHEMA_PATH;
  const require = createRequire(import.meta.url);
  try {
    const pkg = require.resolve('@regtrail/contracts/package.json');
    const p = path.join(path.dirname(pkg), 'sql-schema.sql');
    if (fs.existsSync(p)) return p;
  } catch {
    // fall through to the directory walk
  }
  let dir = path.dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 8; i++) {
    const p = path.join(dir, 'contracts', 'sql-schema.sql');
    if (fs.existsSync(p)) return p;
    dir = path.dirname(dir);
  }
  throw new Error('contracts/sql-schema.sql not found (set REGTRAIL_SCHEMA_PATH)');
}

/** Numbered migrations applied after the base schema (none yet). */
const MIGRATIONS: { version: number; sql: string }[] = [];

export function openDb(dataDir: string, opts: { schemaPath?: string; filename?: string } = {}): Db {
  fs.mkdirSync(dataDir, { recursive: true });
  const file = path.join(dataDir, opts.filename ?? 'regtrail.db');
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  db.pragma('synchronous = NORMAL');
  applySchema(db, fs.readFileSync(opts.schemaPath ?? resolveSchemaPath(), 'utf8'));
  return db;
}

export function applySchema(db: Db, schemaSql: string): void {
  db.exec(schemaSql);
  const cur = db.prepare(`SELECT value FROM schema_meta WHERE key = 'migration'`).get() as
    { value: string } | undefined;
  let applied = cur ? Number(cur.value) : 0;
  for (const m of MIGRATIONS) {
    if (m.version <= applied) continue;
    db.transaction(() => {
      db.exec(m.sql);
      db.prepare(`INSERT OR REPLACE INTO schema_meta (key, value) VALUES ('migration', ?)`).run(String(m.version));
    })();
    applied = m.version;
  }
  db.prepare(`INSERT OR REPLACE INTO schema_meta (key, value) VALUES ('schema_version', ?)`).run(SCHEMA_VERSION);
}
