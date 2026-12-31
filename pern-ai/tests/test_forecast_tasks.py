"""Forecast task serving: real inference, contract honesty, external separation.

The multi-variable artifact is fit once from the bundled real history CSVs
(3 sites x 2 leads to keep the suite fast) and every forecast below is a real
inference through the served engine.  The temperature checks load the shipped
``models/forecast_artifact.joblib`` -- the exact artifact ``POST /v1/forecast``
serves -- so the existing artifact path stays covered.
"""
from pathlib import Path

import joblib
import numpy as np
import pandas as pd
import pytest

from app.forecasting import (
    TASKS,
    MultiVariableForecastEngine,
    is_external,
    make_forecast_result,
    normalize_external_rows,
    task_catalog,
    task_spec,
    validate_forecast_result,
)
from app.forecasting.build import build_artifact
from app.ml.forecast import ForecastEngine

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data"
SERVED_TEMPERATURE = ROOT / "models" / "forecast_artifact.joblib"

WEATHER_TASKS = [
    ("temperature", 22.0),
    ("humidity", 60.0),
    ("wind", 4.0),
    ("precipitation", 0.0),
]


@pytest.fixture(scope="module")
def datasets():
    return {
        "real_history_3y.csv": pd.read_csv(DATA / "real_history_3y.csv"),
        "air_labeled.csv": pd.read_csv(DATA / "air_labeled.csv"),
    }


@pytest.fixture(scope="module")
def artifact(datasets):
    return build_artifact(
        datasets,
        variables=["temperature", "humidity", "wind", "precipitation", "pm25"],
        horizons=(1, 7),
        max_sites=2,
    )


@pytest.fixture(scope="module")
def engine(artifact):
    return MultiVariableForecastEngine(artifact, artifact_path="tests")


@pytest.fixture(scope="module")
def served_temperature():
    if not SERVED_TEMPERATURE.exists():
        pytest.skip("no served forecast artifact in this checkout")
    return ForecastEngine.load(SERVED_TEMPERATURE)


# ---------------------------------------------------------------- registry
def test_task_catalog_covers_the_contract_tasks():
    catalog = {t["task"]: t for t in task_catalog()}
    # The contract's example task names plus the weather tasks this phase adds.
    for task in ("temperature", "pm25", "ndvi", "virtual_sensor", "humidity",
                 "precipitation", "wind"):
        assert task in catalog
        assert catalog[task]["source"]
        if task != "virtual_sensor":  # its unit comes from the sensor registry
            assert catalog[task]["unit"]
    # The catalog never advertises horizons -- those come from an artifact.
    assert all("horizons" not in t for t in catalog.values())


def test_aliases_resolve_to_one_task():
    assert task_spec("wind_speed").task == "wind"
    assert task_spec("PM2.5").task == "pm25"
    assert task_spec("relative_humidity").task == "humidity"
    assert task_spec("not_a_task") is None


# ------------------------------------------------- shipped temperature artifact
def test_served_temperature_artifact_real_inference(served_temperature):
    engine = served_temperature
    meta = engine.metadata()
    assert meta["n_sites"] == 16
    assert engine.supported_horizons == (1, 7, 30)
    assert meta["supported_horizons"] == [1, 7, 30]

    out = engine.interval(1, 30.0, 31.0, "2026-12-24",
                          obs_temperature=22.5, nwp_temperature=23.0)
    assert out["method"] in {"anomaly", "nwp_mos", "ensemble"}
    assert out["lower"] <= out["center"] <= out["upper"]
    assert out["metrics"]["rmse"] is not None
    assert out["supported_horizons"] == [1, 7, 30]
    assert engine.nearest_site(30.0, 31.0)["distance_deg"] == pytest.approx(0.0)


def test_unsupported_horizon_guard_remains(served_temperature):
    engine = served_temperature
    for bad in (2, 14, 99):
        with pytest.raises(ValueError, match=f"unsupported horizon {bad}"):
            engine.interval(bad, 30.0, 31.0, "2026-12-24")


