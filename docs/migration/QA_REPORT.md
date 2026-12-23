# QA Report — PERN-Clean

Subagent H (Independent QA) · 2026-12-23 · clean project `D:\YASEZ_HOME\projects\PERN-Clean`
Original workspace `D:\YASEZ_HOME\projects\workspace-019f7d50-064b-703e-96f9-3c82f175cbd5` was treated as read-only.

## 1. Scope and environment

| Service | Original | Clean | Evidence |
|---|---|---|---|
| Frontend | `:5174` (PID 21240) | `:5175` (PID 21476) | Both answer HTTP 200 |
| Backend | `:3100` (PID 11064) | `:3101` (PID 2388) | `/api/health` 200 on both |
| PERN AI | `:8000` (PID 21076) | `:8013` (PID 11816) | `/health` 200 on both |
| Database | original PERN DB (`pern_db`) | `pern_clean_dev` | Clean `.env` + isolation guard; `pern_clean_dev` queried directly (PostgreSQL 16.9, 67 public tables) |
| MQTT broker | `:1883` | `:1883` (same broker) | Shared infrastructure |
| Postgres instance | `:5432` | `:5432` (same instance, separate databases) | Shared infrastructure |

## 2. Runtime independence (side-by-side)

Read-only probes only; no service was started or stopped.

- **Ports are distinct.** The three original and three clean listeners are separate processes (PID table above), and both health probes answer independently.
- **Clean wiring is correct where configured.** Clean frontend Vite proxy → `http://localhost:3101` (verified: `:5175/api/health` reports the clean backend's uptime, while `:5174/api/health` reports the original's); clean backend `PERN_AI_URL=http://localhost:8013`; clean backend `DATABASE_URL` → `pern_clean_dev` (isolation guard enforced).
- **One realtime cross-wire.** The actuator WebSocket port `:8081` is hardcoded in `server.js`. It is owned by the original backend process (PID 11064, also `:3100`), so the clean backend's WebSocket server cannot bind. A WebSocket upgrade through the clean frontend (`http://localhost:5175/ws`) returned `HTTP/1.1 101 Switching Protocols`, i.e. the clean UI's realtime channel terminates in the *original* backend. Finding S1.
- **Shared infrastructure.** Both backends subscribe to the same MQTT broker `:1883`, so device messages are ingested by both systems into their respective databases; both also share the ntfy topic. Database isolation is at database-name level, not server level (same Postgres instance and same dev credentials).
- **Clean MQTT WebSocket is unavailable.** Nothing listens on `:9001`, and the clean frontend `.env` points `VITE_MQTT_BROKER_WS` at the *original* frontend origin `:5174/mqtt`. Live MQTT in the browser is therefore non-functional. Finding S5.

Verdict: processes and HTTP APIs are independent; the realtime WebSocket channel is not, and MQTT infrastructure is shared.

## 3. Security review

### 3.1 Verified good

