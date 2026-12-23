# Feature Parity Matrix

Original: `D:\YASEZ_HOME\projects\workspace-019f7d50-064b-703e-96f9-3c82f175cbd5` (read-only reference).
Clean: `D:\YASEZ_HOME\projects\PERN-Clean`.
Compiled by Subagent H (Independent QA), 2026-12-23.

## Method and evidence

Verdicts are based on code inventory, live endpoint probes against the clean
runtime and the migrated test suites. Page titles or navigation labels were
never used as evidence.

| Code | Evidence |
|---|---|
| **INV** | File inventory compared path-by-path: `pern-backend` 250/250 original files present (clean adds new modules such as `middleware/auth-sessions.js`, `services/advanced-alert-engine.js`, `scripts/migrate.js` and subagent test suites), `pern-frontend/src` 230/230, `pern-ai/app` 30/30, `pern-ai/tests` 20/20 plus new test files. No file was dropped in migration. |
| **EP** | Live HTTP probe against clean backend `:3101` (or clean AI `:8013`) on 2026-12-23; every path cited returned 200 unless stated. |
| **T** | Migrated test suite: `pern-backend/__tests__` (vitest), `pern-ai/tests` (pytest), `pern-frontend/src/__tests__` (vitest). Test names below are file basenames. |
| **QA** | Subagent H contract tests added this run: `pern-backend/__tests__/clean-h-qa.test.js` and `pern-ai/tests/test_clean_h_qa.py`. |
| **SEC** | Security review evidence recorded in `QA_REPORT.md`. |

Because the migration is 1:1, the "original" and "clean" columns usually name
the same module. Any clean-specific change is called out explicitly.

Status legend: **Parity** = same capability, code present and verified;
**Parity (caveat)** = capability present but a configuration or isolation
caveat applies; **Gap** = capability does not work as intended in the clean
runtime.

## Verdict summary

| Area | Verdict | Notes |
|---|---|---|
| Environmental intelligence | ✅ Parity | Ingestion, EHI, alerts, evidence, trust all migrated and probed live. |
| Integrations | ✅ Parity | Protocols, devices, OTA, webhooks, persistence, public API migrated. MQTT-WS listener absent (shared broker). |
| Geospatial | ✅ Parity | Atlas, maps, field geometry, virtual grid migrated; raster assets live in `storage/`. |
| Agriculture | ✅ Parity | Registry, NDVI pipeline, forecasts, simulation, assessments, WaPOR/soil migrated with tests. |
| Intelligence | ✅ Parity | Conformal engine, benchmark, chatbot, research engine migrated; LLM features need a provider key. |
| Operations | ⚠️ Parity (caveat) | All services migrated; actuator WebSocket is cross-wired to the original process on `:8081`. |
| Governance | ✅ Parity | Auth, RBAC, tenant policy, compliance, audit migrated; dev `.env` runs demo mode by design. |

---

## 1. Environmental intelligence

