"""Cycle 4 (Subagent 3) regression: data trust / intelligence contracts.

Pure, deterministic checks (no DB, no network). Confirms the Python-side
analytics/interpretation primitives keep the same honesty invariants the
backend relies on: missing data is reported (never fabricated), and
interpretation numbers must be evidence-backed.
"""
from app.analytics.missing_data import analyze_missing_data
from app.interpretation.engine import evidence_violations


def test_missing_data_reports_gaps_and_invalid_separately():
    points = [
        {"t": "2026-01-01T00:00:00", "value": 1.0},
        {"t": "2026-01-02T00:00:00", "value": None},   # invalid
        {"t": "2026-01-04T00:00:00", "value": 4.0},     # gap on 03
        {"t": "not-a-date", "value": 9.0},               # undated
    ]
    r = analyze_missing_data(points, "day")
    assert r["status"] == "ok"
    assert r["n_valid"] == 2
    assert r["n_invalid"] == 1
    assert r["n_undated"] == 1
    assert r["expected_buckets"] == 4
    assert r["observed_buckets"] == 2
    # day2 invalid (not a valid value) + day3 absent => one gap run of 2 buckets.
    assert r["gap_count"] == 1
    assert r["longest_gap"]["buckets"] == 2
    assert r["completeness"] == 0.5
    assert any("not by itself evidence" in s for s in r["limitations"])


def test_missing_data_single_point_has_no_fake_cadence():
    r = analyze_missing_data([{"t": "2026-01-01T00:00:00", "value": 5.0}], "day")
    assert r["status"] == "single_point"
    assert r["cadence"]["status"] == "insufficient_data"
    assert r["completeness"] == 1.0


def test_evidence_violations_rejects_unbacked_numbers():
    backed = {
        "finding": "PM2.5 rose from 10 to 20 ug/m3.",
        "evidence": [
            {"ref": "external_readings:1", "value": 10, "unit": "ug/m3"},
            {"ref": "external_readings:2", "value": 20, "unit": "ug/m3"},
        ],
        "method": "comparison",
        "uncertainty": {"note": "moderate"},
        "limitations": [],
        "next_steps": [],
    }
    assert evidence_violations(backed) == []

    fabricated = dict(backed)
    fabricated["finding"] = "PM2.5 rose from 10 to 20 ug/m3 with 99% certainty."
    assert "99" in evidence_violations(fabricated)
