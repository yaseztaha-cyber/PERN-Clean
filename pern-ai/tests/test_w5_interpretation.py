"""W5 — evidence grounding parity in pern-ai.

Covers: structured evidence_class/observed_at on forecast evidence;
provenance-claim blocking (satellite/measured claims without matching
classes, simulated rows as evidence); verified capped at provisional when
provenance/time/unit metadata is missing.
"""
from app.interpretation import audit_grounding, build_forecast_interpretation, guard_interpretation


def _forecast(**overrides):
    base = {
        "task": "temperature", "variable": "temperature", "unit": "C", "horizon": 1,
        "issued_at": "2026-12-20T00:00:00.000Z",
        "model": {"id": "pern-forecast", "version": "1", "kind": "learned"},
        "center": 24.1, "lower": 22.8, "upper": 25.4,
        "baseline": {"name": "persistence", "value": 23},
        "metrics": {"mae": 1.8, "rmse": 2.2, "mase": 0.8},
        "status": "ok", "limitations": [],
    }
    base.update(overrides)
    return base


def test_forecast_evidence_carries_structured_class_and_time():
    out = build_forecast_interpretation(_forecast(), observed={
        "ref": "external_readings:9", "value": 23.5, "unit": "C",
        "source": "waqi (physical observation (in-situ measurement))",
        "time": "2026-12-19T23:00:00.000Z", "evidence_class": "physical_observation",
    })
    for entry in out["evidence"]:
        assert entry["evidence_class"] in {
            "physical_observation", "satellite_derived", "regional_model",
            "external_forecast", "internal_prediction", "virtual_sensor_estimate",
            "deterministic_calculation", "ai_interpretation", "simulated", "unknown",
        }
        assert "observed_at" in entry
    observed_entry = next(e for e in out["evidence"] if e["ref"] == "external_readings:9")
    assert observed_entry["evidence_class"] == "physical_observation"
    assert out["evidence_grounding"]["blocking"] == []


def test_unsupported_satellite_claim_is_blocked():
    result = {
        "finding": "Satellite product shows 12 ug/m3.",
        "evidence": [{"ref": "external_readings:1", "value": 12, "unit": "ug/m3",
                      "source": "cams (regional model / reanalysis)", "time": "2026-01-01T00:00:00.000Z",
                      "evidence_class": "regional_model"}],
        "context": {"geo": "station", "time": "2026-01-01"},
        "method": "window mean", "uncertainty": {"level": "low", "note": "ok"},
        "limitations": [], "next_steps": [], "confidence_state": "verified",
        "domain": "air", "kind": "change",
    }
    audit = audit_grounding(result)
    assert "unsupported_satellite_claim" in audit["blocking"]
    guarded = guard_interpretation(result)
    assert guarded["withheld"] is True
    assert guarded["result"]["confidence_state"] == "insufficient_evidence"
    assert "12" not in guarded["result"]["finding"]


def test_simulated_evidence_blocked_except_data_quality_count():
    result = {
        "finding": "Air: pm25 is 12 ug/m3.",
        "evidence": [{"ref": "external_readings:2", "value": 12, "unit": "ug/m3",
                      "source": "x simulated rows", "time": "2026-01-01T00:00:00.000Z",
                      "evidence_class": "simulated"}],
        "context": {"geo": "station", "time": "2026-01-01"},
        "method": "window mean", "uncertainty": {"level": "low", "note": "ok"},
        "limitations": [], "next_steps": [], "confidence_state": "verified",
        "domain": "air", "kind": "change",
    }
    assert "simulated_cited_as_evidence" in audit_grounding(result)["blocking"]
    counted = dict(result, kind="data_quality")
    assert "simulated_cited_as_evidence" not in audit_grounding(counted)["blocking"]


def test_verified_capped_at_provisional_on_thin_metadata():
    result = {
        "finding": "Air: pm25 value is 12.",
        "evidence": [{"ref": "external_readings:3", "value": 12, "unit": "",
                      "source": "mystery source", "time": None}],
        "context": {"geo": "station", "time": "2026-01-01"},
        "method": "window mean", "uncertainty": {"level": "low", "note": "ok"},
        "limitations": [], "next_steps": [], "confidence_state": "verified",
        "domain": "air", "kind": "change",
    }
    guarded = guard_interpretation(result)
    assert guarded["withheld"] is False
    assert guarded["result"]["confidence_state"] == "provisional"
    assert {"unknown_provenance", "missing_observation_time", "missing_unit"} <= set(
        guarded["result"]["evidence_grounding"]["warnings"]
    )