| Check | Result | Evidence |
|---|---|---|
| Database isolation guard | **Pass** | `models/connection.js` refuses the original DB by SHA-256 fingerprint *and* requires `pern_clean_dev`. Runtime-tested: `pern_db` → exit 1, foreign DB → exit 1, `pern_clean_dev` → exit 0, explicit override → exit 0, fingerprint match → "ORIGINAL PERN database", unreachable host still refused before any network connect. Locked by `clean-h-qa.test.js`. |
| Secrets not committed | **Pass** | Repo has no commits yet, so `git grep --untracked` was used over the working tree: the only matches for key/private-key patterns are two deliberate `testfixture` keys in tests. `.env` is ignored by root and backend `.gitignore` (`git check-ignore` confirms). No private keys, cloud keys or real API tokens in tracked-would-be files. |
| SQL interpolation | **Pass** | All 25 interpolated query templates reviewed: static identifiers, whitelisted identifiers (`RETENTION_WHITELIST` + column regex), numeric coercions (`parseInt` + bounds), or `$n` placeholder indexes. No request value is interpolated. Locked by `clean-h-qa.test.js` (allowlist of reviewed expressions). |
| Auth coverage | **Pass** | Global `/api` gate with only `/api/health`, `/api/research/health`, `/api/public/*` public; `/metrics` and `/api-docs` require auth; `/public/v1` uses hashed API keys. Demo identity requires explicit `DEMO_MODE=true` + non-production + loopback socket. Refresh/2FA step tokens are rejected as API credentials. JWT pinned to HS256, Logto to RS256. |
| CORS | **Pass (restrictive)** | Explicit origin allowlist, never `*`; credentials with explicit headers/methods. Origin `:5173` echoed, `:5175` and `evil.example` get no `Access-Control-Allow-Origin`. Production refuses to start without `ALLOWED_ORIGINS`. |
| Tenant header policy | **Pass** | `X-Organization-Id` is trusted only for admin/demo identities or when it equals the JWT org; header-only requests are rejected (403) in enforcing mode. Covered by Subagent A's `clean-a-security.test.js` and by code review of `middleware/tenant.js`. |
| Security headers | **Pass** | CSP, HSTS (2 years, preload), `X-Frame-Options: DENY`, COOP/CORP, Permissions-Policy, `nosniff`, referrer policy; `X-Powered-By` disabled. |

### 3.2 Findings (bugs / hazards to fix)

| ID | Severity | Finding | Evidence | Suggested owner action |
|---|---|---|---|---|
| S1 | **Medium** | Actuator WS `:8081` is hardcoded and owned by the original backend; clean frontend `/ws` reaches the original process, and the clean backend's WS cannot bind. | `Get-NetTCPConnection`: `:8081` → PID 11064 (`:3100`); WS upgrade via `:5175/ws` → 101. | Make the WS port configurable (`WS_PORT`), give clean `:8082`, update Vite `/ws` proxy. |
| S2 | **Medium (latent)** | `pern-ai` has no DB isolation guard; atlas DB helper's last resort is the original `pern_db`. It currently resolves the clean `pern-backend/.env` first, so runtime is clean *only while that file exists*. | `pern-ai/app/atlas/raster.py` `database_url()` returns `postgresql://…/pern_db` when no env file is found. | Add the same fingerprint/name guard (or a clean-only default) to pern-ai. |
| S3 | **Medium (setup hazard)** | `pern-backend/.env.example` still targets the original environment: `pern_db`, `PERN_AI_URL=:8000`, `PORT=3000`, `ALLOWED_ORIGINS=:5173`. A fresh setup copied from it would point at the original DB (guard blocks) and the original AI service (no guard). The `k8s` manifests repeat the same `pern_db` default. | File contents; documented as expected-failure contract test. | Update the example to `pern_clean_dev`, `:8013`, `PORT=3101`, `:5175`. |
| S4 | Low | Original-port fallbacks remain in dev scripts/tests: `pern-backend/scripts/backfill-external-readings.js` defaults to `pern_db`; `pern-backend/__tests__/setup.js` sets `PERN_AI_URL=http://localhost:8000`; several services default to `:8000` when the env var is absent. | Static grep. Runtime `.env` overrides them, but a missing env silently reaches the original services. | Replace fallbacks with clean defaults or fail loudly. |
| S5 | Low | Live MQTT is unusable in the clean UI: `.env` points at `ws://localhost:5174/mqtt` (original frontend) and the MQTT WebSocket listener `:9001` is not running. | `pern-frontend/.env`; no `:9001` listener. | Point at `:5175`, start Mosquitto websockets, or disable live mode explicitly. |
| S6 | Low | Backend `ALLOWED_ORIGINS=http://localhost:5173` does not include the clean frontend origin `:5175`; direct cross-origin API calls from the clean app are rejected (the Vite proxy currently hides this). | CORS probe: no ACAO for `:5175`, ACAO `:5173` for the other origin. | Set `ALLOWED_ORIGINS=http://localhost:5175` for the clean instance. |
| S7 | Info | Dev `.env` runs `ENFORCE_AUTH=false`, `DEMO_MODE=true`, and CSRF is only active with `ENFORCE_CSRF=true`. Demo mode is loopback-only and refused in production, so this is a deliberate local posture, not a bypass. | `auth.js` demo gating; `.env`. | Ensure deployment sets `ENFORCE_AUTH=true`, `DEMO_MODE=false`, `ENFORCE_CSRF=true`. |
| S8 | Info | Postgres instance and dev credentials are shared between original and clean; the guard protects the clean backend process, not arbitrary scripts or other tools. | `.env` comparison (DB names differ, credentials equal). | Use a dedicated DB role for `pern_clean_dev`. |

