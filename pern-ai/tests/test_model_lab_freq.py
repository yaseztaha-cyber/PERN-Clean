"""Tests for the frequency-aware locked-holdout experiment in model_lab.

Covers: hourly grid construction (gap preservation, slot aggregation), default
daily behavior unchanged, hourly feature names / horizon in steps, strictly
temporal splits, and a no-future-leakage regression.
"""
import numpy as np
import pandas as pd
import pytest

from app.model_lab import (
    _site_frames,
    mase_denominator,
    run_temporal_experiment,
)


def hourly_frame(days=20, seed=0):
    rng = np.random.default_rng(seed)
    ts = pd.date_range("2026-01-01", periods=days * 24, freq="h")
    values = 20 + 10 * np.sin(2 * np.pi * ts.hour / 24) + rng.normal(0, 1, len(ts))
    return pd.DataFrame({"ts": ts, "latitude": 30.0, "longitude": 31.0,
                         "target": values})


def daily_frame(days=120, seed=1):
    rng = np.random.default_rng(seed)
    ts = pd.date_range("2026-01-01", periods=days, freq="D")
    values = 20 + 8 * np.sin(2 * np.pi * ts.dayofyear / 365.25) + rng.normal(0, 1, days)
    return pd.DataFrame({"ts": ts, "latitude": 30.0, "longitude": 31.0,
                         "target": values})


def test_site_frames_hourly_floors_and_keeps_gaps():
    df = pd.DataFrame({
        "ts": pd.to_datetime(["2026-01-01 00:10", "2026-01-01 00:50", "2026-01-01 03:59"]),
        "latitude": 30.0, "longitude": 31.0, "target": [1.0, 3.0, 5.0],
    })
    g = _site_frames(df, ["target"], freq="h")[(30.0, 31.0)]
    assert list(g.index) == list(pd.date_range("2026-01-01 00:00", "2026-01-01 03:00", freq="h"))
    assert g["target"].iloc[0] == 2.0  # two observations in one hour -> mean
    assert g["target"].iloc[1:3].isna().all()  # gaps stay NaN, never fabricated
    assert g["target"].iloc[3] == 5.0


def test_daily_defaults_keep_original_feature_names():
    res, _preds, _fitted, _data = run_temporal_experiment(
        daily_frame(), "target", 1, season=7, candidates=("ridge",))
    feats = res["split"]["feature_columns"]
    for name in ("lag1", "lag7", "roll7", "roll30"):
        assert name in feats
    assert "lag24" not in feats
    assert "sin_hod_t" not in feats
    assert res["freq"] == "D"
    assert res["split"]["steps_per_day"] == 1.0
    assert res["split"]["mase_season_steps"] == 7


def test_hourly_features_and_horizon_in_steps():
    res, _preds, _fitted, data = run_temporal_experiment(
        hourly_frame(), "target", 1, freq="h", season=24,
        lag_steps=(1,), roll_steps=(24,), roll_min_periods=8,
        candidates=("ridge",))
    assert res["freq"] == "h"
    assert res["split"]["steps_per_day"] == 24.0
    feats = res["split"]["feature_columns"]
    assert "lag1" in feats and "roll24" in feats
    assert "lag24" not in feats and "roll7" not in feats
    assert {"sin_hod_t", "cos_hod_t", "sin_hod_o", "cos_hod_o"} <= set(feats)
    # horizon is one step of the grid (one hour), not one day
    assert (data["target_date"] - data["origin"]).unique().tolist() == [
        pd.Timedelta(hours=1)]
    assert set(data["split"]) <= {"train", "calib", "test"}


def test_split_is_strictly_temporal():
    res, _preds, _fitted, _data = run_temporal_experiment(
        hourly_frame(days=24), "target", 1, freq="h", season=24,
        lag_steps=(1,), roll_steps=(), candidates=("ridge",))
    split = res["split"]
    assert split["n_train"] > 0 and split["n_calib"] > 0 and split["n_test"] > 0
    assert split["train_origin_max"] < split["calib_origin_min"]
    assert split["calib_origin_max"] < split["test_origin_min"]


def test_no_future_leakage_into_test_predictions():
    df = hourly_frame(days=24, seed=3)
    kwargs = dict(freq="h", season=24, lag_steps=(1,), roll_steps=(24,),
                  roll_min_periods=6, candidates=("ridge",))
    _res1, preds1, _f1, data1 = run_temporal_experiment(df.copy(), "target", 1, **kwargs)
    ridge1 = preds1[preds1["model"] == "ridge"].reset_index(drop=True)
    assert len(ridge1) > 0
    test_origins = data1.loc[data1["split"] == "test", "origin"].reset_index(drop=True)
    assert len(test_origins) == len(ridge1)
    cut_origin = test_origins.iloc[len(test_origins) // 2]
    # Mutate everything strictly after the midpoint origin's target: if any
    # feature peeked into the future, predictions at or before it would move.
    cut = cut_origin + pd.Timedelta(hours=1)
    df2 = df.copy()
    mask = df2["ts"] > cut
    assert mask.any()
    df2.loc[mask, "target"] = df2.loc[mask, "target"] + 1000.0
    _res2, preds2, _f2, _d2 = run_temporal_experiment(df2, "target", 1, **kwargs)
    ridge2 = preds2[preds2["model"] == "ridge"].reset_index(drop=True)
    assert ridge1["split_origin"].tolist() == ridge2["split_origin"].tolist()
    keep = (test_origins <= cut_origin).to_numpy()
    np.testing.assert_allclose(ridge1.loc[keep, "prediction"].to_numpy(float),
                               ridge2.loc[keep, "prediction"].to_numpy(float))


def test_mase_denominator_aligns_seasonal_pairs_on_the_grid():
    idx = pd.date_range("2026-01-01", periods=50, freq="h")
    v = pd.Series(np.arange(50, dtype=float), index=idx)
    v.iloc[10] = np.nan  # a gap must not shift the seasonal pairing
    pairs = [(v.iloc[i], v.iloc[i - 24]) for i in range(24, 50)
             if not (np.isnan(v.iloc[i]) or np.isnan(v.iloc[i - 24]))]
    expected = float(np.mean([abs(a - b) for a, b in pairs]))
    assert mase_denominator({"s": v}, 24) == pytest.approx(expected)


def test_mase_denominator_plain_sequence_unchanged():
    v = np.arange(30, dtype=float)
    assert mase_denominator({"s": v}, 7) == pytest.approx(
        float(np.mean(np.abs(v[7:] - v[:-7]))))
