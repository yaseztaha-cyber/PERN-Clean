"""Locked-holdout experiments on Sensor.Community PM series (read-only).

Run from ``pern-ai/``:

    .venv/Scripts/python.exe experiments/run_sensor_community_experiments.py

What it does
------------
1. Loads Sensor.Community pm25/pm10 from PostgreSQL (``external_readings``)
   through ``app.ml.external_readings`` (SELECT only, never writes).
2. Keeps only rows whose provenance is ``external_observation``.  The other
   Sensor.Community site in this DB has provenance ``unknown`` and constant
   placeholder values; it is reported, not trained on.
3. Runs locked-holdout experiments (temporal split, no random rows):
   - ``hourly_primary``: the pre-registered hourly configuration,
   - ``hourly_minimal``: lag-1 only, the largest configuration that still has
     locked-test rows on this series (explicitly labeled as not evidence),
   - ``daily_collapse_check``: the original daily features, to show why the
     hourly grid is needed at all.
4. Writes one JSON per experiment plus a dataset snapshot CSV, a DB audit and
   a model card.  Nothing is promoted: ``model_registry`` is left untouched.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import sys
import warnings
from datetime import datetime, timezone
from pathlib import Path

import pandas as pd

# sklearn 1.9 + joblib emits this on every parallel fit; it is noise here.
warnings.filterwarnings(
    "ignore", message=".*sklearn.utils.parallel.delayed.*should be used with.*")

HERE = Path(__file__).resolve().parent
PERN_AI = HERE.parent
sys.path.insert(0, str(PERN_AI))

from app.ml.external_readings import (  # noqa: E402
    load_external_series,
    read_database_url,
    site_summary,
)
from app.model_lab import audit_db, dataset_stats, run_temporal_experiment  # noqa: E402

PROVENANCE_ALLOWLIST = ("external_observation",)

# Pre-registered hourly configuration: 1 h ahead, 24 h season, lags 1 h/24 h,
# trailing 24 h mean requiring at least 8 observed hours, split at row
# quantiles because the series has multi-day gaps.
PRIMARY = dict(freq="h", horizon=1, season=24, lag_steps=(1, 24),
               roll_steps=(24,), roll_min_periods=8, split_by="rows")
# Same protocol, minimal feature set (lag-1 only).  Included because it is the
# only configuration with any locked-test rows; not evidence of skill.
MINIMAL = dict(freq="h", horizon=1, season=24, lag_steps=(1,), roll_steps=(),
               split_by="rows")
# Original daily defaults: shows the series collapses to ~32 daily slots and
# the 30-day rolling feature leaves no usable training rows.
DAILY = dict(freq="D", horizon=1, season=7, split_by="rows")

EXPERIMENT_NOTES = {
    "hourly_primary": "pre-registered configuration: 1 h ahead, 24 h season, "
                      "1 h/24 h lags, trailing 24 h mean with >= 8 observed hours.",
    "hourly_minimal": "minimal feature set (lag-1 only); the only configuration "
                      "with locked-test rows on this series - not evidence of skill.",
    "daily_collapse_check": "original daily defaults; demonstrates the collapse to "
                            "~32 daily slots and zero usable training rows.",
}


def frame_hash(df: pd.DataFrame, config: dict) -> str:
    """Content hash of the dataset rows + the experiment configuration."""
    h = hashlib.sha256()
    h.update(json.dumps(config, sort_keys=True, default=str).encode("utf-8"))
    for row in df.sort_values(["latitude", "longitude", "ts"]).itertuples(index=False):
        h.update(f"{row.ts.isoformat()}|{row.latitude:.6f}|"
                 f"{row.longitude:.6f}|{row.target:.6f};".encode())
    return h.hexdigest()


def jsonable(obj):
    return json.loads(json.dumps(obj, default=lambda o: o.item() if hasattr(o, "item") else str(o)))


def run_config(df: pd.DataFrame, parameter: str, label: str, config: dict,
               out_dir: Path) -> dict:
    cfg = dict(config)
    horizon = cfg.pop("horizon")
    result, _preds, _fitted, _data = run_temporal_experiment(
        df, "target", horizon, **cfg)
    doc = {
        "experiment": f"sensor_community_{parameter}_{label}",
        "label": label,
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "status": "experimental - not registered, not promoted",
        "dataset": {
            "source_type": "sensor_community",
            "parameter": parameter,
            "provenance_allowlist": list(PROVENANCE_ALLOWLIST),
            "sites": site_summary(df),
            "stats": dataset_stats(df, "target"),
            "artifact_hash_sha256": frame_hash(df, cfg),
        },
        "config": {"horizon": horizon, **cfg},
        "split": result["split"],
        "models": result["models"],
        "selected_by_calib_rmse": result["selected_by_calib_rmse"],
        "selected_refit_test": result["selected_refit_test"],
        "note": result.get("note"),
    }
    doc = jsonable(doc)
    (out_dir / f"{doc['experiment']}.json").write_text(
        json.dumps(doc, indent=2), encoding="utf-8")
    return doc


def metric_table(doc: dict) -> str:
    rows = ["| model | kind | n_test | MAE | RMSE | MASE | bias | R2 | interval 90% cov. |",
            "|---|---|---|---|---|---|---|---|---|"]
    for name, entry in doc["models"].items():
        test = entry.get("test") or {}
        interval = entry.get("test_interval") or {}
        kind = "baseline" if entry.get("kind") == "baseline" else "candidate"
        cells = [name, kind, str(test.get("n"))]
        for key in ("mae", "rmse", "mase", "bias", "r2"):
            value = test.get(key)
            cells.append("-" if value is None else f"{value:.4g}")
        coverage = interval.get("coverage")
        cells.append("-" if coverage is None else f"{coverage:.2f}")
        rows.append("| " + " | ".join(cells) + " |")
    return "\n".join(rows)


def render_model_card(docs: dict, audit_summary: dict, out_dir: Path) -> str:
    lines = [
        "# Model card - Sensor.Community PM 1-hour-ahead forecasting",
        "",
        f"Generated: {datetime.now(timezone.utc).isoformat()}  ",
        "Status: **experimental, not registered, not promoted**. "
        "`model_registry` was left untouched.",
        "",
        "## Dataset",
        "",
        "Source: `external_readings` (PostgreSQL, read-only), `source_type = "
        "'sensor_community'`. `observed_at` is NULL on every row of this source, "
        "so the ingestion `timestamp` is used as the observation time. "
        "Provenance filter: `external_observation` only.",
        "",
    ]
    any_doc = next(iter(docs.values()))
    lines += ["| site | n | span | median gap (h) | distinct values | provenance |",
              "|---|---|---|---|---|---|"]
    for s in any_doc["dataset"]["sites"]:
        prov = ", ".join(f"{k}:{v}" for k, v in s["provenance"].items())
        lines.append(f"| {s['latitude']}, {s['longitude']} | {s['n']} | "
                     f"{s['ts_min']} -> {s['ts_max']} | {s['median_gap_hours']} | "
                     f"{s['distinct_target_values']} | {prov} |")
    lines += [
        "",
        "Data-quality findings (audited, not hidden):",
        "",
        "- The excluded site 30.0444, 31.2357 has 106 rows with constant "
        "`pm25 = 43.5` and `pm10 = 65` and provenance `unknown`: a placeholder / "
        "backfill stream, not usable as a training target.",
        "- The real station appears under two longitudes: 31.424 (pm-bearing "
        "rows) and 31.426 (8 rows with only temperature/pressure).",
        "- Coverage is clustered with multi-day gaps, so calendar-span splits "
        "put calibration/test inside empty gaps; the experiments split at "
        "chronological row quantiles instead (still strictly ordered in time).",
        "- The database is live (backend and pern-ai are running), so counts "
        "drift between runs; the dataset snapshot CSV and artifact hash pin "
        "what was actually used.",
        "",
        "## Protocol",
        "",
        "- Locked temporal holdout per site: first 60% of origins = train, next "
        "20% = calibration, last 20% = locked test. Never a random row split.",
        "- Features at origin `t` use only data timestamped `<= t` (trailing "
        "lags/rolling means, calendar terms) plus the target calendar. No "
        "same-time target covariates.",
        "- Baselines: persistence, seasonal-naive, climatology, anomaly "
        "persistence. Candidates: ridge, random forest, histogram gradient "
        "boosting, LightGBM. Candidate selection is by calibration RMSE, then "
        "refit on train+calibration and evaluated once on the locked test.",
        "- MASE denominator and climatology are fitted on the train slice only.",
        "- 90% intervals are split-conformal, calibrated on the calibration slice.",
        "",
        "## Experiments",
        "",
    ]
    for name, doc in docs.items():
        split = doc["split"]
        lines += [
            f"### {doc['experiment']}",
            "",
            EXPERIMENT_NOTES.get(doc.get("label"), ""),
            "",
            f"Config: `{json.dumps(doc['config'], sort_keys=True)}`  ",
            f"Artifact hash: `{doc['dataset']['artifact_hash_sha256']}`  ",
            f"Split: train={split['n_train']} calib={split['n_calib']} "
            f"test={split['n_test']} (dropped for missing features: "
            f"{split['dropped_missing_feature_rows']})  ",
            f"Test origins: {split.get('test_origin_min')} -> {split.get('test_origin_max')}",
            "",
        ]
        if doc.get("note"):
            lines += [f"**{doc['note']}**", ""]
        lines += [metric_table(doc), ""]
    lines += [
        "## Virtual-sensor audit",
        "",
        f"- `virtual_sensors` table: {audit_summary.get('virtual_sensors_total')} rows, "
        "all external-source registry entries: "
        + ", ".join(f"{k} x{v}" for k, v in
                    (audit_summary.get("virtual_sensors_by_source") or {}).items()) + ".",
        "- Every `external_readings` row has `virtual_sensor_id = NULL`, so no "
        "external reading is linked to any registry entry.",
        "- Mask-and-recompute pairing against the 1368 physical readings: "
        f"eligible pairs = {audit_summary.get('eligible_pairs_total')} for all 6 "
        "estimators (no reading contains the exact target key plus every exact "
        "estimator input; the `mq135_raw` alias never applies because `mq` is "
        "absent).",
        "",
        "## Honest conclusion",
        "",
        "- This series is too short and too gappy for credible training or "
        "evaluation. No configuration has more than 6 locked-test rows, and the "
        "primary configuration has none.",
        "- The only defensible statement is negative: at hourly resolution the "
        "daily pipeline collapses to zero usable rows, and even at hourly "
        "resolution the locked test set is too small to distinguish candidates "
        "from baselines.",
        "- No model is registered, promoted or served. `model_registry` stays empty.",
        "",
        "## Reproduce",
        "",
        "```",
        "cd pern-ai",
        ".venv/Scripts/python.exe experiments/run_sensor_community_experiments.py",
        "```",
        "",
        f"Artifacts written to `{out_dir}`.",
    ]
    return "\n".join(lines) + "\n"


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--database-url", default=None,
                        help="defaults to DATABASE_URL or pern-backend/.env")
    parser.add_argument("--out-dir", default=str(HERE))
    parser.add_argument("--skip-db-audit", action="store_true")
    args = parser.parse_args()
    out = Path(args.out_dir)
    out.mkdir(parents=True, exist_ok=True)
    url = args.database_url or read_database_url()
    if not url:
        print("DATABASE_URL not found", file=sys.stderr)
        return 2

    docs: dict[str, dict] = {}
    for parameter in ("pm25", "pm10"):
        raw = load_external_series(parameter=parameter, database_url=url)
        raw.to_csv(out / f"sensor_community_{parameter}_series.csv", index=False)
        real = raw[raw["provenance"].isin(PROVENANCE_ALLOWLIST)].reset_index(drop=True)
        print(f"[{parameter}] raw={len(raw)} real={len(real)} "
              f"sites={real.groupby(['latitude', 'longitude']).ngroups}")
        for label, config in (("hourly_primary", PRIMARY),
                              ("hourly_minimal", MINIMAL),
                              ("daily_collapse_check", DAILY)):
            docs[f"{parameter}_{label}"] = run_config(real, parameter, label, config, out)
            d = docs[f"{parameter}_{label}"]
            print(f"  {label}: train={d['split']['n_train']} "
                  f"calib={d['split']['n_calib']} test={d['split']['n_test']} "
                  f"selected={d['selected_by_calib_rmse']}")

    audit_summary: dict = {}
    if not args.skip_db_audit:
        audit = audit_db(url)
        (out / "db_audit.json").write_text(json.dumps(jsonable(audit), indent=2),
                                          encoding="utf-8")
        if audit.get("available"):
            pairs = audit.get("virtual_sensor_pairs") or {}
            audit_summary = {
                "virtual_sensors_total": sum(
                    r.get("n", 0) for r in audit.get("virtual_sensors_table") or []),
                "virtual_sensors_by_source": {
                    r.get("source_type"): r.get("n")
                    for r in audit.get("virtual_sensors_table") or []},
                "virtual_sensor_rows": audit.get("virtual_sensors_rows"),
                "external_readings_with_virtual_sensor_id":
                    audit.get("external_virtual_sensor_id_nonnull"),
                "physical_rows_total": audit.get("physical_rows_total"),
                "pairs": pairs,
                "eligible_pairs_total": sum(
                    v.get("eligible_pairs", 0) for v in pairs.values()),
                "conclusion": (
                    "0 eligible mask-and-recompute pairs: the physical payloads "
                    "never contain an estimator target key together with all of "
                    "its exact input keys. virtual_sensors rows are external "
                    "source registry entries, not device-level estimators, and "
                    "external_readings.virtual_sensor_id is NULL everywhere."
                    if sum(v.get("eligible_pairs", 0) for v in pairs.values()) == 0
                    else "eligible pairs found - inspect pairs before any use"),
            }
            (out / "virtual_sensor_audit.json").write_text(
                json.dumps(jsonable(audit_summary), indent=2), encoding="utf-8")
            print(f"virtual sensor eligible pairs: "
                  f"{audit_summary['eligible_pairs_total']}")

    card = render_model_card(docs, audit_summary, out)
    (out / "MODEL_CARD_sensor_community_pm.md").write_text(card, encoding="utf-8")
    print(f"model card written to {out / 'MODEL_CARD_sensor_community_pm.md'}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
