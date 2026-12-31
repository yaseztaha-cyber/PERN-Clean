# PERN-Clean Security, Reliability & Independent QA Report

- **Agent:** Subagent 8 (Security, Reliability & Independent QA)
- **Date:** 2026-12-23 (all times local, UTC+2; Z timestamps in evidence)
- **Workspace:** `D:\YASEZ_HOME\projects\PERN-Clean` (original workspace untouched, read-only)
- **Method:** every claim below was re-derived from source, a fresh test run, or a live probe.
  Other agents' reports were **not** accepted as evidence.
- **No commit was made. No shared server was restarted.** All servers used for verification
  were started on ephemeral ports and stopped afterwards.

## Environment at verification time

| Component | State |
|---|---|
| Backend (clean) | :3101 (present at start; stopped by the environment restart mid-run) |
| Frontend (clean) | :5175 (present at start; died mid-run) |
| pern-ai | :8013 (present at start; stopped mid-run) |
| Actuator WS | :8082 (present at start; stopped mid-run) |
| PostgreSQL | :5432, databases `pern_clean_dev` (clean) and `pern_db` (original) |
| MQTT broker | :1883, shared by both deployments, `allow_anonymous true` |

The environment restarted while this agent was working, which stopped the shared dev
servers. Later verification (browser pass) therefore used **my own** backend on :3199 and
Vite on :5181, both stopped afterwards. The final code checks were re-run after that.

---

## Summary

| Task | Result |
|---|---|
| A. pern-ai DB isolation (fail-closed) | **Done** - guard implemented + 16 new tests |
| B. MQTT separation verification | **Partial** - namespace/ownership work verified; broker credentials, shared default namespace and frontend paths still open |
| C. Token lifecycle / access-token revocation | **Done** - rotation/reuse verified; short-lived denylist added + tests |
| D. Tenant isolation verification | **Verified; reported gaps remediated** - cross-tenant denial tests for enforced paths; agriculture/field-sensors/export/satellite queue closed in the follow-up; residual sub-resource gaps listed |
| E. Deployment manifests | **Done** - k8s defaults moved to clean DB/AI/backend ports |
| F. Playwright browser pass | **Done** - 10/10 major workflows render real content after demo login (on :5181; :5175 was down) |
| G. Regression + DB write check | **Backend 1353/1370 passed** (17 failures = live suites pinned to the original :3100); pern-ai 216 passed / 1 xfailed / 1 xpassed; frontend tsc 0, build OK; zero writes to the original DB |

---

## A. pern-ai database isolation (fail-closed)

### Changes

- `pern-ai/app/atlas/raster.py`
  - new `assert_isolated_database_url(url)`:
    - empty/missing URL → `RuntimeError` (never the historical `pern_db` default),
    - only `postgres://` / `postgresql://` accepted (a DSN or other scheme cannot be vetted),
    - refuses the original DB by SHA-256 fingerprint of `host|port|dbname`
      (`PERN_ORIGINAL_DB_FINGERPRINT`, same formula as `pern-backend/models/connection.js`),
    - refuses the historical name `pern_db`,
    - enforces `PERN_REQUIRED_DB_NAME` when set,
    - `PERN_ALLOW_FOREIGN_DB=1` is the only explicit override (never bypasses missing config).
  - `database_url()` now resolves env → `pern-backend/.env` → **fail closed** and validates.
- `pern-ai/app/ml/external_readings.py` (`fetch_external_rows`, the second implicit DB access
  point): applies the same guard to the resolved URL before `psycopg.connect`.
- `pern-ai/tests/test_atlas_security.py`: the one obsolete test that asserted the old
  `…/pern_db` fallback was updated to the new fail-closed contract (contract change, reported).
- `pern-ai/tests/test_sec_8_qa.py`: **new**, 16 tests (no DB connection opened).

### Evidence

- `pern-ai/tests/test_sec_8_qa.py` + `test_atlas_security.py` + `test_model_lab_loader.py`:
  **38 passed**.
- Full pern-ai suite: **216 passed, 1 xfailed, 1 xpassed** in 248.73 s
  (baseline was 189 passed / 2 xfailed; the delta is my 16 tests plus other agents' new
  tests; the xpass comes from concurrent work outside this file, not from this change).

