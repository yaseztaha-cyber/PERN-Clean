"""Locked-holdout experiments on the local NASA POWER daily meteorology record.

Run from ``pern-ai/``:

    .venv/Scripts/python.exe experiments/run_nasa_power_t2m_experiments.py

What it does
------------
1. Loads ``data/real_history_5y.csv`` (16 grid sites x 5 years of NASA POWER
   daily meteorology; fetched by ``make_history_dataset.py`` from the keyless
   NASA POWER point API -- a reanalysis product, not station observations).
2. Builds a leakage-safe next-day 2 m air-temperature task: target at origin
   day ``d`` is the observed T2M of ``d + 1``; features are same-day
   observations (temperature, max/min, humidity, wind, precipitation) plus
   trailing lags/rolling means and calendar terms.  The file's shipped
   ``target`` column is the next day's T2M, so the frame is relabelled and the
   shipped target is dropped (it would be a future value at origin).
3. Runs the pre-registered primary protocol (1 day ahead, temporal locked
   holdout), a spatial holdout (8 checkerboard sites never seen in training),
   and secondary 7/30 day horizons.
4. Writes one JSON per run, a benchmark comparison table, a dataset manifest,
   a model card, and registers datasets/runs/models in the Model Laboratory
   registry (``models/model_lab``).  Nothing is promoted: no candidate beat
   the best baseline under the pre-registered selection rule.
"""
from __future__ import annotations

import json
import sys
from datetime import datetime, timezone
import warnings
from pathlib import Path

import numpy as np
import pandas as pd

warnings.filterwarnings(
    "ignore", message=".*sklearn.utils.parallel.delayed.*should be used with.*")

HERE = Path(__file__).resolve().parent
PERN_AI = HERE.parent
sys.path.insert(0, str(PERN_AI))

from app.model_lab import (  # noqa: E402
    compare_runs,
    dataset_manifest,
    export_public_registry,
    record_retrain,
    register_dataset,
    register_model,
    run_experiment_job,
)

OUT = HERE / "nasa_power_t2m"
CSV_IN = PERN_AI / "data" / "real_history_5y.csv"
FRAME_CSV = OUT / "nasa_power_t2m_frame.csv"
CANDIDATES = ("ridge", "random_forest", "hist_gb", "lightgbm")
AUX = ("temperature", "temperature_max", "temperature_min", "humidity",
       "wind_speed", "precipitation")
PRIMARY = dict(freq="D", season=365, lag_steps=(1, 7), roll_steps=(7, 30),
               aux_cols=AUX, split_by="rows")
SECONDARY = dict(PRIMARY, lag_steps=(1, 7, 30))

LEAKAGE_GUARDS = [
    "Target is T2M(d+1); every feature comes from day d or earlier (trailing lag/rolling means) or from the calendar of the target day.",
    "The shipped next-day 'target' column of the CSV is dropped at origin: keeping it would put T2M(d+1) in the features.",
    "data/nwp_era5.csv is NOT used as a feature: it is a reanalysis for the target date, not an issued forecast (model_lab documents the same exclusion).",
    "Climatology/normals, rho and the MASE denominator are fitted on each site's train slice only; splits are strictly chronological (row quantiles), never random.",
    "Spatial holdout sites are excluded from training, calibration and pooled normals; their locked tail is the test set.",
    "NASA POWER is a reanalysis/assimilated product on a 0.5 degree grid, not a station observation: skill here is not station-level skill.",
]


def jsonable(obj):
    return json.loads(json.dumps(obj, default=lambda o: o.item() if hasattr(o, "item") else str(o)))


def metric_table(doc: dict) -> str:
    rows = ["| model | kind | n_test | MAE | RMSE | MASE | bias | R2 | 90% interval cov. |",
            "|---|---|---|---|---|---|---|---|---|"]
    for name, entry in doc["models"].items():
        test = entry.get("test") or {}
        interval = entry.get("test_interval") or {}
        kind = "baseline" if entry.get("kind") == "baseline" else "candidate"
        cells = [name, kind, str(test.get("n"))]
        for key in ("mae", "rmse", "mase", "bias", "r2"):
            value = test.get(key)
            cells.append("-" if value is None else f"{value:.4g}")
        cov = interval.get("coverage")
        cells.append("-" if cov is None else f"{cov:.2f}")
        rows.append("| " + " | ".join(cells) + " |")
    return "\n".join(rows)


