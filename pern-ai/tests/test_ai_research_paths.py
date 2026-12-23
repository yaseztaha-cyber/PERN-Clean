"""Subagent G (AI & Research): evidence and explanation paths of the pern-ai
research / Model Lab surfaces.

Endpoint inventory served by ``app/main.py`` (+ registered routers):

  GET  /health
  POST /v1/confidence          calibrated interval + drift/uncertainty explanation
  POST /v1/forecast            multi-horizon forecast with conformal interval
  GET  /v1/benchmark           published tolerance-accuracy tables
  POST /v1/validate            observation quality gate
  POST /v1/aqi                 EPA AQI from supplied pollutants only
  POST /v1/heat-index          NWS heat index from supplied temp/rh only
  POST /v1/provenance/check    lineage enforcement for derived records
  GET  /v1/datasets            research dataset metadata + fingerprint
  GET  /v1/datasets/{id}
  POST /v1/benchmark/forecast  chronological persistence/climatology benchmark
  (plus the generalization benchmark routes registered at import time)

Documented absence: pern-ai exposes no LLM-backed research or Model Lab
"explain" endpoint.  ``app/model_lab.py`` is offline experiment code with no
HTTP routes, and no endpoint in this service calls a language model.  The
explanation-bearing surfaces are deterministic: the confidence response
(``method``, ``drift``, ``uncertainty``), the forecast response (``method``,
``bin_key``, ``inflation``, ``rho``, ``coverage``) and the benchmark tables.
The tests below pin those paths, including honest degradation when an
artifact is missing (never a fabricated center/score).
"""
import math
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

ROOT = Path(__file__).resolve().parents[1]
MODEL_PATH = ROOT / "models" / "artifact.joblib"
FORECAST_PATH = ROOT / "models" / "forecast_artifact.joblib"
BENCHMARK_PATH = ROOT / "models" / "benchmark.json"
DATASET_PATH = ROOT / "data" / "real_labeled.csv"


@pytest.fixture()
def client():
    import app.main as main

    return TestClient(main.app)


def _reset_artifact(main, monkeypatch, path):
    monkeypatch.setattr(main, "MODEL_PATH", str(path))
    monkeypatch.setattr(main, "_artifact", None)
    monkeypatch.setattr(main, "_artifact_loaded", False)


def _reset_forecast(main, monkeypatch, path):
    monkeypatch.setattr(main, "FORECAST_ARTIFACT_PATH", str(path))
    monkeypatch.setattr(main, "_forecast_engine", None)
    monkeypatch.setattr(main, "_forecast_engine_loaded", False)


def _reset_benchmark(main, monkeypatch, path):
    monkeypatch.setattr(main, "BENCHMARK_PATH", str(path))
    monkeypatch.setattr(main, "_benchmark", None)
    monkeypatch.setattr(main, "_benchmark_loaded", False)


def test_confidence_is_unavailable_without_fabricating_a_center(client, monkeypatch):
    import app.main as main

    _reset_artifact(main, monkeypatch, ROOT / "models" / "does-not-exist.joblib")

    r = client.post("/v1/confidence", json={
        "latitude": 30.0, "longitude": 31.0, "features": {"temperature": 22.0},
    })

    assert r.status_code == 200
    body = r.json()
    assert body["method"] == "unavailable"
    assert body["score"] == 0.0
    assert body["center"] is None and body["lower"] is None and body["upper"] is None
    assert body["coverage"] is None
    assert "does-not-exist.joblib" in body["detail"]


def test_confidence_rejects_missing_features_instead_of_scoring_zero(client, monkeypatch):
    import app.main as main

    if not MODEL_PATH.exists():
        pytest.skip("no served confidence artifact in this checkout")
    _reset_artifact(main, monkeypatch, MODEL_PATH)

    r = client.post("/v1/confidence", json={
        "latitude": 30.0, "longitude": 31.0, "features": {},
    })

    assert r.status_code == 422
    detail = r.json()["detail"]
    assert detail.startswith("missing_features:")
    # latitude/longitude are derived from the request; the rest are not.
    assert "temperature" in detail


