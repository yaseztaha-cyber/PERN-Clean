"""
pm25-cairo-temporal-bias-study (Phase 11 Stage 4)
=================================================

Exploratory SINGLE-STATION temporal bias-correction study.

Question: can a time-dependent correction of the raw CAMS/Open-Meteo PM2.5
grid product beat that raw product against the 717 AirNow Cairo #1621200
hourly reference labels (Feb 2 - Mar 3 2025) on a chronological holdout?

This is NOT a spatial model: one station cannot establish spatial
generalization, and nothing here is promoted to the model registry.

Inputs (immutable Stage-4 dataset snapshot):
  docs/phase11/stage4/data/pm25-cairo-2025/labels.jsonl       (DB export)
  docs/phase11/stage4/data/pm25-cairo-2025/predictors.json   (Open-Meteo cache)

Outputs:
  .../pm25-cairo-2025/pairs.jsonl + manifest.json
  docs/phase11/stage4/experiments/pm25-cairo-temporal-bias-study/{results.json,REPORT.md}

Run from pern-ai/:  .venv/Scripts/python.exe experiments/pm25_cairo_temporal/run_study.py
"""
from __future__ import annotations

import hashlib
import json
import math
from datetime import datetime, timezone
from pathlib import Path

import numpy as np

REPO = Path(__file__).resolve().parents[3]
DATA_DIR = REPO / "docs" / "phase11" / "stage4" / "data" / "pm25-cairo-2025"
EXP_DOC_DIR = REPO / "docs" / "phase11" / "stage4" / "experiments" / "pm25-cairo-temporal-bias-study"
EXP_DOC_DIR.mkdir(parents=True, exist_ok=True)

STATION_ID = "1621200"
LAT, LON = 30.04147, 31.23289
DATASET_ID = "pm25-cairo-2025-v1"

AQ_VARS = ["pm2_5", "pm10", "nitrogen_dioxide", "ozone", "carbon_monoxide", "sulphur_dioxide"]
MET_VARS = ["temperature_2m", "relative_humidity_2m", "precipitation", "wind_speed_10m", "wind_direction_10m"]


def sha256_file(p: Path) -> str:
    h = hashlib.sha256()
    h.update(p.read_bytes())
    return h.hexdigest()


def load_inputs():
    labels = [json.loads(line) for line in (DATA_DIR / "labels.jsonl").read_text(encoding="utf-8").splitlines() if line.strip()]
    predictors = json.loads((DATA_DIR / "predictors.json").read_text(encoding="utf-8"))
    return labels, predictors


def index_predictors(pred: dict):
    aq_t = pred["aq"]["time"]
    met_t = pred["met"]["time"]
    assert aq_t == met_t, "AQ and met time axes differ"
    idx = {}
    for i, t in enumerate(aq_t):
        row = {"time": t}
        for v in AQ_VARS:
            row[v] = pred["aq"][v][i]
        for v in MET_VARS:
            row[v] = pred["met"][v][i]
        idx[t] = row
    return idx


def hour_key(iso_utc: str) -> str:
    # labels: 2025-02-02T00:00:00.000Z -> Open-Meteo key 2025-02-02T00:00
    dt = datetime.fromisoformat(iso_utc.replace("Z", "+00:00"))
    return dt.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M")


def build_pairs(labels, pidx):
    pairs, unmatched = [], []
    for lab in labels:
        key = hour_key(lab["observed_at"])
        p = pidx.get(key)
        if p is None:
            unmatched.append({"observed_at": lab["observed_at"], "reason": "no predictor hour"})
            continue
        if not math.isfinite(lab["pm25"]):
            unmatched.append({"observed_at": lab["observed_at"], "reason": "non-finite label"})
            continue
        pair = {
            "dataset_id": DATASET_ID,
            "station_id": lab["station_id"],
            "observed_at": lab["observed_at"],
            "target_pm25_ugm3": lab["pm25"],
            "label_source": "OpenAQ/AirNow",
            "label_provenance": lab["provenance"],
            "predictor_time": p["time"],
            "predictor_sources": ["open-meteo-air-quality(CAMS)", "open-meteo-archive(met)"],
            "features": {v: p[v] for v in AQ_VARS + MET_VARS},
        }
        # calendar features (known at inference time)
        dt = datetime.fromisoformat(lab["observed_at"].replace("Z", "+00:00"))
        hod = dt.hour + dt.minute / 60.0
        doy = dt.timetuple().tm_yday
        wd = p.get("wind_direction_10m")
        pair["features"]["wind_u"] = None if wd is None else -p["wind_speed_10m"] * math.sin(math.radians(wd))
        pair["features"]["wind_v"] = None if wd is None else -p["wind_speed_10m"] * math.cos(math.radians(wd))
        pair["features"]["hour_sin"] = math.sin(2 * math.pi * hod / 24)
        pair["features"]["hour_cos"] = math.cos(2 * math.pi * hod / 24)
        pair["features"]["doy_sin"] = math.sin(2 * math.pi * doy / 365.25)
        pair["features"]["doy_cos"] = math.cos(2 * math.pi * doy / 365.25)
        pairs.append(pair)
    pairs.sort(key=lambda r: r["observed_at"])
    return pairs, unmatched


