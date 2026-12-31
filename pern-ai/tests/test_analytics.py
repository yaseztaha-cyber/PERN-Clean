"""Analytics core tests.

Parity fixtures are shared with
``pern-backend/__tests__/int-5-analytics.test.js``: the same inputs and the
same expected numbers, so the JS and Python implementations cannot drift
silently. No database is required here - the Python module is compute-only.
"""
from datetime import datetime, timedelta

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.analytics import core
from app.analytics.api import router

DAY = timedelta(days=1)


def at(iso: str) -> datetime:
    parsed = core.parse_ts(iso)
    assert parsed is not None
    return parsed


def daily(values, start="2026-01-01"):
    base = at(start)
    return [{"t": base + i * DAY, "value": v} for i, v in enumerate(values)]


# ---------------------------------------------------------------------------
# Math parity
# ---------------------------------------------------------------------------


def test_quantiles_type7():
    v = list(range(1, 11))
    assert core.median(v) == 5.5
    assert core.quantile(v, 0.25) == 3.25
    assert core.quantile(v, 0.75) == 7.75
    assert core.quantile(v, 0.05) == pytest.approx(1.45, abs=1e-10)


def test_sd_and_skewness():
    v = [2, 4, 4, 4, 5, 5, 7, 9]
    assert core.sd(v) == pytest.approx(2.13809, abs=1e-5)
    assert core.skewness([1, 2, 3, 4]) == pytest.approx(0, abs=1e-10)
    assert core.sd([5]) is None


def test_pearson_spearman():
    assert core.pearson([1, 2, 3, 4, 5], [2, 4, 6, 8, 10])["r"] == pytest.approx(1, abs=1e-12)
    assert core.pearson([1, 2, 3], [3, 2, 1])["r"] == pytest.approx(-1, abs=1e-12)
    assert core.pearson([1, 2, 3], [2, 4, 7])["r"] == pytest.approx(0.9934, abs=1e-4)
    assert core.spearman([1, 2, 3], [10, 20, 60])["rho"] == pytest.approx(1, abs=1e-12)


def test_linear_trend():
    noisy = core.linear_trend(daily([1, 3, 4, 7, 9]))
    assert noisy["slope"] == pytest.approx(2, abs=1e-10)
    assert noisy["r2"] == pytest.approx(0.980392, abs=1e-5)
    assert noisy["p"] < 0.01
    perfect = core.linear_trend(daily([1, 3, 5, 7, 9]))
    assert perfect["slope"] == pytest.approx(2, abs=1e-10)
    assert perfect["r2"] == pytest.approx(1, abs=1e-10)


def test_theil_sen_resists_outlier():
    pts = daily([0, 1, 2, 3, 100])
    assert core.theil_sen(pts)["slope"] == 1
    assert core.linear_trend(pts)["slope"] > 10


def test_t_distribution_and_welch():
    assert core.student_t_two_sided_p(2.228138852, 10) == pytest.approx(0.05, abs=0.005)
    w = core.welch_t_test([1, 2, 3, 4, 5], [2, 3, 4, 5, 6])
    assert w["t"] == pytest.approx(-1, abs=1e-10)
    assert w["df"] == pytest.approx(8, abs=1e-10)
    assert w["p"] == pytest.approx(0.3466, abs=1e-3)
    assert core.hedges_g([1, 2, 3, 4, 5], [2, 3, 4, 5, 6]) == pytest.approx(-0.5712, abs=1e-3)


def test_distribution_minimum():
    few = core.distribution_stats(daily([1, 2, 3, 4, 5]))
    assert few["status"] == "insufficient_data"
    assert few["value"] is None
    enough = core.distribution_stats(daily([1, 2, 3, 4, 5, 6, 7, 8]))
    assert enough["status"] == "ok"
    assert enough["median"] == 4.5
    assert enough["iqr"] == 3.5


def test_aggregate_and_rolling():
    pts = [
        {"t": at("2026-01-01T01:00:00"), "value": 1},
        {"t": at("2026-01-01T02:00:00"), "value": 2},
        {"t": at("2026-01-02T01:00:00"), "value": 3},
    ]
    buckets = core.aggregate_buckets(pts, "day")
    assert len(buckets) == 2
    assert buckets[0]["mean"] == 1.5
    assert buckets[1]["mean"] == 3
    assert core.rolling_window([1, 2, 3, 4, 5], 3) == [None, None, 2, 3, 4]