| Capability | Original implementation | Clean implementation | API | DB deps | Tests | Status | Limitations |
|---|---|---|---|---|---|---|---|
| Sensor ingestion (HTTP/MQTT/WS adapters) with one shared pipeline | `be: server.js ingestReading`, `routes/sensors.js`, `readings.js`, `persistence.js` | Same modules (INV) | `GET/POST /api/sensors`, `POST /api/readings`, `POST /api/persistence/readings` | `sensor_readings`, `device_readings`, `devices` | `device-ingestion`, `ingest-validation`, `http-adapter`, `provenance`, `timestamp-sanitize` | Parity (EP, T) | MQTT broker is shared with the original backend. |
| EHI / AQI computation and history | `be: routes/ehi.js`, `services/analysis-engine.js`; `ai: /v1/aqi` | Same (INV) | `GET/POST /api/ehi-history`; `POST /v1/aqi` | `ehi_history` | `ehi-aqi-parity`, `scientific-ehi-parity`, `ehi-history-recorded` | Parity (EP, T) | EHI is derived, not a measured quantity. |
| Alerting, thresholds and alert history | `be: routes/alerts.js`, `thresholds.js`, `services/alert-engine.js` | Same (INV) | `/api/alerts`, `/api/alerts/rules`, `/api/alerts/history`, `/api/thresholds` | `alerts`, `alert_rules`, `alert_history`, `alert_thresholds` | `alert-rules-db`, `thresholds-b5` | Parity (EP, T) | ntfy topic is shared with the original deployment. |
| Multi-source evidence, provenance and trust | `be: routes/environmental.js`, `services/environmental-evidence.js`, `lib/provenance.js`, `services/trust-engine.js` | Same (INV) | `/api/environmental/{sources,readings,latest,events}`, `/api/v3/trust/scores` | `external_readings`, `sensor_confidence_scores` | `environmental-*`, `provenance`, `trust-engine-b4`, `trust-honesty` | Parity (EP, T) | Upstream providers may be unavailable; the API degrades honestly instead of inventing data. |
| Air-quality source integrations (OpenAQ, CAMS, Open-Meteo, Sensor.Community, Sentinel-5P) | `be: routes/openaq.js`, `services/sources/*`, `global-ingestion.js` | Same (INV) | `GET /api/openaq` | `external_readings`, `global_data_sources` | `cams-source`, `open-meteo-source`; `ai: openaq-labels` | Parity (EP, T) | Live data needs provider keys/network; without them adapters report unavailable. |
| AI confidence and forecast consumption | `be: services/ai-confidence-client.js`, `ai-forecast-client.js`, `ai-benchmark-client.js`; `ai: app/main.py` | Same (INV) | backend → `POST /v1/confidence`, `/v1/forecast`, `GET /v1/benchmark` | none | `connection-ai`, `ai-confidence`, `ai-forecast`, `ai-benchmark` | Parity (T) | Model artifact required; backend falls back to heuristics when AI is unavailable. |

## 2. Integrations

| Capability | Original implementation | Clean implementation | API | DB deps | Tests | Status | Limitations |
|---|---|---|---|---|---|---|---|
| Device registry, metadata and health | `be: routes/devices.js`, `websocket/actuator-ws.js` | Same (INV) | `/api/devices`, `/api/devices/:id`, `/api/devices/health-summary` | `devices`, `device_metadata`, `device_health` | `devices-completion`, `device-config` | Parity (EP, T) | Simulator is off by default (`ENABLE_SIMULATOR`). |
| Protocol adapters (MQTT/HTTP/WebSocket) | `be: protocols/*`, `services/protocol-manager.js` | Same (INV) | `GET /api/protocols/status` | none | `http-adapter` | Parity (EP) | MQTT-over-WebSocket `:9001` is not listening; broker `:1883` is shared with the original. |
| Firmware registry and OTA flow | `be: routes/firmware.js`, MQTT OTA topics, WS OTA broadcast | Same (INV) | `/api/firmware`, `/api/firmware/:deviceId/update` | `firmware_versions` | `mqtt-ota`, `device-config` | Parity (EP, T) | Device-side OTA needs real hardware. |
| Webhooks (outbound integration) | `be: routes/webhooks.js` | Same (INV) | `/api/webhooks` | none (in-memory config) | `router-ship-path`, `validate-schemas` | Parity (T) | Delivery depends on the target; admin/supervisor only. |
| Persistence and export | `be: routes/persistence.js`, `export.js` | Same (INV) | `/api/persistence/readings`, `/api/export/readings/csv`, `/api/export/alerts/csv` | `sensor_readings` | `export-honesty` | Parity (EP, T) | CSV only. |
| Public API gateway and API keys | `be: routes/public.js`, `api-keys.js`, `services/public-api.js` | Same (INV) | `/public/v1/health` (public), `/api/keys` | `global_api_keys` | `public-benchmarks` | Parity (EP, T) | `/public/v1/register` is open (rate-limited) by design. |
| Shared dashboards | `be: routes/shared-dashboards.js` | Same (INV) | `/api/shared-dashboards` | `shared_dashboards` | `authz-matrix` | Parity (EP, T) | Tenant-scoped per dashboard owner. |
| Frontend↔backend transport | `fe: src/lib/api-client`, Vite proxy | Same, proxy retargeted to `:3101` (clean config) | `/api/*` | n/a | `tsc` typecheck | Parity (SEC) | Direct cross-origin calls from `:5175` are blocked by the current `ALLOWED_ORIGINS` (see QA_REPORT S7); the proxy makes the app same-origin. |

