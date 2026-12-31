"""Phase 11 Stage 4 W8 — unified experiment report contract tests.

ALL DATA IN THIS MODULE IS A SYNTHETIC TEST FIXTURE. It is generated in-memory
and is NOT a real dataset, NOT Cairo data, and must never be cited as model
evidence. The Cairo-shaped case at the bottom mirrors the *field layout* of
``docs/phase11/stage4/data/pm25-cairo-2025/pairs.jsonl`` but uses invented
numbers solely to lock the mapping and the report schema.

These tests cover ``app/virtual_sensors/report.py`` only; they do not touch
the network, the DB, the filesystem, or the orchestrator-owned Cairo study.
"""
from __future__ import annotations

import json

import pytest

from app.virtual_sensors import leakage, splits
from app.virtual_sensors.report import (
    REPORT_SCHEMA_VERSION,
    build_experiment_report,
)

FIXTURE_NOTE = "SYNTHETIC TEST FIXTURE — generated values, not real observations"


# --------------------------------------------------------------------------- #
# Synthetic fixture (clearly labelled)
# --------------------------------------------------------------------------- #

def _synthetic_rows():
    """Two stations x 24 hours on one day, deterministic linear truth."""
    rows = []
    for station, base in (("ST-A", 10.0), ("ST-B", 14.0)):
        for hour in range(24):
            rows.append({
                "station_id": station,
                "ts": f"2025-01-01T{hour:02d}:00:00Z",
                "feature_ts": f"2025-01-01T{hour:02d}:00:00Z",
                "target": base + 0.5 * hour,
            })
    return rows


def _build_report(**overrides):
    rows = _synthetic_rows()
    split = splits.temporal_holdout(rows, time_field="ts", test_frac=0.25)
    test_idx = split.test
    y_test = [rows[i]["target"] for i in test_idx]
    groups = [rows[i]["station_id"] for i in test_idx]
    times = [rows[i]["ts"] for i in test_idx]

    baseline_pred = [v + 2.0 for v in y_test]                      # MAE/bias = 2
    candidate_pred = [v + (0.3 if i % 2 == 0 else -0.3)
                      for i, v in enumerate(y_test)]               # MAE = 0.3

    leak = leakage.check_pair_dataset(rows, time_field="ts")
    uncertainty = {
        "status": "ok", "method": "split_conformal",
        "coverage_target": 0.90, "calibration_n": 120,
        "n": len(y_test), "empirical_coverage": 0.90, "mean_width": 4.0,
    }
    kwargs = dict(
        experiment_id="synthetic-exp",
        dataset_id="synthetic-ds-v0",
        y_true=y_test,
        baselines={"constant_offset": baseline_pred},
        candidates={"alternating": {
            "predictions": candidate_pred,
            "kind": "synthetic_ml",
            "model_id": "synthetic-alt",
            "model_version": "v0-test",
            "deployment_status": "research",
            "artifact": {"role": "model_bundle",
                         "path": "virtual_sensors/synthetic-alt/0/model.onnx",
                         "sha256": "b" * 64, "format": "onnx"},
        }},
        holdout=split,
        groups=groups,
        timestamps=times,
        leakage_result=leak,
        uncertainty=uncertainty,
        artifacts=[{"role": "dataset_manifest",
                    "path": "synthetic/manifest.json", "sha256": "a" * 64}],
        generated_at="2026-01-01T00:00:00+00:00",
        dataset={"n": len(rows), "checksum": "c" * 64,
                 "provenance": FIXTURE_NOTE},
        notes=[FIXTURE_NOTE],
    )
    kwargs.update(overrides)
    return build_experiment_report(**kwargs)