### Remaining

- `pern-ai/app/model_lab.py::audit_db(url)` still accepts an explicit URL from the CLI. It is
  an operator-invoked, read-only audit path (deliberate argument, not an implicit fallback),
  and the file was being edited by another agent, so it was left alone. It can adopt the same
  guard if the policy requires zero exceptions.

---

## B. MQTT separation verification (Subagent 7 implements, this agent verifies)

### Verified as implemented

| Control | Evidence |
|---|---|
| Single topic builder | `pern-backend/protocols/mqtt-topics.js`; used by `server.js:216-222,363,416`, `mqtt-adapter.js:55,108`, `global-ingestion.js:259`, `automation-engine.js:258`, `devices.js:541,586`, `protocols.js:37-38` |
| Foreign-namespace messages ignored | `server.js:416` `relativeParts(topic)` → `null` for another root |
| Device-ownership gate on actuator/config/OTA | `devices.js:531-536,581-583,611-613` (foreign/unknown device → 404) |
| Automation engine ownership gate | `automation-engine.js:244-257` (target device must exist and belong to rule org) |
| Isolation status is observable | `GET /api/protocols/status` → `{ topic_root, isolated }` |

### Open violations (verified in the current tree)

| # | Finding | Evidence |
|---|---|---|
| B1 | Broker allows **anonymous** clients: anyone who can reach :1883 can subscribe to every device topic and publish commands. Live probe: anonymous CONNECT + pub/sub on a unique topic succeeded. | `mosquitto.conf:6`; probe `{"connected":true,"anonymous":true,...}` |
| B2 | Topic root **defaults to the shared** `pern`; `PERN_MQTT_TOPIC_ROOT` is not set in any `.env.example`, so a default deployment is not isolated (`isIsolated()` false). | `mqtt-topics.js:17,31-33`; `.env.example:28-30`, `pern-backend/.env.example:27-28` |
| B3 | Frontend MQTT client hardcodes the shared topics and defaults to a **public internet broker** (`wss://broker.emqx.io:8084/mqtt`) when `VITE_MQTT_BROKER_WS` is empty; the local `.env` points it at the **original** frontend port `ws://localhost:5174/mqtt`. | `pern-frontend/src/lib/constants.ts:41`, `pern-frontend/.env`, `mqtt-client.ts:140-142` |
| B4 | Browser can publish arbitrary MQTT topics (generic `publish()`), and `automation-control.ts` sends actuator commands directly, bypassing backend authz. | `mqtt-client.ts:284-288`; `automation-control.ts:62,71` |
| B5 | `/api/actuators/command` has no device-ownership check and still builds a hardcoded topic. A user of one org can command another org's device id. | `routes/actuators.js:18-65` (esp. :50); contradicts `MQTT_ISOLATION.md` §25-29 |
| B6 | Non-sensor MQTT channels (status, heartbeat, actuator-status, OTA status, config-ack) are **unauthenticated**; only sensor data checks a device key, and only when `ENFORCE_DEVICE_AUTH=true`. | `server.js:419-430` vs `:456-520`; `device-auth.js:49-51` |
| B7 | `ENFORCE_DEVICE_AUTH` is not set in k8s; no MQTT credentials exist in the Secret. | `k8s/configmap.yaml`, `k8s/secret.yaml` |

Subagent 7's `MQTT_ISOLATION.md` is accurate about B1-B3/B5-class gaps and documents them
honestly; B5 is the one place where its "What this backend does" claim is not true for
`routes/actuators.js`.

---

## C. Token lifecycle

### Verified (independent tests in `pern-backend/__tests__/sec-8-qa.test.js`)

- Rotation: a stateful refresh token claims its row, creates generation + 1, prunes the old
  revoked row, and returns a refresh token bound to the new sid.
- Reuse detection: replay after the grace window revokes the whole family; replay inside the
  grace window returns `reuse-recent` (409) without destroying the family; unknown session
  returns `unknown-session` without revoking; a token naming another user's session revokes
  the family; a store failure un-revokes the claimed row and returns `unavailable`.
- An access token is never consumed as a refresh token (`invalid-type`); an expired refresh
  token never touches the store.
