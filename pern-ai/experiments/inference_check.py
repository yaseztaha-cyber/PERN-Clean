"""Inference evidence: exercise the served artifact paths in-process.

Loads the actual served artifacts through the FastAPI app (TestClient, no
network server is started) and records the real outputs:

- ``/v1/confidence`` with ``models/artifact.joblib`` (the default model),
- the same path with ``models/air_artifact.joblib`` (the air-quality artifact;
  it has no dedicated endpoint, so the generic confidence path is the only
  inference path that consumes it),
- ``/v1/forecast`` at horizons 1 / 7 / 30 with and without observation/NWP
  inputs, via ``models/forecast_artifact.joblib`` and ``ForecastEngine``.

Writes ``experiments/inference_evidence.json``.  Read-only w.r.t. the
database; no shared server is touched.

Run from ``pern-ai/``:

    .venv/Scripts/python.exe experiments/inference_check.py
"""
from __future__ import annotations

import json
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

HERE = Path(__file__).resolve().parent
PERN_AI = HERE.parent
sys.path.insert(0, str(PERN_AI))

import app.main as main  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

OUT = HERE / "inference_evidence.json"
TARGET = (datetime.now(timezone.utc) + timedelta(days=1)).date().isoformat()

SERVED_FEATURES = {
    "latitude": 30.0, "longitude": 31.0, "temperature": 22.5,
    "temperature_max": 28.0, "temperature_min": 16.0, "precipitation": 0.0,
    "humidity": 55.0, "wind_speed": 3.2,
}
AIR_FEATURES = {
    "latitude": 30.0, "longitude": 31.0, "temperature": 25.0, "humidity": 60.0,
    "wind_speed": 2.5, "pm25": 35.0, "pm10": 58.0, "no2": 15.0,
    "so2": 2.6, "o3": 48.0,
}


def add_calendar(features: dict) -> dict:
    ts = datetime.fromisoformat(TARGET)
    return {**features, "month": ts.month, "day_of_year": ts.timetuple().tm_yday,
            "day_of_week": ts.weekday()}


def call_confidence(client: TestClient, features: dict) -> dict:
    r = client.post("/v1/confidence", json={
        "latitude": features["latitude"], "longitude": features["longitude"],
        "feature_group": "air" if "pm25" in features else "agriculture",
        "features": add_calendar(features), "ts": TARGET})
    body = r.json()
    return {"status_code": r.status_code, "request_features": sorted(add_calendar(features)),
            "response": body}


def call_forecast(client: TestClient, horizon: int, obs=None, nwp=None) -> dict:
    payload = {"latitude": 30.0, "longitude": 31.0, "horizon": horizon,
               "target_date": TARGET}
    if obs is not None:
        payload["obs_temperature"] = obs
    if nwp is not None:
        payload["nwp_temperature"] = nwp
    try:
        r = client.post("/v1/forecast", json=payload)
    except Exception as exc:  # noqa: BLE001 - record the real failure mode
        return {"status_code": None, "request": payload,
                "unhandled_exception": f"{type(exc).__name__}: {exc}"}
    return {"status_code": r.status_code, "request": payload, "response": r.json()}


def load_artifact_as(path: str):
    """Point the app at another artifact and force a fresh load."""
    main.MODEL_PATH = path
    main._artifact = None
    main._artifact_loaded = False


def main_() -> int:
    client = TestClient(main.app)
    evidence = {"generated_at": datetime.now(timezone.utc).isoformat(),
                "target_date": TARGET, "paths": {}}

    load_artifact_as("models/artifact.joblib")
    evidence["paths"]["confidence_served"] = call_confidence(client, SERVED_FEATURES)

    load_artifact_as("models/air_artifact.joblib")
    evidence["paths"]["confidence_air_artifact"] = call_confidence(client, AIR_FEATURES)
    main.MODEL_PATH = "models/artifact.joblib"
    main._artifact = None
    main._artifact_loaded = False

    evidence["paths"]["forecast"] = {
        "h1_obs_nwp": call_forecast(client, 1, obs=22.5, nwp=23.0),
        "h1_no_inputs": call_forecast(client, 1),
        "h7_obs_nwp": call_forecast(client, 7, obs=22.5, nwp=23.0),
        "h7_no_inputs": call_forecast(client, 7),
        "h30_obs": call_forecast(client, 30, obs=22.5),
        "h30_no_inputs": call_forecast(client, 30),
        "h5_unsupported": call_forecast(client, 5),
    }
    OUT.write_text(json.dumps(evidence, indent=2), encoding="utf-8")
    for name, ev in evidence["paths"].items():
        if name == "forecast":
            for sub, e in ev.items():
                resp = e.get("response") or {}
                print(f"forecast {sub}: status={e['status_code']} "
                      f"method={resp.get('method')} center={resp.get('center')} "
                      f"lower={resp.get('lower')} upper={resp.get('upper')} "
                      f"error={e.get('unhandled_exception')}")
        else:
            resp = ev["response"]
            print(f"{name}: status={ev['status_code']} method={resp.get('method')} "
                  f"center={resp.get('center')} lower={resp.get('lower')} "
                  f"upper={resp.get('upper')} score={resp.get('score')}")
    print(f"evidence -> {OUT}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main_())