_PASS_CRITERIA = {
    "criteria_id": "synthetic-pre-registered-v1",
    "version": "1",
    "source": "test_p11_s4_report.py (synthetic)",
    "pre_registered": True,
    "rules": [
        {"id": "leak_clean", "type": "leakage_clean"},
        {"id": "volume", "type": "min_counts", "min_n": 48, "min_stations": 2},
        {"id": "beats_baseline", "type": "relative_improvement",
         "candidate": "alternating", "baseline": "constant_offset",
         "metric": "mae", "min_relative": 0.50},
        {"id": "coverage", "type": "coverage_range",
         "target": 0.90, "tolerance": 0.05},
    ],
}


# --------------------------------------------------------------------------- #
# Schema / assembly
# --------------------------------------------------------------------------- #

def test_report_has_full_contract_shape():
    report = _build_report()
    required = [
        "schema_version", "report_id", "experiment_id", "model_key",
        "experiment_kind", "generated_at", "dataset", "holdout",
        "baselines", "candidates", "primary_result", "comparison",
        "residual", "diurnal", "subgroups", "uncertainty", "leakage",
        "artifacts", "acceptance", "provenance", "notes",
    ]
    for key in required:
        assert key in report, f"missing {key}"
    assert report["schema_version"] == REPORT_SCHEMA_VERSION == "1.0"
    assert report["report_id"] == "synthetic-exp"
    assert report["generated_at"] == "2026-01-01T00:00:00+00:00"

    ds = report["dataset"]
    assert ds["dataset_id"] == "synthetic-ds-v0"
    assert ds["n"] == 48 and ds["n_stations"] == 2
    assert ds["stations"] == ["ST-A", "ST-B"]
    assert ds["period"]["start"].startswith("2025-01-01")
    assert ds["period"]["end"].startswith("2025-01-01")

    h = report["holdout"]
    assert h["method"] == "temporal"
    assert h["train_n"] == 38 and h["test_n"] == 10


def test_metrics_are_computed_from_predictions():
    report = _build_report()
    base = report["baselines"][0]["metrics"]
    cand = report["candidates"][0]["metrics"]
    assert set(base) == {"n", "mae", "rmse", "bias", "r2"}
    assert base["n"] == 10
    assert base["mae"] == pytest.approx(2.0)
    assert base["rmse"] == pytest.approx(2.0)
    assert base["bias"] == pytest.approx(2.0)
    assert cand["mae"] == pytest.approx(0.3)
    assert cand["bias"] == pytest.approx(0.0, abs=1e-12)
    assert report["primary_result"] == "alternating"


def test_residual_diurnal_and_subgroups():
    report = _build_report()
    assert report["residual"]["n"] == 10
    assert set(report["residual"]["quantiles"]) == {
        "min", "q05", "q25", "median", "q75", "q95", "max"}
    diurnal = report["diurnal"]
    assert diurnal and {d["hour"] for d in diurnal} == {19, 20, 21, 22, 23}
    for bucket in diurnal:
        assert {"hour", "n", "mae", "rmse", "bias"} <= set(bucket)
        assert bucket["n"] == 2
    assert set(report["subgroups"]["station"]) == {"ST-A", "ST-B"}
    for group in report["subgroups"]["station"].values():
        assert {"n", "mae", "rmse", "bias", "r2"} <= set(group)


def test_leakage_and_uncertainty_and_checksums_pass_through():
    report = _build_report()
    assert report["leakage"]["passed"] is True
    assert report["leakage"]["ok"] is True
    assert report["leakage"]["flags"]["future_features"] is False

    u = report["uncertainty"]
    assert u["result"] == "alternating"
    assert u["empirical_coverage"] == 0.90
    assert u["calibration_n"] == 120 and u["status"] == "ok"

    checksums = [a["sha256"] for a in report["artifacts"]]
    assert "a" * 64 in checksums and "b" * 64 in checksums
    candidate_artifact = report["candidates"][0]["artifact"]
    assert candidate_artifact["sha256"] == "b" * 64


def test_report_is_strict_json_and_deterministic():
    first = _build_report()
    second = _build_report()
    assert first == second  # fixed generated_at -> byte-equal dict
    # allow_nan=False proves no NaN/Infinity leaked into the document.
    encoded = json.dumps(first, allow_nan=False)
    assert json.loads(encoded)["experiment_id"] == "synthetic-exp"


