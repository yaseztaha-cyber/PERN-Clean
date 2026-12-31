"""Tests for the file-backed Model Laboratory registry (real runs only).

Covers dataset manifest validation/registration, CSV inspection, an actual
locked-holdout run persisted with its metrics and artifact, benchmark
comparison, ModelMetadata contract enforcement, status transitions,
retraining history and the sanitized public snapshot.
"""
import json

import numpy as np
import pandas as pd
import pytest

from app.model_lab import (
    MIN_VALIDATION_ROWS,
    compare_runs,
    dataset_manifest,
    export_public_registry,
    get_run,
    inspect_dataset,
    list_datasets,
    list_models,
    load_registry,
    main,
    public_registry_snapshot,
    record_retrain,
    register_dataset,
    register_model,
    run_experiment_job,
    save_registry,
    set_model_status,
    validate_dataset_manifest,
    validate_model_metadata,
)


def daily_csv(path, days=200, seed=0):
    rng = np.random.default_rng(seed)
    ts = pd.date_range("2025-01-01", periods=days, freq="D")
    temp = 20 + 8 * np.sin(2 * np.pi * np.arange(days) / 365.25) + rng.normal(0, 1, days)
    df = pd.DataFrame({
        "ts": ts, "latitude": 30.0, "longitude": 31.0,
        "temperature": temp, "humidity": rng.uniform(30, 80, days),
        "target": temp,
    })
    df.to_csv(path, index=False)
    return path


def test_registry_roundtrip_and_missing_file(tmp_path):
    assert load_registry("runs", tmp_path)["entries"] == []
    doc = {"kind": "runs", "entries": [{"run_id": "r1"}]}
    path = save_registry("runs", doc, tmp_path)
    assert path.exists()
    assert load_registry("runs", tmp_path)["entries"][0]["run_id"] == "r1"
    assert load_registry("runs", tmp_path)["updated_at"]


def test_unknown_registry_kind_rejected(tmp_path):
    with pytest.raises(ValueError):
        load_registry("nope", tmp_path)


def test_dataset_manifest_and_duplicate_registration(tmp_path):
    csv = daily_csv(tmp_path / "d.csv")
    manifest = dataset_manifest(csv, dataset_id="toy_t2m", target="target",
                                source="unit-test", provenance="synthetic",
                                value_cols=("temperature",))
    assert manifest["rows"] == 200
    assert len(manifest["sha256"]) == 64
    assert manifest["stats"]["n_sites"] == 1
    # target is exactly the same-day temperature here, not next-day
    assert manifest["stats"]["target_is_next_temperature_frac"] == 0.0
    first = register_dataset(manifest, root=tmp_path)
    second = register_dataset(manifest, root=tmp_path)
    assert first["registered"] is True
    assert second["duplicate"] is True
    assert first["entry"]["record_id"] == second["entry"]["record_id"]
    assert len(list_datasets(tmp_path)) == 1


def test_dataset_manifest_validation():
    errors = validate_dataset_manifest({"dataset_id": "x"})
    assert any("path" in e for e in errors)
    assert any("sha256" in e for e in errors)
    assert validate_dataset_manifest({
        "dataset_id": "x", "path": "p", "sha256": "a" * 64, "rows": 3,
        "target": "t", "source": "s", "provenance": "p"}) == []


def test_inspect_dataset_reports_missing_and_duplicates(tmp_path):
    csv = daily_csv(tmp_path / "d.csv", days=10)
    df = pd.read_csv(csv)
    df.loc[3, "target"] = np.nan
    df = pd.concat([df, df.iloc[[0]]], ignore_index=True)
    df.to_csv(csv, index=False)
    out = inspect_dataset(csv, target_col="target", value_cols=("temperature",))
    assert out["rows"] == 11
    assert out["target_missing"] == 1
    assert out["duplicated_site_ts"] == 1
    assert out["n_sites"] == 1
    assert out["ts_min"].startswith("2025-01-01")


def test_real_run_is_persisted_with_metrics_and_artifact(tmp_path):
    csv = daily_csv(tmp_path / "d.csv")
    manifest = dataset_manifest(csv, dataset_id="toy_t2m", target="target",
                                source="unit-test", provenance="synthetic")
    record = register_dataset(manifest, root=tmp_path)["entry"]
    run = run_experiment_job(record["record_id"], "target", 1,
                             config={"season": 7, "lag_steps": (1, 7),
                                     "roll_steps": (7,), "split_by": "rows"},
                             root=tmp_path, candidates=("ridge",))
    assert run["status"] == "completed"
    assert run["result"]["split"]["n_test"] > 0
    assert "persistence" in run["result"]["models"]
    assert run["duration_s"] >= 0
    assert run["artifact_path"] and (tmp_path / "artifacts").exists()
    stored = get_run(run["run_id"], tmp_path)
    assert stored["run_id"] == run["run_id"]


