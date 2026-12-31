"""Baseline-only evaluation of the local OpenAQ multi-city PM2.5 series.

Run from ``pern-ai/``:

    .venv/Scripts/python.exe experiments/run_openaq_multicity_experiments.py

``data/openaq_labeled.csv`` (fetched from OpenAQ v3 by
``fetch_openaq_multicity.py``) holds daily PM2.5 for a few cities.  It has no
weather covariates and at most ~96 days per site, so no learned model is
justified; this script documents the data honestly, de-duplicates stations
that appear under two city labels, and runs the baseline-only locked-holdout
protocol (persistence / seasonal-naive / climatology / anomaly persistence).
Nothing is registered as a model.
"""
from __future__ import annotations

import json
import sys
from datetime import datetime, timezone
from pathlib import Path

import pandas as pd

HERE = Path(__file__).resolve().parent
PERN_AI = HERE.parent
sys.path.insert(0, str(PERN_AI))

from app.model_lab import (  # noqa: E402
    dataset_manifest,
    register_dataset,
    run_experiment_job,
)

OUT = HERE / "openaq_multicity"
CSV_IN = PERN_AI / "data" / "openaq_labeled.csv"
FRAME_CSV = OUT / "openaq_multicity_frame.csv"


def main() -> int:
    OUT.mkdir(parents=True, exist_ok=True)
    df = pd.read_csv(CSV_IN, parse_dates=["ts"])
    df = df[df["pm25"].notna()].copy()

    by_site = df.groupby(["latitude", "longitude"])["city"].apply(
        lambda s: sorted(set(s))).to_dict()
    aliases = {f"{a},{b}": cities for (a, b), cities in by_site.items()
               if len(cities) > 1}
    # One series per station: keep the lexicographically first city label.
    df["city_primary"] = df["city"]
    for (lat, lon), cities in by_site.items():
        keep = sorted(set(cities))[0]
        mask = (df["latitude"] == lat) & (df["longitude"] == lon)
        df.loc[mask, "city_primary"] = keep
    frame = pd.DataFrame({
        "ts": df["ts"], "latitude": df["latitude"], "longitude": df["longitude"],
        "target": df["pm25"], "city": df["city_primary"],
    }).sort_values(["latitude", "longitude", "ts"]).reset_index(drop=True)
    # Two city labels can point at the same station; keep one row per (site, ts).
    n_before = len(frame)
    frame = frame.drop_duplicates(subset=["latitude", "longitude", "ts"],
                                  keep="first").reset_index(drop=True)
    deduped = n_before - len(frame)
    frame.to_csv(FRAME_CSV, index=False)

    manifest = dataset_manifest(
        FRAME_CSV, dataset_id="openaq_multicity_pm25", target="target",
        source="OpenAQ v3 sensor measurements (fetch_openaq_multicity.py)",
        provenance="external_observation", units={"target": "ug/m3"},
        notes="daily PM2.5 per station; no weather covariates; duplicated station "
              f"labels collapsed to one city_primary ({deduped} duplicate rows dropped)")
    reg = register_dataset(manifest)
    record = reg["entry"]

    run = run_experiment_job(
        record["record_id"], "target", 1,
        config={"freq": "D", "season": 7, "lag_steps": (1,), "roll_steps": (),
                "split_by": "rows"},
        candidates=(),  # baseline-only: no learned model is justified
        notes="baseline-only; learned models not justified (<=96 rows/site, no covariates)",
        save_artifact=False)

    per_city = frame.groupby("city").agg(
        n=("ts", "size"), ts_min=("ts", "min"), ts_max=("ts", "max"),
        target_mean=("target", "mean"), target_std=("target", "std")).reset_index()
    per_city["ts_min"] = per_city["ts_min"].astype(str)
    per_city["ts_max"] = per_city["ts_max"].astype(str)

    doc = {
        "experiment": "openaq_multicity_pm25_baselines",
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "status": "infeasible for learned models - baselines documented only",
        "dataset": record,
        "task": {"target": "next-day daily-mean PM2.5 (ug/m3)", "horizon_days": 1,
                 "frequency": "1 day"},
        "stations": [{"latitude": a, "longitude": b, "cities": c}
                     for (a, b), c in by_site.items()],
        "duplicate_station_aliases": aliases,
        "rows_per_city": json.loads(per_city.to_json(orient="records")),
        "run_id": run["run_id"],
        "split": run["result"]["split"],
        "models": run["result"]["models"],
        "why_no_learned_model": [
            f"Largest site has {int(per_city['n'].max())} daily rows "
            f"(smallest {int(per_city['n'].min())}); after the locked split a site "
            "keeps only ~20% for test.",
            "No weather covariates: temperature/humidity/wind are NaN for every row.",
            "Two city labels can resolve to the same OpenAQ station, so the number "
            f"of independent series is smaller than the number of labels "
            f"({deduped} duplicate rows were dropped).",
            "A learned correction on a few dozen training rows would not be "
            "distinguishable from noise; only baselines are honest here.",
        ],
        "note": run["result"].get("note"),
    }
    (OUT / "exp_openaq_multicity_baselines.json").write_text(
        json.dumps(doc, indent=2, default=str), encoding="utf-8")
    (OUT / "manifest_openaq_multicity.json").write_text(
        json.dumps(record, indent=2, default=str), encoding="utf-8")

    lines = [
        "# Dataset card - OpenAQ multi-city PM2.5 (baselines only)",
        "",
        f"Generated: {doc['generated_at']}  ",
        "Status: **no model trained, none registered**. The series is too short and",
        "covariate-free for a learned model; only baselines were evaluated.",
        "",
        "## Stations",
        "",
        "| latitude | longitude | city labels |",
        "|---|---|---|",
    ]
    for s in doc["stations"]:
        lines.append(f"| {s['latitude']} | {s['longitude']} | {', '.join(s['cities'])} |")
    lines += ["", "Duplicate station aliases: "
              + (json.dumps(aliases) if aliases else "none") + ".", "",
              "## Locked-holdout baselines (60/20/20 per site, chronological rows)", "",
              "| model | n_test | MAE | RMSE | bias | R2 |", "|---|---|---|---|---|---|"]
    for name, entry in doc["models"].items():
        t = entry.get("test") or {}
        lines.append(f"| {name} | {t.get('n')} | {t.get('mae')} | {t.get('rmse')} | "
                     f"{t.get('bias')} | {t.get('r2')} |")
    lines += ["", "## Why no learned model", ""]
    lines += [f"- {r}" for r in doc["why_no_learned_model"]]
    lines += ["", "## Units / provenance", "",
              "- PM2.5 in ug/m3, OpenAQ v3 measurements, provenance `external_observation`.",
              "- Target is next-day PM2.5; lag1 persistence is the only defensible reference.",
              "", "## Reproduce", "", "```", "cd pern-ai",
              ".venv/Scripts/python.exe experiments/run_openaq_multicity_experiments.py",
              "```", ""]
    (OUT / "DATASET_CARD_openaq_multicity.md").write_text("\n".join(lines), encoding="utf-8")
    print(f"dataset {record['record_id']} -> run {run['run_id']} "
          f"test={run['result']['split']['n_test']}")
    print(f"artifacts -> {OUT}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
