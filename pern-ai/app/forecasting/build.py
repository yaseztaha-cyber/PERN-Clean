"""Build the multi-variable forecast artifact from labeled history CSVs.

Usage (from ``pern-ai/``)::

    python -m app.forecasting.build \
        --dataset data/real_history_3y.csv --dataset data/air_labeled.csv \
        --out models/forecast_multivariate.joblib

Each variable record carries the same horizon tables the served temperature
engine reads (``app/ml/forecast.py``): per-site harmonic climate normals,
fitted anomaly-persistence rho, conditional-conformal qhats and held-out
evaluation metrics.  Variables whose history does not span a year (the air
track is ~4 months) are fit as persistence + grouped-conformal instead of
climatology-anomaly, and every skipped horizon is recorded with its reason.
Nothing is invented: a horizon only exists when enough real pairs were fit.
"""
from __future__ import annotations

import argparse
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import pandas as pd

DEFAULT_HORIZONS = (1, 7, 30)
CALIB_FRAC = 0.6
ALPHA = 0.1
HARMONICS = 3
ANOMALY_WINDOW = 1
MIN_ROWS_PER_SITE = 40
MIN_PAIRS = 60
MIN_BIN = 20
# A harmonic normal needs a year to identify the seasonal cycle; below this
# the record is fit as persistence instead of pretending to know the season.
CLIMATOLOGY_MIN_SPAN_DAYS = 300
# Fraction of calibration pairs (most recent by target date) used to check
# and inflate the calibrated widths, mirroring the anomaly pipeline.
HOLDOUT_FRAC = 0.3
HOLDOUT_TARGET = 0.90


def _site_series(frame, column, min_rows, max_horizon):
    """[(coord, dates, values)] in frame order, NaNs dropped per site."""
    frame = frame.sort_values("ts")
    out = []
    for (lat, lon), grp in frame.groupby(["latitude", "longitude"], sort=False):
        vals = grp[column].to_numpy(dtype=float)
        dates = grp["ts"].to_numpy()
        keep = np.isfinite(vals)
        vals, dates = vals[keep], dates[keep]
        if len(vals) >= max(int(min_rows), int(max_horizon) + 2):
            out.append(((float(lat), float(lon)), dates, vals))
    return out


def _split_pairs(sites, h, calib_frac=CALIB_FRAC):
    """Per-site chronological calibration/evaluation pairs, like the P4 build."""
    cal, ev = [], []
    for i, (_, vals) in enumerate(sites):
        pairs = list(range(len(vals) - h))
        n_cal = int(len(pairs) * calib_frac)
        cal.extend((i, j, j + h) for j in pairs[:n_cal])
        ev.extend((i, j, j + h) for j in pairs[n_cal:])
    return cal, ev


def _normals(pred):
    """Picklable per-site ClimateNormals, the shape ForecastEngine rebuilds."""
    out = {}
    models = getattr(pred, "norm_model", None)
    if not getattr(pred, "norm_per_site", False):
        if models is not None:
            out["_pooled"] = {"coef": list(map(float, models.coef_)),
                              "std": list(map(float, models.std_)),
                              "n_harmonics": int(models.n_harmonics)}
        return out
    for si, model in (models or {}).items():
        if model is not None:
            out[str(si)] = {"coef": list(map(float, model.coef_)),
                            "std": list(map(float, model.std_)),
                            "n_harmonics": int(model.n_harmonics)}
    return out


def _naive_mae(sites, pairs):
    """MAE of the persistence forecast on the calibration pairs (MASE scale)."""
    errs = []
    for i, j, k in pairs:
        a, b = sites[i][1][k], sites[i][1][j]
        if np.isfinite(a) and np.isfinite(b):
            errs.append(abs(float(a) - float(b)))
    return float(np.mean(errs)) if errs else float("nan")


def _metrics(ev_actual, ev_center, naive_mae):
    from app.ml.metrics import mae, rmse  # noqa: PLC0415

    out = {
        "rmse": round(rmse(ev_actual, ev_center), 4),
        "mae": round(mae(ev_actual, ev_center), 4),
        "mase": None,
    }
    if np.isfinite(naive_mae) and naive_mae > 0:
        out["mase"] = round(mae(ev_actual, ev_center) / naive_mae, 4)
    return out


def _qhat(residuals, alpha=ALPHA):
    r = np.asarray(residuals, dtype=float)
    r = r[np.isfinite(r)]
    if len(r) == 0:
        return None
    level = min(1.0, float(np.ceil((len(r) + 1) * (1 - alpha))) / len(r))
    return float(np.quantile(r, level))


