import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import { buildCandidateRow, makeSourceKey, parseCsv, runImport, sourceCode } from '../../scripts/import-hospital-candidates.mjs';

const csvPath = fileURLToPath(new URL('../../../data/import-staging/vadodara-hospital-candidates.csv', import.meta.url));
const migration004Path = fileURLToPath(new URL('../../migrations/004_facility_discovery_staging.sql', import.meta.url));

describe('hospital candidate CSV importer', () => {
  it('parses quoted fields, escaped quotes, and the staging CSV cleanly', async () => {
    const sample = 'facility_name,address,notes\r\n"City ""General"", Hospital","Road 1, Vadodara",ok\r\n';
    const parsed = parseCsv(sample);
    assert.equal(parsed.length, 1);
    assert.equal(parsed[0].facility_name, 'City "General", Hospital');
    assert.equal(parsed[0].address, 'Road 1, Vadodara');

    const staging = parseCsv(await readFile(csvPath, 'utf8'));
    assert.equal(staging.length, 17);
    assert.throws(() => parseCsv('a,b\n"unterminated,x\n'), /unterminated/i);
  });

  it('classifies discovery sources including combined official directory + local discovery', () => {
    assert.equal(sourceCode('Vadodara District Administration directory'), 'official_directory');
    assert.equal(sourceCode('Vadodara District Administration directory + local business discovery'), 'official_directory');
    assert.equal(sourceCode('Local business discovery'), 'local_business_listing');
    assert.equal(sourceCode('ABDM HFR'), 'abdm_hfr');
    assert.equal(sourceCode('OpenStreetMap'), 'openstreetmap');
    assert.equal(sourceCode('Unknown source'), 'manual');
  });

  it('defaults verificationStatus to discovered and keeps live resources unknown', () => {
    const row = buildCandidateRow({
      facility_name: 'SSG (Sir Sayajirao General) Hospital',
      address: 'Jail Road, Vadodara',
      discovery_source: 'Vadodara District Administration directory + local business discovery',
    });
    assert.equal(row.source, 'official_directory');
    assert.equal(row.verificationStatus, 'discovered');
    assert.equal(row.liveResourceStatus, 'unknown');
    assert.equal(row.coordinatesStatus, 'not_geocoded');
  });

  it('produces deterministic duplicate source keys for normalized names', () => {
    const k1 = makeSourceKey('official_directory', 'SSG (Sir Sayajirao General) Hospital');
    const k2 = makeSourceKey('official_directory', '  ssg  sir sayajirao general hospital ');
    assert.equal(k1, k2);
  });

  it('does not connect to or write to the database in dry-run mode', async () => {
    let poolCalled = false;
    const logs = [];
    const result = await runImport(['node', 'import-hospital-candidates.mjs'], {
      csvFile: csvPath,
      createPool: async () => {
        poolCalled = true;
        throw new Error('should not connect in dry-run');
      },
      log: (msg) => logs.push(msg),
    });

    assert.equal(poolCalled, false);
    assert.equal(result.applied, false);
    assert.equal(result.inserted, 0);
    assert.equal(result.total, 17);
    assert.ok(result.candidates.every((c) => c.verificationStatus === 'discovered'));
    assert.ok(logs.some((line) => line.includes('DRY RUN: validated 17')));
  });

  it('uses ON CONFLICT (source_key) DO NOTHING and explicit verification_status on --apply', async () => {
    const queries = [];
    const fakeClient = {
      async query(sql, params) {
        queries.push({ sql, params });
        return { rowCount: 1 };
      },
      release() {},
    };
    const fakePool = {
      async connect() {
        return fakeClient;
      },
      async end() {},
    };
    process.env.DATABASE_URL ??= 'postgres://mediroute:test@localhost:55432/mediroute';
    const result = await runImport(['node', 'import-hospital-candidates.mjs', '--apply'], {
      csvFile: csvPath,
      envFile: fileURLToPath(new URL('./nonexistent.env', import.meta.url)),
      createPool: async () => fakePool,
      log: () => {},
    });

    assert.equal(result.applied, true);
    assert.equal(result.inserted, 17);
    const inserts = queries.filter((q) => q.sql.includes('INSERT INTO facility_discovery_candidates'));
    assert.equal(inserts.length, 17);
    assert.ok(inserts[0].sql.includes('verification_status'));
    assert.ok(inserts[0].sql.includes('ON CONFLICT (source_key) DO NOTHING'));
    assert.equal(inserts[0].params[10], 'discovered');
  });

  it('matches migration 004 default verification_status with its CHECK constraint', async () => {
    const sql = await readFile(migration004Path, 'utf8');
    const match = sql.match(/verification_status\s+text NOT NULL DEFAULT '([^']+)'\s+CHECK \(verification_status IN \(([^)]+)\)\)/);
    assert.ok(match, 'verification_status column definition found');
    const defaultVal = match[1];
    const allowed = match[2].split(',').map((s) => s.trim().replace(/^'|'$/g, ''));
    assert.equal(defaultVal, 'discovered');
    assert.ok(allowed.includes(defaultVal));
  });
});