FEATURE_KEYS = (
    AQ_VARS + MET_VARS + ["wind_u", "wind_v", "hour_sin", "hour_cos", "doy_sin", "doy_cos"]
)


def Xy(pairs):
    X = np.array([[float(r["features"].get(k) if r["features"].get(k) is not None else np.nan) for k in FEATURE_KEYS] for r in pairs], dtype=float)
    y = np.array([r["target_pm25_ugm3"] for r in pairs], dtype=float)
    return X, y


def metrics(y, yhat):
    y = np.asarray(y, float)
    yhat = np.asarray(yhat, float)
    err = yhat - y
    mae = float(np.mean(np.abs(err)))
    rmse = float(np.sqrt(np.mean(err ** 2)))
    bias = float(np.mean(err))
    ss_res = float(np.sum((y - yhat) ** 2))
    ss_tot = float(np.sum((y - y.mean()) ** 2))
    r2 = None if ss_tot == 0 else 1 - ss_res / ss_tot
    return {"mae": round(mae, 3), "rmse": round(rmse, 3), "bias": round(bias, 3), "r2": None if r2 is None else round(r2, 4), "n": int(len(y))}


def main():
    labels, predictors = load_inputs()
    pidx = index_predictors(predictors)
    pairs, unmatched = build_pairs(labels, pidx)

    pairs_path = DATA_DIR / "pairs.jsonl"
    pairs_path.write_text("\n".join(json.dumps(r, ensure_ascii=False) for r in pairs) + "\n", encoding="utf-8")

    # chronological 70/30 split (no shuffling of hourly data)
    n = len(pairs)
    cut = int(n * 0.7)
    train, test = pairs[:cut], pairs[cut:]
    Xtr, ytr = Xy(train)
    Xte, yte = Xy(test)

    # median imputation fitted on train only (grid products are complete here,
    # but keep the pipeline honest for missing values)
    med = np.nanmedian(Xtr, axis=0)
    med = np.where(np.isfinite(med), med, 0.0)
    def imp(X):
        Z = X.copy()
        inds = np.where(~np.isfinite(Z))
        Z[inds] = np.take(med, inds[1])
        return Z
    Xtr_i, Xte_i = imp(Xtr), imp(Xte)

    results = {
        "study_id": "pm25-cairo-temporal-bias-study",
        "dataset_id": DATASET_ID,
        "station_id": STATION_ID,
        "scope": "single-station exploratory temporal bias correction; NOT spatial validation; NOT promoted",
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "counts": {"labels": len(labels), "aligned_pairs": n, "unmatched": len(unmatched),
                   "train": len(train), "test": len(test),
                   "train_period": [train[0]["observed_at"], train[-1]["observed_at"]],
                   "test_period": [test[0]["observed_at"], test[-1]["observed_at"]]},
        "baselines": {}, "models": {},
    }

    # 1) raw CAMS/Open-Meteo grid product
    cams_idx = FEATURE_KEYS.index("pm2_5")
    results["baselines"]["raw_cams_pm25"] = metrics(yte, Xte_i[:, cams_idx])

    # 2) mean-bias correction (train residual mean)
    train_cams = Xtr_i[:, cams_idx]
    bias_shift = float(np.mean(ytr - train_cams))
    results["baselines"]["mean_bias_corrected"] = metrics(yte, Xte_i[:, cams_idx] + bias_shift)
    results["baselines"]["mean_bias_shift_ugm3"] = round(bias_shift, 3)

    # 3) Ridge (standardized)
    from sklearn.linear_model import Ridge
    from sklearn.preprocessing import StandardScaler
    from sklearn.pipeline import make_pipeline
    ridge = make_pipeline(StandardScaler(), Ridge(alpha=1.0, random_state=42))
    ridge.fit(Xtr_i, ytr)
    results["models"]["ridge"] = metrics(yte, ridge.predict(Xte_i))

    # 4) Random forest (fixed seed, conservative depth/leaf)
    from sklearn.ensemble import RandomForestRegressor
    rf = RandomForestRegressor(n_estimators=400, min_samples_leaf=3, max_depth=12,
                               random_state=42, n_jobs=-1)
    rf.fit(Xtr_i, ytr)
    rf_pred = rf.predict(Xte_i)
    results["models"]["random_forest"] = metrics(yte, rf_pred)

    # daily + diurnal diagnostics for the best ML (RF) vs raw CAMS
    def daily_mae(rows, pred):
        buckets = {}
        for r, p in zip(rows, pred):
            d = r["observed_at"][:10]
            buckets.setdefault(d, []).append(abs(p - r["target_pm25_ugm3"]))
        return {d: round(float(np.mean(v)), 2) for d, v in sorted(buckets.items())}
    results["diagnostics"] = {
        "daily_mae_raw_cams": daily_mae(test, Xte_i[:, cams_idx]),
        "daily_mae_rf": daily_mae(test, rf_pred),
        "rf_feature_importance_top10": sorted(
            zip(FEATURE_KEYS, [round(float(v), 4) for v in rf.feature_importances_]),
            key=lambda kv: -kv[1])[:10],
    }

    # manifest (immutable snapshot metadata)
    manifest = {
        "dataset_id": DATASET_ID,
        "model_id": "pm25-cairo-temporal-bias-study",
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "geographic_scope": "Egypt / Greater Cairo (single station)",
        "station_count": 1, "location_count": 1,
        "stations": [{"station_id": STATION_ID, "name": "Cairo", "lat": LAT, "lon": LON,
                      "provider": "OpenAQ/AirNow", "quality_class": "A"}],
        "raw_observation_count": len(labels),
        "eligible_sample_count": n,
        "excluded_sample_count": len(unmatched),
        "quality_criteria": "Class-A government monitor; hourly; finite PM2.5; exact-hour predictor match",
        "feature_schema": FEATURE_KEYS,
        "target": {"variable": "pm25", "unit": "ug/m3", "averaging": "1h"},
        "temporal_alignment": "label hour == Open-Meteo hour (UTC); no future predictors",
        "spatial_alignment": f"predictor grid cell at {LAT},{LON} (~4-6 km); station-grid distance small but grid is not a station",
        "holdout_definition": "chronological first 70% train / last 30% test; no shuffle",
        "sources": ["OpenAQ AirNow station 1621200", "Open-Meteo Air Quality (CAMS)", "Open-Meteo Archive (ECMWF IFS family)"],
        "files": {
            "labels.jsonl": sha256_file(DATA_DIR / "labels.jsonl"),
            "predictors.json": sha256_file(DATA_DIR / "predictors.json"),
            "pairs.jsonl": sha256_file(pairs_path),
        },
        "limitations": [
            "One station: no spatial generalization claim.",
            "CAMS grid product is both baseline and predictor source; correction is local temporal bias only.",
            "Feb-Mar 2025 window only; seasonal transfer untested.",
            "No independent sensor co-location QA beyond provider metadata.",
        ],
    }
    (DATA_DIR / "manifest.json").write_text(json.dumps(manifest, indent=2, ensure_ascii=False), encoding="utf-8")
    (EXP_DOC_DIR / "results.json").write_text(json.dumps(results, indent=2, ensure_ascii=False), encoding="utf-8")

    # markdown report
    b = results["baselines"]; m = results["models"]
    def row(name, d):
        return f"| {name} | {d['n']} | {d['mae']} | {d['rmse']} | {d['bias']} | {d['r2']} |"
    md = f"""# pm25-cairo-temporal-bias-study — Results

**Exploratory single-station temporal bias correction. Not a production model.
Not spatial validation. Nothing promoted to `model_registry`.**

- Dataset: `{DATASET_ID}` — {n} aligned hourly pairs from AirNow Cairo **#{STATION_ID}**
  ({manifest['stations'][0]['quality_class']}), {results['counts']['train']} train / {results['counts']['test']} test,
  chronological split ({results['counts']['train_period'][0]} → {results['counts']['test_period'][1]}).
- Predictors: raw CAMS/Open-Meteo PM2.5 + 5 other pollutants + 5 met vars + calendar/wind components.
- Baseline raw CAMS test metrics: MAE **{b['raw_cams_pm25']['mae']}**, RMSE **{b['raw_cams_pm25']['rmse']}**, bias **{b['raw_cams_pm25']['bias']}**, R² **{b['raw_cams_pm25']['r2']}**.
- Mean-bias shift (train): {b['mean_bias_shift_ugm3']} µg/m³.

## Test metrics (chronological holdout)

| Approach | n | MAE | RMSE | Bias | R² |
|---|---:|---:|---:|---:|---:|
{row('Raw CAMS PM2.5', b['raw_cams_pm25'])}
{row('Mean-bias corrected', b['mean_bias_corrected'])}
{row('Ridge', m['ridge'])}
{row('Random forest', m['random_forest'])}

## Interpretation

- Improvement is accepted only if a correction model lowers **test MAE/RMSE** versus raw CAMS
  under the same chronological split; R² alone is not evidence.
- Even a winning result demonstrates local time-dependent correction at one monitor only.
  The full `pm25-spatial` gate (≥500 eligible pairs **and** ≥20 stations) remains unmet.
- Top RF features: {', '.join(f'{k} ({v})' for k, v in results['diagnostics']['rf_feature_importance_top10'][:6])}.

## Reproduce

```
cd pern-ai
.venv/Scripts/python.exe experiments/pm25_cairo_temporal/run_study.py
```

Inputs are the immutable snapshot in `docs/phase11/stage4/data/pm25-cairo-2025/`
(see `manifest.json` checksums). No synthetic data; labels are real provider observations.
"""
    (EXP_DOC_DIR / "REPORT.md").write_text(md, encoding="utf-8")
    print(json.dumps({"pairs": n, "unmatched": len(unmatched),
                      "raw_cams": b["raw_cams_pm25"], "mean_bias": b["mean_bias_corrected"],
                      "ridge": m["ridge"], "rf": m["random_forest"]}, indent=2))


if __name__ == "__main__":
    main()
