# PM2.5 Cairo Historical Dataset — Reconstruction Report (Stage 4)

Dataset ID: **`pm25-cairo-2025-v1`**
Built: 2026-12-31 by orchestrator. Immutable snapshot directory:
`docs/phase11/stage4/data/pm25-cairo-2025/`.

## Inputs (real, no synthetic data)

| File | Content | Provenance |
|---|---|---|
| `labels.jsonl` | **717** hourly PM2.5 labels, station **1621200** "Cairo" (AirNow government monitor via OpenAQ), 2025-02-02T00:00Z → 2025-03-03T23:00Z, µg/m³, Class A | Exported read-only from `external_readings` (backfill inserted Stage 2) |
| `predictors.json` | **744 h** × 6 AQ pollutants (PM2.5/PM10/NO₂/O₃/CO/SO₂) + 5 met vars (T/RH/precip/wind speed/dir) | Open-Meteo Air Quality (CAMS Europe cell 30.0/31.2) + Archive ECMWF-IFS cell 30.05/31.19 |
| `pairs.jsonl` | **717 aligned pairs, 0 unmatched** | Exact UTC hour match; no future predictors |
| `manifest.json` | Counts, schema, sources, SHA-256 of all three files, limitations | Generated |

## Alignment rules

- Label hour (UTC) == predictor hour axis (`YYYY-MM-DDTHH:00`).
- Predictor window covers the full label window plus 2025-03-04 (744 h).
- Units preserved as delivered; CAMS PM2.5 and label both µg/m³ (no conversion needed for the primary variable; gas unit audit remains open per W4).
- Wind components and calendar sin/cos derived deterministically at build time.
- No station merging, no coordinate invention: station coordinates are provider values (30.04147, 31.23289); predictor grid cells are ~4–6 km away and remain labelled **grid**, not station.

## What this dataset can and cannot support

- **Can:** single-station chronological temporal bias-correction study
  (`experiments/pm25-cairo-temporal-bias-study/`).
- **Cannot:** spatial generalization, the ≥20-station gate, or production
  promotion. One monitor, one 30-day window, one season.

## Reproduce

```
node  C:/Users/.../s4-export-labels.cjs        # DB -> labels.jsonl (or reuse snapshot)
node  C:/Users/.../s4-fetch-predictors.cjs     # Open-Meteo -> predictors.json (or reuse)
cd pern-ai
.venv/Scripts/python.exe experiments/pm25_cairo_temporal/run_study.py
```

The committed snapshot is authoritative; reruns must not overwrite it —
create `pm25-cairo-2025-v2/` for any changed rule.