# ------------------------------------------------------- multivariate serving
def test_supported_tasks_come_from_the_artifact(engine):
    supported = engine.supported_tasks()
    assert supported == {
        "temperature": [1, 7],
        "humidity": [1, 7],
        "wind": [1, 7],
        "precipitation": [1, 7],
        "pm25": [1, 7],
    }


@pytest.mark.parametrize("task,observed", WEATHER_TASKS)
def test_weather_variable_forecasts_are_contract_valid(engine, task, observed):
    result = engine.forecast(task, 30.0, 31.0, 1, "2026-12-24", observed=observed)
    validate_forecast_result(result)
    assert result["status"] == "ok"
    assert result["task"] == task
    assert result["unit"] == TASKS[task].unit
    assert np.isfinite(result["center"])
    assert result["lower"] <= result["center"] <= result["upper"]
    assert result["model"]["kind"] == "baseline"
    assert result["metrics"]["rmse"] is not None
    assert result["provenance"]["site_index"] is not None
    assert result["provenance"]["supported_horizons"] == [1, 7]
    assert result["provenance"]["center_mode"] == "anomaly"
    assert result["provenance"]["observed_supplied"] is True
    assert result["limitations"]


def test_air_quality_persistence_forecast_uses_real_history(engine):
    result = engine.forecast("pm25", 30.0, 31.0, 1, "2026-12-24", observed=40.0)
    validate_forecast_result(result)
    assert result["status"] == "ok"
    assert result["center"] == 40.0  # persistence center is the observed value
    assert result["model"]["kind"] == "baseline"
    assert result["model"]["id"].endswith(".persistence")
    assert result["metrics"]["mase"] is not None
    assert result["provenance"]["inflation"] > 0
    assert result["provenance"]["center_mode"] == "persistence"
    assert result["provenance"]["supported_horizons"] == [1, 7]
    assert any("persistence" in note for note in result["limitations"])


def test_air_quality_without_observation_is_insufficient(engine):
    result = engine.forecast("pm25", 30.0, 31.0, 1, "2026-12-24")
    validate_forecast_result(result)
    assert result["status"] == "insufficient_data"
    assert "observed value" in result["reason"]
    assert result["center"] is None and result["lower"] is None and result["upper"] is None


def test_unsupported_horizon_returns_insufficient_data(engine):
    result = engine.forecast("temperature", 30.0, 31.0, 30, "2026-12-24", observed=22.0)
    validate_forecast_result(result)
    assert result["status"] == "insufficient_data"
    assert "horizon 30" in result["reason"] and "1, 7" in result["reason"]
    assert result["center"] is None


def test_variable_without_artifact_is_unavailable(engine):
    result = engine.forecast("no2", 30.0, 31.0, 1, "2026-12-24")
    validate_forecast_result(result)
    assert result["status"] == "unavailable"
    assert "no forecast artifact for no2" in result["reason"]
    assert result["model"]["kind"] is None


def test_ndvi_and_virtual_sensor_are_honestly_delegated(engine):
    ndvi = engine.forecast("ndvi", 30.0, 31.0, 1, "2026-12-24")
    assert ndvi["status"] == "unavailable"
    assert any("agri-forecast" in note for note in ndvi["limitations"])

    virtual = engine.forecast("virtual_sensor", 30.0, 31.0, 1, "2026-12-24")
    assert virtual["status"] == "unavailable"
    assert any("derived-virtual-forecast" in note for note in virtual["limitations"])


def test_artifact_roundtrips_through_joblib(engine, artifact, tmp_path):
    path = tmp_path / "multivariate.joblib"
    joblib.dump(artifact, path)
    loaded = MultiVariableForecastEngine.load(path)
    assert loaded.supported_tasks() == engine.supported_tasks()
    result = loaded.forecast("temperature", 30.0, 31.0, 7, "2026-12-24", observed=22.0)
    validate_forecast_result(result)
    assert result["status"] == "ok"


