"""Phase 11 W5/W6 — evaluation harness + uncertainty/drift smoke tests.

Synthetic data here is TEST FIXTURE ONLY (clearly labelled); no production
dataset is synthesised. Locks the virtual_sensors package contracts after
the orchestrator repaired a truncated uncertainty.py.
"""
import math

import pytest

from app.virtual_sensors import metrics, baselines, splits, leakage
from app.virtual_sensors.uncertainty import SplitConformalUncertainty, empirical_coverage
from app.virtual_sensors.drift import check_feature_drift


# ---------------------------------------------------------------- metrics

def test_metrics_known_values():
    y = [10.0, 12.0, 14.0]
    p = [11.0, 11.0, 15.0]
    assert metrics.mae(y, p) == pytest.approx((1 + 1 + 1) / 3)
    assert metrics.rmse(y, p) == pytest.approx(1.0)
    assert metrics.bias(y, p) == pytest.approx(1 / 3)  # mean(p - y) = (+1-1+1)/3
    assert metrics.r2(y, y) == pytest.approx(1.0)
    assert metrics.r2([1, 1, 1], [1, 1, 1]) is None  # degenerate variance guarded


# ------------------------------------------------------------- baselines

def test_idw_weights_nearer_station_more():
    row = {
        "lat": 0.0, "lon": 0.0,
        "stations": [
            {"station_id": "near", "lat": 0.01, "lon": 0.0, "value": 10.0},
            {"station_id": "far", "lat": 1.0, "lon": 0.0, "value": 100.0},
        ],
    }
    v = baselines.inverse_distance_weighting(row)
    assert v is not None
    assert 10.0 <= v < 55.0  # much closer to the near station's 10


def test_haversine_zero():
    assert baselines.haversine_km(30.0, 31.0, 30.0, 31.0) == 0.0


# ---------------------------------------------------------------- splits

def _rows(n=40, stations=("A", "B", "C", "D")):
    out = []
    for i in range(n):
        st = stations[i % len(stations)]
        out.append({"station_id": st, "ts": f"2025-01-{(i % 28) + 1:02d}T00:00:00Z",
                    "target": float(i), "feature_ts": f"2025-01-{(i % 28) + 1:02d}T00:00:00Z"})
    return out


def test_temporal_holdout_no_future_leak():
    rows = _rows()
    tr, te = splits.temporal_holdout(rows, time_field="ts", test_frac=0.25)
    assert tr and te
    splits.assert_no_temporal_leakage(rows, tr, te, "ts")


def test_station_holdout_disjoint_stations():
    rows = _rows()
    tr, te = splits.station_holdout(rows, station_field="station_id", test_frac=0.5, seed=1)
    tr_st = {rows[i]["station_id"] for i in tr}
    te_st = {rows[i]["station_id"] for i in te}
    assert tr_st.isdisjoint(te_st)


# --------------------------------------------------------------- leakage

def test_leakage_detects_future_feature():
    rows = [{
        "target_ts": "2025-01-10T00:00:00Z",
        "feature_ts": "2025-01-11T00:00:00Z",  # after target
        "target_station_id": "S1", "source_station_id": "S2",
    }]
    res = leakage.check_pair_dataset(rows)
    assert res["ok"] is False
    assert res["flags"]["future_features"] is True


# ----------------------------------------------------------- uncertainty

def test_conformal_insufficient_calibration_guard():
    u = SplitConformalUncertainty(lambda X: [1.0] * len(X), coverage_target=0.9,
                                 min_calibration_n=30)
    u.fit([[0]] * 5, [1.0] * 5)
    assert u.calibrated is False
    lo, hi, *_ = u.predict_interval([0])
    assert lo is None and hi is None
    d = u.uncertainty_dict()
    assert d["status"] == "insufficient_calibration" and d["lower"] is None


def test_conformal_interval_covers_and_widens():
    # Synthetic known-distribution fixture (test-only): center 0, noise ±1.
    import random
    random.seed(7)
    n = 400
    X = [[i] for i in range(n)]
    y = [random.uniform(-1, 1) for _ in range(n)]
    u = SplitConformalUncertainty(lambda X: [0.0] * len(X), coverage_target=0.9,
                                 min_calibration_n=30)
    u.fit(X[:200], y[:200])
    assert u.calibrated is True
    lo, hi, *_ = u.predict_interval([0])
    assert lo < 0 < hi
    cov = empirical_coverage(y[200:], [lo] * 200, [hi] * 200)
    assert 0.82 <= cov <= 0.97  # finite-sample tolerance around nominal 0.9


# ----------------------------------------------------------------- drift

def test_drift_insufficient_and_shifted():
    assert check_feature_drift([1, 2], [1, 2])["status"] == "insufficient_data"
    ref = [10 + (i % 5) for i in range(200)]
    cur = [50 + (i % 5) for i in range(200)]
    out = check_feature_drift(ref, cur)
    assert out["status"] in ("warn", "alert")
    assert out["psi"] is not None and out["psi"] > 0.25
