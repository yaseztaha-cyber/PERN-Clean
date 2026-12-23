# PERN-Clean Architecture

PERN-Clean keeps the three proven application roots of the original product
instead of inventing a new folder taxonomy that would force a risky rewrite:

```
pern-frontend/   React 19 + TypeScript + Vite (HashRouter, Leaflet, Recharts, i18n)
pern-backend/    Node.js + Express + PostgreSQL (routes, models, services, middleware, jobs)
pern-ai/         Python FastAPI scientific service (forecasting, raster, agriculture, ML lab)
database/        Baseline schema, ordered migrations, seeds
storage/         Managed data outside source: satellite rasters, model artifacts, DB snapshot
docs/            Architecture, migration inventory, operations
scripts/         Development helpers (migration runner lives with the backend)
infrastructure/  Development configuration
tests/           Cross-service integration and end-to-end fixtures (Python/Node service tests stay with their service)
packages/        Reserved for shared contracts; empty until a real cross-service contract is extracted
```

## Boundaries

- The frontend talks to the backend over `/api` (Vite proxy, default `:3101`).
- The backend talks to `pern-ai` over HTTP (`PERN_AI_URL`, default `:8013`).
- `pern-ai` performs scientific calculations; it does not own product state.
- PostgreSQL `pern_clean_dev` is the only database this project may write to.
  `pern-backend/models/connection.js` refuses to start against the original
  database (fingerprint) or any non-clean database unless explicitly overridden.

## Runtime ports

| Service | Port | Configurable via |
|---|---|---|
| Frontend | 5175 | `VITE_PORT` |
| Backend | 3101 | `PORT` |
| PERN AI | 8013 | `--port` / `PERN_AI_URL` |

## Deliberate decisions

- No wholesale directory rewrite: the original modules are proven and heavily
  tested; moving them would add risk without functional value.
- `packages/` is reserved, not populated with empty abstractions.
- Scientific processing stays in `pern-ai`, not in Express routes.
- Large assets live under `storage/` with SHA-256 manifests.
- Schema changes are ordered SQL migrations with a checksummed ledger.