def _month_qhats(residuals, months, alpha=ALPHA, min_bin=MIN_BIN):
    qhats = {}
    residuals = np.asarray(residuals, float)
    months = np.asarray(months, int)
    for month in np.unique(months):
        r = residuals[months == month]
        if len(r) >= min_bin:
            qhats[f"m{int(month):02d}"] = _qhat(r, alpha)
    return qhats


def _anomaly_record(sites, h, cal_pairs, ev, alpha=ALPHA):
    """Climatology-anomaly center + conditional-conformal table + metrics."""
    from eval_horizons import build_center, conditional_calibration  # noqa: PLC0415

    anomaly = build_center(
        "anomaly", sites, cal_pairs,
        anomaly_normal="harmonic", anomaly_per_site=True,
        anomaly_harmonics=HARMONICS, anomaly_window=ANOMALY_WINDOW,
        anomaly_rho_per_site=True,
    )
    normals = _normals(anomaly)
    if getattr(anomaly, "norm_per_site", False):
        missing = [si for si in range(len(sites)) if str(si) not in normals]
        if missing:
            raise ValueError(f"no normal fitted for sites {missing}")

    cal_center = np.array([anomaly(i, j, k) for i, j, k in cal_pairs], float)
    cal_y = np.array([sites[i][1][k] for i, _, k in cal_pairs], float)
    keep = np.isfinite(cal_center) & np.isfinite(cal_y)
    if keep.sum() < MIN_PAIRS:
        raise ValueError(f"only {int(keep.sum())} finite calibration rows")
    cal_pairs = [p for p, ok in zip(cal_pairs, keep) if ok]
    cal_center, cal_y = cal_center[keep], cal_y[keep]

    ev_center = np.array([anomaly(i, j, k) for i, j, k in ev], float)
    ev_actual = np.array([sites[i][1][k] for i, _, k in ev], float)
    ev_keep = np.isfinite(ev_actual) & np.isfinite(ev_center)
    if not ev_keep.any():
        raise ValueError("no finite evaluation rows")
    ev = [p for p, ok in zip(ev, ev_keep) if ok]
    ev_center, ev_actual = ev_center[ev_keep], ev_actual[ev_keep]

    # h=0 disables the temperature-specific width cap inside eval_horizons
    # (it keys off h in (1, 7)); the generic calibration is what we want for
    # every other variable.
    lower, upper, cm = conditional_calibration(
        sites, anomaly, cal_pairs, cal_center, cal_y, ev, ev_center, 0, alpha=alpha)
    ev_keep = np.isfinite(lower) & np.isfinite(upper)
    if not ev_keep.any():
        raise ValueError("calibration returned no finite interval")
    coverage = float(np.mean((ev_actual[ev_keep] >= lower[ev_keep])
                             & (ev_actual[ev_keep] <= upper[ev_keep])))
    return {
        "center": "anomaly",
        "rho": round(float(anomaly.rho), 4),
        "rho_by_site": {str(i): round(float(r), 4)
                        for i, r in (anomaly.rho_by_site or {}).items()},
        "anomaly_window": int(anomaly.anomaly_window),
        "normals": normals,
        "alpha_tuned": cm["alpha_tuned"],
        "inflation": cm["inflation"],
        "holdout_coverage": cm["holdout_coverage"],
        "n_bins": cm["n_bins"],
        "min_bin": cm["min_bin"],
        "vol_edges": cm["vol_edges"],
        "anom_edges": cm["anom_edges"],
        "qhats": cm["qhats"],
        "month_fallback": cm["month_fallback"],
        "global_fallback": cm["global_fallback"],
        "coverage": round(coverage, 4),
        "interval_width": round(float(np.mean(upper[ev_keep] - lower[ev_keep])), 3),
        "target_std": round(float(np.std(ev_actual[ev_keep])), 4),
        "n_cal": int(len(cal_pairs)),
        "n_ev": int(len(ev_actual)),
        **_metrics(ev_actual[ev_keep], ev_center[ev_keep], _naive_mae(sites, cal_pairs)),
    }


