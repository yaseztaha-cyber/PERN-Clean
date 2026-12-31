# NO2 / O3 Development Plan — `vs-no2-o3-biascorr` (Phase 11 W7)

Status: **PLAN ONLY — BLOCKED on the shared W3 alignment pipeline.**
Date: 2026-12-30. No training this wave; no synthetic labels;
`model_registry` stays 0 rows. Companion: `arena/PM25_SPATIAL_MODEL_BRIEF.md`
(Priority 1); this plan is Priority 2 on the same pipeline (Inventory §§7–8).

## 1. What these models are (and are not)

Two **independent** per-pollutant virtual sensors, `vs-no2-biascorr` and
`vs-o3-biascorr`: per-point bias/variance correction of the **CAMS grid**
value (via Open-Meteo AQ — correctly identified CAMS, not Sentinel-5P/TROPOMI;
see `sentinel5p-source.js`) to station-truth at an unmonitored point, using
meteorology and, where validated, land/season terms. Each pollutant gets its
own target, features, model, gates, and model card. A combined "NO2/O3
model" that pools the pollutants is prohibited: their drivers, diurnal
cycles, and reference densities differ fundamentally (Track C §3.1).
Neither model is a relay of the CAMS value unchanged (external product, not
a virtual sensor), and POSITION of the correction is learned from station
references only — never from other grid outputs.

## 2. Shared-pipeline dependency (single point of failure, by design)

Both plans depend entirely on the W3 deliverable that does not yet exist:

- W3 manifest-style aligned datasets per pollutant (the PM2.5 manifest is
  the template; NO2/O3 manifests must declare per-pollutant snapshot ID,
  aligned-pair count, distinct stations, geo extent, time span, averaging
  period, units, missingness, exclusions).
- Stable station identity/coordinates/timestamps on reference rows; unit
  harmonization (OpenAQ gases may arrive µg/m³/ppb/ppm — conversion per
  adapter-declared units with T/P, Track C §3.1).
- The W5 eval harness contract (station + temporal holdout, baselines,
  leakage checks) and W4 `EstimateResult`/`model_registry` contract; W2
  station ingestion. NO2/O3 work starts when PM2.5's pipeline is proven —
  reusing its alignment code, not re-deriving a second alignment.

Until then both are **B-class, feasible-with-preparation** (Inventory §7),
with zero aligned pairs demonstrated in PERN.

## 3. Evidence today (Track B, 2026-12-29 — no inventing beyond this)

| Fact | Count |
|---|---|
| External rows with `no2` / with `o3` (finite `.value`) | 544 / 544 |
| Same-record `pm25+pm10+co+no2+o3+so2` | 448 (sentinel_5p 228 + waqi 114 + openaq 106) |
| Distinct geo points in the whole external plane | 4 |
| Distinct `station_id` values | 1 (`92531`, 52 rows, sensor_community) |
| `observed_at` null — openaq / waqi rows | 106/106 · 114/114 (4 fetch days only) |
| Station-aligned NO2 or O3 pairs (reference x CAMS, aligned) | **0 - verified 2026-12-30 via station-alignment.js: all 23 station target obs (station 92531) lack NO2/O3 values (excluded missing_or_nonfinite_value). Grid side: 94 eligible CAMS predictors.** |
| Distinct reference stations for NO2 / for O3 | **unknown** (not in any manifest; Track C: O3 stations "sparser than PM/NO2", outside Europe thin) |

The 544/448 figures describe co-occurring grid-plane values, not learnable
station-truth pairs — the same caveat as PM2.5's 828 (Inventory §5). Do not
quote them as training volume.

## 4. Per-pollutant plan: `vs-no2-biascorr`

- **Target:** NO2 µg/m³ at an unmonitored point; averaging period **unknown**
  pending W3 metadata (same blocker as PM2.5 brief §1 — do not assume).