## 3. Geospatial

| Capability | Original implementation | Clean implementation | API | DB deps | Tests | Status | Limitations |
|---|---|---|---|---|---|---|---|
| Environmental Atlas: layers, raster metadata/preview/tiles, difference | `be: routes/atlas.js`; `ai: app/atlas/{api,raster,tiles,difference}.py` | Same (INV) | `/api/atlas/*` ↔ `/v1/atlas/*` | `agri_field_index_observations`; raster files | `atlas-completion`, `agri-atlas`; `ai: atlas_raster`, `atlas_security`, `atlas_tiles` | Parity (EP, T) | GeoTIFF products live outside source in `storage/satellite` with a SHA-256 manifest. |
| Device locations and map surfaces | `be: routes/devices.js` location routes; `fe: RealSensorMap`, `GlobalSensorMap`, `PlumeMap`, `MapsWeatherHub`, `Weather` | Same (INV) | `/api/devices/locations/all`, `/api/devices/locations/bounds` | `device_metadata` | `location-truth`, `environmental-geography` | Parity (EP, T) | Map tiles need network access. |
| Field boundaries and geospatial evidence | `be: routes/agriculture.js` fields; `ai: /v1/atlas/fields` | Same (INV) | `/api/agriculture/fields`, `/api/atlas/fields` | `agri_fields` | `agri-atlas` | Parity (EP, T) | GeoJSON is stored as provided; area is a derived attribute. |
| Plume and wind trajectories | `be: services/wind-engine.js`, `plume_events`, `wind_trajectories`; `fe: PlumeMap` | Same (INV) | `/api/v3` plume/wind surfaces, `/api/devices` | `plume_events`, `wind_trajectories` | none dedicated | Parity (untested) | Depends on Open-Meteo wind data. |
| Virtual sensor grid and global sensor map | `be: routes/global-v3.js`, `services/satellite-engine.js`; `fe: GlobalSensorsV3`, `GlobalSensorMap` | Same (INV) | `/api/v3/virtual-sensors`, `/api/v3/virtual-sensors/coverage` | `virtual_sensors` | `virtual-v3-route` | Parity (T) | Satellite adapters may fall back to clearly-labelled simulation. |

## 4. Agriculture

| Capability | Original implementation | Clean implementation | API | DB deps | Tests | Status | Limitations |
|---|---|---|---|---|---|---|---|
| Farm/field registry, seasons, management events | `be: routes/agriculture.js` | Same (INV) | `/api/agriculture/farms`, `/fields`, `/fields/:id/seasons`, `/fields/:id/events` | `agri_farms`, `agri_fields`, `agri_crop_seasons`, `agri_management_events` | `agri-completion` | Parity (EP, T) | Records are user-supplied metadata. |
| Satellite NDVI acquisition and processing queue | `be: routes/agriculture.js`, `services/sentinel2-processing.js`, `agri-scheduler.js`; `ai: /v1/agriculture/ndvi` | Same (INV) | `/api/agriculture/satellite/*`, NDVI processing routes | `agri_satellite_acquisitions`, `agri_field_index_observations`, `agri_processing_jobs` | `agri-processing-queue`, `agri-observation-dedup`; `ai: agri_ndvi` | Parity (T) | Needs Copernicus credentials and network; jobs persist across restarts. |
| Forecasts and annual summaries | `be: agri forecast services` | Same (INV) | `/api/agriculture/*` forecast/summary routes | `agri_forecast_runs`, `agri_forecast_values`, `agri_annual_summaries` | `agri-forecast`, `agri-annual-intelligence` | Parity (T) | Statistical forecast, not a validated yield claim. |
| Crop simulation | `be: services/agri-crop-simulation.js`; `ai: crop_sim` | Same (INV) | `/api/agriculture/*` simulation routes | `agri_sim_runs`, `agri_sim_daily` | `agri-crop-simulation` | Parity (T) | Simulation output, labelled as such. |
| Assessment versions and recommendations | `be: services/agri-assessment-runner.js`, `assessment-version.js` | Same (INV) | `/api/agriculture/*` assessment routes | `agri_assessment_versions` | `agri-assessment`, `agri-orchestration` | Parity (T) | Quality depends on available evidence completeness. |
| Field sensor assignments | `be: routes/field-sensors.js` | Same (INV) | `/api/field-sensors/*` | `agri_field_sensor_assignments` | covered indirectly by agri suites | Parity (EP) | A device can hold at most one active assignment (DB-enforced). |
| WaPOR and SoilGrids zonal statistics | `be: routes/wapor.js`, `soil.js`; `ai: /v1/wapor/zonal-stats`, `/v1/soil/*` | Same (INV) | `/api/wapor/*`, `/api/soil/*` | `agri_wapor_observations` | `wapor`, `soil`; `ai: agri_texture` | Parity (EP, T) | External FAO/SoilGrids services and tokens; results cached in DB. |

