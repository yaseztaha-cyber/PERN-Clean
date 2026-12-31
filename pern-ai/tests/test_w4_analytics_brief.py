"""Phase 9 W4 — Python parity for change intelligence (compute-only).

Covers the functions/endpoints added for parity with
pern-backend/services/environmental-analytics.js:
pettitt_change_point, detect_anomaly_runs, mann_whitney_u, and the
POST /v1/analytics/change-detection, /brief, /mann-whitney endpoints.
Fixtures mirror w4-environmental-analytics-brief.test.js so JS/Python
cannot drift silently on the Pettitt level-shift case.
"""
from datetime import datetime, timedelta

import pytest

from app.analytics import core
from app.analytics.api import brief, change_detection, mann_whitney, MannWhitneyRequest, SeriesRequest, Point


def _daily(values, start="2026-01-01"):
    t0 = datetime.fromisoformat(start)
    return [{"t": t0 + timedelta(days=i), "value": float(v), "bucket": f"d{i}"}
            for i, v in enumerate(values)]


def _request(points, resolution="day"):
    return SeriesRequest(
        # unit is required by gate_units (only dimensionless variables may
        # omit it); these fixtures are ug/m3 quantities.
        points=[Point(t=p["t"].isoformat(), value=p["value"], unit="ug/m3") for p in points],
        resolution=resolution,
    )


# ---------------------------------------------------------------------------
# Pettitt (parity fixture with the JS test)
# ---------------------------------------------------------------------------

def test_pettitt_detects_level_shift():
    pts = _daily([10] * 10 + [20] * 10)
    r = core.pettitt_change_point(pts)
    assert r["status"] == "ok"
    assert r["detected"] is True
    assert r["median_before"] == 10
    assert r["median_after"] == 20
    assert r["direction"] == "increase_after_split"
    assert r["split_index"] == 10


def test_pettitt_refuses_fewer_than_12_buckets():
    r = core.pettitt_change_point(_daily([1, 2, 3, 4, 5]))
    assert r["status"] == "insufficient_data"
    assert r["value"] is None
    assert r["n"] == 5
    assert r["required_n"] == core.MIN_CHANGE_BUCKETS


def test_pettitt_constant_series_no_dispersion():
    r = core.pettitt_change_point(_daily([7] * 15))
    assert r["status"] == "no_dispersion"
    assert r["detected"] is False


# ---------------------------------------------------------------------------
# Anomaly runs / Mann-Whitney
# ---------------------------------------------------------------------------

def test_detect_anomaly_runs_groups_consecutive_flags():
    values = [10, 11, 9, 10, 11, 9, 10, 11, 9, 50, 52, 10, 11, 9, 10]
    pts = _daily(values)
    buckets = core.aggregate_buckets(pts, "day")
    runs = core.detect_anomaly_runs(buckets, resolution="day")
    assert runs["status"] == "ok"
    # The two extreme buckets are consecutive and same-direction: one run of 2.
    assert runs["run_count"] >= 1
    longest = max(runs["runs"], key=lambda r: r["buckets"])
    assert longest["buckets"] >= 2
    assert longest["label"] == "statistical_anomaly_run"


def test_mann_whitney_separated_samples():
    r = core.mann_whitney_u([1, 2, 3, 4, 5, 6], [10, 11, 12, 13, 14, 15])
    assert r is not None
    assert r["u_a"] == 0
    assert r["rank_biserial"] == -1
    assert r["p"] < 0.01
    assert r["method"] == "mann_whitney_u_normal_approx_tie_corrected"


def test_mann_whitney_needs_two_per_side():
    assert core.mann_whitney_u([1], [2, 3]) is None


# ---------------------------------------------------------------------------
# API endpoints (direct handler calls; no server, no DB)
# ---------------------------------------------------------------------------

def test_change_detection_endpoint_level_shift():
    out = change_detection(_request(_daily([10] * 10 + [20] * 10)))
    assert out["kind"] == "change_detection"
    assert out["indicator"] == "environmental_change_detection"
    assert out["status"] == "ok"
    assert out["pettitt"]["detected"] is True
    assert out["findings"][0]["type"] == "change_point"
    assert out["findings"][0]["detected"] is True


def test_change_detection_endpoint_insufficient():
    out = change_detection(_request(_daily([1, 2, 3])))
    assert out["status"] == "insufficient_data"
    assert out["value"] is None
    assert out["findings"][0]["status"] == "insufficient_data"


def test_mann_whitney_endpoint():
    out = mann_whitney(MannWhitneyRequest(a_values=[1, 2, 3, 4], b_values=[5, 6, 7, 8]))
    assert out["u_a"] == 0
    assert out["p"] is not None
    assert out["limitations"]


def test_brief_endpoint_summarises_gated_components():
    out = brief(_request(_daily([10] * 10 + [20] * 10)))
    assert out["kind"] == "environmental_analytics_brief"
    assert out["causal_claim"] is False
    assert out["status"] == "ok"
    types = [f["type"] for f in out["main_findings"]]
    assert "distribution" in types
    assert "change_point" in types
    assert out["change_detection"]["detected"] is True
    assert out["change_detection"]["strata_count"] == 1
    assert out["missing_data"]["completeness"] == 1.0
    # every main finding must carry the documented fields
    for f in out["main_findings"]:
        assert f["statement"] and f["method"] and f["status"] == "ok"
        assert "limitations" in f


def test_brief_endpoint_sparse_series_is_honest():
    out = brief(_request(_daily([1, 2, 3])))
    assert out["kind"] == "environmental_analytics_brief"
    # distribution needs >=8, trend >=10 buckets, Pettitt >=12: nothing ok
    assert out["status"] == "insufficient_data"
    assert out["main_findings"] == []
    assert out["change_detection"]["detected"] is False


def test_brief_endpoint_incompatible_units():
    req = SeriesRequest(points=[
        Point(t="2026-01-01T00:00:00", value=1.0, unit="ug/m3"),
    ], resolution="day")
    # gate_units with variable="" accepts a single known dimension -> use a
    # mixed-dimension series instead to force the incompatible path.
    req = SeriesRequest(points=[
        Point(t="2026-01-01T00:00:00", value=1.0, unit="ug/m3"),
        Point(t="2026-01-02T00:00:00", value=2.0, unit="ppb"),
        Point(t="2026-01-03T00:00:00", value=3.0, unit="ug/m3"),
    ], resolution="day")
    out = brief(req)
    assert out["status"] == "incompatible"
    assert out["main_findings"] == []
    assert out["supporting_findings"][0]["type"] == "incompatible"


def test_contract_lists_new_endpoints():
    paths = [e["path"] for e in core.CONTRACT["endpoints"]]
    assert "/v1/analytics/change-detection" in paths
    assert "/v1/analytics/brief" in paths
    assert "/v1/analytics/mann-whitney" in paths
