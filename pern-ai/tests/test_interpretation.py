"""Tests for the pern-ai forecast interpretation module."""
import math

import pytest

from app.interpretation import (
    BENCHMARK_STATUSES,
    CONFIDENCE_STATES,
    EVIDENCE_CLASSES,
    UNCERTAINTY_LEVELS,
    benchmark_status,
    build_forecast_interpretation,
    evidence_violations,
    guard_interpretation,
    interval_diagnostics,
    interval_uncertainty,
    numeric_tokens,
)


def forecast(**overrides):
    base = {
        "task": "temperature",
        "variable": "temperature",
        "unit": "C",
        "horizon": 1,
        "issued_at": "2026-12-20T00:00:00.000Z",
        "model": {"id": "pern-forecast", "version": "1", "kind": "learned"},
        "center": 24.1,
        "lower": 22.8,
        "upper": 25.4,
        "baseline": {"name": "persistence", "value": 23},
        "metrics": {"mae": 1.8, "rmse": 2.2, "mase": 0.8},
        "status": "ok",
        "limitations": [],
    }
    base.update(overrides)
    return base


# --------------------------------------------------------------------- classes

def test_evidence_classes_distinguish_all_eight_provenance_families():
    required = {
        "physical_observation", "satellite_derived", "regional_model",
        "external_forecast", "internal_prediction", "virtual_sensor_estimate",
        "deterministic_calculation", "ai_interpretation",
    }
    assert required.issubset(EVIDENCE_CLASSES.keys())
    labels = [EVIDENCE_CLASSES[k] for k in required]
    assert len(set(labels)) == len(required)


# ------------------------------------------------------------- benchmark status

def test_benchmark_status_requires_metrics():
    assert benchmark_status(None) == "unvalidated"
    assert benchmark_status({}) == "unvalidated"
    assert benchmark_status({"mase": None}) == "unvalidated"
    assert benchmark_status({"mase": "not-a-number"}) == "unvalidated"
    assert benchmark_status({"mase": float("nan")}) == "unvalidated"


def test_benchmark_status_compares_with_baseline():
    assert benchmark_status({"mase": 0.8}) == "beats_baseline"
    assert benchmark_status({"mase": 1.0}) == "matches_baseline"
    assert benchmark_status({"mase": 1.4}) == "worse_than_baseline"
    for value in ({"mase": 0.8}, {"mase": 1.0}, {"mase": 1.4}, {}):
        assert benchmark_status(value) in BENCHMARK_STATUSES


# ---------------------------------------------------------------- uncertainty

def test_interval_uncertainty_is_unknown_without_interval():
    out = interval_uncertainty(24.1, None, None)
    assert out["level"] == "unknown"
    assert out["relative_width"] is None
    assert "cannot be quantified" in out["note"]


def test_interval_uncertainty_scales_with_relative_width():
    narrow = interval_uncertainty(100, 95, 105)
    medium = interval_uncertainty(100, 80, 120)
    wide = interval_uncertainty(100, 0, 200)
    assert narrow["level"] == "low"
    assert medium["level"] == "medium"
    assert wide["level"] == "high"
    assert narrow["relative_width"] < medium["relative_width"] < wide["relative_width"]


def test_interval_uncertainty_rejects_inverted_interval():
    assert interval_uncertainty(10, 12, 8)["level"] == "unknown"


def test_interval_diagnostics_measures_coverage_and_sharpness():
    out = interval_diagnostics(0, -2, 2, [-1, 0.5, 3])
    assert out["status"] == "undercovered"
    assert out["n"] == 3
    assert out["covered"] == 2
    assert out["coverage"] == pytest.approx(0.6667, abs=1e-3)
    assert out["sharpness"] == 4

    good = interval_diagnostics(0, -2, 2, [-1, 0.5, 1.5])
    assert good["status"] == "ok"

    empty = interval_diagnostics(0, -2, 2, [])
    assert empty["status"] == "insufficient_evidence"
    assert empty["coverage"] is None


# ------------------------------------------------------------- numeric guard

def test_numeric_tokens_ignore_identifiers_and_timestamps():
    assert numeric_tokens("pm25 and no2 at 2026-12-20T00:00:00.000Z") == []
    assert numeric_tokens("sentinel_5p") == []
    assert "12.5" in numeric_tokens("rose 12.5 ug/m3")


