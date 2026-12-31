"""Subagent 8 (Security/QA): fail-closed database isolation for pern-ai.

pern-ai must only ever talk to the clean PERN database. These tests lock:
  * no configuration -> error (never the historical pern_db default),
  * the original database is refused by name and by SHA-256 fingerprint,
  * non-PostgreSQL / malformed connection strings are refused,
  * PERN_REQUIRED_DB_NAME pins the accepted database when set,
  * PERN_ALLOW_FOREIGN_DB=1 is the only explicit override,
  * the external-readings loader applies the same guard before connecting.

All offline: no database connection is opened by any test here.
"""
import hashlib

import pytest

from app.atlas.raster import assert_isolated_database_url, database_url
from app.ml.external_readings import fetch_external_rows, read_database_url


def _clear(monkeypatch):
    for key in (
        "DATABASE_URL",
        "PERN_ALLOW_FOREIGN_DB",
        "PERN_REQUIRED_DB_NAME",
        "PERN_ORIGINAL_DB_FINGERPRINT",
    ):
        monkeypatch.delenv(key, raising=False)


def _fingerprint(host, port, db):
    return hashlib.sha256(f"{host}|{port}|{db}".encode()).hexdigest()


# ---------------------------------------------------------------------------
# database_url(): resolution is fail-closed
# ---------------------------------------------------------------------------

def test_missing_configuration_raises_instead_of_using_pern_db(monkeypatch, tmp_path):
    _clear(monkeypatch)
    with pytest.raises(RuntimeError, match="No database configured"):
        database_url(env_path=str(tmp_path / "missing.env"))


def test_empty_env_file_value_raises(monkeypatch, tmp_path):
    _clear(monkeypatch)
    env = tmp_path / ".env"
    env.write_text("DATABASE_URL=\n", encoding="utf-8")
    with pytest.raises(RuntimeError, match="No database configured"):
        database_url(env_path=str(env))


def test_environment_wins_over_file(monkeypatch, tmp_path):
    _clear(monkeypatch)
    monkeypatch.setenv("DATABASE_URL", "postgresql://u:p@localhost:5432/pern_clean_dev")
    env = tmp_path / ".env"
    env.write_text("DATABASE_URL=postgresql://u:p@localhost:5432/other\n", encoding="utf-8")
    assert database_url(env_path=str(env)) == "postgresql://u:p@localhost:5432/pern_clean_dev"


def test_clean_database_accepted(monkeypatch):
    _clear(monkeypatch)
    url = "postgresql://user:secret@db.internal:5432/pern_clean_dev"
    monkeypatch.setenv("DATABASE_URL", url)
    assert database_url() == url


def test_historical_pern_db_refused_by_name(monkeypatch):
    _clear(monkeypatch)
    monkeypatch.setenv("DATABASE_URL", "postgresql://pern:pern_secret@localhost:5432/pern_db")
    with pytest.raises(RuntimeError, match="historical PERN database"):
        database_url()


def test_pern_db_in_env_file_refused(monkeypatch, tmp_path):
    _clear(monkeypatch)
    env = tmp_path / ".env"
    env.write_text(
        "# comment\nOTHER=1\nDATABASE_URL=\"postgresql://pern:x@localhost:5432/pern_db\"\n",
        encoding="utf-8",
    )
    with pytest.raises(RuntimeError, match="historical PERN database"):
        database_url(env_path=str(env))


def test_original_database_refused_by_fingerprint_even_if_name_allowed(monkeypatch):
    _clear(monkeypatch)
    monkeypatch.setenv("DATABASE_URL", "postgresql://u:p@db-original.internal:5432/renamed")
    monkeypatch.setenv("PERN_REQUIRED_DB_NAME", "renamed")
    monkeypatch.setenv(
        "PERN_ORIGINAL_DB_FINGERPRINT", _fingerprint("db-original.internal", 5432, "renamed")
    )
    with pytest.raises(RuntimeError, match="ORIGINAL PERN database"):
        database_url()


def test_default_port_is_part_of_fingerprint(monkeypatch):
    _clear(monkeypatch)
    monkeypatch.setenv("DATABASE_URL", "postgresql://u:p@localhost/renamed")
    monkeypatch.setenv(
        "PERN_ORIGINAL_DB_FINGERPRINT", _fingerprint("localhost", 5432, "renamed")
    )
    with pytest.raises(RuntimeError, match="ORIGINAL PERN database"):
        database_url()


def test_required_db_name_is_enforced_when_set(monkeypatch):
    _clear(monkeypatch)
    monkeypatch.setenv("DATABASE_URL", "postgresql://u:p@localhost:5432/some_other_db")
    monkeypatch.setenv("PERN_REQUIRED_DB_NAME", "pern_clean_dev")
    with pytest.raises(RuntimeError, match="required isolated database"):
        database_url()


def test_non_postgres_scheme_refused(monkeypatch):
    _clear(monkeypatch)
    monkeypatch.setenv("DATABASE_URL", "mysql://u:p@localhost:3306/pern_clean_dev")
    with pytest.raises(RuntimeError, match="non-PostgreSQL"):
        database_url()


def test_dsn_without_database_name_refused(monkeypatch):
    _clear(monkeypatch)
    monkeypatch.setenv("DATABASE_URL", "postgresql://u:p@localhost:5432/")
    with pytest.raises(RuntimeError, match="without a database name"):
        database_url()


def test_allow_foreign_override_is_explicit(monkeypatch):
    _clear(monkeypatch)
    url = "postgresql://u:p@localhost:5432/analytics_replica"
    monkeypatch.setenv("DATABASE_URL", url)
    monkeypatch.setenv("PERN_ALLOW_FOREIGN_DB", "1")
    assert database_url() == url


def test_allow_foreign_override_does_not_bypass_missing_config(monkeypatch, tmp_path):
    _clear(monkeypatch)
    monkeypatch.setenv("PERN_ALLOW_FOREIGN_DB", "1")
    with pytest.raises(RuntimeError, match="No database configured"):
        database_url(env_path=str(tmp_path / "missing.env"))


# ---------------------------------------------------------------------------
# external-readings loader: same guard before connecting
# ---------------------------------------------------------------------------

def test_external_loader_refuses_pern_db_before_connecting(monkeypatch):
    _clear(monkeypatch)
    with pytest.raises(RuntimeError, match="historical PERN database"):
        fetch_external_rows(
            database_url="postgresql://pern:x@localhost:5432/pern_db",
            connect_timeout=1,
        )


def test_external_loader_refuses_fingerprint_match(monkeypatch):
    _clear(monkeypatch)
    monkeypatch.setenv(
        "PERN_ORIGINAL_DB_FINGERPRINT", _fingerprint("127.0.0.1", 5432, "pern_clean_dev")
    )
    with pytest.raises(RuntimeError, match="ORIGINAL PERN database"):
        fetch_external_rows(
            database_url="postgresql://u:p@127.0.0.1:5432/pern_clean_dev",
            connect_timeout=1,
        )


def test_read_database_url_still_returns_none_without_config(monkeypatch, tmp_path):
    _clear(monkeypatch)
    assert read_database_url(tmp_path / "missing.env") is None