- **Reference:** OpenAQ NO2 stations (external network exists; PERN ingestion
  unaligned today). **Predictors:** CAMS `no2` at point, temperature/RH/wind,
  hour/season; land-use terms (urban fraction, road proximity) are the
  scientifically important covariates for NO2's traffic gradient — PERN has
  none at inference today, so a CAMS+met-only model will mostly learn
  urban/rural bias and must be labelled as such (Track C §3.1). Lower
  expected skill than PM2.5; worse point-vs-grid representativeness.
- **Sequence:** (1) W3 NO2 aligned manifest + counts; (2) baselines first —
  raw CAMS NO2 direct, per-station/regional linear calibration, persistence;
  (3) candidates in complexity order (linear/quantile calibration → GBM/RF
  only under spatial-block validation; station ID banned as a feature);
  (4) station + temporal holdout, residuals per station and per site class.
- **Gate (independent):** beats **raw CAMS NO2** on station-held-out
  evaluation under identical conditions, at the volume gate in §6. Failing
  that, no ship/register — regardless of O3 or PM2.5 outcomes.

## 5. Per-pollutant plan: `vs-o3-biascorr`

- **Target:** O3 µg/m³ at an unmonitored point; averaging period **unknown**
  pending W3 metadata. Surface O3 is photochemical/diurnal: **hourly
  alignment and daytime-only evaluation are mandatory** (Track C §3.1);
  a daily-mean target, if W3 declares one, needs its own justification and
  separate daytime/nighttime residual breakdowns.
- **Reference:** OpenAQ O3 stations — sparser than PM/NO2, especially outside
  Europe; volume is O3's binding constraint and must be audited by W3 before
  any training is scoped. CAMS O3 is comparatively skilful regionally, so
  the bar (beat raw CAMS) is genuinely hard — that is the point of the gate.
- **Predictors:** CAMS `o3`, temperature (photochemistry driver), RH, wind,
  hour/season; radiation/solar is a real O3 driver but PERN has **no
  `light`/solar key anywhere** (0 rows, Track B §2) — source it from CAMS
  radiation product explicitly or omit and declare the limitation; never
  proxy it from temperature silently.
- **Sequence:** as §4, with the diurnal evaluation design added; report
  metrics split by day/night and season, per station.
- **Gate (independent):** beats **raw CAMS O3** on station-held-out, daytime,
  identical-condition evaluation at the volume gate in §6. NO2's result has
  no bearing on O3's gate, and vice versa.

## 6. Counts needed (per pollutant, before training — from Track C §4)

Proposed audit threshold, applied **separately** to NO2 and to O3:
**≥500 station-aligned pairs and ≥20 distinct reference stations** per
pollutant, spanning the seasons the model will claim. Below threshold →
demote to preparation/pilot data collection; do not train and shrink the
claim afterwards. W3 must also report: pairs and stations per site class,
per season, and the fraction lost to unit/averaging-period exclusions.
Current demonstrable position: aligned pairs ≈0, distinct stations ≤1
identified, seasons unrepresented — i.e. **both pollutants are at zero
against every element of this gate until W3 reports otherwise.**

## 7. Shared validation & honesty rules (both pollutants)

Station holdout + temporal holdout, no random splits on correlated rows;
baselines (raw CAMS, persistence, per-site calibration) on identical splits;
MAE/RMSE/bias primary, per-station/per-class/per-season residuals; leakage
audit (no station-ID features, no concurrent target, no future CAMS, no
simulated-fallback or seeded rows); reproducible experiment; model card per
pollutant before any `model_registry` consideration via W4. Illustrative
frontend R² anchors are not validation.

## 8. Evidence index

`VIRTUAL_SENSOR_INVENTORY.md` §§5, 7, 8 · `track-b-data.md` §§1–3 ·
`track-c-full.md` §3.1 (NO2/O3) + §4 footnote + §6 · `track-c-discovery.md`
C3 · `arena/PM25_SPATIAL_MODEL_BRIEF.md` §§3–4, 10 (CAMS identity, blockers,
gate pattern) · `PHASE_11_EXECUTION.md` W7 row.