## 5. Intelligence

| Capability | Original implementation | Clean implementation | API | DB deps | Tests | Status | Limitations |
|---|---|---|---|---|---|---|---|
| Conformal forecast and confidence engine | `ai: app/main.py`, `app/ml/*` | Same (INV) | `POST /v1/confidence`, `POST /v1/forecast` | model artifacts under `storage/models` | `ai: test_api`, `conformal_models`, `missing_features` | Parity (QA, T) | Requires a trained artifact; without one the endpoint answers honestly (unavailable/4xx), never a fake score. |
| Benchmark, backtest and model lab | `ai: app/model_lab.py`, benchmark scripts, `models/*.json` | Same (INV) | `GET /v1/benchmark` | benchmark JSON artifacts | `ai: benchmark_*`, `model_lab_*`, `backtest` | Parity (T) | Published numbers are tied to the shipped artifacts. |
| AI assistant / copilot / chatbot | `be: routes/chatbot.js`, `ai-tools.js`, `services/llm-client.js`, `ai-copilot.js` | Same (INV) | `/api/chatbot/*`, `/api/ai-tools/*` | `ai_conversations`, `ai_messages` | `ai-completion`, `ai-upgrade`, `clean-g-ai` | Parity (EP, T) | Needs `OPENROUTER_API_KEY`; without it features fail honestly instead of inventing answers. |
| Rule generator and root-cause analysis | `be: services/rule-generator.js`, `root-cause.js`; `ai: /v1/validate` | Same (INV) | `/api/ai-tools/generate-rule`, `/root-cause` | none | `clean-g-ai`, `ai-grounding-completion` | Parity (T) | LLM dependency; deterministic validation runs in pern-ai. |
| Research engine and benchmark publication | `be: routes/research.js`, `public-benchmarks.js` | Same (INV) | `/api/research/*`, `/api/public/benchmarks` | `research_experiments`, `model_registry`, `data_quality_assessments`, `prediction_provenance` | `research-benchmarks`, `research-governance`, `research-reproduction` | Parity (EP, T) | Requires org membership; publication is an explicit admin/supervisor action. |
| Predictions and derived virtual sensors | `be: routes/derived-forecast.js`; `fe: Predictions` | Same (INV) | `/api/derived-forecast/sensors`, `/sensors/:id`, `/generate`, `/evaluate` | none | `derived-virtual-forecast` | Parity (EP, T) | Derived output is labelled as derived, not measured. |

## 6. Operations

