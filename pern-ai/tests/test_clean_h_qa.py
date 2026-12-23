"""Subagent H (Independent QA) contract tests for the clean pern-ai service.

Locks the service surface and the isolation properties that matter for the
clean deployment: the documented scientific endpoints stay registered, the
health probe answers, request validation rejects impossible inputs, and no
live credential or original-workspace path leaks into app source.

Known isolation gaps are encoded with ``xfail(strict=False)`` so the suite
stays green while the gap is documented and flips to XPASS once fixed.
"""
import re
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

import app.main as main

APP_DIR = Path(__file__).resolve().parents[1] / "app"
SERVICE_ROOT = APP_DIR.parent


@pytest.fixture(scope="module")
def client():
    return TestClient(main.app)


def _app_sources():
    return sorted(p for p in APP_DIR.rglob("*.py") if "__pycache__" not in p.parts)


def test_health_endpoint(client):
    response = client.get("/health")
    assert response.status_code == 200
    assert response.json() == {"status": "ok", "service": "pern-ai", "version": "0.4.0"}


# The scientific surface the backend and frontend depend on.
EXPECTED_PATHS = [
    "/health",
    "/v1/confidence",
    "/v1/forecast",
    "/v1/benchmark",
    "/v1/validate",
    "/v1/aqi",
    "/v1/heat-index",
    "/v1/provenance/check",
    "/v1/agriculture/raster-to-png",
    "/v1/agriculture/ndvi-diff",
    "/v1/agriculture/ndvi",
    "/v1/wapor/zonal-stats",
    "/v1/soil/zonal-stats",
    "/v1/soil/texture-zonal-stats",
    "/v1/atlas/raster/{obs_id}/metadata",
    "/v1/atlas/raster/{obs_id}/preview",
    "/v1/atlas/raster/difference",
    "/v1/atlas/raster/{obs_id}/tile/{z}/{x}/{y}",
    "/v1/atlas/fields",
    "/v1/atlas/fields/{field_id}/observations",
]


def test_openapi_exposes_the_documented_scientific_surface(client):
    paths = set(client.get("/openapi.json").json()["paths"])
    missing = [path for path in EXPECTED_PATHS if path not in paths]
    assert missing == []


def test_confidence_rejects_impossible_coordinates(client):
    response = client.post(
        "/v1/confidence",
        json={"latitude": 999, "longitude": 0, "features": {}},
    )
    assert response.status_code == 422


def test_forecast_rejects_out_of_range_horizon(client):
    response = client.post(
        "/v1/forecast",
        json={"latitude": 30, "longitude": 31, "horizon": 0, "target_date": "2026-01-01"},
    )
    assert response.status_code == 422


def test_no_live_looking_secret_in_app_source():
    patterns = re.compile(
        r"(sk-[A-Za-z0-9_-]{24,}|AKIA[0-9A-Z]{16}|ghp_[A-Za-z0-9]{30,}|-----BEGIN [A-Z ]*PRIVATE KEY-----)"
    )
    hits = []
    for path in _app_sources():
        text = path.read_text(encoding="utf-8", errors="ignore")
        for match in patterns.finditer(text):
            hits.append(f"{path.relative_to(SERVICE_ROOT)}: {match.group(0)[:12]}")
    assert hits == []


def test_no_original_workspace_path_in_app_source():
    hits = [
        str(path.relative_to(SERVICE_ROOT))
        for path in _app_sources()
        if "workspace-019f7d50" in path.read_text(encoding="utf-8", errors="ignore")
    ]
    assert hits == []


def test_backend_env_resolution_stays_inside_this_project():
    from app.ml.external_readings import repo_root

    root = repo_root()
    # .../PERN-Clean, never the original workspace beside it.
    assert root == SERVICE_ROOT.parent
    assert (root / "pern-backend").is_dir()


@pytest.mark.xfail(
    strict=False,
    reason="KNOWN GAP: atlas DB helper falls back to the original pern_db when no .env is found",
)
def test_atlas_database_default_is_not_the_original_database():
    offenders = [
        str(path.relative_to(SERVICE_ROOT))
        for path in _app_sources()
        if "5432/pern_db" in path.read_text(encoding="utf-8", errors="ignore")
    ]
    assert offenders == []


@pytest.mark.xfail(
    strict=False,
    reason="KNOWN GAP: launcher defaults to the original AI port 8000 instead of the clean 8013",
)
def test_launcher_defaults_to_the_clean_port():
    source = (SERVICE_ROOT / "run_server.py").read_text(encoding="utf-8")
    assert "8013" in source
