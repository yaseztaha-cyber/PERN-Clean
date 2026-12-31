"""Model Lab: locked-holdout forecasting experiments + DB/virtual-sensor audit.

Design rules (anti-leakage, enforced by construction):
- Temporal split only, per site: train (first 60% of the site timeline),
  calibration (next 20%), locked test (last 20%).  No random row splits.
- Features use only origin-time and earlier observations (lags/rolling means
  are trailing) plus the *target* calendar/climatology (known in advance).
  Same-day target covariates are never used as features: the ERA5 `nwp_mean`
  cache shipped with the served artifact is a reanalysis proxy, not an
  issued forecast, so candidate models here deliberately exclude it.
- Normals / climatology / rho / MASE denominators are fitted on the train
  slice only.  The candidate is selected by calibration RMSE, then refit on
  train+calibration and evaluated once on the locked test slice.
- Geographic holdout: whole sites excluded from train/calibration; their
  locked tail is the test set.  Site-specific normals degrade to pooled
  normals there (reported, not hidden).

Virtual-sensor audit mirrors the frontend estimator registry
(pern-frontend/src/lib/virtual-sensor-estimators/): mask-and-recompute
pairing requires the target key and every estimator input in the same
physical reading.  `mq` is the exact key the estimators read; `mq135_raw`
is counted only as a sensitivity alias.

Frequency: every experiment runs on a regular time grid.  ``freq="D"`` is the
default and keeps the original daily behavior; ``freq="h"`` evaluates hourly
series without collapsing them to one row per day.  ``horizon``, ``season``
and the lag/rolling window sizes are all counted in steps of ``freq``.
"""
from __future__ import annotations

import hashlib
import json
import os
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterable, Optional

import numpy as np
import pandas as pd

SITE_KEYS = ("latitude", "longitude")

# ---------------------------------------------------------------- metrics


def metric_block(y_true, y_pred, mase_denominator: Optional[float] = None) -> dict:
    y = np.asarray(y_true, dtype=float)
    p = np.asarray(y_pred, dtype=float)
    keep = np.isfinite(y) & np.isfinite(p)
    y, p = y[keep], p[keep]
    if len(y) == 0:
        return {"n": 0, "mae": None, "rmse": None, "bias": None,
                "mase": None, "r2": None}
    err = p - y
    mae = float(np.mean(np.abs(err)))
    rmse = float(np.sqrt(np.mean(err ** 2)))
    ss_tot = float(np.sum((y - y.mean()) ** 2))
    r2 = float(1.0 - np.sum(err ** 2) / ss_tot) if ss_tot > 0 else None
    mase = None
    if mase_denominator and np.isfinite(mase_denominator) and mase_denominator > 0:
        mase = float(mae / mase_denominator)
    return {"n": int(len(y)), "mae": round(mae, 4), "rmse": round(rmse, 4),
            "bias": round(float(np.mean(err)), 4),
            "mase": None if mase is None else round(mase, 4),
            "r2": None if r2 is None else round(r2, 4)}


def mase_denominator(series: dict, season: int) -> float:
    """MAE of one-step seasonal-naive on the given (train) series values.

    Values may be ``pd.Series`` indexed on the regular time grid (NaN gaps are
    skipped by aligning ``shift(season)`` on that grid, so seasonal pairs are
    always exactly ``season`` steps apart) or plain sequences.
    """
    errs = []
    for vals in series.values():
        if isinstance(vals, pd.Series):
            v = pd.to_numeric(vals, errors="coerce")
            ahead = v.shift(-int(season))
            keep = v.notna() & ahead.notna()
            errs.extend((ahead[keep] - v[keep]).abs().tolist())
            continue
        v = np.asarray(vals, dtype=float)
        if len(v) > season:
            a, b = v[season:], v[:-season]
            keep = np.isfinite(a) & np.isfinite(b)
            errs.extend(np.abs(a[keep] - b[keep]).tolist())
    return float(np.mean(errs)) if errs else float("nan")


def split_conformal_qhat(y_true, y_pred, coverage=0.90) -> float:
    """Finite-sample split-conformal |residual| quantile (calibration slice)."""
    y = np.asarray(y_true, float)
    p = np.asarray(y_pred, float)
    keep = np.isfinite(y) & np.isfinite(p)
    resid = np.abs(y[keep] - p[keep])
    if len(resid) == 0:
        return float("nan")
    n = len(resid)
    level = min(1.0, float(np.ceil((n + 1) * coverage) / n))
    return float(np.quantile(resid, level))


# ---------------------------------------------------------------- datasets


def file_sha256(path) -> str:
    return hashlib.sha256(open(path, "rb").read()).hexdigest()


def dataset_stats(df: pd.DataFrame, target_col: str = "target") -> dict:
    out: dict[str, Any] = {"rows": int(len(df)), "columns": list(df.columns)}
    if "ts" in df.columns:
        ts = pd.to_datetime(df["ts"])
        out["date_min"] = str(ts.min())
        out["date_max"] = str(ts.max())
        out["n_sites"] = int(df.groupby(list(SITE_KEYS)).ngroups) if "latitude" in df else None
        per_site = df.groupby(list(SITE_KEYS)).size()
        out["rows_per_site_min"] = int(per_site.min())
        out["rows_per_site_max"] = int(per_site.max())
        out["sites"] = [[float(a), float(b)] for a, b in per_site.index.tolist()]
        out["duplicated_site_ts"] = int(df.duplicated(subset=["ts", "latitude", "longitude"]).sum())
        # Frequency: median gap per site in days.
        gaps = []
        for _, g in df.sort_values("ts").groupby(list(SITE_KEYS), sort=False):
            d = pd.to_datetime(g["ts"]).diff().dt.total_seconds().dropna() / 86400.0
            gaps.extend(d.tolist())
        out["median_gap_days"] = float(np.median(gaps)) if gaps else None
    out["missing"] = {c: int(df[c].isna().sum()) for c in df.columns}
    out["missing_frac"] = {c: round(float(df[c].isna().mean()), 4) for c in df.columns}
    # Labeled-file convention check: target == next row's same-site value.
    if target_col in df.columns and "temperature" in df.columns and "ts" in df.columns:
        hits = tot = 0
        for _, g in df.sort_values("ts").groupby(list(SITE_KEYS), sort=False):
            nxt = g["temperature"].shift(-1)
            keep = nxt.notna() & g[target_col].notna()
            tot += int(keep.sum())
            hits += int(np.isclose(g.loc[keep, target_col], nxt[keep], atol=1e-6).sum())
        out["target_is_next_day_temperature_frac"] = (
            round(hits / tot, 4) if tot else None)
    return out


# ---------------------------------------------------------------- experiment


def _site_frames(df: pd.DataFrame, value_cols: list[str], freq: str = "D") -> dict:
    """Per-site frames reindexed to a regular ``freq`` grid.

    Timestamps are floored to the grid; several observations landing in the
    same slot are aggregated (mean for numeric columns, first otherwise).
    Gaps stay NaN and are never fabricated.
    """
    df = df.copy()
    df["ts"] = pd.to_datetime(df["ts"])
    offset = pd.tseries.frequencies.to_offset(freq)
    frames = {}
    for site, g in df.sort_values("ts").groupby(list(SITE_KEYS), sort=False):
        g = g.set_index("ts").sort_index()
        g.index = g.index.floor(offset)
        if g.index.has_duplicates:
            agg = {c: ("mean" if g[c].dtype.kind in "iufc" else "first")
                   for c in g.columns}
            g = g.groupby(level=0, sort=True).agg(agg)
        full = pd.date_range(g.index.min(), g.index.max(), freq=freq)
        g = g.reindex(full)
        g.index.name = "ts"
        for c in ("latitude", "longitude"):
            g[c] = site[0] if c == "latitude" else site[1]
        frames[site] = g
    return frames