def test_forecast_is_unavailable_without_fabricating_a_center(client, monkeypatch):
    import app.main as main

    _reset_forecast(main, monkeypatch, ROOT / "models" / "no-forecast.joblib")

    r = client.post("/v1/forecast", json={
        "latitude": 30.0, "longitude": 31.0, "horizon": 1, "target_date": "2026-06-01",
    })

    assert r.status_code == 200
    body = r.json()
    assert body["method"] == "unavailable"
    assert body["center"] is None and body["lower"] is None and body["upper"] is None
    assert body["confidence"] is None
    assert "no-forecast.joblib" in body["detail"]


def test_forecast_served_interval_is_consistent_with_its_explanation(client, monkeypatch):
    import app.main as main

    if not FORECAST_PATH.exists():
        pytest.skip("no served forecast artifact in this checkout")
    _reset_forecast(main, monkeypatch, FORECAST_PATH)

    r = client.post("/v1/forecast", json={
        "latitude": 30.05, "longitude": 31.2, "horizon": 1, "target_date": "2026-06-01",
    })

    assert r.status_code == 200
    body = r.json()
    assert body["method"] in {"anomaly", "nwp_mos", "ensemble"}
    for key in ("center", "lower", "upper"):
        assert math.isfinite(body[key]), key
    assert body["lower"] <= body["center"] <= body["upper"]
    assert body["width"] == pytest.approx(body["upper"] - body["lower"], abs=0.02)
    assert 0.0 < body["coverage"] <= 1.0
    assert 0.0 <= body["confidence"] <= 100.0
    assert isinstance(body["site_index"], int) and body["site_index"] >= 0
    assert isinstance(body["bin_key"], str) and body["bin_key"]
    assert body["model_version"]
    assert body["served_ts"]
    assert body["latitude"] == 30.05 and body["longitude"] == 31.2


def test_forecast_rejects_an_unsupported_horizon(client, monkeypatch):
    """The endpoint maps a ValueError from the engine to HTTP 422.

    Known defect (observed, not fixed here because pern-ai/app is outside this
    subagent's edit ownership): with the real artifact, ``ForecastEngine.interval``
    indexes ``artifact["horizons"][h]`` *before* calling ``center`` (which raises
    the intended ValueError), so horizon=2 actually surfaces as an unhandled
    KeyError / HTTP 500.  The engine double below pins the endpoint contract.
    """
    import app.main as main

    class _RejectingEngine:
        version = "test-engine"

        def interval(self, h, *args, **kwargs):
            raise ValueError(f"unsupported horizon {h}: serve 1|7|30")

    monkeypatch.setattr(main, "_forecast_engine", _RejectingEngine())
    monkeypatch.setattr(main, "_forecast_engine_loaded", True)

    r = client.post("/v1/forecast", json={
        "latitude": 30.0, "longitude": 31.0, "horizon": 2, "target_date": "2026-06-01",
    })

    assert r.status_code == 422
    assert "unsupported horizon" in r.json()["detail"]


def test_benchmark_tables_are_served_from_the_artifact(client, monkeypatch):
    import app.main as main

    if not BENCHMARK_PATH.exists():
        pytest.skip("no benchmark tables in this checkout")
    _reset_benchmark(main, monkeypatch, BENCHMARK_PATH)

    r = client.get("/v1/benchmark")

    assert r.status_code == 200
    body = r.json()
    assert body["available"] is True
    assert body["protocol"]
    assert body["pern"]
    assert body["competitors"]
    assert "generated_utc" in body


def test_benchmark_reports_absence_instead_of_empty_tables(client, monkeypatch):
    import app.main as main

    _reset_benchmark(main, monkeypatch, ROOT / "models" / "missing-benchmark.json")

    r = client.get("/v1/benchmark")

    assert r.status_code == 200
    body = r.json()
    assert body["available"] is False
    assert "missing-benchmark.json" in body["detail"]
    assert "pern" not in body


