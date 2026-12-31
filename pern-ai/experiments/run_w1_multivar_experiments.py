"""W1 cycle-8 additional forecast experiments (experimental, never promoted).

Run from ``pern-ai/``::

    .venv/Scripts/python.exe experiments/run_w1_multivar_experiments.py

Justification (from ``experiments/w1_data_audit.py`` output): the bundled
``data/real_history_5y.csv`` is a complete daily record (16 NASA POWER grid
sites x 1823 days, zero missingness in temperature/humidity/wind_speed/
precipitation), and ``data/air_labeled.csv`` is complete too (16 sites x 119
days with temperature/humidity/wind covariates alongside pm25/pm10/no2).
Those two facts support locked-holdout experiments for humidity, wind,
precipitation and the three air variables at horizon 1 day. The OpenAQ
multi-city PM2.5 series stays baseline-only (see
``experiments/run_openaq_multicity_experiments.py``): <=96 rows/site, no
covariates, duplicated station labels.

Protocol is delegated unchanged to ``app.model_lab.run_temporal_experiment``:
per-site chronological 60/20/20 train/calibration/locked-test splits (never
random), normals/rho/MASE fitted on train slices only, candidate selection
by calibration RMSE only, locked test scored once, split-conformal intervals
from the calibration slice. Target construction: the frame value column is
the same-day observation; ``horizon=1`` makes the target ``value(d+1)`` with
every feature from day ``d`` or earlier (same-day origin covariates, trailing
lags/rolling means, target calendar). The shipped ``target`` column of the
source CSVs (already next-day temperature) is dropped, never used as a
feature. Nothing is registered in any model registry and nothing is promoted:
outputs are JSON + markdown under ``experiments/w1_multivar/`` only.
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

from app.model_lab import run_temporal_experiment  # noqa: E402

OUT = HERE / "w1_multivar"
CANDIDATES = ("ridge", "random_forest", "hist_gb", "lightgbm")
WEATHER_VARS = ("humidity", "wind_speed", "precipitation")
AIR_VARS = ("pm25", "pm10", "no2")

LEAKAGE_GUARDS = [
    "Target is value(d+1); every feature is origin-day or trailing (lags/rolling) or target-calendar.",
    "Shipped next-day 'target' column of the source CSVs is dropped at frame build.",
    "Splits are per-site chronological row quantiles (60/20/20); never random.",
    "Normals, rho and the MASE denominator are fitted on train slices only.",
    "Candidate selection uses calibration RMSE only; the locked test is scored once.",
    "real_history_5y is NASA POWER (MERRA-2 reanalysis, 0.5 deg grid), not station observations.",
]


def _frame_weather() -> pd.DataFrame:
    df = pd.read_csv(PERN_AI / "data" / "real_history_5y.csv", parse_dates=["ts"])
    return df[["ts", "latitude", "longitude", "temperature", "temperature_max",
               "temperature_min", "humidity", "wind_speed", "precipitation"]]


def _frame_air() -> pd.DataFrame:
    df = pd.read_csv(PERN_AI / "data" / "air_labeled.csv", parse_dates=["ts"])
    return df[["ts", "latitude", "longitude", "temperature", "humidity",
               "wind_speed", "pm25", "pm10", "no2"]]


def _best(models: dict, kind: str):
    pool = {n: e["test"] for n, e in models.items()
            if (e.get("kind") == "baseline") == (kind == "baseline")
            and (e.get("test") or {}).get("rmse") is not None}
    if not pool:
        return None, None
    name = min(pool, key=lambda n: pool[n]["rmse"])
    return name, pool[name]


def _run(label: str, df: pd.DataFrame, target: str, config: dict) -> dict:
    result, _preds, _fitted, _data = run_temporal_experiment(
        df, target, horizon=1, candidates=CANDIDATES, **config)
    models = result["models"]
    best_base, base_m = _best(models, "baseline")
    best_cand, cand_m = _best(models, "candidate")
    doc = {
        "experiment": f"w1_multivar_{label}",
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "status": "experimental - not registered, not promoted",
        "task": {"target_column": target, "horizon_days": 1,
                 "target": f"next-day daily {target} (origin-day features)"},
        "leakage_guards": LEAKAGE_GUARDS,
        "config": config,
        "split": result["split"],
        "models": models,
        "selected_by_calib_rmse": result.get("selected_by_calib_rmse"),
        "selected_refit_test": result.get("selected_refit_test"),
        "best_baseline_on_locked_test": {"model": best_base, "test": base_m},
        "best_candidate_on_locked_test": {"model": best_cand, "test": cand_m},
        "note": result.get("note"),
    }
    doc = json.loads(json.dumps(doc, default=str))
    (OUT / f"exp_{label}_h1.json").write_text(json.dumps(doc, indent=2), encoding="utf-8")
    print(f"[{label}] train={doc['split']['n_train']} calib={doc['split']['n_calib']} "
          f"test={doc['split']['n_test']} selected={doc['selected_by_calib_rmse']} "
          f"best_base={best_base} best_cand={best_cand}", flush=True)
    return doc


def main() -> int:
    OUT.mkdir(parents=True, exist_ok=True)
    docs = {}
    weather = _frame_weather()
    aux_weather = {v: tuple(c for c in ("temperature", "temperature_max",
                                       "temperature_min", "humidity", "wind_speed",
                                       "precipitation") if c != v)
                   for v in WEATHER_VARS}
    zero_frac = {v: round(float((weather[v] == 0).mean()), 4) for v in WEATHER_VARS}
    for var in WEATHER_VARS:
        docs[var] = _run(var, weather, var, dict(
            freq="D", season=365, lag_steps=(1, 7), roll_steps=(7, 30),
            aux_cols=aux_weather[var], split_by="rows"))
    air = _frame_air()
    for var in AIR_VARS:
        docs[var] = _run(var, air, var, dict(
            freq="D", season=7, lag_steps=(1, 7), roll_steps=(7,),
            roll_min_periods=3,
            aux_cols=("temperature", "humidity", "wind_speed"), split_by="rows"))

    lines = [
        "# W1 multi-variable experiments (cycle 8, experimental)",
        "",
        f"Generated: {datetime.now(timezone.utc).isoformat()}  ",
        "Status: **experimental, not registered, not promoted**. Locked-holdout "
        "protocol from `app.model_lab` (chronological 60/20/20 per site).",
        "",
        f"Weather zero fractions (real_history_5y): `{json.dumps(zero_frac)}` "
        "(precipitation is zero-inflated: point-metric rankings alone are not "
        "evidence of skill; persistence/climatology remain the reference).",
        "",
        "| variable | best baseline (locked RMSE) | best candidate (locked RMSE) | "
        "selected by calib RMSE | candidate beats best baseline? |",
        "|---|---|---|---|---|",
    ]
    verdicts = {}
    for var, doc in docs.items():
        b = doc["best_baseline_on_locked_test"]
        c = doc["best_candidate_on_locked_test"]
        beats = (c["test"] is not None and b["test"] is not None
                 and c["test"]["rmse"] < b["test"]["rmse"])
        verdicts[var] = bool(beats)
        lines.append(
            f"| {var} | {b['model']} {b['test']['rmse'] if b['test'] else '-'} | "
            f"{c['model']} {c['test']['rmse'] if c['test'] else '-'} | "
            f"{doc['selected_by_calib_rmse']} | {'yes (descriptive only)' if beats else 'no'} |")
    lines += [
        "",
        "## Reading rule",
        "",
        "- A candidate only has descriptive interest when it beats the best "
        "baseline on the locked test AND was the pre-registered calibration "
        "pick. Neither condition alone promotes anything (see the NASA POWER "
        "T2M card: calibration-RMSE selection picked ridge, which then lost).",
        "- No entry was written to any model registry by this script. Promotion "
        "requires beating baselines robustly across temporal and spatial "
        "holdouts, which one run cannot establish.",
        "",
        "## Reproduce",
        "",
        "```",
        "cd pern-ai",
        ".venv/Scripts/python.exe experiments/run_w1_multivar_experiments.py",
        "```",
        "",
        f"Artifacts: `{OUT}` (one `exp_<var>_h1.json` per variable).",
        "",
    ]
    (OUT / "SUMMARY_w1_multivar.md").write_text("\n".join(lines), encoding="utf-8")
    print(json.dumps({"verdicts_candidate_beats_baseline": verdicts}, indent=1))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
