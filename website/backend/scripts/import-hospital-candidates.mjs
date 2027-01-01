import { readFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repoRoot = fileURLToPath(new URL('../../', import.meta.url));
const csvPath = `${repoRoot}data/import-staging/vadodara-hospital-candidates.csv`;

function parseCsv(input) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < input.length; i += 1) {
    const char = input[i];
    if (quoted) {
      if (char === '"' && input[i + 1] === '"') {
        field += '"';
        i += 1;
      } else if (char === '"') quoted = false;
      else field += char;
    } else if (char === '"' && field.length === 0) quoted = true;
    else if (char === ',') {
      row.push(field);
      field = '';
    } else if (char === '\n') {
      row.push(field.replace(/\r$/, ''));
      if (row.some((value) => value !== '')) rows.push(row);
      row = [];
      field = '';
    } else field += char;
  }
  if (quoted) throw new Error('CSV contains an unterminated quoted field.');
  if (field.length || row.length) {
    row.push(field.replace(/\r$/, ''));
    if (row.some((value) => value !== '')) rows.push(row);
  }
  const [headers, ...records] = rows;
  if (!headers?.length) throw new Error('CSV is empty.');
  return records.map((values, index) => {
    if (values.length !== headers.length) {
      throw new Error(`CSV row ${index + 2} has ${values.length} columns; expected ${headers.length}.`);
    }
    return Object.fromEntries(headers.map((header, i) => [header, values[i]]));
  });
}

function sourceCode(value) {
  const normalized = String(value ?? '').trim().toLowerCase();
  if (normalized.includes('vadodara district administration') || normalized === 'official_directory') {
    return 'official_directory';
  }
  if (normalized.includes('abdm') || normalized.includes('hfr')) return 'abdm_hfr';
  if (normalized.includes('openstreetmap') || normalized === 'osm') return 'openstreetmap';
  if (normalized.includes('local business')) return 'local_business_listing';
  return 'manual';
}

function makeSourceKey(source, name) {
  const normalized = name.normalize('NFKC').toLocaleLowerCase('en-IN').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '');
  return `${source}:${normalized}`;
}

function buildCandidateRow(record) {
  const source = sourceCode(record.discovery_source);
  const facilityName = record.facility_name.trim();
  return {
    source,
    sourceKey: makeSourceKey(source, facilityName),
    sourceReference: record.source_reference || null,
    sourceUrl: record.source_url || '',
    facilityName,
    facilityType: record.facility_type || null,
    address: record.address.trim(),
    phone: record.phone || '',
    district: 'Vadodara',
    coordinatesStatus: 'not_geocoded',
    verificationStatus: 'discovered',
    emergencyCapabilityStatus: 'unknown',
    capabilitiesStatus: 'unverified',
    liveResourceStatus: 'unknown',
    receivingParticipationStatus: 'unknown',
    notes: record.notes || null,
  };
}

async function runImport(
  argv = process.argv,
  {
    csvFile = csvPath,
    envFile = `${repoRoot}.env`,
    createPool = async (connectionString) => {
      const { Pool } = await import('pg');
      return new Pool({ connectionString });
    },
    log = console.log,
  } = {},
) {
  const records = parseCsv(await readFile(csvFile, 'utf8'));
  const candidates = records.map((record, index) => {
    if (!record.facility_name?.trim() || !record.address?.trim()) {
      throw new Error(`Candidate row ${index + 2} is missing facility_name or address.`);
    }
    return buildCandidateRow(record);
  });

  if (!argv.includes('--apply')) {
    log(`DRY RUN: validated ${candidates.length} hospital discovery candidates.`);
    log('No database changes made. Run with --apply only after migration 004 is applied.');
    return { applied: false, total: candidates.length, inserted: 0, candidates };
  }

  try {
    process.loadEnvFile(envFile);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required when --apply is used.');

  const pool = await createPool(process.env.DATABASE_URL);
  const client = await pool.connect();
  let inserted = 0;
  try {
    await client.query('BEGIN');
    for (const candidate of candidates) {
      const result = await client.query(
        `INSERT INTO facility_discovery_candidates
          (source, source_key, source_record_id, source_reference, source_url, facility_name,
           facility_type, address, phone, district, coordinates_status, verification_status,
           emergency_capability_status, capabilities_status, live_resource_status,
           receiving_participation_status, notes)
         VALUES ($1,$2,NULL,$3,NULLIF($4,''),$5,$6,$7,NULLIF($8,''),$9,
                 $10,$11,$12,$13,$14,$15,$16)
         ON CONFLICT (source_key) DO NOTHING`,
        [
          candidate.source,
          candidate.sourceKey,
          candidate.sourceReference,
          candidate.sourceUrl,
          candidate.facilityName,
          candidate.facilityType,
          candidate.address,
          candidate.phone,
          candidate.district,
          candidate.coordinatesStatus,
          candidate.verificationStatus,
          candidate.emergencyCapabilityStatus,
          candidate.capabilitiesStatus,
          candidate.liveResourceStatus,
          candidate.receivingParticipationStatus,
          candidate.notes,
        ],
      );
      inserted += result.rowCount;
    }
    await client.query('COMMIT');
    log(`Imported ${inserted} new candidates; ${candidates.length - inserted} already existed.`);
    log('All imported rows remain unverified (verification_status=discovered, live_resource_status=unknown).');
    return { applied: true, total: candidates.length, inserted, candidates };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
}

async function main() {
  await runImport();
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

export { buildCandidateRow, makeSourceKey, parseCsv, runImport, sourceCode };