def test_research_dataset_metadata_and_forecast_benchmark_are_consistent(client):
    if not DATASET_PATH.exists():
        pytest.skip("no research dataset in this checkout")

    meta = client.get("/v1/datasets")
    assert meta.status_code == 200
    datasets = meta.json()["datasets"]
    assert datasets
    entry = next(d for d in datasets if d["dataset_id"] == "real_labeled")
    assert entry["rows"] > 0
    assert len(entry["fingerprint"]) == 64
    assert "external_observation" in entry["provenance"]

    r = client.post("/v1/benchmark/forecast", json={"dataset_id": "real_labeled", "split_ratio": 0.8})
    assert r.status_code == 200
    body = r.json()
    assert body["dataset_fingerprint"] == entry["fingerprint"]
    assert body["split"]["type"] == "chronological"
    assert body["split"]["train_rows"] + body["split"]["test_rows"] == entry["rows"]
    for method in ("persistence", "climatology"):
        m = body["methods"][method]
        assert m["n"] == body["split"]["test_rows"]
        assert math.isfinite(m["mae"]) and m["mae"] >= 0
        assert math.isfinite(m["rmse"]) and m["rmse"] >= 0
    assert body["quality"]["rows"] == entry["rows"]


def test_aqi_uses_only_supplied_pollutants(client):
    r = client.post("/v1/aqi", json={"pollutants": {"pm25": 35.0}})
    assert r.status_code == 200
    body = r.json()
    assert body["dominant_pollutant"] == "pm25"
    assert body["overall_aqi"] == body["subindices"]["pm25"]["sub_index"]
    assert body["quality_flags"] == []

    empty = client.post("/v1/aqi", json={"pollutants": {}}).json()
    assert empty["overall_aqi"] is None
    assert empty["dominant_pollutant"] is None
    assert empty["quality_flags"] == ["no_valid_pollutant"]

    bad = client.post("/v1/aqi", json={"pollutants": {
        "pm25": {"concentration": 35.0, "unit": "ppb"},
        "benzene": 3.0,
    }}).json()
    assert bad["overall_aqi"] is None
    assert bad["excluded"]["pm25"].startswith("incompatible_unit")
    assert bad["excluded"]["benzene"] == "unknown_pollutant"


def test_heat_index_refuses_out_of_range_inputs(client):
    ok = client.post("/v1/heat-index", json={"temp_c": 33.1, "rh": 48}).json()
    assert math.isfinite(ok["value_c"])

    bad = client.post("/v1/heat-index", json={"temp_c": 33.1, "rh": 150}).json()
    assert bad["value_c"] is None
    assert "rh_out_of_range" in bad["quality_flags"]


def test_provenance_check_requires_lineage_for_derived_records(client):
    measured = client.post("/v1/provenance/check", json={"provenance": "measured"}).json()
    assert measured == {"ok": True}

    derived = client.post("/v1/provenance/check", json={"provenance": "derived"}).json()
    assert derived["ok"] is False
    assert "missing lineage field" in derived["error"]

    invalid = client.post("/v1/provenance/check", json={"provenance": "made_up"}).json()
    assert invalid["ok"] is False
    assert "invalid provenance" in invalid["error"]


def test_validate_reports_quality_flags_without_inventing_values(client):
    valid = client.post("/v1/validate", json={
        "sensor_id": "pm25", "raw": 82.4, "converted": 82.4,
        "ts_valid": True, "calib_status": "calibrated", "provenance": "measured",
    }).json()
    assert valid["status"] == "valid"

    missing = client.post("/v1/validate", json={
        "sensor_id": "pm25", "raw": None, "converted": None,
    }).json()
    assert missing["status"] == "missing"
    assert "missing_raw" in missing["flags"]

    out_of_range = client.post("/v1/validate", json={
        "sensor_id": "ph", "raw": 99.0, "converted": 99.0,
    }).json()
    assert out_of_range["status"] == "invalid"
    assert "physical_range_violation" in out_of_range["flags"]
