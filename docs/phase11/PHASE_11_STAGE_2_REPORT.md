# Phase 11 — Stage 2 Report: Reference Data Acquisition & Station Coverage

Date: 2026-12-30. Workspace: `D:\YASEZ_HOME\projects\PERN-Clean` only.
No model training performed (per scope). No commits/pushes/resets/DB drops.

## 1. Baselines (re-verified this stage)

- Repo: `main` @ `4757804`; 0 staged throughout; uncommitted entries grew
  with Stage 1+2 work (197 at Stage-2 start → ~215 at finish).
- Original protected workspace: HEAD still `4635819`; porcelain count read
  **135** at Stage-2 start vs **132** recorded in earlier phases. The
  orchestrator never writes there; the 3-entry difference is reported, not
  explained by any Phase 11 action (likely external/user activity).
- Stage-1 artifacts harvested and verified: Tier-1 parity (8 backend ids,
  10 tests), `station-alignment.js`, `build-pm25-dataset.js` + immutable
  2-pair manifest, `estimate-result.js`, `model-registry-service.js`,
  `app/virtual_sensors/*` (W5/W6), frontend W8 edits.
- Defect repaired by orchestrator: truncated `except` in
  `pern-ai/app/virtual_sensors/uncertainty.py` (IndentationError) — fixed;
  package imports clean; 9 new W5/W6 tests added.

## 2. Provider availability (verified)

| Provider | Status | Evidence |
|---|---|---|
| OpenAQ v3 | **Operational** (`OPENAQ_API_KEY` present, len 64) | Live location + historical measurements probes; 717 rows backfilled |
| WAQI | **Credential-blocked** (`WAQI_API_KEY` absent) | Adapter configStatus honest-unavailable; IAQI ≠ concentration |
| Sensor.Community | Keyless; **0 stations in live Cairo bbox** | data.sensor.community box probe HTTP 200, 2 bytes; 296 historical DB rows |
| CAMS via Open-Meteo AQ | Operational as **model product** | `sentinel_5p` misnomer corrected to `regional_model` (id preserved) |
| EEAA / AirNow direct | No verified open API / duplicated by OpenAQ | `PROVIDER_RESEARCH.md` |

Full matrix: `data/acquisition/PROVIDER_COVERAGE_MATRIX.md`.

## 3. New sources / acquisition

- No new provider integrated: OpenAQ was already coded; the W2 worker
  added `scripts/backfill-openaq-stations.js` (dry-run default,
  query-before-insert dedupe, 92-day cap, `--write` required) and
  `discoverLocations` support. Orchestrator verified the resulting data.
- **717 genuine hourly PM2.5 observations** from AirNow government monitor
  **Cairo #1621200** (provider coords 30.04147/31.23289, instrument
  "Government Monitor", US Public Domain), observed **2025-02-02 →
  2025-03-04**, `provenance=external_observation`, `time_precision=hour`,
  unit µg/m³. Zero duplicate groups on re-check.
- Egypt-wide OpenAQ inventory = **4 PM2.5 stations total** (2 AirNow A,
  2 AirGradient C). This is the hard coverage ceiling under current keys.

## 4. Station / observation counts (final DB probe)

`external_readings` total **1,917**:

| Source | Rows | With station_id | With observed_at | Window |
|---|---:|---:|---:|---|
| openaq | 823 | 717 | 717 | labels 2025-02→03; 106 legacy rows undated |
| sensor_community | 296 | 56 | 26 | 2026-11→12 |
| power | 258 | 0 | 220 | 2026-11-13→12-19 |
| sentinel_5p (CAMS/OM) | 228 | 0 | 220 | 2026-11-13→12-29 |
| waqi | 114 | 0 | 0 | 2026-11→12 |
| nasa_firms | 100 | 0 | 0 | quarantined events |
| cams | 96 | 0 | 0 | 2026-11→12 |
| open_meteo | 2 | 0 | 2 | 2026-12 |

