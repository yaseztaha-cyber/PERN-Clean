"""Security unit tests for Atlas raster storage containment."""
import os

import pytest

from app.atlas.raster import (
    allowed_storage_root,
    database_url,
    legacy_storage_roots,
    resolve_storage_path,
)


def test_allowed_root_is_satellite_storage():
    root = allowed_storage_root()
    assert root.endswith(os.path.join("storage", "satellite"))


def test_default_root_matches_backend_storage_dir():
    """The default must agree with sentinel2-processing.storageDir():
    <repo>/storage/satellite, not the pre-migration backend-local tree."""
    here = os.path.dirname(os.path.realpath(__file__))          # pern-ai/tests
    repo = os.path.dirname(os.path.dirname(here))               # <repo>
    assert allowed_storage_root() == os.path.realpath(os.path.join(repo, "storage", "satellite"))


def test_path_inside_root_resolves():
    root = allowed_storage_root()
    inside = os.path.join(root, "product.tif")
    assert resolve_storage_path(inside) == os.path.realpath(inside)


def test_path_outside_root_rejected():
    assert resolve_storage_path("/etc/passwd") is None
    assert resolve_storage_path("../../pern-backend/.env") is None


def test_traversal_from_root_rejected():
    root = allowed_storage_root()
    escape = os.path.join(root, "..", "..", ".env")
    assert resolve_storage_path(escape) is None


def test_empty_and_non_string_rejected():
    assert resolve_storage_path(None) is None
    assert resolve_storage_path("") is None
    assert resolve_storage_path(123) is None


def test_legacy_backend_storage_path_is_contained():
    """Observations written before the migration point at the backend-local
    tree; that path is still a readable, contained location."""
    legacy = legacy_storage_roots()[0]
    stored = os.path.join(legacy, "product.tif")
    assert resolve_storage_path(stored) == os.path.realpath(stored)


def test_stale_absolute_path_remaps_by_basename(tmp_path, monkeypatch):
    """A metadata path from the old workspace resolves to the migrated
    product under the canonical root (same file name)."""
    root = tmp_path / "satellite"
    root.mkdir()
    product = root / "s2-field-001-acq.tif"
    product.write_bytes(b"II*\x00")
    monkeypatch.setenv("AGRI_SATELLITE_STORAGE_DIR", str(root))

    stale = r"D:\old\workspace\pern-backend\storage\satellite\s2-field-001-acq.tif"
    assert resolve_storage_path(stale) == os.path.realpath(product)


def test_stale_path_without_migrated_file_rejected(tmp_path, monkeypatch):
    root = tmp_path / "satellite"
    root.mkdir()
    monkeypatch.setenv("AGRI_SATELLITE_STORAGE_DIR", str(root))
    assert resolve_storage_path(r"D:\old\workspace\storage\missing.tif") is None


def test_remap_never_escapes_root(tmp_path, monkeypatch):
    """Poisoned metadata cannot use the basename fallback to escape: only
    names that exist inside the root are ever served."""
    root = tmp_path / "satellite"
    root.mkdir()
    outside = tmp_path / "secret.env"
    outside.write_text("SECRET=1")
    monkeypatch.setenv("AGRI_SATELLITE_STORAGE_DIR", str(root))
    assert resolve_storage_path(str(outside)) is None
    assert resolve_storage_path(os.path.join(str(root), "..", "secret.env")) is None


def test_database_url_prefers_environment(monkeypatch):
    monkeypatch.setenv("DATABASE_URL", "postgresql://env@host:5432/env_db")
    assert database_url() == "postgresql://env@host:5432/env_db"
    assert database_url(env_path="does-not-exist") == "postgresql://env@host:5432/env_db"


def test_database_url_reads_backend_env_file(tmp_path, monkeypatch):
    monkeypatch.delenv("DATABASE_URL", raising=False)
    env_file = tmp_path / ".env"
    env_file.write_text(
        "# comment\nOTHER=1\nDATABASE_URL=postgresql://file@host:5432/file_db\n",
        encoding="utf-8",
    )
    assert database_url(env_path=str(env_file)) == "postgresql://file@host:5432/file_db"


def test_database_url_quotes_stripped(tmp_path, monkeypatch):
    monkeypatch.delenv("DATABASE_URL", raising=False)
    env_file = tmp_path / ".env"
    env_file.write_text('DATABASE_URL="postgresql://q@host:5432/q_db"\n', encoding="utf-8")
    assert database_url(env_path=str(env_file)) == "postgresql://q@host:5432/q_db"


def test_database_url_fails_closed_without_env_or_file(monkeypatch):
    """SEC-8: no configuration must never fall back to the historical pern_db."""
    monkeypatch.delenv("DATABASE_URL", raising=False)
    monkeypatch.delenv("PERN_ALLOW_FOREIGN_DB", raising=False)
    with pytest.raises(RuntimeError, match="No database configured"):
        database_url(env_path="does-not-exist")