# --------------------------------------------------------------------------- #
# Acceptance engine — generic, no built-in thresholds
# --------------------------------------------------------------------------- #

def test_no_criteria_means_not_evaluated():
    report = _build_report()
    acc = report["acceptance"]
    assert acc["decision"] == "not_evaluated"
    assert acc["decision_source"] == "none"
    assert acc["checks"] == []


def test_acceptance_all_rules_pass():
    report = _build_report(acceptance_criteria=_PASS_CRITERIA)
    acc = report["acceptance"]
    assert acc["decision"] == "accepted"
    assert acc["blocking_failures"] == []
    assert all(c["passed"] is True for c in acc["checks"])
    ids = {c["id"] for c in acc["checks"]}
    assert ids == {"leak_clean", "volume", "beats_baseline", "coverage"}


def test_acceptance_required_failure_rejects():
    criteria = {"rules": [{
        "id": "unrealistic_mae", "type": "metric_compare",
        "result": "alternating", "metric": "mae", "op": "<=", "value": 0.01}]}
    report = _build_report(acceptance_criteria=criteria)
    assert report["acceptance"]["decision"] == "rejected"
    assert report["acceptance"]["blocking_failures"] == ["unrealistic_mae"]


def test_acceptance_missing_evidence_is_inconclusive_not_pass():
    criteria = {"rules": [{
        "id": "coverage", "type": "coverage_range",
        "target": 0.90, "tolerance": 0.05}]}
    report = _build_report(uncertainty=None, acceptance_criteria=criteria)
    acc = report["acceptance"]
    assert acc["decision"] == "inconclusive"
    assert acc["checks"][0]["passed"] is None


def test_human_approval_overrides_precheck():
    criteria = {"rules": [{
        "id": "tight", "type": "metric_compare",
        "result": "alternating", "metric": "mae", "op": "<=", "value": 0.01}]}
    report = _build_report(
        acceptance_criteria=criteria,
        human_approval={"decision": "accepted", "approved_by": "synthetic-reviewer",
                        "approved_at": "2026-01-02T00:00:00+00:00",
                        "rationale": "synthetic override fixture"})
    acc = report["acceptance"]
    assert acc["decision"] == "accepted"
    assert acc["decision_source"] == "human"
    assert acc["human_approval"]["approved_by"] == "synthetic-reviewer"


def test_unsupported_rule_does_not_auto_pass():
    criteria = {"rules": [{"id": "mystery", "type": "some_future_check"}]}
    report = _build_report(acceptance_criteria=criteria)
    assert report["acceptance"]["decision"] == "inconclusive"
    assert report["acceptance"]["checks"][0]["passed"] is None


# --------------------------------------------------------------------------- #
# Precomputed-metrics path (how the Cairo results.json maps in)
# --------------------------------------------------------------------------- #