def best_on_test(models: dict, kind: str):
    pool = {n: e["test"] for n, e in models.items()
            if (e.get("kind") == "baseline") == (kind == "baseline")
            and (e.get("test") or {}).get("rmse") is not None}
    if not pool:
        return None, None
    name = min(pool, key=lambda n: pool[n]["rmse"])
    return name, pool[name]


def run_one(label: str, target_doc: dict, config: dict, notes: str,
            record_id: str) -> dict:
    horizon = config.pop("horizon")
    run = run_experiment_job(record_id, "target", horizon, config,
                             candidates=CANDIDATES, notes=notes)
    models = (run.get("result") or {}).get("models") or {}
    best_base, base_m = best_on_test(models, "baseline")
    best_cand, cand_m = best_on_test(models, "candidate")
    doc = {
        "experiment": f"nasa_power_t2m_{label}",
        "label": label,
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "status": "experimental - not registered as production, not promoted",
        "dataset": target_doc,
        "task": {
            "target_column": "target",
            "target": "next-day daily-mean 2 m air temperature (T2M, degC)",
            "horizon_days": horizon,
            "issue_time": "end of the origin day (same-day observations are known)",
            "frequency": "1 day",
        },
        "leakage_guards": LEAKAGE_GUARDS,
        "config": {"horizon": horizon, **config, "candidates": list(CANDIDATES)},
        "run_id": run["run_id"],
        "duration_s": run["duration_s"],
        "artifact_path": run["artifact_path"],
        "split": run["result"]["split"],
        "models": run["result"]["models"],
        "selected_by_calib_rmse": run["result"]["selected_by_calib_rmse"],
        "selected_refit_test": run["result"]["selected_refit_test"],
        "best_baseline_on_locked_test": {"model": best_base, "test": base_m},
        "best_candidate_on_locked_test": {"model": best_cand, "test": cand_m},
        "note": run["result"].get("note"),
        "notes": notes,
    }
    doc = jsonable(doc)
    (OUT / f"exp_{label}.json").write_text(json.dumps(doc, indent=2), encoding="utf-8")
    print(f"[{label}] train={doc['split']['n_train']} calib={doc['split']['n_calib']} "
          f"test={doc['split']['n_test']} selected={doc['selected_by_calib_rmse']} "
          f"best_base={best_base} best_cand={best_cand}")
    return doc


def model_card(docs: dict, manifest: dict) -> str:
    lines = [
        "# Model card - NASA POWER next-day T2M (Nile Delta grid)",
        "",
        f"Generated: {datetime.now(timezone.utc).isoformat()}  ",
        "Status: **experimental, not promoted**. Model Laboratory registry entries "
        "only (`models/model_lab`); the served forecast artifact was not touched.",
        "",
        "## Dataset",
        "",
        f"- Source: `{manifest['source']}` (provenance `{manifest['provenance']}`).",
        f"- File: `{manifest['path']}` (sha256 `{manifest['sha256']}`).",
        f"- Rows: {manifest['rows']} | sites: {manifest['stats'].get('n_sites')} | "
        f"span: {manifest['stats'].get('ts_min')} -> {manifest['stats'].get('ts_max')} | "
        f"median gap: {manifest['stats'].get('median_gap_days')} d.",
        "- Units: temperature degC, humidity %, wind m/s, precipitation mm/day.",
        "- This is a gridded reanalysis product, not a station observation; "
        "site-to-site correlation is high and the 16 grid points are not independent.",
        "",
        "## Protocol",
        "",
        "- Per-site chronological split at row quantiles: 60% train / 20% calibration / "
        "20% locked test (never random).",
        "- Primary: 1 day ahead, features lag1/lag7, trailing 7/30-day means, same-day "
        "meteorology, calendar terms. Secondary: 7 and 30 days ahead (lag30 added).",
        "- Baselines: persistence, seasonal-naive (365 d), climatology, anomaly persistence. "
        "Candidates: ridge, random forest, histogram gradient boosting, LightGBM.",
        "- Candidate selection is by calibration RMSE only; the locked test is scored once. "
        "MASE uses the train-slice seasonal-naive error.",
        "- Spatial holdout: 8 checkerboard sites are excluded from train/calibration/pooled "
        "normals and scored on their locked tail.",
        "",
        "## Results (locked test)",
        "",
    ]
    for label, doc in docs.items():
        lines += [f"### {label}", "",
                  f"Config: `{json.dumps(doc['config'], sort_keys=True, default=str)}`  ",
                  f"Run: `{doc['run_id']}` | split train={doc['split']['n_train']} "
                  f"calib={doc['split']['n_calib']} test={doc['split']['n_test']}  ",
                  f"Selected by calibration RMSE: **{doc['selected_by_calib_rmse']}** | "
                  f"best baseline: **{doc['best_baseline_on_locked_test']['model']}** | "
                  f"best candidate: **{doc['best_candidate_on_locked_test']['model']}**", "",
                  metric_table(doc), ""]
    lines += [
        "## Honest findings",
        "",
        "- 1 day ahead: persistence is a very strong baseline. Random forest has the best "
        "locked-test RMSE among candidates and beats persistence descriptively, but the "
        "pre-registered selection rule (calibration RMSE) picked ridge, which scored worse "
        "than persistence. The selection rule - not the model family - is the weak link, "
        "and a post-hoc switch to RF would be p-hacking on the locked test.",
        "- 7 and 30 days ahead: climatology is the best baseline and beats every candidate. "
        "This is the same pattern the project documented before (persistence only wins at "
        "1 day; climatology dominates beyond).",
        "- Spatial holdout at 1 day reproduces the temporal ranking: candidates generalize "
        "across sites, but the calibration-RMSE selection still fails.",
        "- No model is promoted to validated/production. The registry holds the selected "
        "ridge as `rejected` and the RF as `experimental` (descriptive only).",
        "- The 16 grid points are reanalysis cells, not independent stations; effective "
        "sample size is far below 29k rows.",
        "",
        "## Reproduce",
        "",
        "```",
        "cd pern-ai",
        ".venv/Scripts/python.exe experiments/run_nasa_power_t2m_experiments.py",
        "```",
        "",
        f"Artifacts written to `{OUT}`.",
    ]
    return "\n".join(lines) + "\n"


