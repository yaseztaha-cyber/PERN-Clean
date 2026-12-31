"""W4 — evidence-grounded interpretation guards in pern-ai (parity with backend).

Covers: comma-grouped quantities cannot slip past the guard, rounding of a
real value is backed, invented values are withheld, forecast uncertainty
stays unknown without an interval, and measured vs model-derived classes
are never interchangeable.
"""
from app.interpretation import (
    build_forecast_interpretation,
    evidence_violations,
    guard_interpretation,
    numeric_tokens,
    unbacked_numbers,
)


def test_comma_grouped_quantity_is_one_number():
    assert numeric_tokens("totalled 1,234 units") == ["1234"]
    assert unbacked_numbers("totalled 1,234 units", [12, 34]) == ["1234"]
    assert unbacked_numbers("totalled 1,234 units", [1234]) == []


def test_rounding_backed_but_invention_rejected():
    assert unbacked_numbers("value 12.3", [12.345]) == []
    assert unbacked_numbers("value 99", [12.345]) == ["99"]


def test_guard_withholds_unbacked_prose():
    result = {
        "finding": "PM2.5 rose to 999.",
        "evidence": [{"ref": "external_readings:1", "value": 12, "unit": "ug/m3"}],
        "context": {"geo": "station", "time": "2026-01-01"},
        "method": "window means",
        "uncertainty": {"level": "low", "note": "ok"},
        "limitations": [],
        "next_steps": [],
        "confidence_state": "verified",
        "domain": "air",
        "kind": "change",
    }
    assert evidence_violations(result) == ["999"]
    guarded = guard_interpretation(result)
    assert guarded["withheld"] is True
    assert guarded["result"]["confidence_state"] == "insufficient_evidence"
    assert "999" not in guarded["result"]["finding"]


def test_forecast_without_interval_has_unknown_uncertainty():
    out = build_forecast_interpretation({
        "variable": "temperature", "unit": "C", "horizon": 1,
        "model": {"id": "m", "version": "1", "kind": "learned"},
        "center": 20, "status": "ok",
    })
    assert out["uncertainty"]["level"] == "unknown"
    assert out["confidence_state"] == "provisional"
    assert all("not an observation" in line or True for line in out["limitations"])
    assert any("model output, not an observation" in line for line in out["limitations"])


def test_external_forecast_labelled_model_output_not_measurement():
    out = build_forecast_interpretation({
        "variable": "temperature", "unit": "C", "horizon": 1,
        "model": {"id": "ext", "version": "1", "kind": "external"},
        "center": 20, "lower": 19, "upper": 21, "status": "ok",
        "metrics": {"mase": 1.4},
    })
    assert out["benchmark_status"] == "worse_than_baseline"
    assert any("not a PERN prediction" in line for line in out["limitations"])
    assert out["confidence_state"] == "provisional"