def test_precomputed_metrics_report_maps_legacy_study_shape():
    """No predictions are available for the Cairo study (only aggregate
    metrics), so the helper must accept a precomputed metric block and leave
    prediction-only sections null/empty rather than fabricating them."""
    report = build_experiment_report(
        experiment_id="synthetic-cairo-shaped-study",
        dataset_id="synthetic-cairo-2025-v0",
        model_key=None,
        experiment_kind="temporal_bias_study",
        generated_at="2026-01-01T00:00:00+00:00",
        dataset={
            "n": 717, "n_stations": 1, "stations": ["1621200"],
            "period": {"start": "2025-02-02T00:00:00.000Z",
                       "end": "2025-03-03T23:00:00.000Z",
                       "field": "observed_at"},
            "target": {"name": "pm25", "unit": "ug/m3", "averaging": "1h"},
            "checksum": "d" * 64,
            "provenance": FIXTURE_NOTE,
        },
        holdout={"method": "temporal", "train_n": 501, "test_n": 216,
                 "cutoff": "2025-02-22T21:00:00.000Z",
                 "implementation": "synthetic chronological 70/30 cut"},
        baselines={
            "raw_cams_pm25": {"kind": "grid_direct", "metrics": {
                "n": 216, "mae": 16.0, "rmse": 24.0, "bias": -14.0, "r2": -0.1}},
            "mean_bias_corrected": {"kind": "train_mean_bias_shift", "metrics": {
                "n": 216, "mae": 15.0, "rmse": 20.0, "bias": 2.8, "r2": 0.24}},
        },
        candidates={"random_forest": {"kind": "ml", "metrics": {
            "n": 216, "mae": 13.0, "rmse": 20.0, "bias": -3.0, "r2": 0.18}}},
        notes=[FIXTURE_NOTE, "Mirrors pm25-cairo-temporal-bias-study/results.json layout."],
    )

    assert report["dataset"]["n"] == 717
    assert report["dataset"]["n_stations"] == 1
    assert report["holdout"]["train_n"] == 501
    assert report["holdout"]["test_n"] == 216
    assert report["baselines"][0]["metrics"]["mae"] == 16.0
    assert report["candidates"][0]["metrics"]["r2"] == 0.18
    # No predictions -> no fabricated residual/diurnal/subgroups/coverage.
    assert report["residual"] is None
    assert report["diurnal"] is None
    assert report["subgroups"] == {}
    assert report["uncertainty"] is None
    assert report["leakage"] is None
    assert report["artifacts"] == []
    assert report["acceptance"]["decision"] == "not_evaluated"
    # Comparison still works from precomputed metrics.
    delta = report["comparison"]["deltas"][0]
    assert delta["candidate"] == "random_forest"
    assert delta["baseline"] == "raw_cams_pm25"
    assert delta["mae"]["improves"] is True
    assert delta["mae"]["relative"] == pytest.approx((16.0 - 13.0) / 16.0)
    json.dumps(report, allow_nan=False)


def test_cairo_pair_record_layout_derives_diurnal():
    """Records shaped like stage4/data/pm25-cairo-2025/pairs.jsonl map
    directly: target_pm25_ugm3 is truth, features.pm2_5 is the raw CAMS
    baseline, observed_at drives period + diurnal."""
    pairs = [{
        "station_id": "1621200",
        "observed_at": f"2025-02-02T{h:02d}:00:00.000Z",
        "predictor_time": f"2025-02-02T{h:02d}:00:00",
        "target_pm25_ugm3": 20.0 + h,
        "features": {"pm2_5": 18.0 + 0.5 * h},
    } for h in range(24)]
    y = [p["target_pm25_ugm3"] for p in pairs]
    cams = [p["features"]["pm2_5"] for p in pairs]

    report = build_experiment_report(
        experiment_id="synthetic-pairs-mapping",
        dataset_id="synthetic-cairo-pairs-v0",
        y_true=y,
        timestamps=[p["observed_at"] for p in pairs],
        groups=[p["station_id"] for p in pairs],
        time_field="observed_at",
        baselines={"raw_cams_pm25": cams},
        generated_at="2026-01-01T00:00:00+00:00",
        dataset={"n": len(pairs)},
        notes=[FIXTURE_NOTE],
    )
    assert report["dataset"]["period"]["field"] == "observed_at"
    assert report["dataset"]["period"]["start"] == "2025-02-02T00:00:00.000Z"
    assert len(report["diurnal"]) == 24
    assert report["subgroups"]["station"]["1621200"]["n"] == 24
    assert report["baselines"][0]["metrics"]["n"] == 24


def test_array_predictions_require_y_and_ids_required():
    with pytest.raises(ValueError):
        build_experiment_report(experiment_id="", dataset_id="d")
    with pytest.raises(ValueError):
        build_experiment_report(
            experiment_id="e", dataset_id="d",
            baselines={"x": [1.0, 2.0]})  # no y_true