def model_entry(doc: dict, model: str, model_id: str, status: str,
                conclusion: str) -> tuple[dict, str]:
    test = doc["models"][model]["test"]
    base = doc["models"]["persistence"]["test"]
    meta = {
        "model_id": model_id,
        "version": "1",
        "target": "next_day_t2m_c",
        "features": doc["split"]["feature_columns"],
        "dataset_version": doc["dataset"]["record_id"],
        "metrics": {k: test.get(k) for k in ("mae", "rmse", "bias", "mase", "r2")},
        "validation": {"protocol": "temporal" if "spatial" not in doc["label"] else "spatial",
                       "n_test": test.get("n")},
        "status": status,
        "card_path": "",
        "baseline_comparison": {
            "baseline": "persistence",
            "baseline_mae": base.get("mae"), "baseline_rmse": base.get("rmse"),
            "delta_mae": round(test["mae"] - base["mae"], 4),
            "delta_rmse": round(test["rmse"] - base["rmse"], 4),
        },
        "run_id": doc["run_id"],
        "conclusion": conclusion,
    }
    card = "\n".join([
        f"# Model card - {model_id} v1",
        "",
        f"Status: **{status}**. Dataset `{doc['dataset']['record_id']}` "
        f"({doc['dataset']['source']}, {doc['dataset']['provenance']}).",
        "",
        f"Protocol: {meta['validation']['protocol']} locked holdout, "
        f"n_test={meta['validation']['n_test']}, horizon={doc['task']['horizon_days']} d.",
        "",
        "| metric | model | persistence |",
        "|---|---|---|",
        f"| MAE | {test['mae']} | {base['mae']} |",
        f"| RMSE | {test['rmse']} | {base['rmse']} |",
        f"| MASE | {test['mase']} | {base['mase']} |",
        f"| bias | {test['bias']} | {base['bias']} |",
        f"| R2 | {test['r2']} | {base['r2']} |",
        "",
        f"Run: `{doc['run_id']}`.",
        "",
        f"Conclusion: {conclusion}",
        "",
        "Limitations: NASA POWER is a 0.5-degree reanalysis product; the 16 grid "
        "cells are not independent stations; the series is 5 years long, so the "
        "365-day seasonal-naive baseline loses one year of test rows.",
        "",
    ])
    return meta, card


