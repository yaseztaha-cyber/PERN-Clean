"""Reproducibility check for the recorded Sensor.Community PM experiments.

Re-runs the three locked configurations of
``run_sensor_community_experiments.py`` on the *pinned dataset snapshots*
(``sensor_community_{pm25,pm10}_series.csv``, the exact frames the recorded
JSONs were produced from) and compares split sizes, model metrics and the
artifact content hash against the recorded JSONs.  Nothing is overwritten:
the originals stay untouched and the report is written to
``experiments/repro_check/report.json``.

Run from ``pern-ai/``:

    .venv/Scripts/python.exe experiments/repro_check.py
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

import numpy as np
import pandas as pd

HERE = Path(__file__).resolve().parent
PERN_AI = HERE.parent
sys.path.insert(0, str(PERN_AI))
sys.path.insert(0, str(HERE))

from app.model_lab import run_temporal_experiment  # noqa: E402
from run_sensor_community_experiments import (  # noqa: E402
    DAILY,
    MINIMAL,
    PRIMARY,
    PROVENANCE_ALLOWLIST,
    frame_hash,
)

CONFIGS = {"hourly_primary": PRIMARY, "hourly_minimal": MINIMAL,
           "daily_collapse_check": DAILY}
OUT = HERE / "repro_check"
# Numeric tolerance: exact same code + data must match to float rounding;
# a small epsilon absorbs platform/library last-bit differences.
RTOL = 1e-6
ATOL = 1e-6


def load_snapshot(parameter: str) -> pd.DataFrame:
    raw = pd.read_csv(HERE / f"sensor_community_{parameter}_series.csv")
    raw["ts"] = pd.to_datetime(raw["ts"])
    real = raw[raw["provenance"].isin(PROVENANCE_ALLOWLIST)].reset_index(drop=True)
    return real


def diff_metrics(recorded: dict, fresh: dict, path: str = "") -> list[dict]:
    """Recursively compare two metric trees; returns mismatches beyond tolerance."""
    out = []
    if isinstance(recorded, dict) and isinstance(fresh, dict):
        for key in sorted(set(recorded) | set(fresh)):
            out += diff_metrics(recorded.get(key), fresh.get(key), f"{path}.{key}")
        return out
    if isinstance(recorded, (int, float)) and isinstance(fresh, (int, float)) \
            and not isinstance(recorded, bool) and not isinstance(fresh, bool):
        if not np.isclose(float(recorded), float(fresh), rtol=RTOL, atol=ATOL):
            out.append({"path": path, "recorded": recorded, "fresh": fresh})
        return out
    if recorded != fresh:
        out.append({"path": path, "recorded": recorded, "fresh": fresh})
    return out


def main() -> int:
    OUT.mkdir(parents=True, exist_ok=True)
    report = {"tolerance": {"rtol": RTOL, "atol": ATOL},
              "source": "pinned CSV snapshots in experiments/",
              "experiments": {}}
    verdicts = []
    for parameter in ("pm25", "pm10"):
        df = load_snapshot(parameter)
        print(f"[{parameter}] snapshot rows (external_observation) = {len(df)}")
        for label, config in CONFIGS.items():
            name = f"sensor_community_{parameter}_{label}"
            recorded = json.loads(
                (HERE / f"{name}.json").read_text(encoding="utf-8"))
            cfg = dict(config)
            horizon = cfg.pop("horizon")
            result, _preds, _fitted, _data = run_temporal_experiment(
                df.copy(), "target", horizon, **cfg)
            fresh_hash = frame_hash(df, cfg)
            rec_hash = recorded["dataset"]["artifact_hash_sha256"]
            rec_split = recorded["split"]
            split_mismatch = {
                k: [rec_split.get(k), result["split"].get(k)]
                for k in ("n_train", "n_calib", "n_test") if rec_split.get(k) != result["split"].get(k)
            }
            mismatches = diff_metrics(recorded["models"], result["models"])
            # compare selection too
            if recorded.get("selected_by_calib_rmse") != result.get("selected_by_calib_rmse"):
                mismatches.append({"path": ".selected_by_calib_rmse",
                                   "recorded": recorded.get("selected_by_calib_rmse"),
                                   "fresh": result.get("selected_by_calib_rmse")})
            ok = (fresh_hash == rec_hash and not split_mismatch and not mismatches)
            verdict = "reproduced" if ok else "differs"
            verdicts.append(ok)
            report["experiments"][name] = {
                "verdict": verdict,
                "artifact_hash_recorded": rec_hash,
                "artifact_hash_fresh": fresh_hash,
                "artifact_hash_match": fresh_hash == rec_hash,
                "split_mismatch": split_mismatch,
                "n_metric_mismatches": len(mismatches),
                "metric_mismatches_sample": mismatches[:10],
                "selected_by_calib_rmse": result.get("selected_by_calib_rmse"),
                "note": result.get("note"),
            }
            print(f"  {label}: {verdict} hash_match={fresh_hash == rec_hash} "
                  f"split_mismatch={split_mismatch or '{}'} "
                  f"metric_mismatches={len(mismatches)}")
    report["all_reproduced"] = bool(verdicts) and all(verdicts)
    (OUT / "report.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(f"report -> {OUT / 'report.json'}  all_reproduced={report['all_reproduced']}")
    return 0 if report["all_reproduced"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