def _persistence_record(sites, h, cal_pairs, ev, alpha=ALPHA):
    """Persistence center + month-grouped split-conformal width + metrics."""
    rows = []
    for i, j, k in cal_pairs:
        y0, y1 = sites[i][1][j], sites[i][1][k]
        if np.isfinite(y0) and np.isfinite(y1):
            target = pd.Timestamp(sites[i][0][k])
            rows.append((target, abs(float(y1) - float(y0)), target.month))
    if len(rows) < MIN_PAIRS:
        raise ValueError(f"only {len(rows)} finite calibration pairs")
    rows.sort(key=lambda r: r[0])
    n_hold = int(len(rows) * HOLDOUT_FRAC)
    fit, hold = rows[:len(rows) - n_hold], rows[len(rows) - n_hold:]

    fit_res = np.array([r[1] for r in fit])
    qhats = _month_qhats(fit_res, np.array([r[2] for r in fit]), alpha=alpha)
    global_qhat = _qhat(fit_res, alpha)
    if global_qhat is None:
        raise ValueError("no finite residuals")

    def width(month):
        return qhats.get(f"m{month:02d}", global_qhat)

    inflation = 1.0
    hold_cov = float("nan")
    if len(hold) >= MIN_BIN:
        hold_res = np.array([r[1] for r in hold])
        hold_widths = np.array([width(r[2]) for r in hold])
        hold_cov = float(np.mean(hold_res <= hold_widths))
        if hold_cov < HOLDOUT_TARGET:
            needed = _qhat(hold_res, alpha)
            if needed is not None:
                inflation = max(1.0, float(needed) / max(float(global_qhat), 1e-9))
        hold_cov = float(np.mean(hold_res <= hold_widths * inflation))

    ev_res, ev_months, ev_center, ev_actual = [], [], [], []
    for i, j, k in ev:
        y0, y1 = sites[i][1][j], sites[i][1][k]
        if np.isfinite(y0) and np.isfinite(y1):
            ev_res.append(abs(float(y1) - float(y0)))
            ev_months.append(pd.Timestamp(sites[i][0][k]).month)
            ev_center.append(float(y0))
            ev_actual.append(float(y1))
    if not ev_res:
        raise ValueError("no finite evaluation rows")
    ev_res = np.array(ev_res)
    ev_widths = np.array([width(m) for m in ev_months]) * inflation
    coverage = float(np.mean(ev_res <= ev_widths))
    return {
        "center": "persistence",
        "qhats": qhats,
        "global_fallback": global_qhat,
        "alpha_tuned": alpha,
        "inflation": round(inflation, 4),
        "holdout_coverage": None if not np.isfinite(hold_cov) else round(hold_cov, 4),
        "coverage": round(coverage, 4),
        "interval_width": round(float(2.0 * np.mean(ev_widths)), 3),
        "target_std": round(float(np.std(ev_actual)), 4),
        "n_cal": len(rows),
        "n_ev": len(ev_res),
        **_metrics(np.array(ev_actual), np.array(ev_center), _naive_mae(sites, cal_pairs)),
    }


def _site_spans(sites):
    spans = []
    for _, dates, _ in sites:
        if len(dates) >= 2:
            spans.append((pd.Timestamp(dates[-1]) - pd.Timestamp(dates[0])).days)
    return float(np.median(spans)) if spans else 0.0