def test_compare_runs_ranks_models(tmp_path):
    csv = daily_csv(tmp_path / "d.csv")
    manifest = dataset_manifest(csv, dataset_id="toy_t2m", target="target",
                                source="unit-test", provenance="synthetic")
    record = register_dataset(manifest, root=tmp_path)["entry"]
    run = run_experiment_job(record["record_id"], "target", 1,
                             config={"season": 7, "lag_steps": (1,), "roll_steps": (),
                                     "split_by": "rows"},
                             root=tmp_path, candidates=("ridge",))
    cmp = compare_runs([run["run_id"]], root=tmp_path)
    assert {"persistence", "ridge"} <= {r["model"] for r in cmp["rows"]}
    assert len(cmp["ranking"]) == len(cmp["rows"])
    assert all("beats_baseline" in r for r in cmp["rows"])


def _model_metadata(run, **overrides):
    test = run["result"]["models"]["persistence"]["test"]
    meta = {
        "model_id": "toy_model", "version": "1",
        "target": "target", "features": ["y_origin"],
        "dataset_version": run["dataset"],
        "metrics": {k: test.get(k) for k in ("mae", "rmse", "bias", "mase", "r2")},
        "validation": {"protocol": "temporal", "n_test": test["n"]},
        "status": "experimental", "card_path": "cards/toy.md",
        "baseline_comparison": {"baseline": "persistence", "delta_mae": 0.0},
    }
    meta.update(overrides)
    return meta


def test_model_metadata_contract_and_status_transitions(tmp_path):
    csv = daily_csv(tmp_path / "d.csv")
    manifest = dataset_manifest(csv, dataset_id="toy_t2m", target="target",
                                source="unit-test", provenance="synthetic")
    record = register_dataset(manifest, root=tmp_path)["entry"]
    run = run_experiment_job(record["record_id"], "target", 1,
                             config={"season": 7, "lag_steps": (1,), "roll_steps": (),
                                     "split_by": "rows"},
                             root=tmp_path, candidates=("ridge",))
    assert run["result"]["split"]["n_test"] >= MIN_VALIDATION_ROWS

    bad = _model_metadata(run, status="production")
    errors = validate_model_metadata(bad)
    assert any("approved_by" in e for e in errors)
    assert any("deployment_decision" in e for e in errors)

    out = register_model(_model_metadata(run), root=tmp_path,
                         card_markdown="# Toy model card\n\nmetrics from a real run\n")
    assert out["registered"] is True
    model = list_models(tmp_path)[0]
    assert model["status"] == "experimental"
    assert (tmp_path / model["card_path"]).exists()

    with pytest.raises(ValueError):
        set_model_status("toy_model", "production", root=tmp_path)  # illegal jump

    moved = set_model_status("toy_model", "validated", reason="locked holdout ok",
                             root=tmp_path)
    assert moved["updated"] is True
    assert moved["entry"]["status"] == "validated"
    assert moved["entry"]["history"][-1]["reason"] == "locked holdout ok"

    # public snapshot: validated models with a locked split are published;
    # experimental ones are not.
    snap = public_registry_snapshot(tmp_path)
    assert [m["model_id"] for m in snap["models"]] == ["toy_model"]
    assert "toy_model" in snap["model_cards"]
    assert snap["datasets"][0]["dataset_id"] == "toy_t2m"
    assert "path" not in snap["datasets"][0]
    out_path = export_public_registry(root=tmp_path)
    assert json.loads(out_path.read_text())["models"][0]["model_id"] == "toy_model"


def test_experimental_model_is_not_public(tmp_path):
    csv = daily_csv(tmp_path / "d.csv")
    manifest = dataset_manifest(csv, dataset_id="toy_t2m", target="target",
                                source="unit-test", provenance="synthetic")
    record = register_dataset(manifest, root=tmp_path)["entry"]
    run = run_experiment_job(record["record_id"], "target", 1,
                             config={"season": 7, "lag_steps": (1,), "roll_steps": (),
                                     "split_by": "rows"},
                             root=tmp_path, candidates=("ridge",))
    register_model(_model_metadata(run), root=tmp_path, card_markdown="# card\n")
    assert public_registry_snapshot(tmp_path)["models"] == []


def test_retrain_history_requires_real_run(tmp_path):
    csv = daily_csv(tmp_path / "d.csv")
    manifest = dataset_manifest(csv, dataset_id="toy_t2m", target="target",
                                source="unit-test", provenance="synthetic")
    record = register_dataset(manifest, root=tmp_path)["entry"]
    run = run_experiment_job(record["record_id"], "target", 1,
                             config={"season": 7, "lag_steps": (1,), "roll_steps": (),
                                     "split_by": "rows"},
                             root=tmp_path, candidates=("ridge",))
    register_model(_model_metadata(run), root=tmp_path, card_markdown="# card\n")
    with pytest.raises(KeyError):
        record_retrain("toy_model", "run_missing", "rejected", root=tmp_path)
    entry = record_retrain("toy_model", run["run_id"], "rejected",
                           metrics={"mae": 1.0}, notes="worse than baseline",
                           root=tmp_path)
    assert entry["decision"] == "rejected"
    assert load_registry("retrain_history", tmp_path)["entries"][0]["run_id"] == run["run_id"]


def test_cli_export_public(tmp_path, capsys):
    rc = main(["--root", str(tmp_path), "export-public"])
    assert rc == 0
    assert (tmp_path / "public_registry.json").exists()
    assert "public_registry.json" in capsys.readouterr().out
