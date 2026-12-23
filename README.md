# PERN-Clean

Clean, isolated successor of the PERN environmental intelligence platform.
The original workspace remains untouched beside this project and is the
recovery/reference copy.

## Layout

```
pern-frontend/     React 19 + TypeScript + Vite web app
pern-backend/      Node.js + Express API (PostgreSQL 16)
pern-ai/           Python FastAPI scientific/AI service
database/          Baseline schema, migrations, seeds
docs/              Architecture, migration and operations notes
storage/           Managed raster/model artifacts (not in source tree)
scripts/           Development helpers
```

## Isolation

| Concern | Original | PERN-Clean |
|---|---|---|
| Frontend | :5174 | :5175 |
| Backend | :3100 | :3101 |
| PERN AI | :8000 | :8013 |
| Database | original PERN DB (read-only) | `pern_clean_dev` |

The backend refuses to start if it is pointed at the original database
(see the guard in `pern-backend/models/connection.js`).

## Quick start

1. Copy `.env.example` files to `.env` and fill in provider credentials.
2. `cd pern-backend && npm install && npm start`
3. `cd pern-frontend && npm install && npm run dev`
4. `cd pern-ai && python -m venv .venv && .venv\Scripts\pip install -r requirements.txt`
   then `.venv\Scripts\python run_server.py --port 8013`

Backend tests: `cd pern-backend && npm test`
AI tests: `cd pern-ai && .venv\Scripts\python -m pytest tests -q`
Frontend checks: `cd pern-frontend && npx tsc --noEmit && npm run build`
