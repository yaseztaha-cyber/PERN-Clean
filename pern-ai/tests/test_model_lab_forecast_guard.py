"""Regression: unsupported forecast horizons must raise ValueError, not KeyError.

Subagent G observed that with the real forecast artifact
``POST /v1/forecast {"horizon": 2}`` hit ``ForecastEngine.interval`` ->
``artifact["horizons"]["2"]`` -> unhandled ``KeyError`` (HTTP 500) because the
horizon table was indexed before ``center()`` could raise its intended
``ValueError`` (HTTP 422).  ``interval`` now guards the lookup exactly like
``center``; these tests pin the guard and the supported-horizon behaviour.
"""
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.ml.forecast import ForecastEngine

ROOT = Path(__file__).resolve().parents[1]
FORECAST_PATH = ROOT / "models" / "forecast_artifact.joblib"


def _stub_artifact() -> dict:
    """Just enough artifact for the horizon guard (no sites, one served lead)."""
    return {"version": "test", "sites": [], "horizons": {"1": {"normals": {}}}}


def test_interval_raises_value_error_for_unsupported_horizon():
    engine = ForecastEngine(_stub_artifact())
    with pytest.raises(ValueError, match="unsupported horizon 2"):
        engine.interval(2, 30.0, 31.0, "2026-12-24")
    with pytest.raises(ValueError, match="unsupported horizon 99"):
        engine.interval("99", 30.0, 31.0, "2026-12-24")


@pytest.fixture()
def client():
    import app.main as main

    return TestClient(main.app)


def test_forecast_endpoint_returns_422_for_unsupported_horizon(client, monkeypatch):
    import app.main as main

    if not FORECAST_PATH.exists():
        pytest.skip("no served forecast artifact in this checkout")
    monkeypatch.setattr(main, "FORECAST_ARTIFACT_PATH", str(FORECAST_PATH))
    monkeypatch.setattr(main, "_forecast_engine", None)
    monkeypatch.setattr(main, "_forecast_engine_loaded", False)

    r = client.post("/v1/forecast", json={
        "latitude": 30.0, "longitude": 31.0, "horizon": 2, "target_date": "2026-06-01",
    })

    assert r.status_code == 422
    assert "unsupported horizon 2" in r.json()["detail"]


def test_forecast_endpoint_still_serves_supported_horizons(client, monkeypatch):
    import app.main as main

    if not FORECAST_PATH.exists():
        pytest.skip("no served forecast artifact in this checkout")
    monkeypatch.setattr(main, "FORECAST_ARTIFACT_PATH", str(FORECAST_PATH))
    monkeypatch.setattr(main, "_forecast_engine", None)
    monkeypatch.setattr(main, "_forecast_engine_loaded", False)

    for horizon in (1, 7, 30):
        r = client.post("/v1/forecast", json={
            "latitude": 30.0, "longitude": 31.0, "horizon": horizon,
            "target_date": "2026-12-24", "obs_temperature": 22.5,
            "nwp_temperature": 23.0,
        })
        assert r.status_code == 200, (horizon, r.text)
        body = r.json()
        assert body["horizon_days"] == horizon
        assert body["lower"] <= body["center"] <= body["upper"]
        assert body["method"] in {"anomaly", "nwp_mos", "ensemble"}