def test_coverage_gaps():
    pts = [p for p in daily([1, 2, 3, 4]) if p["t"].day != 3]
    cov = core.coverage_stats(pts, "day")
    assert cov["expected_buckets"] == 4
    assert cov["observed_buckets"] == 3
    assert cov["completeness"] == 0.75
    assert len(cov["gaps"]) == 1
    assert cov["gaps"][0] == {"start": "2026-01-03", "end": "2026-01-03", "buckets": 1}


def test_units():
    assert core.normalize_unit("µg/m³")["unit"] == "ug/m3"
    assert core.normalize_unit("C")["dimension"] == "temperature"
    assert core.normalize_unit("mystery-unit")["known"] is False
    assert core.convert_unit(25, "C", "F") == pytest.approx(77, abs=1e-10)
    assert core.convert_unit(0, "C", "K") == pytest.approx(273.15, abs=1e-10)
    assert core.convert_unit(1, "ppm", "ppb") == 1000
    assert core.convert_unit(3.6, "km/h", "m/s") == pytest.approx(1, abs=1e-10)
    assert core.convert_unit(1, "C", "ppb") is None


def test_unit_gating():
    good = [{"value": 10, "unit": "ug/m3"}, {"value": 12, "unit": "µg/m³"}]
    gate = core.gate_units(good, "pm25")
    assert gate["ok"] is True
    assert gate["unit"] == "ug/m3"
    missing = core.gate_units([{"value": 10, "unit": ""}], "pm25")
    assert missing["ok"] is False
    assert missing["reason"] == "unit_missing"
    mixed = core.gate_units([{"value": 10, "unit": "ug/m3"}, {"value": 1, "unit": "ppb"}], "pm25")
    assert mixed["ok"] is False
    assert mixed["reason"] == "mixed_unit_dimensions"
    dropped = core.gate_units(
        [{"value": 10, "unit": "ug/m3"}, {"value": 7, "unit": ""}],
        "pm25", missing_unit_policy="drop",
    )
    assert dropped["ok"] is True
    assert len(dropped["values"]) == 1
    assert dropped["missing_unit_dropped"] == 1


def test_correlate_gating():
    x = daily(list(range(20)))
    y = daily([2 * i for i in range(20)])
    ok = core.correlate_series(
        {"variable": "temperature", "points": [dict(p, unit="C") for p in x]},
        {"variable": "pm25", "points": [dict(p, unit="ug/m3") for p in y]},
    )
    assert ok["status"] == "ok"
    assert ok["r"] == pytest.approx(1, abs=1e-10)
    assert any("does not establish causation" in s for s in ok["limitations"])

    no_unit = core.correlate_series(
        {"variable": "temperature", "points": [dict(p, unit="") for p in x]},
        {"variable": "pm25", "points": [dict(p, unit="ug/m3") for p in y]},
    )
    assert no_unit["status"] == "incompatible"
    assert "unit_missing" in no_unit["reason"]
    assert no_unit["r"] is None

    zero_var = core.correlate_series(
        {"variable": "temperature", "points": [dict(p, unit="C", value=5) for p in x]},
        {"variable": "pm25", "points": [dict(p, unit="ug/m3") for p in y]},
    )
    assert zero_var["status"] == "insufficient_data"
    assert zero_var["r"] is None

    few = core.correlate_series(
        {"variable": "temperature", "points": [dict(p, unit="C") for p in x[:5]]},
        {"variable": "pm25", "points": [dict(p, unit="ug/m3") for p in y[:5]]},
    )
    assert few["status"] == "insufficient_data"
    assert "minimum" in few["reason"]


