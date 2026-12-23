# Database

- `migrations/0001_baseline.sql` is the real baseline schema, captured read-only
  from the original PERN database with `pg_dump --schema-only --no-owner
  --no-privileges` (PostgreSQL 16.9) and restored into the isolated
  `pern_clean_dev` database. It is recorded in `schema_migrations` with a
  SHA-256 checksum.
- Future changes go in ordered SQL files (`0002_*.sql`, `0003_*.sql`, ...) and
  are applied by `pern-backend/scripts/migrate.js` (`npm run migrate` from
  `pern-backend`), which refuses to run against the original database.
- `seeds/` holds optional development seed data.
- A fresh database is initialized by creating an empty database and running
  all migrations in order.

The original database is read-only reference and must never be migrated.