def test_builder_records_why_a_horizon_was_skipped(datasets):
    small = build_artifact(datasets, variables=["temperature"],
                           horizons=(1, 1000), max_sites=1)
    record = small["variables"]["temperature"]
    assert "1" in record["horizons"]
    assert "1000" in record["unsupported_horizons"]
    assert "insufficient pairs" in record["unsupported_horizons"]["1000"]


# ------------------------------------------------------------ external output
def _open_meteo_row(**overrides):
    row = {
        "latitude": 30.0, "longitude": 31.0,
        "timestamp": "2026-12-24T00:00:00Z",
        "simulated": False,
        "temperature": 21.5, "temperature_max": 26.0, "temperature_min": 15.0,
        "precipitation": 0.0, "humidity": None, "wind_speed": None,
        "nwp_lead_hours": 24,
    }
    row.update(overrides)
    return row


def test_external_provider_output_is_strictly_separate(engine):
    results = normalize_external_rows([_open_meteo_row()], variable="temperature")
    assert len(results) == 1
    ext = results[0]
    validate_forecast_result(ext)
    assert is_external(ext)
    assert ext["model"]["kind"] == "external"
    assert ext["model"]["id"].startswith("external:")
    assert ext["center"] == 21.5
    assert ext["horizon"] == 1
    # Provider output never carries PERN metrics or a claimed baseline.
    assert all(v is None for v in ext["metrics"].values())
    assert ext["baseline"] is None

    internal = engine.forecast("temperature", 30.0, 31.0, 1, "2026-12-24", observed=22.0)
    assert not is_external(internal)
    assert internal["model"]["kind"] in ("learned", "baseline")


def test_external_simulated_output_is_refused():
    results = normalize_external_rows([_open_meteo_row(simulated=True)],
                                      variable="temperature")
    validate_forecast_result(results[0])
    assert results[0]["status"] == "unavailable"
    assert "simulated" in results[0]["reason"]
    assert results[0]["center"] is None


def test_external_missing_variable_is_insufficient():
    results = normalize_external_rows([_open_meteo_row()], variable="humidity")
    validate_forecast_result(results[0])
    assert results[0]["status"] == "insufficient_data"
    assert "did not supply humidity" in results[0]["reason"]


def test_external_empty_provider_response_is_unavailable():
    results = normalize_external_rows([], variable="temperature",
                                      latitude=30.0, longitude=31.0)
    assert results[0]["status"] == "unavailable"
    assert "no forecast rows" in results[0]["reason"]


# ------------------------------------------------------- contract enforcement
def _ok_kwargs():
    return {
        "task": "temperature",
        "site": {"latitude": 30.0, "longitude": 31.0},
        "horizon": 1,
        "model": {"id": "pern.temperature.anomaly", "version": "v1", "kind": "baseline"},
        "center": 20.0,
        "lower": 18.0,
        "upper": 22.0,
    }


def test_contract_factory_rejects_dishonest_results():
    with pytest.raises(ValueError, match="needs a finite center"):
        make_forecast_result(**{**_ok_kwargs(), "center": None, "lower": None,
                                "upper": None}, status="ok")
    with pytest.raises(ValueError, match="must not carry a number"):
        make_forecast_result(**{**_ok_kwargs(), "center": 20.0}, status="unavailable",
                             reason="offline")
    with pytest.raises(ValueError, match="needs a reason"):
        make_forecast_result(**{**_ok_kwargs(), "center": None, "lower": None,
                                "upper": None}, status="insufficient_data")
    with pytest.raises(ValueError, match="external"):
        make_forecast_result(
            **{**_ok_kwargs(), "model": {"id": "pern.temperature", "version": "v1",
                                         "kind": "external"}})
    with pytest.raises(ValueError, match="external model id space"):
        make_forecast_result(
            **{**_ok_kwargs(), "model": {"id": "external:open-meteo", "version": "v1",
                                         "kind": "learned"}})
    with pytest.raises(ValueError, match="interval must contain the center"):
        make_forecast_result(**{**_ok_kwargs(), "lower": 21.0, "upper": 22.0})