def test_seasonality_gate():
    assert core.seasonal_profile(daily([1, 2, 3, 4, 5, 6]))["status"] == "insufficient_data"
    months = []
    for i in range(24):
        d = datetime(2024 + i // 12, i % 12 + 1, 15)
        months.append({"t": d, "value": 10 + 5 * (1 if i % 12 == 3 else (-1 if i % 12 == 9 else 0))})
    prof = core.seasonal_profile(months)
    assert prof["status"] == "ok"
    assert prof["observed"]["months_present"] == 24
    assert prof["amplitude"] == 10


def test_anomalies():
    values = [10, 12, 11, 9, 13, 10, 11, 9, 12, 10, 11, 50]
    det = core.detect_anomalies(daily(values))
    assert det["status"] == "ok"
    assert det["anomaly_count"] == 1
    assert det["anomalies"][0]["value"] == 50
    assert det["anomalies"][0]["label"] == "statistical_outlier"
    assert "confirmation" in det["anomalies"][0]["confirmation"]
    assert any("not verified environmental events" in s for s in det["limitations"])
    constant = core.detect_anomalies(daily([7] * 12))
    assert constant["status"] == "no_dispersion"
    assert constant["anomalies"] == []


def test_naive_timestamps():
    assert core.bucket_key(at("2026-12-23T00:00:00"), "day") == "2026-12-23"
    assert core.bucket_key(at("2026-12-23T23:00:00"), "month") == "2026-12"
    assert core.bucket_key(at("2026-12-23T00:00:00Z"), "hour") == "2026-12-23T00"
    assert core.next_bucket("2026-01-31", "day") == "2026-02-01"
    assert core.next_bucket("2026-12", "month") == "2027-01"


def test_indicator_catalog_contract():
    required = ["name", "domain", "meaning", "inputs", "unit", "geo_scope", "time_resolution",
                "calculation", "required_completeness", "limitations", "validation_tests"]
    for indicator_id, definition in core.INDICATORS.items():
        for key in required:
            assert key in definition, f"{indicator_id}.{key}"
        assert definition["unit"], f"{indicator_id} unit"
        assert definition["limitations"], f"{indicator_id} limitations"
        assert definition["validation_tests"], f"{indicator_id} validation_tests"
    assert "environmental_health_index" not in core.INDICATORS


def test_result_contract():
    result = core.analytics_result(
        "x", "air", scope={"field_id": None, "bbox": None, "lat": None, "lon": None},
        period={"start": None, "end": None}, value=None, unit="u", method="m",
        inputs=[], quality={"n": 0, "completeness": 0, "missing_frac": 1},
        limitations=[], provenance="derived", status="insufficient_data", reason="n",
    )
    for key in ("indicator", "domain", "scope", "period", "value", "unit", "method", "inputs",
                "quality", "limitations", "computed_at", "provenance"):
        assert key in result
    assert result["value"] is None
    assert result["status"] == "insufficient_data"
    assert core.CONTRACT["schemas"]["AnalyticsResult"]["required"]


# ---------------------------------------------------------------------------
# API (router mounted on a throwaway app; main.py untouched)
# ---------------------------------------------------------------------------


@pytest.fixture()
def client():
    app = FastAPI()
    app.include_router(router)
    return TestClient(app)


def test_api_contract_and_indicators(client):
    contract = client.get("/v1/analytics/contract")
    assert contract.status_code == 200
    assert contract.json()["null_policy"]
    indicators = client.get("/v1/analytics/indicators")
    assert indicators.status_code == 200
    assert len(indicators.json()["indicators"]) >= 8


def test_api_aggregate(client):
    points = [{"t": "2026-01-01T01:00:00", "value": 1, "unit": "ug/m3"},
              {"t": "2026-01-01T02:00:00", "value": 3, "unit": "ug/m3"},
              {"t": "2026-01-02T01:00:00", "value": 4, "unit": "ug/m3"}]
    res = client.post("/v1/analytics/aggregate", json={"points": points, "resolution": "day"})
    assert res.status_code == 200
    body = res.json()
    assert body["status"] == "ok"
    assert body["value"] == 3.0  # mean of bucket means (2 and 4)
    assert body["buckets"][0]["mean"] == 2


def test_api_trend_and_correlation(client):
    pts = [{"t": f"2026-01-{i + 1:02d}T00:00:00", "value": 2 * i + 1, "unit": "C"} for i in range(20)]
    trend = client.post("/v1/analytics/trend", json={"points": pts, "resolution": "day"}).json()
    assert trend["status"] == "ok"
    assert trend["ols"]["slope"] == pytest.approx(2, abs=1e-10)
    corr = client.post("/v1/analytics/correlate", json={
        "x": {"variable": "temperature", "points": pts},
        "y": {"variable": "pm25", "points": [{"t": p["t"], "value": 3 * p["value"], "unit": "ug/m3"} for p in pts]},
    }).json()
    assert corr["status"] == "ok"
    assert corr["value"] == pytest.approx(1, abs=1e-10)
    assert "causes" in corr["interpretation"]


def test_api_anomalies(client):
    pts = [{"t": f"2026-01-{i + 1:02d}T00:00:00", "value": v, "unit": "ug/m3"}
           for i, v in enumerate([10, 12, 11, 9, 13, 10, 11, 9, 12, 10, 11, 50])]
    body = client.post("/v1/analytics/anomalies", json={"points": pts}).json()
    assert body["status"] == "ok"
    assert body["detection"]["anomaly_count"] == 1
    assert body["detection"]["anomalies"][0]["label"] == "statistical_outlier"


def test_api_rejects_bad_timestamp(client):
    res = client.post("/v1/analytics/aggregate", json={"points": [{"t": "not-a-date", "value": 1}], "resolution": "day"})
    assert res.status_code == 422
