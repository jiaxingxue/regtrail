import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PopulationSpec } from '@regtrail/contracts';
import { createFilesConnector } from '../src/index.js';
import { syntheticDisputeCsv } from './helpers.js';

let dir: string;
const allSpec: PopulationSpec = {
  rulePackId: 'regE-1005.11',
  partners: [],
  period: null,
  asOf: '2026-12-15T12:00:00.000Z',
  status: 'all',
};

async function toParquet(csvPath: string, parquetPath: string): Promise<void> {
  const { DuckDBInstance } = await import('@duckdb/node-api');
  const inst = await DuckDBInstance.create(':memory:');
  const conn = await inst.connect();
  // Typed parquet: dates as DATE, cents as BIGINT, booleans as BOOLEAN.
  await conn.run(
    `COPY (SELECT case_ref, partner_id, transfer_type, amount_cents::BIGINT AS amount_cents,
                  transaction_date::DATE AS transaction_date, notice_received_date::DATE AS notice_received_date,
                  notice_channel, provisional_credit_date::DATE AS provisional_credit_date,
                  written_explanation_sent::BOOLEAN AS written_explanation_sent, status
           FROM read_csv_auto('${csvPath.replace(/'/g, "''")}', all_varchar = true))
     TO '${parquetPath.replace(/'/g, "''")}' (FORMAT parquet)`,
  );
  conn.close();
}

beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'regtrail-files-'));
  await writeFile(path.join(dir, 'disputes.csv'), syntheticDisputeCsv(40));
  await toParquet(path.join(dir, 'disputes.csv'), path.join(dir, 'disputes.parquet'));
  await writeFile(
    path.join(dir, 'complaints.csv'),
    'complaint_ref,partner_id,received_date,first_response_date,issue_category,status,linked_case_ref\n' +
      'CMP-81f0a2,kestrel,2026-11-03,2026-11-10,dispute-handling,closed,KST-a00001\n' +
      'CMP-81f0a3,pinecone,2026-11-04,,fees,open,\n',
  );
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('files connector (DuckDB)', () => {
  it('loads CSV with identity (snake_case) mapping and normalizes types', async () => {
    const c = createFilesConnector({
      disputesPath: path.join(dir, 'disputes.csv'),
      complaintsPath: path.join(dir, 'complaints.csv'),
    });
    const { disputes, complaints } = await c.load(allSpec);
    expect(disputes).toHaveLength(40);
    expect(complaints).toHaveLength(2);
    const d0 = disputes[0]!;
    expect(d0.caseRef).toBe('KST-a00000');
    expect(d0.amountCents).toBe(1000);
    expect(typeof d0.amountCents).toBe('number');
    expect(d0.transactionDate).toBe('2026-10-01');
    expect(d0.provisionalCreditDate).toBeNull(); // empty cell
    expect(d0.writtenExplanationSent).toBe(false);
    expect(d0.statementSentDate).toBeNull(); // column absent
    expect(d0.rootCauseCode).toBeNull();
    expect(complaints[1]!.firstResponseDate).toBeNull();
    expect(complaints[0]!.linkedCaseRef).toBe('KST-a00001');
  });

  it('loads Parquet and produces the same records as the CSV', async () => {
    const csv = await createFilesConnector({ disputesPath: path.join(dir, 'disputes.csv') }).load(allSpec);
    const pq = await createFilesConnector({ disputesPath: path.join(dir, 'disputes.parquet') }).load(allSpec);
    expect(pq.disputes).toEqual(csv.disputes);
  });

  it('filters by partners, period (notice date) and status', async () => {
    const c = createFilesConnector({
      disputesPath: path.join(dir, 'disputes.csv'),
      complaintsPath: path.join(dir, 'complaints.csv'),
    });
    const r = await c.load({
      ...allSpec,
      partners: ['kestrel'],
      period: { from: '2026-11-01', to: '2026-11-10' },
      status: 'open',
    });
    expect(r.disputes.length).toBeGreaterThan(0);
    for (const d of r.disputes) {
      expect(d.status).toBe('open');
      expect(d.noticeReceivedDate! >= '2026-11-01' && d.noticeReceivedDate! <= '2026-11-10').toBe(true);
    }
    expect(r.complaints).toEqual([]); // kestrel complaint is closed; pinecone filtered out
    const none = await c.load({ ...allSpec, partners: ['larkspur'] });
    expect(none.disputes).toEqual([]);
  });

  it('applies a mapping file (custom column names, dollars) and describes a stable source', async () => {
    await writeFile(
      path.join(dir, 'custom.csv'),
      'Ref,Program,Kind,Amt,TxnDate,State\nPNC-0abc12,pinecone,p2p,12.34,11/02/2026,closed\nPNC-0abc13,Pinecone,P2P,7,2026-11-03,OPEN\n',
    );
    await writeFile(
      path.join(dir, 'mapping.json'),
      JSON.stringify({
        disputes: {
          caseRef: 'Ref',
          partnerId: 'Program',
          transferType: 'Kind',
          amountCents: { column: 'Amt', unit: 'dollars' },
          transactionDate: 'TxnDate',
          status: 'State',
        },
      }),
    );
    const c = createFilesConnector({
      disputesPath: path.join(dir, 'custom.csv'),
      mappingPath: path.join(dir, 'mapping.json'),
    });
    const { disputes } = await c.load(allSpec);
    expect(
      disputes.map((d) => [d.caseRef, d.partnerId, d.transferType, d.amountCents, d.transactionDate, d.status]),
    ).toEqual([
      ['PNC-0abc12', 'pinecone', 'p2p', 1234, '2026-11-02', 'closed'],
      ['PNC-0abc13', 'pinecone', 'p2p', 700, '2026-11-03', 'open'],
    ]);
    const d1 = await c.describe();
    const d2 = await createFilesConnector({
      disputesPath: path.join(dir, 'custom.csv'),
      mappingPath: path.join(dir, 'mapping.json'),
    }).describe();
    expect(d1).toEqual(d2);
    expect(d1.sourceId).toMatch(/^files:[0-9a-f]{64}$/);
    const identity = await createFilesConnector({ disputesPath: path.join(dir, 'custom.csv') }).describe();
    expect(identity.mappingHash).not.toBe(d1.mappingHash);
  });

  it('rejects files with PII columns or values, without echoing values', async () => {
    await writeFile(
      path.join(dir, 'pii-col.csv'),
      syntheticDisputeCsv(2)
        .replace('case_ref,', 'case_ref,first_name,')
        .replace(/\n(KST-[^,]+),/g, '\n$1,Alex,'),
    );
    await expect(createFilesConnector({ disputesPath: path.join(dir, 'pii-col.csv') }).load(allSpec)).rejects.toThrow(
      /column "first_name" looks like consumer personal data/,
    );
    const lines = syntheticDisputeCsv(3).trim().split('\n');
    lines[0] += ',memo';
    lines[1] += ',ok';
    lines[2] += ',call back re 4111111111111111';
    lines[3] += ',';
    await writeFile(path.join(dir, 'pii-val.csv'), lines.join('\n') + '\n');
    const err = await createFilesConnector({ disputesPath: path.join(dir, 'pii-val.csv') })
      .load(allSpec)
      .catch((e: Error) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toMatch(/row 2 contains a value that looks like a card number/);
    expect((err as Error).message).not.toContain('4111111111111111');
  });

  it('rejects untokenized refs and bad values with row/column only', async () => {
    await writeFile(path.join(dir, 'bad-ref.csv'), syntheticDisputeCsv(2).replace('KST-a00001', '12345'));
    await expect(createFilesConnector({ disputesPath: path.join(dir, 'bad-ref.csv') }).load(allSpec)).rejects.toThrow(
      /disputes row 2: column "case_ref" must be a tokenized ref/,
    );
    await writeFile(path.join(dir, 'bad-date.csv'), syntheticDisputeCsv(2).replace('2026-10-01', '2026-13-45'));
    const err = await createFilesConnector({ disputesPath: path.join(dir, 'bad-date.csv') })
      .load(allSpec)
      .catch((e: Error) => e);
    expect((err as Error).message).toBe(
      'disputes row 1: column "transaction_date" is not a valid date (expected YYYY-MM-DD)',
    );
  });

  it('reports missing required columns, missing files and unsupported types clearly', async () => {
    await writeFile(path.join(dir, 'no-status.csv'), 'case_ref,partner_id\nKST-abcdef,kestrel\n');
    await expect(createFilesConnector({ disputesPath: path.join(dir, 'no-status.csv') }).load(allSpec)).rejects.toThrow(
      /no column for required field "transferType"/,
    );
    await expect(createFilesConnector({ disputesPath: path.join(dir, 'missing.csv') }).load(allSpec)).rejects.toThrow(
      /File not found: missing.csv/,
    );
    await expect(createFilesConnector({ disputesPath: path.join(dir, 'x.xlsx') }).load(allSpec)).rejects.toThrow(
      /Unsupported file type/,
    );
  });
});