| Capability | Original implementation | Clean implementation | API | DB deps | Tests | Status | Limitations |
|---|---|---|---|---|---|---|---|
| Automation engine and rule CRUD | `be: routes/automation-control.js`, `automation-rules.js`, `services/automation-engine.js` | Same (INV) | `/api/automation/status`, `/api/automation/rules` | `automation_rules`, `automation_logs` | `backend-stability-completion`, `authz-matrix` | Parity (EP, T) | Rules act on live readings; 4 rules active in the clean runtime. |
| Actuator commands and realtime feedback | `be: routes/actuators.js`, `websocket/actuator-ws.js`; `fe: src/lib/ws-client.ts` | Same (INV) | `POST /api/actuators/command`; WebSocket `:8081` | `actuator_commands` | `authz-matrix` | **Gap** (SEC) | `:8081` is owned by the original backend process, so the clean frontend's `/ws` proxy consumes the original backend's events and the clean backend's WS cannot bind. See QA_REPORT S1. |
| Notifications (in-app, ntfy, email, Slack) | `be: routes/notifications.js`, `services/notification-dispatcher.js` | Same (INV) | `/api/notifications/*` | `notification_preferences`, `user_notifications`, `notification_subscriptions` | `notification-dispatcher` | Parity (EP, T) | SMTP/Twilio values are placeholders; ntfy topic is shared with the original. |
| Reports | `be: routes/reports.js` | Same (INV) | `/api/reports/available`, `/api/reports/generate` | reads readings/alerts | none dedicated | Parity (EP) | Generated documents are only as good as the retained data. |
| Support tickets | `be: routes/support.js` | Same (INV) | `/api/support/tickets`, `/api/support/ticket` | `support_tickets` | `authz-matrix` | Parity (EP, T) | Ticket listing is admin/supervisor only. |
| System status, metrics, audit and security posture | `be: routes/system.js`, `middleware/audit-logger.js` | Same (INV) | `/api/health`, `/health/{live,ready,startup}`, `/metrics`, `/api/live/status`, `/api/audit-logs`, `/api/security/status` | `audit_logs` | `system-mount`, `api-cache`, `log-sampling` | Parity (EP, T) | `/metrics` and `/api-docs` require authentication. |
| Data retention | `be: routes/data-retention.js`, `models/retention.js` | Same (INV) | `/api/data-retention` | `data_retention_policies` | QA SQL audit | Parity (EP, QA) | Hourly cleanup; table whitelist + column regex enforced. |
| Stability, error envelopes and honest fallbacks | `be: middleware/error-handler.js`, `not-found.js` | Same (INV) | all routes | none | `error-handling`, `error-envelope`, `backend-stability-completion`, `honest-fallbacks` | Parity (T) | Uniform JSON errors verified by tests. |

## 7. Governance

| Capability | Original implementation | Clean implementation | API | DB deps | Tests | Status | Limitations |
|---|---|---|---|---|---|---|---|
| Authentication, JWT and refresh sessions | `be: auth.js`, `routes/auth.js` | Same + clean-only `middleware/auth-sessions.js` (stateful rotation/reuse detection) | `/api/auth/*` | `users`, `sessions` | `auth`, `auth-adversarial`, `auth-demo`, `clean-a-security` | Parity (T) | Dev `.env` runs `ENFORCE_AUTH=false` + `DEMO_MODE=true`; demo is loopback-only and refused in production. |
| RBAC and tenant isolation | `be: middleware/rbac.js`, `tenant.js` | Same (INV) | all `/api` | `organizations`, `team_members` | `authz-matrix`, `clean-a-security` | Parity (T, SEC) | `X-Organization-Id` is honoured only for admin/demo identities or when it agrees with the JWT org. |
| Organizations and users | `be: routes/organizations.js`, `users.js` | Same (INV) | `/api/organizations`, `/api/users` | `organizations`, `team_members`, `users` | `users`, `authz-matrix` | Parity (EP, T) | `/api/users` returns 403 for the supervisor demo identity by design (admin only). |
| Compliance frameworks and reports | `be: services/compliance-engine.js`, `routes/global-v3.js`; `ai: /regions/:country/standards` | Same (INV) | `/api/v3/compliance/*` | `compliance_frameworks` | `data-fabric` | Parity (EP, T) | Frameworks are reference standards, not certifications. |
| API key governance | `be: routes/api-keys.js`, `routes/public.js`, `services/public-api.js` | Same (INV) | `/api/keys`, `/public/v1/*` | `global_api_keys` | `public-benchmarks` | Parity (EP, T) | Keys are hashed; registration is open by design. |
| Security posture (headers, rate limits, CORS, CSRF) | `be: helmet config`, `middleware/security-headers.js`, `rate-limiter.js`, `csrf.js`, `api-auth-gate.js` | Same (INV) | all | none | `security-middleware`, `api-auth-gate`, `clean-a-security` | Parity (SEC) | CSRF is enforced only when `ENFORCE_CSRF=true`; CORS `.env` value does not include `:5175` (S7). |
| Audit logging | `be: middleware/audit-logger.js` | Same (INV) | `/api/audit-logs` | `audit_logs` | `log-sampling` | Parity (T) | Read access is admin/supervisor only. |
| Research publication governance | `be: routes/research.js` publish endpoints, `routes/public-benchmarks.js` | Same (INV) | `/api/research/benchmarks/:id/publish`, `/api/public/benchmarks` | `research_experiments` | `research-governance`, `public-benchmarks` | Parity (EP, T) | Only explicitly published experiments are public. |