def _candidate_factories(names: Iterable[str]) -> dict:
    from sklearn.ensemble import HistGradientBoostingRegressor, RandomForestRegressor
    from sklearn.linear_model import Ridge
    from sklearn.pipeline import Pipeline
    from sklearn.preprocessing import StandardScaler

    def lgbm(quantile=False):
        from lightgbm import LGBMRegressor
        kw = dict(n_estimators=300, learning_rate=0.05, num_leaves=31,
                  min_child_samples=20, random_state=0, verbose=-1, n_jobs=-1)
        if quantile:
            kw.update(objective="quantile", alpha=0.5)
        return LGBMRegressor(**kw)

    allf = {
        "ridge": lambda: Pipeline([("sc", StandardScaler()), ("m", Ridge(alpha=1.0))]),
        "random_forest": lambda: RandomForestRegressor(
            n_estimators=150, min_samples_leaf=2, n_jobs=-1, random_state=0),
        "hist_gb": lambda: HistGradientBoostingRegressor(
            max_iter=200, learning_rate=0.06, max_leaf_nodes=31,
            min_samples_leaf=20, random_state=0),
        "lightgbm": lambda: lgbm(False),
        "lightgbm_q50": lambda: lgbm(True),
    }
    return {n: allf[n] for n in names}


def run_temporal_experiment(df, target_col, horizon, aux_cols=(),
                            season=365, candidates=("ridge", "random_forest",
                                                     "hist_gb", "lightgbm"),
                            holdout_sites=None, train_frac=0.6, calib_frac=0.2,
                            freq="D", lag_steps=(1, 7), roll_steps=(7, 30),
                            roll_min_periods=None, min_site_obs=60,
                            split_by="time"):
    """One (target, horizon) locked-holdout experiment. See module docstring.

    ``freq`` is the regular time grid ("D" default, "h" for hourly series);
    ``horizon``, ``season`` and the lag/rolling window sizes are counted in
    steps of that frequency.  The defaults are the original daily features.
    ``roll_min_periods`` defaults to the full rolling window; a smaller value
    still only ever looks backwards.  ``split_by="rows"`` places the train /
    calibration / locked-test boundaries at chronological quantiles of the
    *observed* target timestamps (still strictly ordered in time) instead of
    quantiles of the calendar span, which matters for sparse, gappy series.
    """
    from app.ml.models import ClimateNormals, SeasonalClimatology

    step = pd.tseries.frequencies.to_offset(freq)
    step_ns = int(getattr(step, "nanos", 0) or 0)
    if step_ns <= 0:
        raise ValueError(f"freq must be a fixed-frequency offset, got {freq!r}")
    steps_per_day = 86400e9 / step_ns
    holdout_sites = {tuple(s) for s in (holdout_sites or [])}
    frames = _site_frames(df, [target_col], freq=freq)
    sites = sorted(frames.keys())
    bounds, fitted = {}, {}
    # Fit per-site seasonal machinery on each site's train slice only.  For
    # geographic holdout sites (and any site too short) fall back to pooled.
    pooled_rows, pooled_train_vals = [], {}
    per_site_train = {}
    for site in sites:
        g = frames[site]
        if split_by == "rows":
            obs = g.index[g[target_col].notna()]
            if len(obs) >= 3:
                t1 = obs[min(len(obs) - 1, max(1, int(len(obs) * train_frac)))]
                t2 = obs[min(len(obs) - 1,
                             max(2, int(len(obs) * (train_frac + calib_frac))))]
            else:
                t1 = t2 = g.index.min()
        else:
            span = int((g.index.max() - g.index.min()).value // step_ns) + 1
            t1 = g.index.min() + int(span * train_frac) * step
            t2 = g.index.min() + int(span * (train_frac + calib_frac)) * step
        bounds[site] = (g.index.min(), t1, t2, g.index.max())
        tr_series = g.loc[g.index < t1, target_col]
        per_site_train[site] = tr_series
        tr = tr_series.dropna()
        if site not in holdout_sites:
            for ts, v in tr.items():
                pooled_rows.append((float(ts.dayofyear), float(ts.year), float(v)))
            pooled_train_vals.setdefault("v", []).extend(tr.tolist())
    pooled_clim = SeasonalClimatology(doy_idx=0, window_days=15).fit(
        np.array([[r[0]] for r in pooled_rows]), np.array([r[2] for r in pooled_rows]))
    pooled_norm = ClimateNormals(doy_idx=0, year_idx=1, n_harmonics=3).fit(
        np.array([[r[0], r[1]] for r in pooled_rows]), np.array([r[2] for r in pooled_rows]))

    def clim_for(site):
        if site in holdout_sites or per_site_train[site].notna().sum() < min_site_obs:
            return pooled_clim
        key = ("clim", site)
        if key not in fitted:
            tr = per_site_train[site].dropna()
            X = np.array([[float(ts.dayofyear)] for ts in tr.index])
            fitted[key] = SeasonalClimatology(doy_idx=0, window_days=15).fit(X, tr.to_numpy(float))
        return fitted[key]

    def norm_for(site):
        if site in holdout_sites or per_site_train[site].notna().sum() < min_site_obs:
            return pooled_norm
        key = ("norm", site)
        if key not in fitted:
            tr = per_site_train[site].dropna()
            X = np.array([[float(ts.dayofyear), float(ts.year)] for ts in tr.index])
            fitted[key] = ClimateNormals(doy_idx=0, year_idx=1, n_harmonics=3).fit(X, tr.to_numpy(float))
        return fitted[key]

    def norm_val(site, ts):
        return float(norm_for(site).predict(np.array([[float(ts.dayofyear), float(ts.year)]]))[0])

    def clim_val(site, ts):
        return float(clim_for(site).predict(np.array([[float(ts.dayofyear)]]))[0])

    # Supervised rows: features strictly from origin-and-earlier + target calendar.
    recs: list[dict] = []
    for site in sites:
        g = frames[site]
        start, t1, t2, end = bounds[site]
        vals = g[target_col]
        lagged = {s: vals.shift(s) for s in lag_steps}
        rolled = {s: vals.rolling(
            s, min_periods=min(int(s), int(roll_min_periods)) if roll_min_periods else s).mean()
            for s in roll_steps}
        for origin in g.index:
            target_date = origin + int(horizon) * step
            if target_date > end or origin not in vals.index:
                continue
            y = vals.get(target_date, np.nan)
            y0 = vals.get(origin, np.nan)
            if not (np.isfinite(y) and np.isfinite(y0)):
                continue
            if site in holdout_sites:
                split = "test" if origin >= t2 else None
            elif origin < t1:
                split = "train"
            elif origin < t2:
                split = "calib"
            else:
                split = "test"
            if split is None:
                continue
            doy_t = float(target_date.dayofyear)
            n_org, n_tgt = norm_val(site, origin), norm_val(site, target_date)
            row = {
                "site_lat": float(site[0]), "site_lon": float(site[1]),
                "origin": origin, "target_date": target_date, "split": split,
                "y": float(y), "y_origin": float(y0),
                **{f"lag{s}": lagged[s].get(origin, np.nan) for s in lag_steps},
                **{f"roll{s}": rolled[s].get(origin, np.nan) for s in roll_steps},
                "anomaly_origin": float(y0 - n_org),
                "normal_target": n_tgt, "normal_origin": n_org,
                "clim_target": clim_val(site, target_date),
                "sin_doy_t": float(np.sin(2 * np.pi * doy_t / 365.25)),
                "cos_doy_t": float(np.cos(2 * np.pi * doy_t / 365.25)),
                "sin_doy_o": float(np.sin(2 * np.pi * float(origin.dayofyear) / 365.25)),
                "cos_doy_o": float(np.cos(2 * np.pi * float(origin.dayofyear) / 365.25)),
                "lat": float(site[0]), "lon": float(site[1]),
                "seasonal_naive": vals.get(target_date - int(season) * step, np.nan),
            }
            if steps_per_day > 1:  # sub-daily data: diurnal cycle is calendar-known
                for prefix, stamp in (("t", target_date), ("o", origin)):
                    frac = (stamp.hour + stamp.minute / 60.0) / 24.0
                    row[f"sin_hod_{prefix}"] = float(np.sin(2 * np.pi * frac))
                    row[f"cos_hod_{prefix}"] = float(np.cos(2 * np.pi * frac))
            for c in aux_cols:
                row[f"origin_{c}"] = g[c].get(origin, np.nan) if c in g.columns else np.nan
            recs.append(row)
    data = pd.DataFrame(recs)
    if data.empty:  # keep the baseline columns so empty runs still report honestly
        data = pd.DataFrame(columns=["site_lat", "site_lon", "origin", "target_date",
                                     "split", "y", "y_origin", "normal_origin",
                                     "normal_target", "clim_target", "seasonal_naive",
                                     "anomaly_origin"])
    feature_cols = [c for c in data.columns if c not in
                    {"site_lat", "site_lon", "origin", "target_date", "split", "y",
                     "y_origin", "normal_origin", "seasonal_naive", "normal_target"}]
    # clim_target is a legitimate known-in-advance feature; y_origin kept via lag0 below.
    feature_cols = ["y_origin"] + [c for c in feature_cols if c != "y_origin"]
    before = len(data)
    usable = data.dropna(subset=feature_cols).reset_index(drop=True)
    dropped = int(before - len(usable))
    data = usable

    def rows(split):
        return data[data["split"] == split]

    tr, ca, te = rows("train"), rows("calib"), rows("test")
    # rho (anomaly persistence) from train rows only.
    a = (tr["y"] - tr["normal_target"]).to_numpy(float)
    b = tr["anomaly_origin"].to_numpy(float)
    denom = float((b * b).sum())
    rho = float(np.clip((a * b).sum() / denom, 0.0, 1.05)) if denom > 0 else 0.0

    def baseline_preds(d):
        return {
            "persistence": d["y_origin"].to_numpy(float),
            "seasonal_naive": d["seasonal_naive"].to_numpy(float),
            "climatology": d["clim_target"].to_numpy(float),
            "anomaly_persistence": (d["normal_target"] + rho * d["anomaly_origin"]).to_numpy(float),
        }

    train_series = {s: per_site_train[s] for s in sites
                    if s not in holdout_sites}
    denom_mase = mase_denominator(train_series, season)

    factories = _candidate_factories(candidates) if (len(tr) and len(ca)) else {}
    models_out: dict[str, Any] = {}
    pred_long = []
    fitted_final: dict[str, Any] = {}
    # Baselines first (no fitting beyond train-slice seasonal machinery).
    base_roles = {"persistence": "baseline", "seasonal_naive": "baseline",
                  "climatology": "baseline", "anomaly_persistence": "baseline"}
    for name in base_roles:
        pc = baseline_preds(ca)[name] if len(ca) else np.array([])
        pt = baseline_preds(te)[name] if len(te) else np.array([])
        qhat = split_conformal_qhat(ca["y"], pc) if len(ca) else float("nan")
        entry = {"kind": "baseline",
                 "calib": metric_block(ca["y"], pc, denom_mase),
                 "test": metric_block(te["y"], pt, denom_mase)}
        if np.isfinite(qhat):
            lo, hi = pt - qhat, pt + qhat
            keep = np.isfinite(pt)
            entry["test_interval"] = {
                "coverage": round(float(np.mean((te["y"].to_numpy(float)[keep] >= lo[keep])
                                                 & (te["y"].to_numpy(float)[keep] <= hi[keep]))), 4)
                if keep.any() else None,
                "mean_width": round(float(np.mean(hi[keep] - lo[keep])), 4) if keep.any() else None,
                "qhat_calib": round(qhat, 4)}
        models_out[name] = entry
        for split_name, d, p in (("test", te, pt),):
            for (_, r), pv in zip(d.iterrows(), p):
                pred_long.append({"split_origin": str(r["origin"].date()),
                                  "target_date": str(r["target_date"].date()),
                                  "site_lat": float(r["site_lat"]), "site_lon": float(r["site_lon"]),
                                  "y_true": float(r["y"]), "model": name,
                                  "prediction": float(pv) if np.isfinite(pv) else np.nan})
    calib_rmse = {}
    for name, factory in factories.items():
        model = factory()
        model.fit(tr[feature_cols].to_numpy(float), tr["y"].to_numpy(float))
        pc = model.predict(ca[feature_cols].to_numpy(float)) if len(ca) else np.array([])
        pt = model.predict(te[feature_cols].to_numpy(float)) if len(te) else np.array([])
        calib_block = metric_block(ca["y"], pc, denom_mase)
        test_block = metric_block(te["y"], pt, denom_mase)
        calib_rmse[name] = calib_block["rmse"]
        qhat = split_conformal_qhat(ca["y"], pc) if len(ca) else float("nan")
        entry = {"kind": "candidate_train_only_metrics_as_selected",
                 "calib": calib_block, "test": test_block}
        if np.isfinite(qhat) and len(te):
            entry["test_interval"] = {
                "coverage": round(float(np.mean(
                    (te["y"].to_numpy(float) >= pt - qhat) & (te["y"].to_numpy(float) <= pt + qhat))), 4),
                "mean_width": round(float(2 * qhat), 4), "qhat_calib": round(qhat, 4)}
        models_out[name] = entry
        for (_, r), pv in zip(te.iterrows(), pt):
            pred_long.append({"split_origin": str(r["origin"].date()),
                              "target_date": str(r["target_date"].date()),
                              "site_lat": float(r["site_lat"]), "site_lon": float(r["site_lon"]),
                              "y_true": float(r["y"]), "model": name,
                              "prediction": float(pv)})
    selected = None
    if calib_rmse:
        selected = min((k for k, v in calib_rmse.items() if v is not None),
                       key=lambda k: calib_rmse[k], default=None)
    final_test = None
    if selected is not None:
        final = factories[selected]()
        both = pd.concat([tr, ca], ignore_index=True) if len(ca) else tr
        final.fit(both[feature_cols].to_numpy(float), both["y"].to_numpy(float))
        fitted_final[selected] = final
        pt_final = final.predict(te[feature_cols].to_numpy(float)) if len(te) else np.array([])
        # qhat stays the train-only model's calibration quantile (honest: the
        # refit model has seen calib, so its calib residuals are in-sample).
        qhat = split_conformal_qhat(
            ca["y"],
            # recompute train-only model calib preds were stored above; use stored entry
            np.array([])) if False else None
        base_entry = models_out[selected]
        qhat = (base_entry.get("test_interval") or {}).get("qhat_calib")
        final_test = metric_block(te["y"], pt_final, denom_mase)
        if qhat is not None and len(te):
            final_test["interval_coverage"] = round(float(np.mean(
                (te["y"].to_numpy(float) >= pt_final - qhat)
                & (te["y"].to_numpy(float) <= pt_final + qhat))), 4)
            final_test["interval_mean_width"] = round(float(2 * qhat), 4)
        for (_, r), pv in zip(te.iterrows(), pt_final):
            pred_long.append({"split_origin": str(r["origin"].date()),
                              "target_date": str(r["target_date"].date()),
                              "site_lat": float(r["site_lat"]), "site_lon": float(r["site_lon"]),
                              "y_true": float(r["y"]), "model": f"{selected}__refit_train_calib",
                              "prediction": float(pv)})
    split_info = {
        "n_train": int(len(tr)), "n_calib": int(len(ca)), "n_test": int(len(te)),
        "dropped_missing_feature_rows": dropped,
        "train_origin_max": str(tr["origin"].max()) if len(tr) else None,
        "calib_origin_min": str(ca["origin"].min()) if len(ca) else None,
        "calib_origin_max": str(ca["origin"].max()) if len(ca) else None,
        "test_origin_min": str(te["origin"].min()) if len(te) else None,
        "test_origin_max": str(te["origin"].max()) if len(te) else None,
        "feature_columns": feature_cols,
        "mase_denominator": None if not np.isfinite(denom_mase) else round(float(denom_mase), 4),
        "mase_season_steps": int(season), "freq": freq,
        "steps_per_day": steps_per_day, "split_by": split_by,
        "lag_steps": list(lag_steps), "roll_steps": list(roll_steps),
        "roll_min_periods": roll_min_periods,
        "rho_anomaly_train": round(rho, 4),
    }
    result = {"target": target_col, "freq": freq,
              "horizon_steps": int(horizon), "season_steps": int(season),
              "holdout_sites": [list(s) for s in sorted(holdout_sites)],
              "split": split_info, "models": models_out,
              "selected_by_calib_rmse": selected,
              "selected_refit_test": final_test}
    if len(tr) == 0 or len(ca) == 0:
        result["note"] = ("infeasible: no usable train/calibration rows after "
                          "feature construction")
    elif len(te) == 0:
        result["note"] = ("locked test split has no usable rows after feature "
                          "construction; test metrics are not estimable")
    return result, pd.DataFrame(pred_long), fitted_final, data


# ------------------------------------------------------- DB / virtual audit

VIRTUAL_ESTIMATORS = {
    # id -> (target_key, required_input_keys_exact, disabled)
    "vco2": ("co2", ["mq", "tmp", "hum"], False),
    "vpm25": ("pm25", ["mq", "hum", "tmp"], False),
    "vdo": ("dO", ["wT", "ph", "tds"], False),
    "vph": ("ph", ["dO", "wT", "tds"], True),
    "vnh3": ("nh3", ["ph", "wT"], False),
    "vtb": ("tb", ["tds", "dO", "ph", "wT"], True),
}
ELIGIBLE_PROVENANCE = {"measured", "physical", "external_observation", "derived"}


def count_virtual_pairs(rows: Iterable[tuple]) -> dict:
    """rows: iterable of (sensors_dict, provenance). Pure counting, no estimator runs."""
    out = {k: {"target_key": v[0], "required_inputs": v[1], "disabled_estimator": v[2],
               "eligible_pairs": 0, "unknown_provenance_pairs": 0,
               "simulated_pairs": 0, "eligible_pairs_mq_alias": 0}
           for k, v in VIRTUAL_ESTIMATORS.items()}
    for sensors, prov in rows:
        if not isinstance(sensors, dict):
            continue
        prov = (prov or "unknown")
        bucket = "eligible_pairs" if prov in ELIGIBLE_PROVENANCE else (
            "simulated_pairs" if prov == "simulated" else "unknown_provenance_pairs")
        for vid, (tkey, inputs, _dis) in VIRTUAL_ESTIMATORS.items():
            if sensors.get(tkey) is None:
                continue
            if all(sensors.get(k) is not None for k in inputs):
                out[vid][bucket] += 1
            if bucket == "eligible_pairs":
                alt = [("mq135_raw" if k == "mq" else k) for k in inputs]
                if all(sensors.get(k) is not None for k in alt):
                    out[vid]["eligible_pairs_mq_alias"] += 1
    return out


def _jsonable(v):
    if isinstance(v, (np.integer,)):
        return int(v)
    if isinstance(v, (np.floating,)):
        return float(v)
    return str(v) if not isinstance(v, (str, int, float, bool, type(None), list, dict)) else v


def audit_db(database_url: str, connect_timeout: int = 5) -> dict:
    """Read-only DB feasibility audit. Returns {available: False, ...} on failure."""
    try:
        import psycopg
        from psycopg.rows import dict_row
        conn = psycopg.connect(database_url, connect_timeout=connect_timeout)
    except Exception as exc:  # noqa: BLE001 - audit must degrade honestly
        return {"available": False, "error": f"{type(exc).__name__}: {exc}"[:300]}
    audit: dict[str, Any] = {"available": True, "tables": {}}
    try:
        cur = conn.cursor(row_factory=dict_row)

        def safe(sql, params=()):
            try:
                cur.execute(sql, params)
                return cur.fetchall()
            except Exception as exc:  # noqa: BLE001
                conn.rollback()
                return [{"_error": str(exc)[:200]}]

        counts = {}
        for r in safe("SELECT table_name FROM information_schema.tables "
                      "WHERE table_schema='public' ORDER BY table_name"):
            t = r.get("table_name")
            if not t:
                continue
            try:
                cur.execute(f'SELECT COUNT(*) AS n FROM "{t}"')
                counts[t] = int(cur.fetchone()["n"])
            except Exception:  # noqa: BLE001
                conn.rollback()
                counts[t] = None
        relevant = {k: counts.get(k) for k in (
            "sensor_readings", "device_readings", "demo_readings", "devices",
            "agri_fields", "agri_field_index_observations", "external_readings",
            "virtual_sensors", "feature_vectors", "agri_forecast_runs",
            "model_registry", "wind_trajectories")}
        audit["counts"] = relevant
        audit["provenance"] = {
            "sensor_readings": safe("SELECT COALESCE(provenance,'unknown') p, "
                                    "COALESCE(source_type,'?') st, COUNT(*)::int n, "
                                    "COUNT(DISTINCT device_id)::int devices "
                                    "FROM sensor_readings GROUP BY 1,2 ORDER BY n DESC"),
            "device_readings": safe("SELECT COALESCE(provenance,'unknown') p, "
                                    "COALESCE(source_type,'?') st, COUNT(*)::int n, "
                                    "COUNT(DISTINCT device_id)::int devices "
                                    "FROM device_readings GROUP BY 1,2 ORDER BY n DESC"),
        }
        audit["per_device"] = safe(
            "SELECT device_id, COUNT(*)::int n, COUNT(DISTINCT recorded_at)::int distinct_ts, "
            "COUNT(DISTINCT sensors::text)::int distinct_payloads, "
            "MIN(recorded_at) mn, MAX(recorded_at) mx FROM device_readings "
            "GROUP BY 1 ORDER BY n DESC")
        # Physical reading payloads for key frequency + virtual pairing.
        phys_rows, key_counter = [], Counter()
        key_devices: dict[str, set] = {}
        key_distinct: dict[str, set] = {}
        for tbl in ("sensor_readings", "device_readings"):
            for r in safe(f"SELECT device_id, sensors, COALESCE(provenance,'unknown') p FROM {tbl}"):
                s = r.get("sensors") or {}
                phys_rows.append((s, r.get("p")))
                if isinstance(s, dict):
                    for k, v in s.items():
                        if v is not None:
                            key_counter[k] += 1
                            key_devices.setdefault(k, set()).add(r.get("device_id"))
                            if len(key_distinct.setdefault(k, set())) < 500:
                                key_distinct[k].add(_jsonable(v))
        total_phys = max(len(phys_rows), 1)
        audit["physical_key_frequency"] = {
            k: {"n": int(v), "frac_of_physical_rows": round(v / total_phys, 4),
                "devices": sorted(x for x in key_devices.get(k, set()) if x),
                "n_distinct_values_capped500": len(key_distinct.get(k, set()))}
            for k, v in key_counter.most_common()}
        audit["physical_rows_total"] = len(phys_rows)
        audit["virtual_sensor_pairs"] = count_virtual_pairs(phys_rows)
        # External readings: sentinel / observed_at / linkage.
        ext = safe("SELECT source_type, parameters, observed_at, timestamp, "
                   "virtual_sensor_id, COALESCE(provenance,'unknown') p FROM external_readings")
        by_src: dict[str, Any] = {}
        for r in ext:
            b = by_src.setdefault(r.get("source_type"), {
                "n": 0, "with_observed_at": 0, "with_virtual_sensor_id": 0,
                "rows_with_sentinel_minus999": 0, "provenance": Counter()})
            b["n"] += 1
            b["provenance"][r.get("p")] += 1
            if r.get("observed_at") is not None:
                b["with_observed_at"] += 1
            if r.get("virtual_sensor_id") is not None:
                b["with_virtual_sensor_id"] += 1
            params = r.get("parameters") or {}
            def _sent(v):
                if isinstance(v, dict):
                    return any(_sent(x) for x in v.values())
                return isinstance(v, (int, float)) and v == -999
            if isinstance(params, dict) and any(_sent(v) for v in params.values()):
                b["rows_with_sentinel_minus999"] += 1
        audit["external_by_source"] = {
            k: {**v, "provenance": dict(v["provenance"])} for k, v in by_src.items()}
        audit["external_virtual_sensor_id_nonnull"] = int(
            sum(v["with_virtual_sensor_id"] for v in by_src.values()))
        audit["virtual_sensors_table"] = safe(
            "SELECT source_type, COUNT(*)::int n FROM virtual_sensors GROUP BY 1 ORDER BY n DESC")
        audit["virtual_sensors_rows"] = safe(
            "SELECT id, source_type, latitude, longitude, grid_cell, parameters, "
            "source_id, last_reading_at FROM virtual_sensors ORDER BY id")
        audit["ndvi"] = safe(
            "SELECT index_type, quality_status, COUNT(*)::int n, "
            "COUNT(DISTINCT field_id)::int fields, MIN(observed_at) mn, MAX(observed_at) mx "
            "FROM agri_field_index_observations GROUP BY 1,2 ORDER BY n DESC")
        audit = json.loads(json.dumps(audit, default=_jsonable))
        return audit
    finally:
        conn.close()


# ---------------------------------------------------- model lab registry
#
# File-backed Model Laboratory state (datasets / runs / models / retraining
# history).  Every entry is produced by a real job in this module -- there is
# no simulated progress: a run record only exists after
# ``run_temporal_experiment`` actually executed, and a model card only after
# the experiment wrote its metrics.
#
# Layout (under ``pern-ai/models/model_lab`` by default):
#   datasets.json          registered dataset manifests (path + sha256 + stats)
#   runs.json              completed/infeasible experiment runs with metrics
#   models.json            ModelMetadata entries (docs/intelligence/CONTRACTS.md)
#   retrain_history.json   retrain decisions per model
#   cards/<model>.md       model cards
#   artifacts/<run>.joblib fitted artifacts of a run's selected model
#   public_registry.json   sanitized snapshot for read-only public serving

REGISTRY_SCHEMA_VERSION = 1
REGISTRY_KINDS = ("datasets", "runs", "models", "retrain_history")
MODEL_STATUSES = ("experimental", "validated", "production", "rejected")
VALIDATION_PROTOCOLS = ("temporal", "spatial", "locked_holdout")
METRIC_KEYS = ("mae", "rmse", "bias", "mase", "r2")
DATASET_REQUIRED = ("dataset_id", "path", "sha256", "rows", "target", "source",
                    "provenance")
# A model may only claim validation with a locked split large enough that the
# metrics are not dominated by a handful of rows.
MIN_VALIDATION_ROWS = 30


def model_lab_root(root=None) -> Path:
    """Registry root: explicit argument or ``pern-ai/models/model_lab``."""
    if root is not None:
        return Path(root)
    return Path(__file__).resolve().parents[1] / "models" / "model_lab"


def pern_ai_root() -> Path:
    """``pern-ai`` project root (registry paths are stored relative to it)."""
    return Path(__file__).resolve().parents[1]


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _empty_registry(kind: str) -> dict:
    return {"schema_version": REGISTRY_SCHEMA_VERSION, "kind": kind,
            "updated_at": None, "entries": []}


def _registry_path(kind: str, root=None) -> Path:
    if kind not in REGISTRY_KINDS:
        raise ValueError(f"unknown registry kind {kind!r}; expected one of {REGISTRY_KINDS}")
    return model_lab_root(root) / f"{kind}.json"


def load_registry(kind: str, root=None) -> dict:
    """Load one registry document; a missing file is an empty registry."""
    path = _registry_path(kind, root)
    if not path.exists():
        return _empty_registry(kind)
    doc = json.loads(path.read_text(encoding="utf-8"))
    if doc.get("kind") != kind:
        raise ValueError(f"{path} is not a {kind!r} registry (kind={doc.get('kind')!r})")
    doc.setdefault("entries", [])
    return doc


def save_registry(kind: str, doc: dict, root=None) -> Path:
    """Atomically persist one registry document (tmp file + os.replace)."""
    path = _registry_path(kind, root)
    path.parent.mkdir(parents=True, exist_ok=True)
    doc = dict(doc)
    doc["schema_version"] = REGISTRY_SCHEMA_VERSION
    doc["kind"] = kind
    doc["updated_at"] = _now_iso()
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(json.dumps(doc, indent=2, default=_jsonable), encoding="utf-8")
    os.replace(tmp, path)
    return path


def _upsert(entries: list, entry: dict, key: str) -> tuple[dict, bool]:
    """Replace an entry with the same key, else append. Returns (entry, created)."""
    for i, old in enumerate(entries):
        if old.get(key) == entry.get(key):
            entries[i] = entry
            return entry, False
    entries.append(entry)
    return entry, True


def _resolve_data_path(path: str) -> Path:
    p = Path(path)
    return p if p.is_absolute() else pern_ai_root() / p


# ------------------------------------------------------------ datasets


def validate_dataset_manifest(manifest: dict) -> list[str]:
    errors = []
    for field in DATASET_REQUIRED:
        if manifest.get(field) in (None, "", []):
            errors.append(f"missing required field {field!r}")
    if manifest.get("rows") is not None:
        try:
            if int(manifest["rows"]) <= 0:
                errors.append("rows must be positive")
        except (TypeError, ValueError):
            errors.append("rows must be an integer")
    sha = manifest.get("sha256")
    if sha is not None and (not isinstance(sha, str) or len(sha) != 64):
        errors.append("sha256 must be a 64-char hex digest")
    return errors


def dataset_manifest(path, dataset_id: str, target: str, source: str,
                     provenance: str, notes: str = "", units: Optional[dict] = None,
                     value_cols: Optional[Iterable[str]] = None,
                     ts_col: str = "ts") -> dict:
    """Build a dataset manifest from a real CSV file (hash + stats included)."""
    path = Path(path)
    df = pd.read_csv(path)
    if target not in df.columns:
        raise ValueError(f"{path} has no target column {target!r}")
    if path.is_absolute():
        try:
            stored_path = str(path.relative_to(pern_ai_root()))
        except ValueError:
            stored_path = str(path)
    else:
        stored_path = str(path)
    manifest = {
        "dataset_id": dataset_id,
        "path": stored_path,
        "sha256": file_sha256(path),
        "rows": int(len(df)),
        "target": target,
        "source": source,
        "provenance": provenance,
        "units": units or {},
        "columns": list(df.columns),
        "stats": inspect_dataset(path, target_col=target, ts_col=ts_col,
                                 value_cols=value_cols),
        "notes": notes,
        "created_at": _now_iso(),
    }
    return manifest


def inspect_dataset(path, target_col: str = "target", ts_col: str = "ts",
                    site_cols=SITE_KEYS, value_cols: Optional[Iterable[str]] = None,
                    sentinel: float = -999.0) -> dict:
    """Inspection summary for one CSV (counts, coverage, missingness, leakage)."""
    df = pd.read_csv(path)
    out: dict[str, Any] = {"rows": int(len(df)), "columns": list(df.columns)}
    if target_col not in df.columns:
        out["error"] = f"target column {target_col!r} absent"
        return out
    tgt = pd.to_numeric(df[target_col], errors="coerce")
    out["target_missing"] = int(tgt.isna().sum())
    out["target_missing_frac"] = round(float(tgt.isna().mean()), 4)
    out["target_sentinel_count"] = int((tgt == sentinel).sum())
    out["target_stats"] = {"min": float(tgt.min()), "max": float(tgt.max()),
                           "mean": float(tgt.mean()), "std": float(tgt.std())}
    if ts_col in df.columns and all(c in df.columns for c in site_cols):
        ts = pd.to_datetime(df[ts_col])
        out["ts_min"], out["ts_max"] = str(ts.min()), str(ts.max())
        out["n_sites"] = int(df.groupby(list(site_cols)).ngroups)
        out["duplicated_site_ts"] = int(df.duplicated(subset=[ts_col, *site_cols]).sum())
        per_site = df.groupby(list(site_cols)).size()
        out["rows_per_site"] = {"min": int(per_site.min()), "max": int(per_site.max())}
        gaps, coverage = [], []
        for _, g in df.sort_values(ts_col).groupby(list(site_cols), sort=False):
            gts = pd.to_datetime(g[ts_col]).sort_values()
            span_days = max((gts.max() - gts.min()).total_seconds() / 86400.0, 1.0)
            coverage.append(len(gts.dt.normalize().unique()) / (span_days + 1.0))
            gaps.extend((gts.diff().dt.total_seconds().dropna() / 86400.0).tolist())
        out["median_gap_days"] = round(float(np.median(gaps)), 4) if gaps else None
        out["max_gap_days"] = round(float(np.max(gaps)), 4) if gaps else None
        out["mean_daily_coverage_frac"] = round(float(np.mean(coverage)), 4)
        # Leakage check: is target simply the next row's same-site value?
        for col in (value_cols or []):
            if col not in df.columns:
                continue
            hits = tot = 0
            for _, g in df.sort_values(ts_col).groupby(list(site_cols), sort=False):
                nxt = pd.to_numeric(g[col], errors="coerce").shift(-1)
                keep = nxt.notna() & tgt.loc[g.index].notna()
                tot += int(keep.sum())
                hits += int(np.isclose(tgt.loc[g.index][keep], nxt[keep], atol=1e-6).sum())
            out[f"target_is_next_{col}_frac"] = round(hits / tot, 4) if tot else None
    out["missing_frac"] = {c: round(float(df[c].isna().mean()), 4)
                           for c in df.columns if df[c].isna().any()}
    return out


def register_dataset(manifest: dict, root=None) -> dict:
    """Validate and register a dataset manifest. Idempotent per (id, sha256)."""
    errors = validate_dataset_manifest(manifest)
    if errors:
        raise ValueError("invalid dataset manifest: " + "; ".join(errors))
    doc = load_registry("datasets", root)
    record_id = f"{manifest['dataset_id']}@{str(manifest['sha256'])[:12]}"
    entry = dict(manifest)
    entry["record_id"] = record_id
    entry.setdefault("created_at", _now_iso())
    entry, created = _upsert(doc["entries"], entry, "record_id")
    if created:
        save_registry("datasets", doc, root)
    return {"registered": created, "duplicate": not created, "entry": entry}


def list_datasets(root=None) -> list[dict]:
    return load_registry("datasets", root)["entries"]


def get_dataset(record_id: str, root=None) -> dict:
    for entry in list_datasets(root):
        if entry.get("record_id") == record_id or entry.get("dataset_id") == record_id:
            return entry
    raise KeyError(f"dataset {record_id!r} not registered")


# ---------------------------------------------------------------- runs


def _run_id(dataset_sha: str, target_col: str, horizon: int, config: dict,
            candidates) -> str:
    payload = json.dumps({"dataset": dataset_sha, "target": target_col,
                          "horizon": int(horizon), "config": config,
                          "candidates": list(candidates)},
                         sort_keys=True, default=str)
    return "run_" + hashlib.sha256(payload.encode("utf-8")).hexdigest()[:16]


def summarize_experiment(result: dict) -> dict:
    """Compact metrics view of one ``run_temporal_experiment`` result."""
    models = {}
    for name, entry in result.get("models", {}).items():
        models[name] = {
            "kind": entry.get("kind"),
            "calib": entry.get("calib"),
            "test": entry.get("test"),
            "test_interval": entry.get("test_interval"),
        }
    return {"split": result.get("split"), "models": models,
            "selected_by_calib_rmse": result.get("selected_by_calib_rmse"),
            "selected_refit_test": result.get("selected_refit_test"),
            "note": result.get("note")}


def register_run(run: dict, root=None) -> dict:
    """Register a completed run record. Real results only (result required)."""
    for field in ("run_id", "dataset", "target", "horizon", "config", "status"):
        if run.get(field) in (None, ""):
            raise ValueError(f"run record missing {field!r}")
    if run["status"] == "completed" and not run.get("result"):
        raise ValueError("a completed run must carry its real result")
    doc = load_registry("runs", root)
    entry = dict(run)
    entry.setdefault("created_at", _now_iso())
    entry, created = _upsert(doc["entries"], entry, "run_id")
    if created:
        save_registry("runs", doc, root)
    return {"registered": created, "duplicate": not created, "entry": entry}


def list_runs(root=None) -> list[dict]:
    return load_registry("runs", root)["entries"]


def get_run(run_id: str, root=None) -> dict:
    for entry in list_runs(root):
        if entry.get("run_id") == run_id:
            return entry
    raise KeyError(f"run {run_id!r} not registered")


def run_experiment_job(record_id: str, target_col: str, horizon: int,
                       config: Optional[dict] = None, root=None,
                       candidates=("ridge", "random_forest", "hist_gb", "lightgbm"),
                       notes: str = "", save_artifact: bool = True) -> dict:
    """Actually execute a registered dataset through the locked-holdout runner.

    This is the only way a run enters the registry: the metrics stored are the
    ones returned by ``run_temporal_experiment`` for this dataset and config.
    """
    dataset = get_dataset(record_id, root)
    path = _resolve_data_path(dataset["path"])
    df = pd.read_csv(path)
    config = dict(config or {})
    started = datetime.now(timezone.utc)
    result, _preds, fitted, _data = run_temporal_experiment(
        df, target_col, horizon, candidates=candidates, **config)
    finished = datetime.now(timezone.utc)
    summary = summarize_experiment(result)
    run_id = _run_id(dataset["sha256"], target_col, horizon, config, candidates)
    artifact_path = None
    if save_artifact and fitted:
        import joblib
        art_dir = model_lab_root(root) / "artifacts"
        art_dir.mkdir(parents=True, exist_ok=True)
        selected, model = next(iter(fitted.items()))
        artifact_path = str(art_dir / f"{run_id}_{selected}.joblib")
        joblib.dump({"model": model, "selected": selected,
                     "features": result["split"]["feature_columns"],
                     "target": target_col, "horizon": int(horizon),
                     "config": config, "run_id": run_id,
                     "dataset_record": dataset["record_id"],
                     "dataset_sha256": dataset["sha256"]}, artifact_path)
    status = "completed" if result["split"]["n_test"] else "infeasible"
    run = {
        "run_id": run_id,
        "dataset": dataset["record_id"],
        "dataset_id": dataset["dataset_id"],
        "dataset_sha256": dataset["sha256"],
        "target": target_col,
        "horizon": int(horizon),
        "config": config,
        "candidates": list(candidates),
        "status": status,
        "started_at": started.isoformat(),
        "finished_at": finished.isoformat(),
        "duration_s": round((finished - started).total_seconds(), 2),
        "artifact_path": artifact_path,
        "result": summary,
        "notes": notes,
    }
    return register_run(run, root)["entry"]


def compare_runs(run_ids: Iterable[str], baseline: str = "persistence",
                 metric: str = "rmse", root=None) -> dict:
    """Side-by-side locked-test comparison of registered runs."""
    rows = []
    for run_id in run_ids:
        run = get_run(run_id, root)
        models = (run.get("result") or {}).get("models") or {}
        base = (models.get(baseline) or {}).get("test") or {}
        base_val = base.get(metric)
        for name, entry in models.items():
            test = entry.get("test") or {}
            val = test.get(metric)
            rows.append({
                "run_id": run_id, "model": name, "kind": entry.get("kind"),
                "n_test": test.get("n"), "mae": test.get("mae"),
                "rmse": test.get("rmse"), "mase": test.get("mase"),
                "bias": test.get("bias"), "r2": test.get("r2"),
                "beats_baseline": (None if val is None or base_val is None
                                   else bool(val < base_val)),
                f"delta_{metric}_vs_{baseline}":
                    (None if val is None or base_val is None
                     else round(float(val - base_val), 4)),
            })
    ranked = sorted((r for r in rows if r.get(metric) is not None),
                    key=lambda r: r[metric])
    return {"metric": metric, "baseline": baseline, "rows": rows,
            "ranking": [{"rank": i + 1, "run_id": r["run_id"], "model": r["model"],
                         metric: r[metric]} for i, r in enumerate(ranked)]}


# --------------------------------------------------------------- models


def validate_model_metadata(metadata: dict, root=None) -> list[str]:
    """Check a ModelMetadata entry against docs/intelligence/CONTRACTS.md."""
    errors = []
    for field in ("model_id", "version", "target", "features", "dataset_version",
                  "metrics", "validation", "status", "card_path"):
        if metadata.get(field) in (None, "", []):
            errors.append(f"missing required field {field!r}")
    status = metadata.get("status")
    if status not in MODEL_STATUSES:
        errors.append(f"status {status!r} not in {MODEL_STATUSES}")
    metrics = metadata.get("metrics") or {}
    if not isinstance(metrics, dict):
        errors.append("metrics must be an object")
    else:
        unknown = set(metrics) - set(METRIC_KEYS)
        if unknown:
            errors.append(f"unknown metric keys {sorted(unknown)}")
    validation = metadata.get("validation") or {}
    protocol = validation.get("protocol")
    if protocol not in VALIDATION_PROTOCOLS:
        errors.append(f"validation.protocol {protocol!r} not in {VALIDATION_PROTOCOLS}")
    n_test = validation.get("n_test")
    if not isinstance(n_test, int) or n_test < 0:
        errors.append("validation.n_test must be a non-negative integer")
    if status in ("validated", "production"):
        if metrics.get("mae") is None or metrics.get("rmse") is None:
            errors.append(f"{status} requires mae and rmse")
        if isinstance(n_test, int) and n_test < MIN_VALIDATION_ROWS:
            errors.append(f"{status} requires n_test >= {MIN_VALIDATION_ROWS}")
        if not metadata.get("baseline_comparison"):
            errors.append(f"{status} requires a baseline_comparison")
        card = metadata.get("card_path")
        if card and root is not None:
            card_path = Path(card)
            if not card_path.is_absolute():
                card_path = model_lab_root(root) / card_path
            if not card_path.exists():
                errors.append(f"card_path does not exist: {card_path}")
    if status == "production":
        if not metadata.get("approved_by"):
            errors.append("production requires approved_by")
        if not metadata.get("deployment_decision"):
            errors.append("production requires an explicit deployment_decision")
    return errors


def register_model(metadata: dict, root=None, card_markdown: Optional[str] = None) -> dict:
    """Register one ModelMetadata entry (optionally writing its card first)."""
    entry = json.loads(json.dumps(metadata, default=_jsonable))
    if card_markdown:
        cards = model_lab_root(root) / "cards"
        cards.mkdir(parents=True, exist_ok=True)
        card_rel = Path("cards") / f"{entry['model_id']}_v{entry.get('version', 1)}.md"
        (model_lab_root(root) / card_rel).write_text(card_markdown, encoding="utf-8")
        entry["card_path"] = str(card_rel).replace("\\", "/")
    errors = validate_model_metadata(entry, root)
    if errors:
        raise ValueError("invalid model metadata: " + "; ".join(errors))
    doc = load_registry("models", root)
    key = f"{entry['model_id']}@v{entry.get('version', 1)}"
    for old in doc["entries"]:
        if f"{old['model_id']}@v{old.get('version', 1)}" == key:
            return {"registered": False, "duplicate": True, "entry": old}
    entry.setdefault("registered_at", _now_iso())
    entry["history"] = [{"ts": entry["registered_at"], "from": None,
                         "to": entry["status"], "reason": "registered"}]
    doc["entries"].append(entry)
    save_registry("models", doc, root)
    return {"registered": True, "duplicate": False, "entry": entry}


def list_models(root=None, status: Optional[str] = None) -> list[dict]:
    entries = load_registry("models", root)["entries"]
    if status is not None:
        entries = [e for e in entries if e.get("status") == status]
    return entries


def get_model(model_id: str, version: Optional[int] = None, root=None) -> dict:
    for entry in list_models(root):
        if entry.get("model_id") == model_id and (
                version is None or int(entry.get("version", 1)) == int(version)):
            return entry
    raise KeyError(f"model {model_id!r} not registered")


def set_model_status(model_id: str, status: str, reason: str = "",
                     version: Optional[int] = None, root=None,
                     approved_by: Optional[str] = None) -> dict:
    """Move a registered model to a new status, enforcing the contract checks."""
    doc = load_registry("models", root)
    for entry in doc["entries"]:
        if entry.get("model_id") != model_id:
            continue
        if version is not None and int(entry.get("version", 1)) != int(version):
            continue
        old = entry.get("status")
        if status == old:
            return {"updated": False, "entry": entry, "reason": "already in status"}
        allowed = {"experimental": {"validated", "rejected"},
                   "validated": {"production", "rejected"},
                   "production": {"rejected"}, "rejected": {"experimental"}}
        if status not in allowed.get(old, set()):
            raise ValueError(f"illegal status transition {old} -> {status}")
        probe = dict(entry, status=status)
        if approved_by:
            probe["approved_by"] = approved_by
        errors = validate_model_metadata(probe, root)
        if errors:
            raise ValueError("status change rejected: " + "; ".join(errors))
        entry["status"] = status
        entry.setdefault("history", []).append({
            "ts": _now_iso(), "from": old, "to": status,
            "reason": reason, "approved_by": approved_by})
        save_registry("models", doc, root)
        return {"updated": True, "entry": entry}
    raise KeyError(f"model {model_id!r} not registered")


def record_retrain(model_id: str, run_id: str, decision: str,
                   metrics: Optional[dict] = None, notes: str = "", root=None) -> dict:
    """Append one retraining decision (promoted / rejected / skipped)."""
    if decision not in ("promoted", "rejected", "skipped"):
        raise ValueError("decision must be promoted / rejected / skipped")
    get_model(model_id, root=root)  # must exist
    if run_id:
        get_run(run_id, root)  # must reference a real run
    doc = load_registry("retrain_history", root)
    entry = {"ts": _now_iso(), "model_id": model_id, "run_id": run_id,
             "decision": decision, "metrics": metrics or {}, "notes": notes}
    doc["entries"].append(entry)
    save_registry("retrain_history", doc, root)
    return entry


# ------------------------------------------------------- public snapshot


def public_registry_snapshot(root=None) -> dict:
    """Sanitized, read-only view of the registry for public serving.

    Datasets expose no filesystem paths, runs only completed summaries, and
    models only those with a locked validation split of at least
    ``MIN_VALIDATION_ROWS`` rows and status validated/production.
    """
    datasets = []
    for d in list_datasets(root):
        stats = d.get("stats") or {}
        datasets.append({"dataset_id": d.get("dataset_id"),
                         "record_id": d.get("record_id"),
                         "rows": d.get("rows"), "target": d.get("target"),
                         "source": d.get("source"), "provenance": d.get("provenance"),
                         "units": d.get("units"), "n_sites": stats.get("n_sites"),
                         "ts_min": stats.get("ts_min"), "ts_max": stats.get("ts_max")})
    runs = []
    for r in list_runs(root):
        if r.get("status") != "completed":
            continue
        runs.append({"run_id": r.get("run_id"), "dataset": r.get("dataset_id"),
                     "target": r.get("target"), "horizon": r.get("horizon"),
                     "config": r.get("config"), "status": r.get("status"),
                     "created_at": r.get("created_at"),
                     "split": (r.get("result") or {}).get("split"),
                     "models": (r.get("result") or {}).get("models"),
                     "selected_by_calib_rmse":
                         (r.get("result") or {}).get("selected_by_calib_rmse")})
    models, cards, history = [], {}, {}
    for m in list_models(root):
        validation = m.get("validation") or {}
        if m.get("status") not in ("validated", "production"):
            continue
        if validation.get("protocol") not in VALIDATION_PROTOCOLS:
            continue
        if int(validation.get("n_test") or 0) < MIN_VALIDATION_ROWS:
            continue
        public = {k: m.get(k) for k in
                  ("model_id", "version", "target", "features", "dataset_version",
                   "metrics", "validation", "status", "baseline_comparison")}
        public["registered_at"] = m.get("registered_at")
        models.append(public)
        card = m.get("card_path")
        if card:
            p = Path(card)
            if not p.is_absolute():
                p = model_lab_root(root) / p
            if p.exists():
                cards[m["model_id"]] = p.read_text(encoding="utf-8")
        history[m["model_id"]] = [
            h for h in load_registry("retrain_history", root)["entries"]
            if h.get("model_id") == m["model_id"]]
    return {"schema_version": REGISTRY_SCHEMA_VERSION,
            "generated_at": _now_iso(),
            "datasets": datasets, "runs": runs, "models": models,
            "model_cards": cards, "retrain_history": history}


def export_public_registry(root=None, out=None) -> Path:
    """Write ``public_registry.json`` next to the registry (or to ``out``)."""
    path = Path(out) if out else model_lab_root(root) / "public_registry.json"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(public_registry_snapshot(root), indent=2,
                               default=_jsonable), encoding="utf-8")
    return path