- Refresh cookie: `httpOnly`, `secure` in production, `sameSite=strict` in production,
  `path=/` (`routes/auth.js:95-107`); access tokens default to 15 min (`routes/auth.js:34`).

### Improvement: short-lived access-token denylist

`auth.js` now keeps a bounded, process-local denylist (TTL `ACCESS_DENYLIST_TTL_MS`,
default 16 min; max 10 000 entries) keyed by session id, session family and user id.
`authenticateToken` rejects a cryptographically valid token that was explicitly revoked.
`middleware/auth-sessions.js` feeds it on logout (session), logout-all (user) and
refresh-token reuse (family). This closes the gap between a revocation event and the access
token's natural expiry **on the instance that handled the event**.

Limitation (documented in code): the denylist is per-process, not shared across replicas.
Other replicas still rely on the 15-minute access-token lifetime; a DB-backed session check
is the next step if cross-replica immediacy is required. A naive per-request session check
was deliberately not added because rotated refresh generations are themselves revoked rows,
so it would wrongly invalidate still-valid access tokens after a normal rotation.

Evidence: `__tests__/sec-8-qa.test.js` 24 passed (includes 9 denylist tests);
existing auth suites `auth.test.js`, `auth-adversarial.test.js`, `auth-demo.test.js`,
`clean-a-security.test.js`, `backend-stability-completion.test.js`, `authz-matrix.test.js`:
**173 passed**.

---

## D. Tenant isolation verification

Tenant context is resolved server-side by `middleware/tenant.js`; `X-Organization-Id` is
only honored for admins, the loopback demo identity, or when it agrees with the JWT.
Independently tested: a viewer with a spoofed header keeps the JWT org; a header alone
resolves to no tenant in enforcing mode.

### Matrix (current tree)

| Surface | Scope enforced? | Evidence |
|---|---|---|
| Devices (list/detail/mutations) | **Yes** | `devices.js:32-53,269-301,363-398`; tests: foreign PUT → 404, no upsert |
| Alerts / alert rules | **Yes** | `alerts.js:19-27,139,253-256`; `alert-rules.js:156,200,233,268` |
| Automation rules | **Yes** | `automation-rules.js:21-27,88-94,109-113`; tests: foreign upsert/delete denied |
| Virtual sensors (/api/v3) | **Yes** | `global-v3.js:87-160`; `virtual-v3-route.test.js` |
| Shared dashboards | **Yes** | `shared-dashboards.js:27,45-52` |
| Research experiments/models | **Yes** | `research.js` org-scoped throughout |
| Users, data retention | **Yes** | `users.js:32`; `data-retention.js:24,37` |
| Reports | In progress by another agent | `reports.js` was rewritten during this run with tenant scoping |
| Agriculture farms/fields | **Yes (follow-up)** for list/detail reads and creates | `agriculture.js` - scoped list/detail, server-stamped `owner_org`, foreign-id takeover denied (see follow-up below). Field sub-resource routes (seasons, events, indices, crop-health, forecast, …) still lack per-field access checks |
| Field sensors | **Yes (follow-up)** | `field-sensors.js` - inventory scoped, field/device ownership on assignments, reads and assign/unassign |
| Export CSV | **Yes (follow-up)** | `export.js:28,65` passes the resolved org to the already org-aware model queries |
| Sensors / readings reads | **No** | `sensors.js:36-38` returns global recent readings |
| Audit logs (/api/audit-logs) | Role-gated, **not org-scoped** | `system.js:161-174`; `models/data.js:28-45` has no organization filter |
| Background tasks (satellite queue) | **Yes (follow-up)** | `agriculture.js` queue routes + `agri-processing-queue.js` org filter on claim/list/stats; jobs carry `payload.organizationId` |
| Actuator command | Org context required but **no device ownership** | `actuators.js:18-65` |

Cross-tenant denial tests: `__tests__/sec-8-qa.test.js` (devices list scope, foreign device
update, same-org owner preservation, foreign automation rule upsert, header spoofing,
header-only request). The unscoped rows above are reported as blockers; they were not turned
into failing tests because the files are owned by other agents and several are being edited
concurrently.

### Follow-up remediation (tenant gaps closed)

The main agent extended this agent's ownership to the previously unscoped backend files.
All changes are locked by `__tests__/sec-8-qa.test.js` (**45 tests**, section 4-7 added):

