// Postgres connector against a real database. CI provides Postgres 16 (REGTRAIL_TEST_PG_URL); skipped locally otherwise.
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pg from 'pg';
import type { PopulationSpec } from '@regtrail/contracts';
import { createPostgresConnector } from '../src/index.js';

const PG_URL = process.env.REGTRAIL_TEST_PG_URL;
const schema = `regtrail_t_${randomBytes(4).toString('hex')}`;
const allSpec: PopulationSpec = {
  rulePackId: 'regE-1005.11',
  partners: [],
  period: null,
  asOf: '2026-12-15T12:00:00.000Z',
  status: 'all',
};

describe.skipIf(!PG_URL)('postgres connector', () => {
  let admin: pg.Client;

  beforeAll(async () => {
    admin = new pg.Client({ connectionString: PG_URL });
    await admin.connect();
    await admin.query(`CREATE SCHEMA ${schema}`);
    await admin.query(`
      CREATE TABLE ${schema}.disputes (
        case_ref text PRIMARY KEY, partner_id text, transfer_type text, amount_cents bigint,
        transaction_date date, notice_received_date date, provisional_credit_date timestamp,
        written_explanation_sent boolean, status text, root_cause_code text)`);
    const rows: unknown[][] = [];
    for (let i = 0; i < 30; i++) {
      const partner = ['kestrel', 'pinecone', 'larkspur'][i % 3]!;
      const prefix = { kestrel: 'KST', pinecone: 'PNC', larkspur: 'LKS' }[partner];
      const day = String((i % 28) + 1).padStart(2, '0');
      rows.push([
        `${prefix}-${(0xb00000 + i).toString(16)}`,
        partner,
        i % 2 ? 'atm' : 'pos-debit',
        5000 + i,
        `2026-10-${day}`,
        `2026-11-${day}`,
        i % 4 ? `2026-11-${day} 09:30:00` : null,
        i % 2 === 0,
        i % 5 ? 'closed' : 'open',
        i % 7 ? null : 'HOLIDAY-CALC',
      ]);
    }
    for (const r of rows) {
      await admin.query(`INSERT INTO ${schema}.disputes VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`, r);
    }
    await admin.query(`
      CREATE TABLE ${schema}.complaints (complaint_ref text, partner_id text, received_date date, issue_category text, status text)`);
    await admin.query(
      `INSERT INTO ${schema}.complaints VALUES ('CMP-0a0b0c','kestrel','2026-11-05','dispute-handling','open'),
                                               ('CMP-0a0b0d','pinecone','2026-11-06','fees','closed')`,
    );
    // A tokenized view with renamed columns, for the mapping-file path.
    await admin.query(`CREATE VIEW ${schema}.v_cases AS SELECT case_ref AS ref, partner_id AS program, transfer_type AS kind,
      amount_cents AS amt, transaction_date AS txn, status AS state FROM ${schema}.disputes`);
    // A table that carries a PII column (must be rejected).
    await admin.query(
      `CREATE TABLE ${schema}.raw_cases AS SELECT *, 'synthetic'::text AS cardholder_name FROM ${schema}.disputes`,
    );
    // A view with a side effect: proves the connector reads inside a READ ONLY transaction.
    await admin.query(`CREATE TABLE ${schema}.audit (n int)`);
    await admin.query(`CREATE FUNCTION ${schema}.touch() RETURNS int LANGUAGE plpgsql VOLATILE AS $$
      BEGIN INSERT INTO ${schema}.audit VALUES (1); RETURN 1; END $$`);
    await admin.query(
      `CREATE VIEW ${schema}.v_sneaky AS SELECT d.*, ${schema}.touch() AS touched FROM ${schema}.disputes d`,
    );
  });

  afterAll(async () => {
    if (admin) {
      await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
      await admin.end();
    }
  });

  it('loads and normalizes rows (dates as YYYY-MM-DD, bigint cents, booleans)', async () => {
    const c = createPostgresConnector({
      connectionString: PG_URL!,
      disputesTable: `${schema}.disputes`,
      complaintsTable: `${schema}.complaints`,
    });
    const { disputes, complaints } = await c.load(allSpec);
    expect(disputes).toHaveLength(30);
    expect(complaints).toHaveLength(2);
    const k = disputes.find((d) => d.caseRef === 'KST-b00000')!;
    expect(k).toMatchObject({
      partnerId: 'kestrel',
      amountCents: 5000,
      transactionDate: '2026-10-01',
      noticeReceivedDate: '2026-11-01',
      provisionalCreditDate: null,
      writtenExplanationSent: true,
      status: 'open',
      rootCauseCode: 'HOLIDAY-CALC',
    });
    const withCredit = disputes.find((d) => d.caseRef === 'PNC-b00001')!;
    expect(withCredit.provisionalCreditDate).toBe('2026-11-02');
    expect(complaints[0]).toMatchObject({
      complaintRef: 'CMP-0a0b0c',
      receivedDate: '2026-11-05',
      firstResponseDate: null,
    });
  });

  it('filters by partner (in SQL), status and period', async () => {
    const c = createPostgresConnector({ connectionString: PG_URL!, disputesTable: `${schema}.disputes` });
    const r = await c.load({
      ...allSpec,
      partners: ['kestrel'],
      status: 'open',
      period: { from: '2026-11-01', to: '2026-11-30' },
    });
    expect(r.disputes.length).toBeGreaterThan(0);
    expect(r.disputes.every((d) => d.partnerId === 'kestrel' && d.status === 'open')).toBe(true);
  });

  it('applies a mapping file to a view', async () => {
    const { mkdtemp, writeFile, rm } = await import('node:fs/promises');
    const { tmpdir } = await import('node:os');
    const path = await import('node:path');
    const dir = await mkdtemp(path.join(tmpdir(), 'regtrail-pg-'));
    const mappingPath = path.join(dir, 'mapping.json');
    await writeFile(
      mappingPath,
      JSON.stringify({
        disputes: {
          caseRef: 'ref',
          partnerId: 'program',
          transferType: 'kind',
          amountCents: 'amt',
          transactionDate: 'txn',
          status: 'state',
        },
      }),
    );
    const c = createPostgresConnector({ connectionString: PG_URL!, disputesTable: `${schema}.v_cases`, mappingPath });
    const r = await c.load({ ...allSpec, partners: ['pinecone'] });
    expect(r.disputes).toHaveLength(10);
    expect(r.disputes[0]!.noticeReceivedDate).toBeNull(); // not in the view
    const desc = await c.describe();
    expect(desc.sourceId).toMatch(/^postgres:[0-9a-f]{64}$/);
    expect(JSON.stringify(desc)).not.toContain('regtrail:regtrail');
    await rm(dir, { recursive: true, force: true });
  });

  it('rejects tables with PII columns', async () => {
    const c = createPostgresConnector({ connectionString: PG_URL!, disputesTable: `${schema}.raw_cases` });
    await expect(c.load(allSpec)).rejects.toThrow(/column "cardholder_name" looks like consumer personal data/);
  });

  it('reads inside a READ ONLY transaction', async () => {
    const c = createPostgresConnector({ connectionString: PG_URL!, disputesTable: `${schema}.v_sneaky` });
    await expect(c.load(allSpec)).rejects.toThrow(/SQLSTATE 25006/); // read_only_sql_transaction
    const audit = await admin.query(`SELECT count(*)::int AS n FROM ${schema}.audit`);
    expect(audit.rows[0].n).toBe(0);
  });

  it('rejects unsafe table names and hides connection details on failure', async () => {
    expect(() => createPostgresConnector({ connectionString: PG_URL!, disputesTable: 'x; DROP TABLE y' })).toThrow(
      /Invalid table name/,
    );
    const bad = createPostgresConnector({
      connectionString: 'postgres://regtrail:not-the-password@127.0.0.1:1/none',
      disputesTable: 'disputes',
    });
    const err = await bad.load(allSpec).catch((e: Error) => e);
    expect((err as Error).message).toBe('Could not connect to Postgres');
  });
});
