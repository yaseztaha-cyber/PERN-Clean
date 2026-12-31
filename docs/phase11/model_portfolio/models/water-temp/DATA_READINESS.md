# water-temp — Data Readiness

| Requirement | Current state (2026-12-30) |
|---|---|
| Target labels (`wT` canonical) | **0 rows** in `sensor_readings`/`device_readings` |
| Water-body identity | None (W4 architecture proposes `EG-WB-*` codes; not implemented) |
| Depth / method metadata | None |
| Predictors (air temp/RH/wind/rad) | Available as grid products (POWER 258 rows; Open-Meteo archive verified for 2025 window) |
| External reference | GEMStat/NWQMS not yet verified for Egypt temperature coverage |
| Aligned pairs | 0 |
| Distinct locations | 0 |

**Verdict:** `DATA_INSUFFICIENT`. Exact missing data: any genuine water
temperature observation series with water-body id, depth, timestamp and
method. No Arena prompt is issued in Stage 3.