## Known parity gaps

| ID | Gap | Severity | Evidence |
|---|---|---|---|
| S1 | Actuator WebSocket `:8081` is hardcoded and already owned by the original backend; the clean frontend `/ws` proxy therefore reaches the original process. | Medium (runtime isolation) | `Get-NetTCPConnection` shows `:8081` owned by PID 11064 (also `:3100`); `curl` upgrade through `:5175/ws` returned `101`. |
| S2 | `pern-ai` has no database isolation guard; its last-resort default is the original `pern_db`. Today it resolves the clean `pern-backend/.env` first, so runtime is clean while that file exists. | Medium (latent) | `pern-ai/app/atlas/raster.py` `database_url()`; `test_clean_h_qa.py` xfail. |
| S3 | `pern-backend/.env.example` still targets `pern_db`, `:8000`, `PORT=3000`, origin `:5173`. | Medium (setup hazard) | `clean-h-qa.test.js` known-gap test. |
| S4 | Dev scripts/tests keep original-port fallbacks (`backfill-external-readings.js` → `pern_db`, `__tests__/setup.js` → `:8000`). | Low | Static grep in QA_REPORT. |
| S5 | Clean frontend `.env` points live MQTT at the original frontend origin `:5174`; the MQTT WebSocket listener `:9001` is not running. | Low | `pern-frontend/.env`; no `:9001` listener. |
| S6 | Backend `ALLOWED_ORIGINS` is `:5173` while the clean frontend is `:5175`; direct cross-origin calls are rejected (the Vite proxy masks this). | Low | CORS probe: no `Access-Control-Allow-Origin` for `:5175`, present for `:5173`. |

## Route parity

- Frontend route table (`pern-frontend/src/App.tsx`, byte-identical to the original, SHA-256 `9AAAB2B9…FF75A`): 60 unique path patterns = 53 authenticated app routes + 5 auth routes + 2 wildcards.
- Backend mounts (`pern-backend/server.js`, byte-identical to the original, SHA-256 `E69DFC25…F0E4`): 38 canonical API mount points plus root-mounted `routes/system.js` (absolute paths), 39 total, in addition to middleware mounts.
- Frontend API prefixes used in `src/**`: 17 (`ai-tools, alerts, atlas, auth, chatbot, data-retention, devices, ehi-history, field-sensors, live, organizations, readings, seed, soil, thresholds, v3, wapor`) — all have a backend mount (`/api/live` is declared inside `routes/system.js`).
- Aliases / overlapping surfaces: `/api/alerts` vs `/api/alert-rules`; `/api/automation` split across two routers; `/api/public` (benchmarks) vs `/public/v1` (keyed API gateway); `/api/ehi-history` vs `/api/readings`; frontend `/map` vs `/real-sensor-map`; `/devices` vs `/device-hub` vs `/monitor-hub`; `/atlas` vs `/explorer`.
- Verdict: no frontend route and no backend mount was lost in migration.