def test_evidence_violations_detects_invented_numbers():
    result = {
        "finding": "PM2.5 rose 12.5 ug/m3.",
        "method": "difference of window means.",
        "uncertainty": {"note": "moderate sample."},
        "limitations": [],
        "next_steps": [],
        "evidence": [{"ref": "external_readings:1", "value": 12.5, "unit": "ug/m3", "source": "cams", "time": None}],
    }
    assert evidence_violations(result) == []
    result["finding"] += " The risk is 96 percent."
    assert "96" in evidence_violations(result)


def test_guard_withholds_inconsistent_interpretation():
    bad = {
        "finding": "Centre 99 with no evidence.",
        "evidence": [{"ref": "forecast:x", "value": 24.1, "unit": "C", "source": "x", "time": None}],
        "context": {"geo": "site", "time": "now"},
        "method": "read directly.",
        "uncertainty": {"level": "low", "note": "narrow."},
        "limitations": [],
        "next_steps": [],
        "confidence_state": "verified",
    }
    out = guard_interpretation(bad)
    assert out["withheld"] is True
    assert out["violations"] == ["99"]
    assert out["result"]["confidence_state"] == "insufficient_evidence"
    assert "withheld" in out["result"]["finding"]


# ------------------------------------------------------- forecast interpretation

def test_forecast_interpretation_is_contract_shaped_and_evidence_backed():
    result = build_forecast_interpretation(forecast())
    for key in ("finding", "evidence", "context", "method", "uncertainty",
                "limitations", "next_steps", "confidence_state"):
        assert key in result
    assert result["confidence_state"] == "provisional"
    assert result["uncertainty"]["level"] == "low"
    assert evidence_violations(result) == []
    assert "internal PERN prediction" in result["finding"]
    sources = " ".join(e["source"] for e in result["evidence"])
    assert "pern-forecast" in sources
    assert result["domain"] == "weather"
    assert result["model"] == {"id": "pern-forecast", "version": "1", "kind": "learned"}
    assert result["benchmark_status"] == "beats_baseline"
    assert "change versus baseline" in result["finding"]


def test_unvalidated_forecast_stays_uncertain_and_never_recommends_action():
    result = build_forecast_interpretation(forecast(metrics={}, lower=None, upper=None))
    assert result["confidence_state"] == "provisional"
    assert result["uncertainty"]["level"] == "unknown"
    assert any("unvalidated" in item for item in result["limitations"])
    assert any("experimental" in item for item in result["next_steps"])
    joined = " ".join(result["next_steps"]).lower()
    assert "turn on" not in joined and "activate" not in joined


def test_unavailable_forecast_is_insufficient_evidence():
    result = build_forecast_interpretation(forecast(status="unavailable", center=None, lower=None, upper=None, metrics={}))
    assert result["confidence_state"] == "insufficient_evidence"
    assert "not usable" in result["finding"]
    assert evidence_violations(result) == []


def test_external_forecast_is_never_labelled_internal():
    result = build_forecast_interpretation(forecast(model={"id": "gfs", "version": "x", "kind": "external"}))
    assert "external forecast" in result["finding"]
    assert "internal PERN prediction" not in result["finding"]
    assert any("not a PERN prediction" in item for item in result["limitations"])


def test_forecast_revision_references_previous_issue():
    first = forecast(center=20, lower=18, upper=22, issued_at="2026-12-19T00:00:00.000Z")
    second = forecast(center=26, lower=24, upper=28)
    result = build_forecast_interpretation(second, previous=first)
    assert result["kind"] == "forecast_revision"
    assert "previous issued center" in result["finding"]
    assert any(":previous-center" in e["ref"] for e in result["evidence"])
    assert evidence_violations(result) == []


def test_forecast_interpretation_never_invents_a_unit_or_bound():
    result = build_forecast_interpretation(forecast(unit=None, lower=None, upper=None))
    assert "ug/m3" not in result["finding"]
    assert all(e["unit"] != "ug/m3" for e in result["evidence"])
    assert result["confidence_state"] in CONFIDENCE_STATES
    assert result["uncertainty"]["level"] in UNCERTAINTY_LEVELS
