# Phase 9 W2 — Virtual Sensor Intelligence — Progress

Authorized root only: `D:\YASEZ_HOME\projects\PERN-Clean\`. Original workspace
read-only, untouched. No commits/pushes/resets/env edits/server restarts.

## 1. Root-cause investigation (read-only DB probes, 2026-12-28)

Leftover Cycle-8 scratch `pern-backend/w2-tmp-probe.js` was run read-only
(SELECTs only, DB `pern_clean_dev`), plus two follow-up W2 probes (removed
after use). Evidence:

| Table | Rows | Key coverage (finite values) |
|---|---|---|
| `sensor_readings` | 17 | tmp 15, hum 13, **tmp+hum same record 13**; mq 0 (`mq135_raw` 7), wT/dO/ph/tds canonical 0 (`ph_calibrated` 7, `ph_raw` 8, `tds_raw` 7) |
| `device_readings` | 1735 | tmp 1733, **tmp+hum same record only 13**; hum total 13; `copilot-seeded` device = 1718 rows of `{co2,pm25,tmp}` (no hum) |
| `virtual_sensors` (separate DB plane) | 11 | satellite/power grid pins (8 source types), all with `last_reading_at` |
| `external_readings` | 1186 | `virtual_sensor_id` set on **0**, `observed_at` set on 460, `timestamp` on 1186 |

### Root causes found

1. **Eligibility-window bug (owned route, FIXED below).**
   `GET /api/derived-forecast/eligibility` assessed `device_readings`
   `ORDER BY recorded_at DESC LIMIT 500` (default). That window
   (2026-12-22…27) contains 496 `copilot-seeded` rows + 4 probe rows and
   **0** tmp+hum rows, so all five backend derived sensors reported
   `no_eligible_records` — although 13 eligible rows exist in the table
   (`pern-esp32-01` ×10, `integration-esp32` ×2, `integration-dedupe` ×1,
   2026-11-15…24). At limit 2000 all 13 are found. The endpoint silently
   presented a time window as whole-table eligibility.
2. **Optional-input gating (owned service, fixed in Cycle 8, now tested).**
   `vat` lists `wind` and `vwbgt` lists `solar` in `inputs`, and their
   formulas default those to 0, but `applyFormula` previously demanded
   every listed input → both permanently ineligible from tmp+hum alone.
   `requiredInputsOf()`/`optionalInputsOf()` (Cycle 8) fixed this; Phase 9
   adds the missing regression tests.
3. **Absolute-humidity 100× unit bug (owned service, FIXED below).**
   Backend `vah` computed `e = es·(RH/100)` (hPa) then `ah = e·2.1674/(273.15+T)`.
   The factor 2.1674 already absorbs the percent→fraction conversion
   (216.74·e_a[kPa]); dividing by 100 again made results ~100× too small
   (0.115 g/m³ at 25 °C/50 % vs correct ≈11.5; frontend estimator agrees
   with physics). `outputRange [0,50]` masked it and the old test only
   asserted `> 0`.
4. **Heat-index low-range bug (owned service, FIXED below).** Backend `vhi`
   applied the metric Rothfusz polynomial below its valid range
   (e.g. 25.19 °C heat index at 20 °C air temperature). NWS rule (already
   implemented in the frontend estimator): below 80 °F, heat index = air
   temperature. In-range backend/frontend values agree (32.83 °C at 30/60).
5. **Data-plane reality (not a code bug, do not fabricate around it):**
   - Canonical frontend-estimator keys `mq`, `light`, `wT`, `dO`, `ph`,
     `tds` occur in **0** persisted rows in both tables. Raw device keys
     (`mq135_raw`, `ph_calibrated`, `ph_raw`, `tds_raw`) are never mapped
     to canonical keys, and even aliasing `mq135_raw→mq` cannot create
     co-occurring `{pm25|co2}+mq+tmp+hum` validation pairs (probe: 0).
     Tier-2/3/4 frontend estimators are therefore constrained by data,
     not by a missing join — same-record eligibility must NOT be faked by
     fusing rows across devices/times.
   - `sensor_readings`: `observed_at` null on 12/17 rows (but `created_at`
     non-null on all, `timestamp` bigint on all); route's
     `COALESCE(observed_at, created_at)` handles this. Eligible rows'
     latest recorded time 2026-11-24 → freshness `stale` (honest).
   - `device_readings` eligible rows all `observed_at` null except one;
     `recorded_at` non-null on all 1735. Route now also selects
     `observed_at` so `_rowTime` prefers observation time when present.
   - Backend registry `latestValue` on the most recent eligible row
     (27.41 °C / 54.2 %): vhi 28.13, vat 29.92, vwbgt 22.71, vvpd 1.67 —
     `vah` value corrected by fix (3), no longer 0.143.
   - Two distinct "virtual sensor" planes must not be conflated:
     (a) formula-derived registry in `derived-virtual-forecast.js`
     (5 sensors, category A), (b) durable `virtual_sensors` table pins
     for satellite/power sources (11 rows, referenced by 0
     `external_readings`). Frontend `VirtualSensors.tsx` renders its own
     estimators from live `data-provider` state and does not call the
     backend eligibility endpoint — unchanged this cycle (see §3).

## 2. Fixes applied (owned files only)

- `pern-backend/services/derived-virtual-forecast.js`
  - `vah`: correct psychrometric factor (×2.1674 with RH in %, mirroring
    the frontend estimator / ASHRAE form).
  - `vhi`: NWS below-80 °F rule — heat index = air temperature.
- `pern-backend/routes/derived-forecast.js`
  - `/eligibility`: default `limit` 500 → 2000, max 2000 → 10000.
  - Response now reports per-source `tableTotalRows` (whole-table
    `count(*)`) and `windowTruncated` (+ top-level `windowNote` when
    truncated), so a windowed `no_eligible_records` can never again be
    misread as whole-table ineligibility.
  - `device_readings` assessment also selects `observed_at`.

## 3. Tests & verification (orchestrator-completed, 2026-12-28)

- `__tests__/w2-virtual-eligibility.test.js` (13 tests): vah/vhi physics
  fixes, optional-input regression, same-record eligibility. One
  worker-written expectation was arithmetically wrong (`missingByInput`
  for seed+eligible rows is `{tmp:0,hum:1}` — seed row carries tmp);
  orchestrator corrected the expectation, not the code.
- Scratch probes: `w2-tmp-probe.js`, `w2-probe2.js`, `w2-probe3.js`
  removed from `pern-backend/` (authorized by OWNERSHIP.md W2 scope).
- Live: `GET /api/derived-forecast/eligibility` → 200 with
  `tableTotalRows`/`windowTruncated` per source (17 sensor_readings rows,
  not truncated at the new default limit).
- Full backend suite 1501/1501 includes these tests.

Frontend pages `VirtualSensors.tsx` / `CompareVirtualSensors.tsx` not
modified this cycle: their estimates come from live provider state, and
the bugs found were server-side. Scratch probes removed after use.

Classification: Implemented, constrained — eligibility root cause fixed
(window + unit + heat-index bugs); tier-2+ estimators remain data-bound
(0 canonical co-occurring rows), honestly ineligible rather than fused.
