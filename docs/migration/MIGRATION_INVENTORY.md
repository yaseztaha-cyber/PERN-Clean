# Migration Inventory

Source: original PERN workspace (read-only reference).
Destination: `D:\YASEZ_HOME\projects\PERN-Clean`.

| Category | Current location | Purpose | Migration decision |
|---|---|---|---|
| Active backend source | `pern-backend/**` (237 JS files) | Express API product | **Migrate** (excluding caches, logs, `.env`) |
| Active frontend source | `pern-frontend/src/**` (122 TSX, 110 TS) | React app | **Migrate** (excluding `dist`, screenshots, `node_modules`) |
| Active AI source | `pern-ai/app/**`, `tests/**` (80 PY) | FastAPI science service | **Migrate** (excluding `.venv`, `__pycache__`, `.pytest_cache`, logs) |
| Tests | `pern-backend/__tests__`, `pern-ai/tests`, `pern-frontend/src/__tests__` | Verification | **Migrate**, run in clean project |
| Model experiments | `pern-ai/experiments/**` | Real benchmark records, CSVs, model card, audits | **Migrate** (small JSON/CSV/MD, hashes preserved) |
| Satellite rasters | `pern-backend/storage/satellite/*.tif` (13 files) | NDVI products | **Migrate to `storage/satellite/`** outside source, SHA-256 manifest |
| Frontend public assets | `pern-frontend/public/**` | Required images/SVG/landing | **Migrate** |
| Database schema | Original PostgreSQL DB | 67 public tables | **Migrate** as `database/migrations/0001_baseline.sql` (read-only pg_dump) |
| Database data | Original PostgreSQL DB | Domain + historical context | **Migrate** domain data to `pern_clean_dev`; exclude `sessions`, `device_api_keys`, `global_api_keys`, `schema_migrations` |
| Environment configuration | `.env` files | Provider credentials | **Not copied.** New `.env` created with authorized values, new DB/ports; originals untouched; Git-ignored |
| Generated dependencies | `node_modules`, `.venv` | Installed packages | **Exclude**; fresh install in clean project |
| Build output | `dist`, `build`, `.vite` | Generated bundles | **Exclude**; rebuild in clean project |
| Caches | `__pycache__`, `.pytest_cache`, coverage | Generated | **Exclude** |
| Logs | `*.log` | Runtime history | **Exclude** |
| Dev screenshots | `pern-frontend/*.png` | Visual history | **Exclude** (kept in original) |
| Root dev scripts | `fix-*.py`, `update-*.py`, `add-*.py` | One-off historical edits | **Exclude** (kept in original) |
| Archives | `*.zip` (redesign bundles) | Historical packages | **Exclude** (kept in original) |

## Database data migration

- Snapshot: `storage/data/original_data_snapshot.sql` (2.5 MB, Git-ignored), produced with
  `pg_dump --data-only` (read-only) and restored into `pern_clean_dev`.
- Verified row counts after restore: `external_readings` 1100, `device_readings` 1463,
  `agri_fields` 2, `users` 3, `organizations` 1, `sessions` 0 (excluded).
- Excluded credential/ephemeral tables: `sessions`, `device_api_keys`, `global_api_keys`.
- `schema_migrations` is managed by the migration runner (`pern-backend/scripts/migrate.js`),
  baseline recorded with a SHA-256 checksum.

## Notes

- The original application keeps running and ingesting (its `external_readings` count grew
  from 1094 to 1100 during this migration). No write was performed by the migration against
  the original database; only read-only queries and `pg_dump`.
- The clean backend has a database isolation guard that refuses to connect to the original
  database (fingerprint + required database name `pern_clean_dev`).