# ------------------------------------------------------------------- CLI


def _cli_json(text: str) -> dict:
    if text.startswith("@"):
        return json.loads(Path(text[1:]).read_text(encoding="utf-8"))
    return json.loads(text)


def main(argv=None) -> int:
    """Model Laboratory CLI (real jobs only).

    Examples (from ``pern-ai/``):
        python -m app.model_lab datasets
        python -m app.model_lab inspect --csv data/real_history_5y.csv --target temperature
        python -m app.model_lab run --dataset <record_id> --target temperature \
            --horizon 1 --config '{"freq":"D","season":365,"lag_steps":[1,7]}'
        python -m app.model_lab compare --run <run_id> ...
        python -m app.model_lab models
        python -m app.model_lab export-public
    """
    import argparse
    ap = argparse.ArgumentParser(prog="python -m app.model_lab", description=__doc__)
    ap.add_argument("--root", default=None, help="registry root (default models/model_lab)")
    sub = ap.add_subparsers(dest="cmd", required=True)

    sub.add_parser("datasets", help="list registered datasets")
    sub.add_parser("runs", help="list registered runs")
    sub.add_parser("models", help="list registered models")
    sub.add_parser("retrain-history", help="list retraining decisions")

    p = sub.add_parser("inspect", help="inspect a CSV dataset")
    p.add_argument("--csv", required=True)
    p.add_argument("--target", default="target")
    p.add_argument("--value-col", action="append", default=[])

    p = sub.add_parser("register-dataset", help="register a dataset manifest")
    p.add_argument("--manifest", required=True, help="JSON file or inline JSON")
    p.add_argument("--dataset-id", required=True)
    p.add_argument("--csv", required=True)
    p.add_argument("--target", required=True)
    p.add_argument("--source", required=True)
    p.add_argument("--provenance", required=True)
    p.add_argument("--value-col", action="append", default=[])

    p = sub.add_parser("run", help="execute a real locked-holdout run")
    p.add_argument("--dataset", required=True, help="dataset record_id / dataset_id")
    p.add_argument("--target", required=True)
    p.add_argument("--horizon", type=int, default=1)
    p.add_argument("--config", default="{}", help="JSON config or @file.json")
    p.add_argument("--candidates", default="ridge,random_forest,hist_gb,lightgbm")
    p.add_argument("--notes", default="")

    p = sub.add_parser("compare", help="compare locked-test metrics of runs")
    p.add_argument("--run", action="append", required=True)
    p.add_argument("--metric", default="rmse")
    p.add_argument("--baseline", default="persistence")

    p = sub.add_parser("model-status", help="change a model's validation status")
    p.add_argument("--model-id", required=True)
    p.add_argument("--status", required=True, choices=MODEL_STATUSES)
    p.add_argument("--reason", default="")
    p.add_argument("--version", type=int, default=None)
    p.add_argument("--approved-by", default=None)

    p = sub.add_parser("retrain", help="record a retraining decision")
    p.add_argument("--model-id", required=True)
    p.add_argument("--run", required=True)
    p.add_argument("--decision", required=True,
                   choices=["promoted", "rejected", "skipped"])
    p.add_argument("--notes", default="")

    p = sub.add_parser("export-public", help="write the sanitized public snapshot")
    p.add_argument("--out", default=None)

    args = ap.parse_args(argv)
    root = args.root
    if args.cmd == "datasets":
        for d in list_datasets(root):
            print(f"{d['record_id']:40s} rows={d['rows']:>7} target={d['target']:>12} "
                  f"source={d['source']} provenance={d['provenance']}")
    elif args.cmd == "runs":
        for r in list_runs(root):
            print(f"{r['run_id']:24s} {r['status']:10s} h={r['horizon']} "
                  f"target={r['target']:>10} dataset={r.get('dataset_id')}")
    elif args.cmd == "models":
        for m in list_models(root):
            print(f"{m['model_id']:40s} v{m.get('version')} status={m['status']:12s} "
                  f"target={m['target']}")
    elif args.cmd == "retrain-history":
        for e in load_registry("retrain_history", root)["entries"]:
            print(f"{e['ts']} {e['model_id']:30s} {e['decision']:9s} run={e['run_id']}")
    elif args.cmd == "inspect":
        print(json.dumps(inspect_dataset(args.csv, target_col=args.target,
                                         value_cols=args.value_col),
                         indent=2, default=_jsonable))
    elif args.cmd == "register-dataset":
        base = _cli_json(args.manifest) if args.manifest.startswith(("{", "@")) else {}
        manifest = dict(base, dataset_id=args.dataset_id, path=args.csv,
                        target=args.target, source=args.source,
                        provenance=args.provenance)
        built = dataset_manifest(_resolve_data_path(args.csv), target=args.target,
                                 dataset_id=args.dataset_id, source=args.source,
                                 provenance=args.provenance,
                                 value_cols=args.value_col)
        built.update({k: v for k, v in manifest.items() if k not in built})
        print(json.dumps(register_dataset(built, root), indent=2, default=_jsonable))
    elif args.cmd == "run":
        cfg = _cli_json(args.config)
        cands = tuple(c.strip() for c in args.candidates.split(",") if c.strip())
        run = run_experiment_job(args.dataset, args.target, args.horizon, cfg,
                                 root=root, candidates=cands, notes=args.notes)
        print(json.dumps({k: run[k] for k in
                          ("run_id", "status", "duration_s", "artifact_path")},
                         indent=2))
    elif args.cmd == "compare":
        print(json.dumps(compare_runs(args.run, baseline=args.baseline,
                                      metric=args.metric, root=root),
                         indent=2, default=_jsonable))
    elif args.cmd == "model-status":
        print(json.dumps(set_model_status(args.model_id, args.status,
                                          reason=args.reason, version=args.version,
                                          root=root, approved_by=args.approved_by),
                         indent=2, default=_jsonable))
    elif args.cmd == "retrain":
        print(json.dumps(record_retrain(args.model_id, args.run, args.decision,
                                        notes=args.notes, root=root), indent=2))
    elif args.cmd == "export-public":
        print(export_public_registry(root=root, out=args.out))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
