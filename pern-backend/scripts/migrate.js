#!/usr/bin/env node
/**
 * PERN-Clean migration runner.
 *
 * Applies ordered SQL files from database/migrations against the isolated
 * clean database and records them in schema_migrations with a checksum.
 * Idempotent: already-applied versions are skipped; changed checksums abort.
 *
 * The 0001 baseline is a pg_dump that already contains its own
 * schema_migrations table, so the runner must NOT pre-create that table before
 * the first migration: it reads the ledger only when it exists and ensures it
 * (then records the version) inside the same transaction as the migration.
 * This keeps an empty database reproducible while still adopting ledgers that
 * were restored from a dump.
 *
 * Usage: node scripts/migrate.js [--status]
 * Requires DATABASE_URL in the environment or pern-backend/.env.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// Load the clean backend env (never the original project's env).
const dotenv = require('dotenv');
dotenv.config({ path: path.join(__dirname, '..', '.env') });

const { Client } = require('pg');

const MIGRATIONS_DIR = path.resolve(__dirname, '..', '..', 'database', 'migrations');

function sha256(text) {
  return crypto.createHash('sha256').update(text).digest('hex');
}

/**
 * Reads the ledger when it exists. Never creates it: the first migration may
 * own its definition. Returns null when the database has no ledger yet.
 */
async function readLedger(client) {
  const exists = (await client.query(
    "SELECT to_regclass('public.schema_migrations') AS ledger"
  )).rows[0].ledger;
  if (!exists) return null;
  // Older ledgers (restored from the original dump) had no checksum column.
  await client.query('ALTER TABLE public.schema_migrations ADD COLUMN IF NOT EXISTS checksum VARCHAR(64)');
  const rows = (await client.query('SELECT version, checksum FROM public.schema_migrations')).rows;
  return new Map(rows.map((r) => [r.version, r.checksum]));
}

/**
 * Makes sure a usable ledger exists after a migration ran. The baseline dump's
 * ledger lacks the checksum column, so it is evolved in place.
 */
async function ensureLedger(client) {
  await client.query(`CREATE TABLE IF NOT EXISTS public.schema_migrations (
    version VARCHAR(100) PRIMARY KEY,
    description TEXT,
    checksum VARCHAR(64),
    applied_at TIMESTAMPTZ DEFAULT NOW()
  )`);
  await client.query('ALTER TABLE public.schema_migrations ADD COLUMN IF NOT EXISTS checksum VARCHAR(64)');
  await client.query('ALTER TABLE public.schema_migrations ADD COLUMN IF NOT EXISTS description TEXT');
}

async function main() {
  const statusOnly = process.argv.includes('--status');
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error('DATABASE_URL is not configured for the clean database.');
    process.exit(1);
  }
  const dbName = decodeURIComponent(new URL(url).pathname.replace(/^\//, ''));
  if (dbName !== (process.env.PERN_REQUIRED_DB_NAME || 'pern_clean_dev') && process.env.PERN_ALLOW_FOREIGN_DB !== '1') {
    console.error(`Refusing to migrate database "${dbName}": not the isolated clean database.`);
    process.exit(1);
  }

  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    const applied = (await readLedger(client)) || new Map();
    const files = fs.readdirSync(MIGRATIONS_DIR)
      .filter(f => /^\d+.*\.sql$/.test(f))
      .sort();
    let pending = 0;
    for (const file of files) {
      const version = file.replace(/\.sql$/, '');
      if (applied.has(version)) {
        const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8');
        const previous = applied.get(version);
        if (previous && previous !== sha256(sql)) {
          throw new Error(`Migration ${version} was modified after being applied (checksum mismatch).`);
        }
        if (statusOnly) console.log(`applied  ${version}`);
        continue;
      }
      pending++;
      if (statusOnly) { console.log(`pending  ${version}`); continue; }
      const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8');
      const checksum = sha256(sql);
      console.log(`applying ${version} ...`);
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await ensureLedger(client);
        await client.query(
          `INSERT INTO public.schema_migrations (version, description, checksum) VALUES ($1, $2, $3)
           ON CONFLICT (version) DO UPDATE SET checksum = EXCLUDED.checksum`,
          [version, file, checksum]
        );
        await client.query('COMMIT');
        applied.set(version, checksum);
      } catch (err) {
        await client.query('ROLLBACK');
        throw new Error(`Migration ${version} failed: ${err.message}`);
      }
    }
    console.log(statusOnly ? `${pending} pending migration(s).` : `Done. ${pending} migration(s) applied.`);
  } finally {
    await client.end();
  }
}

main().catch(err => { console.error(err.message); process.exit(1); });