No critical (remote-unauthenticated) vulnerability was found in the reviewed surface.

## 4. Feature parity

Full matrix: [`FEATURE_PARITY.md`](./FEATURE_PARITY.md). Summary: all seven mission
areas (environmental intelligence, integrations, geospatial, agriculture,
intelligence, operations, governance) are **parity** on code inventory and
tests; operations carries the S1 WebSocket caveat, and geospatial/agriculture
carry external-service limitations. No capability was dropped in migration
(`pern-backend` 250/250 files, `pern-frontend/src` 230/230, `pern-ai/app` 30/30).

Route parity: the frontend route table and backend mount table are byte-identical
to the original (`App.tsx` SHA-256 `9AAAB2B9…FF75A`, `server.js` SHA-256
`E69DFC25…F0E4`); all 17 frontend `/api` prefixes used in `src/**` have a backend
mount. No route or mount was lost.

## 5. Contract tests added

| File | Content | Result |
|---|---|---|
| `pern-backend/__tests__/clean-h-qa.test.js` | 60 tests: 6 DB isolation-guard behaviour tests, 38 mount-inventory checks + 3 assembly checks, 4 CORS checks, 3 SQL interpolation audits, 3 secret-hygiene checks, 1 runtime-wiring check, 2 documented known gaps (`it.fails`). | 58 passed, 2 expected fail |
| `pern-ai/tests/test_clean_h_qa.py` | 9 tests: health contract, OpenAPI scientific surface (20 paths), coordinate/horizon validation, secret and original-path scans, project-local env resolution, 2 documented known gaps (`xfail`). | 7 passed, 2 xfailed |

The expected-failure tests encode S1/S3 (backend) and S2/launcher port (AI) so they turn red as soon as the gaps are fixed.

## 6. Final full-suite results

Run started 2026-12-23 18:41:16 +02:00 (recorded in
`C:\Users\DELL\AppData\Local\Temp\opencode\subagent-h-final-suites.txt`).

| Suite | Command | Result | Exit |
|---|---|---|---|
| Backend | `npm test` (vitest) in `pern-backend` | **1219 passed, 1 failed, 2 expected fail** (1222 tests / 82 files) | 1 |
| PERN AI | `.venv\Scripts\python -m pytest tests -q` in `pern-ai` | **189 passed, 2 xfailed** | 0 |
| Frontend types | `npx tsc --noEmit` in `pern-frontend` | clean | 0 |

The single backend failure was `data-fabric.test.js > should seed frameworks
without DB (no-op)`: it exceeded its own 20 s timeout while the whole suite ran
in parallel against the live dev database (the test comment already documents
this as pool-saturation sensitive). Re-run of that file alone at 18:51:
**49/49 passed in 4.61 s**. Classified as a load-related flake, not a
regression.

Timing honesty: other subagents were still editing during this run
(`pern-backend/models/device.js` was modified at ~18:27, four minutes before the
suite started), so the totals include their concurrent additions. Baseline
counts measured earlier were backend 1016/1016, pern-ai 158 passed, tsc exit 0;
this run sees backend 1222 tests and pern-ai 191 tests because the new subagent
suites are included.

## 7. Blockers

- **S1** blocks a claim of full runtime isolation: the clean UI's realtime WebSocket is served by the original backend. Everything else is independently wired.
- **S2/S3/S4** are latent isolation hazards, not active contamination: the running clean services use the clean `.env` values.

