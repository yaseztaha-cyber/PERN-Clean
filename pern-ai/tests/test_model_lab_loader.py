"""Tests for the read-only external-readings loader and the virtual-sensor audit.

All offline: row parsing / URL discovery are pure functions; the DB-unavailable
path of ``audit_db`` is exercised against a closed local port.
"""
import numpy as np
import pandas as pd

from app.ml.external_readings import (
    FRAME_COLUMNS,
    _param_value,
    read_database_url,
    rows_to_frame,
    site_summary,
)
from app.model_lab import audit_db, count_virtual_pairs


def test_read_database_url_prefers_environment(monkeypatch, tmp_path):
    monkeypatch.setenv("DATABASE_URL", "postgresql://u:p@localhost:5432/db")
    env = tmp_path / ".env"
    env.write_text("DATABASE_URL=postgresql://other\n", encoding="utf-8")
    assert read_database_url(env) == "postgresql://u:p@localhost:5432/db"


def test_read_database_url_from_env_file(monkeypatch, tmp_path):
    monkeypatch.delenv("DATABASE_URL", raising=False)
    env = tmp_path / ".env"
    env.write_text(
        "# comment\nPGHOST=x\nDATABASE_URL=\"postgresql://pern:secret@localhost:5432/pern_db\"\n",
        encoding="utf-8")
    assert read_database_url(env) == "postgresql://pern:secret@localhost:5432/pern_db"


def test_read_database_url_missing(monkeypatch, tmp_path):
    monkeypatch.delenv("DATABASE_URL", raising=False)
    assert read_database_url(tmp_path / "does-not-exist.env") is None


def test_param_value_wrapped_scalar_and_invalid():
    assert _param_value({"pm25": {"value": 12.5, "unit": "ug/m3"}}, "pm25") == 12.5
    assert _param_value({"pm25": 3}, "pm25") == 3.0
    assert _param_value({"pm25": "n/a"}, "pm25") is None
    assert _param_value({"pm25": float("nan")}, "pm25") is None
    assert _param_value(None, "pm25") is None


def test_rows_to_frame_parsing_and_filters():
    rows = [
        {"parameters": {"pm25": {"value": 12.5}}, "timestamp": "2026-01-01 00:00:00",
         "latitude": 30.0, "longitude": 31.0, "provenance": "external_observation"},
        {"parameters": {"pm25": {"value": 7.0}}, "observed_at": "2026-01-01 01:00:00",
         "timestamp": "2026-01-01 00:30:00", "latitude": 30.0, "longitude": 31.0,
         "provenance": None},
        {"parameters": {"pm25": {"value": -999}}, "timestamp": "2026-01-01 02:00:00",
         "latitude": 30.0, "longitude": 31.0},  # sentinel means missing
        {"parameters": {"pm10": {"value": 9.0}}, "timestamp": "2026-01-01 03:00:00",
         "latitude": 30.0, "longitude": 31.0},  # requested parameter absent
        {"parameters": {"pm25": {"value": 5.0}}, "timestamp": "2026-01-01 04:00:00",
         "latitude": None, "longitude": 31.0},  # no coordinates
        {"parameters": {"pm25": {"value": 5.0}}, "observed_at": pd.NaT,
         "timestamp": "2026-01-01 05:00:00",
         "latitude": 30.0, "longitude": 31.0},  # NaT falls back to timestamp
        {"parameters": {"pm25": {"value": 5.0}}, "latitude": 30.0, "longitude": 31.0},
    ]
    df = rows_to_frame(rows, parameter="pm25", source_type="sensor_community")
    assert list(df.columns) == FRAME_COLUMNS
    assert len(df) == 3
    assert df["ts"].tolist() == [pd.Timestamp("2026-01-01 00:00:00"),
                                pd.Timestamp("2026-01-01 01:00:00"),
                                pd.Timestamp("2026-01-01 05:00:00")]  # observed_at wins
    assert df["provenance"].tolist() == ["external_observation", "unknown", "unknown"]
    assert df["source_type"].unique().tolist() == ["sensor_community"]


def test_site_summary_flags_constant_placeholder():
    ts = pd.date_range("2026-01-01", periods=10, freq="h")
    df = pd.DataFrame({
        "ts": list(ts) * 2,
        "latitude": [30.0] * 10 + [31.0] * 10,
        "longitude": [31.0] * 10 + [32.0] * 10,
        "target": [43.5] * 10 + list(np.arange(10.0)),
        "source_type": ["sensor_community"] * 20,
        "provenance": ["unknown"] * 10 + ["external_observation"] * 10,
    })
    summary = {s["latitude"]: s for s in site_summary(df)}
    assert summary[30.0]["distinct_target_values"] == 1
    assert summary[30.0]["provenance"] == {"unknown": 10}
    assert summary[31.0]["distinct_target_values"] == 10
    assert summary[31.0]["median_gap_hours"] == 1.0


def test_count_virtual_pairs_requires_exact_keys():
    out = count_virtual_pairs([
        ({"co2": 400, "tmp": 25, "hum": 50}, "measured"),  # mq missing
        ({"co2": 400, "tmp": 25, "hum": 50, "mq": 100,
          "mq135_raw": 900}, "measured"),  # eligible + alias present
        ({"pm25": 10, "mq135_raw": 900, "tmp": 25, "hum": 50}, "physical"),
        ({"co2": 400, "tmp": 25, "hum": 50, "mq": 100}, "simulated"),
        ({"co2": 400, "tmp": 25, "hum": 50, "mq": 100}, "unknown"),
    ])
    assert out["vco2"]["eligible_pairs"] == 1
    assert out["vco2"]["eligible_pairs_mq_alias"] == 1
    assert out["vco2"]["simulated_pairs"] == 1
    assert out["vco2"]["unknown_provenance_pairs"] == 1
    # the mq135_raw alias cannot substitute for the exact `mq` input
    assert out["vpm25"]["eligible_pairs"] == 0


def test_audit_db_degrades_honestly_when_unreachable():
    out = audit_db("postgresql://nobody:nobody@127.0.0.1:1/none", connect_timeout=1)
    assert out["available"] is False
    assert "error" in out