def build_artifact(datasets, variables=None, horizons=DEFAULT_HORIZONS, alpha=ALPHA,
                   max_sites=None, min_pairs=MIN_PAIRS,
                   climatology_min_span_days=CLIMATOLOGY_MIN_SPAN_DAYS):
    """Fit one record per variable from labeled frames {name: DataFrame}.

    A variable is built from the first dataset that carries its column.  It is
    only added to the artifact when at least one horizon could be fit; skipped
    horizons carry their reason in ``unsupported_horizons``.
    """
    from app.forecasting.tasks import TASKS, task_spec  # noqa: PLC0415

    horizons = tuple(int(h) for h in horizons)
    max_horizon = max(horizons)
    wanted = [str(v).lower() for v in variables] if variables else list(TASKS)
    out_vars = {}
    for name in wanted:
        spec = task_spec(name)
        if spec is None or spec.variable in out_vars:
            continue
        column = spec.variable
        dataset_name, frame = None, None
        for ds_name, df in datasets.items():
            if column in df.columns and df[column].notna().any():
                dataset_name, frame = ds_name, df
                break
        if frame is None:
            continue
        work = frame[["ts", "latitude", "longitude", column]].dropna(
            subset=[column]).copy()
        work["ts"] = pd.to_datetime(work["ts"])
        series = _site_series(work, column, MIN_ROWS_PER_SITE, max_horizon)
        if max_sites:
            series = series[:int(max_sites)]
        if not series:
            continue
        sites = [(dates, vals) for _, dates, vals in series]

        span = _site_spans(series)
        mode = "anomaly" if span >= climatology_min_span_days else "persistence"
        limitations = []
        if mode == "persistence":
            limitations.append(
                f"history spans {span:.0f} days; seasonal normals need "
                f">= {climatology_min_span_days}, so the center is persistence "
                "with a split-conformal width")
        record = {
            "unit": spec.unit,
            "dataset": dataset_name,
            "center": mode,
            "n_sites": len(sites),
            "data_span": [str(pd.Timestamp(min(s[1][0] for s in series))),
                          str(pd.Timestamp(max(s[1][-1] for s in series)))],
            "sites": [{"latitude": la, "longitude": lo}
                      for (la, lo), _, _ in series],
            "horizons": {},
            "unsupported_horizons": {},
            "limitations": limitations,
        }

        for h in horizons:
            cal_pairs, ev = _split_pairs(sites, h)
            if len(cal_pairs) < min_pairs or len(ev) < min_pairs // 2:
                record["unsupported_horizons"][str(h)] = (
                    f"insufficient pairs for horizon {h} "
                    f"(cal {len(cal_pairs)}, eval {len(ev)}; need "
                    f"{min_pairs}/{min_pairs // 2})")
                continue
            try:
                if mode == "anomaly":
                    record["horizons"][str(h)] = _anomaly_record(
                        sites, h, cal_pairs, ev, alpha=alpha)
                else:
                    record["horizons"][str(h)] = _persistence_record(
                        sites, h, cal_pairs, ev, alpha=alpha)
            except (ValueError, KeyError) as exc:
                record["unsupported_horizons"][str(h)] = str(exc)
        # An interval that under-covers on held-out data is a real limitation
        # of the served result, not a number to hide in the metrics block.
        low = [(h, rec.get("coverage")) for h, rec in record["horizons"].items()
               if rec.get("coverage") is not None and rec["coverage"] < (1 - alpha) - 0.10]
        for h, coverage in low:
            limitations.append(
                f"h={h}: held-out coverage {coverage:.2f} is below nominal {1 - alpha:.2f}; "
                "the interval under-covers for this variable")
        if record["horizons"]:
            out_vars[spec.variable] = record
    return {
        "version": 1,
        "build_ts": datetime.now(timezone.utc).isoformat(),
        "config": {
            "alpha": alpha,
            "calib_frac": CALIB_FRAC,
            "harmonics": HARMONICS,
            "anomaly_window": ANOMALY_WINDOW,
            "min_pairs": min_pairs,
            "climatology_min_span_days": climatology_min_span_days,
        },
        "variables": out_vars,
    }


def _load_dataset(path):
    df = pd.read_csv(path)
    if "ts" not in df.columns:
        raise ValueError(f"{path} has no 'ts' column")
    for col in ("latitude", "longitude"):
        if col not in df.columns:
            raise ValueError(f"{path} has no '{col}' column")
    return df


def main(argv=None):
    import joblib  # noqa: PLC0415

    root = Path(__file__).resolve().parents[2]
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--dataset", action="append", default=None,
                    help="labeled CSV (repeatable); defaults to the bundled weather + air sets")
    ap.add_argument("--out", default=str(root / "models" / "forecast_multivariate.joblib"))
    ap.add_argument("--variables", default=None, help="comma-separated task/variable names")
    ap.add_argument("--horizons", default=",".join(str(h) for h in DEFAULT_HORIZONS))
    ap.add_argument("--max-sites", type=int, default=None)
    ap.add_argument("--alpha", type=float, default=ALPHA)
    args = ap.parse_args(argv)

    paths = args.dataset
    if not paths:
        defaults = [root / "data" / "real_history_3y.csv", root / "data" / "air_labeled.csv"]
        paths = [str(p) for p in defaults if p.exists()]
    datasets = {Path(p).name: _load_dataset(p) for p in paths}
    variables = [v.strip() for v in args.variables.split(",")] if args.variables else None
    horizons = tuple(int(h) for h in args.horizons.split(","))
    artifact = build_artifact(datasets, variables=variables, horizons=horizons,
                              alpha=args.alpha, max_sites=args.max_sites)
    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    joblib.dump(artifact, out)
    for variable, record in artifact["variables"].items():
        print(f"{variable:<14} horizons={sorted(record['horizons'])} "
              f"skipped={sorted(record['unsupported_horizons'])}")
    print(f"wrote -> {out}")
    return artifact


if __name__ == "__main__":
    main()
