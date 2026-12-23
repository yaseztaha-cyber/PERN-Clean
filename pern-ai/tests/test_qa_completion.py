"""QA completion checks: API contract, input validation and provenance gates.

Pure in-process tests via FastAPI TestClient; no network or external services.
Locks in behavior verified manually during the QA pass of the PERN AI service.
"""
from fastapi.testclient import TestClient

from app.main import app

client = TestClient(app)


def test_health_contract():
    r = client.get("/health")
    assert r.status_code == 200
    body = r.json()
    assert body["status"] == "ok"
    assert body["service"] == "pern-ai"
    assert isinstance(body["version"], str) and body["version"]


def test_health_does_not_leak_secrets():
    text = client.get("/health").text.lower()
    for needle in ("secret", "password", "api_key", "access_token"):
        assert needle not in text


def test_unknown_route_is_404():
    assert client.get("/v1/does-not-exist").status_code == 404


def test_aqi_requires_body():
    assert client.post("/v1/aqi").status_code == 422


def test_aqi_excludes_non_numeric_instead_of_failing():
    r = client.post("/v1/aqi", json={"pollutants": {"pm25": "high"}})
    assert r.status_code == 200
    body = r.json()
    assert body["overall_aqi"] is None
    assert "pm25" in body["excluded"]


def test_aqi_returns_subindex_for_valid_pm25():
    r = client.post("/v1/aqi", json={"pollutants": {"pm25": 12.0}})
    assert r.status_code == 200
    body = r.json()
    # EPA 24h PM2.5 breakpoint: 12.0 ug/m3 -> sub-index 50
    assert body["overall_aqi"] == 50
    assert "pm25" in body["subindices"]


def test_validate_requires_sensor_id():
    assert client.post("/v1/validate", json={}).status_code == 422


def test_validate_sensor_only_returns_typed_status():
    r = client.post("/v1/validate", json={"sensor_id": "s1"})
    assert r.status_code == 200
    body = r.json()
    assert body["sensor_id"] == "s1"
    assert body["status"] == "missing"
    assert "missing_raw" in body["flags"]


def test_heat_index_rejects_non_numeric_and_missing_fields():
    assert client.post("/v1/heat-index", json={"temp_c": "hot", "rh": 50}).status_code == 422
    assert client.post("/v1/heat-index", json={"temp_c": 30}).status_code == 422


def test_heat_index_returns_numeric_values():
    r = client.post("/v1/heat-index", json={"temp_c": 30, "rh": 50})
    assert r.status_code == 200
    body = r.json()
    assert isinstance(body["value_c"], (int, float))
    assert body["value_c"] >= 30


def test_provenance_accepts_plain_record():
    r = client.post("/v1/provenance/check", json={})
    assert r.status_code == 200
    assert r.json() == {"ok": True}


def test_provenance_rejects_derived_without_lineage():
    r = client.post("/v1/provenance/check", json={"provenance": "derived"})
    assert r.status_code == 200
    body = r.json()
    assert body["ok"] is False
    assert "lineage" in body["error"]


def test_provenance_rejects_unknown_provenance_value():
    r = client.post("/v1/provenance/check", json={"provenance": "made-up"})
    assert r.status_code == 200
    assert r.json()["ok"] is False


def test_benchmark_contract():
    r = client.get("/v1/benchmark")
    assert r.status_code == 200
    body = r.json()
    assert "available" in body
