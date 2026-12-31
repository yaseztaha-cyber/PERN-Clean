# PERN Intelligence Contracts (shared)

All four intelligence subagents (3–6) consume these shapes. Scientific
computation lives in backend/pern-ai, never in the frontend.

## Flow

```
Environmental Evidence -> quality/geo/temporal validation -> scientific processing
   -> {Forecasting Models | Environmental Analytics} -> validation/indicators
   -> Environmental Interpretation -> evidence-backed intelligence -> frontend
```

## 1. EvidenceRecord (existing)

Source of truth: `external_readings` / `sensor_readings` normalized by
`services/environmental-evidence.js`. Required: `source_type`, `source_id`,
`timestamp`, `parameters{key:{value,unit}}`, `latitude`, `longitude`, `geo_scope`
(`point|station|area|raster|regional|global|unknown`), `provenance`,
`station_id`, `station_name`, `observed_at`, `retrieved_at`, `time_precision`,
`is_simulated`. Never fabricate missing fields.

## 2. AnalyticsResult

```json
{
  "indicator": "string",
  "domain": "air|weather|land|water|agriculture|cross",
  "scope": { "field_id": null, "bbox": null, "lat": null, "lon": null },
  "period": { "start": "ISO", "end": "ISO" },
  "value": 0,
  "unit": "string",
  "method": "string",
  "inputs": [{ "source_type": "string", "variable": "string", "n": 0 }],
  "quality": { "n": 0, "completeness": 0, "missing_frac": 0 },
  "limitations": ["string"],
  "computed_at": "ISO",
  "provenance": "measured|external_observation|derived|model"
}
```

Rules: only compute when units, geography, time alignment and missingness are
compatible. Correlation is not causation. Document the comparison.

## 3. ForecastResult

```json
{
  "task": "temperature|pm25|ndvi|virtual_sensor",
  "variable": "string",
  "site": { "latitude": 0, "longitude": 0, "field_id": null },
  "horizon": 1,
  "issued_at": "ISO",
  "model": { "id": "string", "version": "string", "kind": "learned|baseline|external" },
  "center": 0, "lower": 0, "upper": 0,
  "baseline": { "name": "persistence", "value": 0 },
  "metrics": { "mae": null, "rmse": null, "mase": null },
  "status": "ok|insufficient_data|unavailable",
  "limitations": ["string"]
}
```

External provider forecasts must be labeled `kind: "external"` and never mixed
with internal PERN models.

## 4. InterpretationResult

```json
{
  "finding": "string",
  "evidence": [{ "ref": "string", "value": 0, "unit": "string", "source": "string", "time": "ISO" }],
  "context": { "geo": "string", "time": "string" },
  "method": "string",
  "uncertainty": { "level": "low|medium|high|unknown", "note": "string" },
  "limitations": ["string"],
  "next_steps": ["string"],
  "confidence_state": "verified|provisional|insufficient_evidence"
}
```

No interpretation may contain numbers absent from its evidence array.

## 5. ModelMetadata

```json
{
  "model_id": "string", "version": "string", "target": "string",
  "features": ["string"], "dataset_version": "string",
  "metrics": { "mae": null, "rmse": null, "bias": null, "mase": null, "r2": null },
  "validation": { "protocol": "temporal|spatial|locked_holdout", "n_test": 0 },
  "status": "experimental|validated|production|rejected",
  "card_path": "string"
}
```

No model becomes `production` without a locked holdout, a baseline comparison,
a model card and an explicit deployment decision.

## 6. Evidence references

Every finding/forecast/analytics payload must carry inspectable references
(table + id or source_id + timestamp), so the UI can open the underlying record.