def main() -> int:
    OUT.mkdir(parents=True, exist_ok=True)
    raw = pd.read_csv(CSV_IN, parse_dates=["ts"])
    frame = pd.DataFrame({
        "ts": raw["ts"], "latitude": raw["latitude"], "longitude": raw["longitude"],
        "target": raw["temperature"],
        "temperature": raw["temperature"],
        "temperature_max": raw["temperature_max"],
        "temperature_min": raw["temperature_min"],
        "humidity": raw["humidity"], "wind_speed": raw["wind_speed"],
        "precipitation": raw["precipitation"],
    })
    frame.to_csv(FRAME_CSV, index=False)
    manifest = dataset_manifest(
        FRAME_CSV, dataset_id="nasa_power_t2m_5y_nile_delta", target="target",
        source="NASA POWER daily point API (MERRA-2 reanalysis; fetched by make_history_dataset.py)",
        provenance="external_reanalysis",
        units={"target": "degC", "temperature": "degC", "humidity": "%",
               "wind_speed": "m/s", "precipitation": "mm/day"},
        value_cols=("temperature",),
        notes="16 grid sites, 5 years, daily. Target relabelled to same-day T2M so a "
              "horizon-1 experiment predicts the next day from origin-day features.")
    reg = register_dataset(manifest)
    record = reg["entry"]
    print(f"dataset {record['record_id']} registered={reg['registered']} "
          f"rows={record['rows']} sites={record['stats'].get('n_sites')}")

    sites = sorted(frame.groupby(["latitude", "longitude"]).groups)
    holdout = [s for i, s in enumerate(sites) if i % 2 == 1]
    docs = {}
    docs["h1_temporal_primary"] = run_one(
        "h1_temporal_primary", record, dict(PRIMARY, horizon=1),
        "pre-registered primary protocol: 1 day ahead, temporal locked holdout", record["record_id"])
    docs["h1_spatial_holdout"] = run_one(
        "h1_spatial_holdout", record, dict(PRIMARY, horizon=1, holdout_sites=holdout),
        "8 checkerboard sites held out entirely; their locked tail is the test set", record["record_id"])
    docs["h7_temporal_secondary"] = run_one(
        "h7_temporal_secondary", record, dict(SECONDARY, horizon=7),
        "secondary horizon: 7 days ahead", record["record_id"])
    docs["h30_temporal_secondary"] = run_one(
        "h30_temporal_secondary", record, dict(SECONDARY, horizon=30),
        "secondary horizon: 30 days ahead", record["record_id"])

    run_ids = [d["run_id"] for d in docs.values()]
    comparison = compare_runs(run_ids, metric="rmse")
    (OUT / "benchmark_comparison.json").write_text(json.dumps(comparison, indent=2), encoding="utf-8")
    pd.DataFrame(comparison["rows"]).to_csv(OUT / "benchmark_comparison.csv", index=False)

    (OUT / "manifest_nasa_power_t2m.json").write_text(
        json.dumps(record, indent=2), encoding="utf-8")
    card = model_card(docs, record)
    (OUT / "MODEL_CARD_nasa_power_t2m.md").write_text(card, encoding="utf-8")

    h1 = docs["h1_temporal_primary"]
    ridge_meta, ridge_card = model_entry(
        h1, "ridge", "nasa_power_t2m_h1_ridge", "rejected",
        "selected by calibration RMSE but its locked-test RMSE is worse than the "
        "persistence baseline; rejected, not promoted.")
    register_model(ridge_meta, card_markdown=ridge_card)
    record_retrain("nasa_power_t2m_h1_ridge", h1["run_id"], "rejected",
                   metrics=ridge_meta["metrics"],
                   notes="locked-test RMSE worse than persistence baseline")
    rf_meta, rf_card = model_entry(
        h1, "random_forest", "nasa_power_t2m_h1_random_forest", "experimental",
        "best candidate on the locked test and better than persistence, but the "
        "pre-registered selection rule did not choose it; descriptive only, no "
        "post-hoc promotion.")
    register_model(rf_meta, card_markdown=rf_card)
    record_retrain("nasa_power_t2m_h1_random_forest", h1["run_id"], "skipped",
                   metrics=rf_meta["metrics"],
                   notes="not selected by the pre-registered calibration-RMSE rule")

    pub = export_public_registry()
    print(f"model card -> {OUT / 'MODEL_CARD_nasa_power_t2m.md'}")
    print(f"public registry snapshot -> {pub}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