`environmental_stations` = 0 rows (registry table created; ingestion
rewiring/backfill into it deliberately deferred — see §10).
`station_variable_mappings` = 19 seeded. `model_registry` = 0.

## 5. Quality classification

- W4: `classifyCommunityStation` — **C default** for identified community
  devices (never gate-eligible), B only with documented co-location/
  calibration (none exists), D for unidentified/simulated; implausible
  PM values nulled; batch dedupe; simulated fallback labelled D.
- W3: WAQI IAQI sub-indices preserved as index units and rejected by the
  alignment unit gate (no AQI→concentration conversion).
- Seeded `copilot-seeded` device rows and simulated/demo rows remain
  excluded from ground truth.

## 6. Alignment results — the readiness table

Gate (unchanged): **≥500 eligible A/B pairs AND ≥20 distinct qualifying
stations**, plus quality/coverage/leakage requirements.

| Target | Raw aligned pairs | Eligible A/B pairs | Eligible stations | Distinct raw stations | Readiness |
|---|---:|---:|---:|---:|---|
| PM2.5 | 2 (SC #92531, Class C) | **0** | **0** | 1 | **DATA_INSUFFICIENT / BLOCKED** |
| NO2 | 0 | 0 | 0 | 0 | **DATA_INSUFFICIENT** |
| O3 | 0 | 0 | 0 | 0 | **DATA_INSUFFICIENT** |

Post-backfill nuance (orchestrator-verified after W7's v2 manifest): the
717 new Class-A PM2.5 labels cannot align to grid predictors because
their observation window is **Feb–Mar 2025**, while every stored grid
product covers **Nov–Dec 2026** — direct time-overlap join = **0** for
both `sentinel_5p` and `cams`. The 2 raw pairs in the immutable Stage-1
snapshot and the v2 manifest are unchanged; Stage-1 files were not
overwritten (checksums recorded by W7).

Spatial sensitivity (W7): PM2.5 raw pairs at 10/25/50 km = 0/2/2.

## 7. Dataset snapshots

- Stage 1 immutable: `data/pm25-manifest.json` + `pm25-pairs.jsonl` (2 pairs).
- Stage 2 v2: `data/manifests/{pm25,no2,o3}-manifest-v2.json` +
  `*-pairs-v2.jsonl` (PM2.5 2 raw/0 eligible; NO2/O3 empty), each with
  sha256 of pairs, exclusion accounting, quality/averaging/leakage blocks.
- Readiness docs: `data/acquisition/{PM25,NO2,O3}_DATA_READINESS.md`,
  `STATION_ALIGNMENT_SPEC.md`.

## 8. Engineering delivered

- **Migration `0004_station_registry.sql`** (additive, applied via
  `scripts/migrate.js`): `environmental_stations`,
  `station_identity_candidates` (unreviewed-only, no auto-merge),
  `station_variable_mappings` (19 rows).
- `services/station-registry.js` (idempotent upsert, proximity candidates,
  reviewer-only merge, unit mapping via existing units lib).
- `services/ingestion-runs.js` + global-ingestion hardening: run ledger
  (retrieved/accepted/rejected/duplicates/failures), monotonic
  checkpoints, pre-insert dedupe guard, per-source isolation, engine
  timeout, per-row array processing.
- `services/station-alignment.js` extended: per-pollutant configs, A/B
  quality gating, averaging compatibility, 10/25/50 km sensitivity,
  leakage guards (no future predictor; target station excluded from
  neighbor features), `assessReadiness`.
- W1 Tier-1 parity (Stage 1, verified this stage): 8 backend formulas,
  `vwbgt`/`vhi` reconciliations, parity tests.
- W8: DataSources page now distinguishes raw vs valid vs eligible-paired
  vs unique-station counts, links `COVERAGE_API_SPEC.md`, honest
  unavailable/error states; TrustDashboard empty-payload recalibrate
  no-op fixed (button now refreshes scores).
- Sentinel identity correction completed by orchestrator in
  `source-trust.js` taxonomy + stale test assertion updated.

## 9. Database changes

Only additive migration 0004 (3 new tables). No existing rows updated or
deleted by Phase 11 work; the OpenAQ backfill inserted new rows only.
Retention (`data-retention.js`) purges by the ingestion-time `timestamp`
column (90 d), so backfilled rows whose `timestamp` is insert-time survive
despite old `observed_at` — noted as a semantic caveat (retention is
ingestion-time, not observation-time).

## 10. Remaining gaps / blockers

1. **Station coverage (hard):** 4 OpenAQ PM2.5 stations in Egypt; the
   20-station gate needs WAQI token (many current Cairo stations) or a
   documented scope expansion to a multi-country region with OpenAQ
   density, or a Sensor.Community deployment campaign.
2. **Temporal predictor coverage:** historical 2025 labels need matching
   historical CAMS/ERA5 grid predictors (Open-Meteo archive path exists
   for weather; AQ archive availability must be verified) before the 717
   labels can form pairs.
3. **Registry not yet wired to ingestion:** `environmental_stations` is
   populated by no writer yet; backfill/ingestion should upsert stations
   (service ready).
4. **W8 ML-status panel not built** (worker cut off); no fake ML state is
   shown — VirtualSensors still presents formulas/proxies only.
5. **W1 provider-research worker** was cut off; its two docs were
   completed by the orchestrator from live evidence.
6. No unique constraint on `external_readings(source_id, observed_at,
   parameter)`; dedupe is query-before-insert + in-memory guard, so
   concurrent writers could duplicate (follow-up migration candidate).

## 11. Verification (orchestrator runs, 2026-12-30)

- Backend: **1576/1576 (103 files)** exit 0 — includes 75 Stage 1+2
  targeted tests (W1/W3/W4/W5/W6/W7/W8 suites) and the corrected
  sentinel classification. Live agri/atlas tests pass after warming the
  cold raster path (44 s first call; 0.4–2 s warm).
- Frontend: **300/300 (29 files)**; `tsc --noEmit` exit 0;
  `npm run build` exit 0.
- pern-ai: **331 passed** (322 prior + 9 new W5/W6 eval/uncertainty tests).
- Live provider checks: OpenAQ location + sensor-history 200;
  Sensor.Community box 200/0; WAQI honest-unavailable;
  `/api/environmental/source-health`, `/api/atlas/fields`,
  `/api/agriculture/.../source-health` 200.
- Browser (`.playwright-artifacts/phase11/data-sources.png`,
  `virtual-sensors.png`): DataSources raw-count caption +
  counts-meaning + spec reference all present; **0 pageerrors**.

## 12. Arena handoff decision

**NO — PM2.5 is not ready for Arena model development.** The gate
(500 eligible pairs / 20 stations) is unmet on both axes, and the
orchestrator will not lower it. The Arena brief/prompt from Stage 1
remain valid as *process* templates but must not be executed against the
current data. Re-entry conditions:

1. WAQI token configured and concentration (not IAQI) mapping verified,
   **or** scope expansion to a region with ≥20 qualifying stations;
2. station registry wired into ingestion;
3. historical grid predictors aligned to the label window (or current
   labels accumulated over time);
4. v3 manifest showing ≥500 A/B pairs across ≥20 stations with
   station-held-out feasibility.

NO2/O3 remain blocked at 0 pairs; independent assessment docs are in
`data/acquisition/`.

## 13. Milestone status

- **Milestone A (formula + data foundation):** IMPLEMENTED + TESTED
  (parity, registry schema/service, alignment, ingestion reliability,
  quality classes, real backfill).
- **Milestone B (ML engineering foundation):** IMPLEMENTED + TESTED
  (EstimateResult, registry service, eval harness, conformal/drift
  package + tests); not yet wired to a serving route or frontend panel.
- **Milestone C (first ML model):** **BLOCKED BY DATA** — no training.
- **Milestone D (NO2/O3):** **BLOCKED BY DATA** (0 pairs).
- **Milestone E (product verification):** PARTIAL — data observability
  UI verified; ML result UI intentionally absent (no model to show).