- `routes/agriculture.js`
  - `GET /farms` and `GET /fields` filter by `req.orgId` unless the caller is a global
    tenant (admin/demo via `resolveOrgScope`); `GET /fields/:id` applies the same
    `checkOrgAccess` policy as mutations.
  - `POST /farms` / `POST /fields` ignore a body-supplied `owner_org` and stamp the verified
    org (`req.orgId`). An existing id owned by another org is refused (404) and the upsert
    never rewrites `owner_org`, so a client cannot take over another tenant's row.
  - `GET/POST /satellite/processing-jobs` verify field ownership; enqueued jobs carry
    `payload.organizationId`; a tenant-triggered `.../run` only drains its own jobs.
- `routes/field-sensors.js`: device inventory is org-filtered; field/device ownership is
  enforced on assignment lists, readings, assign and unassign (foreign rows are 404).
- `services/agri-processing-queue.js`: optional org filter on `claimNextJob`, `listJobs`
  and `getQueueStats` (joined through `agri_fields.owner_org`); the scheduler keeps its
  global drain.
- `routes/export.js`: readings and alert CSVs pass the resolved org to
  `getReadingsByDateRange` / `getAlertHistory` (both already org-aware); admins/demo keep
  the global export.

Residual: agriculture field sub-resource routes (seasons, events, indices, crop-health,
forecast, annual, crop-sim, …) still operate on a field id without a per-field access check;
the same is true for `sensors.js` reads and `/api/audit-logs`.

---

## E. Deployment manifests

All k8s defaults were moved from the original instance to the clean one and checked against
`.env.example`:

| Manifest | Change |
|---|---|
| `k8s/configmap.yaml` | `PORT 3000→3101`, `PERN_AI_URL :8000→:8013`, added `PERN_REQUIRED_DB_NAME=pern_clean_dev`, `PERN_ALLOW_FOREIGN_DB=0`, `ACTUATOR_WS_PORT=8082` |
| `k8s/deployment.yaml` | backend container/service port `3000→3101` |
| `k8s/ai-deployment.yaml` | AI container/service port `8000→8013` |
| `k8s/ingress.yaml` | backend service port `3000→3101` |
| `k8s/networkpolicy.yaml` | backend ingress `3000→3101`, AI ingress/egress `8000→8013` |
| `k8s/secret.yaml` | `POSTGRES_DB` and `DATABASE_URL` → `pern_clean_dev`; added empty `PERN_ORIGINAL_DB_FINGERPRINT` with guidance |
| `k8s/README.md` | ports, DB URL and secret instructions updated |

No `pern_db`, `:8000` or `:3000` references remain under `k8s/` (grep: no matches).
`k8s-manifests.test.js`: 9 passed.

---

## F. Independent browser testing (Playwright)

- The shared frontend on :5175 died with the environment restart, so I ran the same app on
  **my own** Vite instance (:5181) against **my own** backend (:3199, clean DB) and stopped
  both afterwards. Chromium via `@playwright/test` 1.62.1, headless, 1440×900.
- Demo login ("Continue with Demo Account", server-verified `DEMO_MODE=true`): **ok**.

| Workflow | Route | Status | Heading rendered | Main text |
|---|---|---|---|---|
| Dashboard | `/` | ok | Environmental Dashboard | 887 chars |
| Environmental Atlas | `/atlas` | ok | Environmental Atlas | 584 |
| Agriculture | `/agriculture` | ok | Agriculture Intelligence | 513 |
| Predictions | `/predictions` | ok | AI Predictions | 2835 |
| Devices | `/devices` | ok | Devices | 1049 |
| Alerts | `/alerts` | ok | Alerts | 427 |
| Automation | `/automation` | ok | Automation Engine | 987 |
| AI / Model Lab | `/ai` | ok | AI Intelligence Center | 2611 |
| Research | `/research` | ok | Sensor Correlation Analysis | 1728 |
| Settings | `/settings` | ok | Settings | 1007 |

10/10 routes rendered real page content, no error boundary, no login bounce. Only console
errors were the actuator WebSocket (`ws://localhost:8082/ws`, connection refused) because my
ephemeral backend ran its WS on :8099 - an environment artifact, not a product failure.
Screenshots were saved under the OpenCode temp directory (`sec8-*.png`). This was a read-only
smoke: no forms were submitted and no data was mutated through the UI.

---

## G. Regression and isolation evidence

### Test suites

| Suite | Result |
|---|---|
| pern-ai (full) | **216 passed, 1 xfailed, 1 xpassed** (248.73 s). The xpass is the previously-known gap "atlas DB helper falls back to pern_db", now fixed by Task A; the remaining xfail is `run_server.py` defaulting to the original AI port 8000. |
| Backend (full, final) | **1370 tests: 1353 passed, 17 failed** (88 files: 85 passed, 3 failed; 62.6 s). All 17 failures are the live suites hardcoded to `http://localhost:3100` (`agri-atlas` 6, `agri-orchestration` 8, `environmental-observatory` 3) - environment-blocked, not product regressions. Test count grew from the 1224 baseline because concurrent agents added suites. |
| My backend suite | `__tests__/sec-8-qa.test.js` 24 passed |
| Frontend `tsc --noEmit` | **0 errors** |
| Frontend `vite build` | **built successfully** (final run 49.5 s; earlier snapshot 1 m 33 s) |

Backend failures in the first full run were all attributed:
`agri-atlas` 6, `agri-orchestration` 8, `environmental-observatory` 3 = **17 live tests
hardcoded to the original backend port :3100** (environment-blocked, not product
regressions; the clean backend runs on :3101), and 1 SQL-interpolation audit in
`clean-h-qa.test.js` flagging `services/environmental-analytics.js`. I inspected those four
templates: `TS_EXPR` is a constant SQL fragment, `where` contains only static clauses and
numeric `$n` placeholders, `MAX_SERIES_ROWS` is a numeric constant - no request data. The
REVIEWED whitelist was extended narrowly with those exact expressions and a documented
comment; `clean-h-qa.test.js` now passes 60/60. (That file belongs to Subagent H; the change
was made on the main agent's explicit instruction.)

### No writes reached the original database

Read-only sampling of `pg_stat_database` (row-change counters) and per-table max timestamps:

| DB | tup_inserted | tup_updated | tup_deleted | Newest device_readings |
|---|---|---|---|---|
| `pern_db` (original) at 18:18Z | 1669 | 4878 | 64 | 14:54Z |
| `pern_db` (original) at 18:40Z | **1669** | **4878** | **64** | unchanged |
| `pern_db` (original) final 18:42Z | **1669** | **4878** | **64** | unchanged |
| `pern_clean_dev` at 18:18Z | 12446 | 4062 | 84 | 18:14Z |
| `pern_clean_dev` final 18:42Z | 12575 | 4581 | 87 | active |

The original DB's row counters are identical across the session while the clean DB moved:
all application writes went to `pern_clean_dev`. No original services were running or
restarted (no listeners on the original ports during the session).

---

## Remaining blockers / recommendations

1. **MQTT is not isolated** (highest risk): shared anonymous broker, shared default topic
   root, frontend defaulting to a public broker and to the original frontend's WS port,
   browser-side actuator publishing, and unauth non-sensor channels. Fix the broker
   (credentials + ACL per namespace) and set `PERN_MQTT_TOPIC_ROOT` everywhere, or give the
   clean deployment its own broker port.
2. **`routes/actuators.js`** needs the same device-ownership gate as `devices.js` before
   publishing.
3. **Tenant scoping residual gaps**: agriculture field sub-resource routes, `sensors.js`
   reads and `/api/audit-logs`. Agriculture creates/farms/fields, field-sensors, export CSV
   and the satellite queue are now scoped (follow-up above).
4. **Access-token denylist is per-process**; use a shared store or session check if
   immediate cross-replica revocation is required.
5. `pern-frontend/.env` points MQTT at `ws://localhost:5174/mqtt` (original instance) -
   should be the clean broker (or empty with the public-broker default removed).
6. Live integration tests still target the original ports (:3100/:8000); point them at
   :3101/:8013 or skip them explicitly when the original instance is not part of the clean
   environment.
7. `pern-ai/run_server.py` still defaults to port 8000 (`PERN_AI_PORT`); the clean service
   runs on :8013 only when the environment sets it. Align the launcher default.
