"""Atlas raster utilities: read GeoTIFF metadata and render PNG previews."""
from __future__ import annotations

import base64
import hashlib
import io
import json
import math
import os
from typing import Any
from urllib.parse import unquote, urlsplit

import numpy as np
import rasterio
from PIL import Image
from rasterio.warp import transform_bounds


NODATA_DEFAULT = -9999.0


def _repo_root():
    # <repo>/pern-ai/app/atlas/raster.py -> <repo>
    here = os.path.dirname(os.path.realpath(__file__))
    return os.path.dirname(os.path.dirname(os.path.dirname(here)))


def allowed_storage_root():
    """Canonical directory raster files are served from (containment boundary).

    Default matches pern-backend sentinel2-processing.storageDir(): the
    managed tree <repo>/storage/satellite. AGRI_SATELLITE_STORAGE_DIR overrides
    it in deployments that keep raster products elsewhere.
    """
    env = os.environ.get("AGRI_SATELLITE_STORAGE_DIR")
    if env:
        return os.path.realpath(env)
    return os.path.realpath(os.path.join(_repo_root(), "storage", "satellite"))


def legacy_storage_roots():
    """Read-only locations recorded by observations from before the storage
    migration (the backend-local tree products used to be written to)."""
    return [os.path.realpath(os.path.join(_repo_root(), "pern-backend", "storage", "satellite"))]


def _contained(root, real):
    return real == root or real.startswith(root + os.sep)


def resolve_storage_path(storage_path):
    """Resolve a stored raster path to a file inside the storage boundary.

    Metadata written before the storage migration records absolute paths in
    the old workspace or the backend-local tree while the product itself now
    lives in the canonical storage directory under the same file name, so
    resolution tries in order:
      1. the recorded path, when it is contained in an allowed root;
      2. <root>/<basename> for each allowed root, when that file exists.

    Returns the real path or None. Path traversal / poisoned metadata still
    never escapes the allowed roots.
    """
    if not storage_path or not isinstance(storage_path, str):
        return None
    roots = [allowed_storage_root()] + legacy_storage_roots()
    real = os.path.realpath(storage_path)
    contained = any(_contained(root, real) for root in roots)
    if contained and os.path.exists(real):
        return real
    name = os.path.basename(storage_path)
    if name and name not in (".", ".."):
        for root in roots:
            candidate = os.path.realpath(os.path.join(root, name))
            if _contained(root, candidate) and os.path.exists(candidate):
                return candidate
    # Keep the historical contract: a contained path is returned even when
    # the file is missing (callers report "raster file not found" themselves).
    return real if contained else None


def assert_isolated_database_url(url):
    """Fail-closed identity check for a pern-ai database connection string.

    pern-ai is a sidecar of the clean backend and must never read from (or
    write to) the original PERN database. The backend enforces the same rule in
    ``pern-backend/models/connection.js``; this mirrors it for the Python
    service:

      * an empty/missing URL is an error (no historical default),
      * only postgres URIs are accepted (a DSN/other scheme cannot be vetted),
      * the original database is refused by SHA-256 fingerprint (host|port|db)
        and by its historical name ``pern_db``,
      * ``PERN_REQUIRED_DB_NAME``, when set, pins the accepted database name.

    ``PERN_ALLOW_FOREIGN_DB=1`` is the explicit operator override used for an
    intentional non-original database (never for the original one, which the
    fingerprint still refuses first). Returns the URL unchanged when accepted.
    """
    if not url or not str(url).strip():
        raise RuntimeError(
            "[DB] No database configured for pern-ai: set DATABASE_URL "
            "(environment or pern-backend/.env); refusing a historical default"
        )
    url = str(url).strip()
    if os.environ.get("PERN_ALLOW_FOREIGN_DB") == "1":
        return url
    parts = urlsplit(url)
    if parts.scheme not in ("postgres", "postgresql"):
        raise RuntimeError(
            f"[DB] Refusing non-PostgreSQL connection string (scheme={parts.scheme!r})"
        )
    db_name = unquote(parts.path.lstrip("/"))
    if not db_name:
        raise RuntimeError("[DB] Refusing database URL without a database name")
    host_key = "{}|{}|{}".format(parts.hostname or "", parts.port or 5432, db_name)
    fingerprint = (os.environ.get("PERN_ORIGINAL_DB_FINGERPRINT") or "").strip().lower()
    if fingerprint and hashlib.sha256(host_key.encode("utf-8")).hexdigest() == fingerprint:
        raise RuntimeError(
            "[DB] Refusing to connect to the ORIGINAL PERN database "
            "(host|port|database fingerprint match)"
        )
    if db_name == "pern_db":
        raise RuntimeError(
            "[DB] Refusing to connect to the historical PERN database 'pern_db'"
        )
    required = (os.environ.get("PERN_REQUIRED_DB_NAME") or "").strip()
    if required and db_name != required:
        raise RuntimeError(
            f"[DB] Database {db_name!r} is not the required isolated database {required!r}"
        )
    return url


def database_url(env_path=None):
    """DATABASE_URL from the environment, else from ``pern-backend/.env``.

    pern-ai is a sidecar of the backend, so the backend's config is the
    single source of truth for the connection string. The resolved URL is
    validated by :func:`assert_isolated_database_url`: missing configuration
    and the original PERN database fail closed instead of falling back to the
    historical ``pern_db`` default.
    """
    url = os.environ.get("DATABASE_URL")
    if not url:
        path = env_path or os.path.join(_repo_root(), "pern-backend", ".env")
        try:
            with open(path, encoding="utf-8", errors="ignore") as fh:
                for line in fh:
                    line = line.strip()
                    if not line or line.startswith("#") or "=" not in line:
                        continue
                    key, value = line.split("=", 1)
                    if key.strip() == "DATABASE_URL":
                        url = value.strip().strip('"').strip("'") or None
                        break
        except OSError:
            pass
    return assert_isolated_database_url(url)


NDVI_STOPS = [(-1.0, (139, 69, 19)), (0.0, (255, 255, 0)), (0.2, (173, 255, 47)), (0.5, (34, 139, 34)), (1.0, (0, 100, 0))]


def _ndvi_color(v):
    if not np.isfinite(v):
        return (0, 0, 0, 0)
    v = float(np.clip(v, -1.0, 1.0))
    # piecewise linear between stops
    for i in range(len(NDVI_STOPS) - 1):
        v0, c0 = NDVI_STOPS[i]
        v1, c1 = NDVI_STOPS[i + 1]
        if v0 <= v <= v1:
            t = (v - v0) / (v1 - v0) if v1 != v0 else 0.0
            return (int(c0[0] + t * (c1[0] - c0[0])),
                    int(c0[1] + t * (c1[1] - c0[1])),
                    int(c0[2] + t * (c1[2] - c0[2])), 255)
    return NDVI_STOPS[-1][1] + (255,)


def _pixel_stats(valid, total):
    """Summary statistics over the valid (finite, non-nodata) pixel values.

    The histogram uses fixed NDVI-range bins (-1..1, 16 bins) over the valid
    pixels with values clipped into range, so UIs can show the actual pixel
    distribution behind a mean instead of inventing one.
    """
    if valid.size == 0:
        return {}
    clipped = np.clip(valid, -1.0, 1.0)
    counts, edges = np.histogram(clipped, bins=16, range=(-1.0, 1.0))
    return {
        "min": round(float(valid.min()), 4),
        "max": round(float(valid.max()), 4),
        "mean": round(float(valid.mean()), 4),
        "median": round(float(np.median(valid)), 4),
        "std": round(float(valid.std()), 4),
        "p10": round(float(np.percentile(valid, 10)), 4),
        "p25": round(float(np.percentile(valid, 25)), 4),
        "p75": round(float(np.percentile(valid, 75)), 4),
        "p90": round(float(np.percentile(valid, 90)), 4),
        "valid_pixels": int(valid.size),
        "total_pixels": int(total),
        "coverage_pct": round(100.0 * valid.size / total, 2) if total else 0.0,
        "histogram": {
            "edges": [round(float(e), 3) for e in edges],
            "counts": [int(c) for c in counts],
        },
    }


def read_metadata(storage_path):
    with rasterio.open(storage_path) as src:
        bounds = src.bounds
        try:
            wgs = transform_bounds(src.crs, "EPSG:4326", bounds.left, bounds.bottom, bounds.right, bounds.top)
        except Exception:
            wgs = (bounds.left, bounds.bottom, bounds.right, bounds.top)
        arr = src.read(1)
        nodata = src.nodata if src.nodata is not None else NODATA_DEFAULT
        valid = arr[np.isfinite(arr) & (arr != nodata)]
        stats = _pixel_stats(valid, int(arr.size))
        return {
            "storage_path": storage_path,
            "crs": str(src.crs),
            "width": src.width,
            "height": src.height,
            "transform": list(src.transform),
            "bounds_native": [bounds.left, bounds.bottom, bounds.right, bounds.top],
            "bounds_wgs84": [wgs[0], wgs[1], wgs[2], wgs[3]],  # west, south, east, north
            "nodata": nodata,
            "dtype": str(src.dtypes[0]),
            "count": src.count,
            "stats": stats,
        }


_STOP_VALS = np.array([s[0] for s in NDVI_STOPS], dtype="float64")
_STOP_COLS = np.array([s[1] for s in NDVI_STOPS], dtype="float64")


def colorize_ndvi(arr, nodata):
    """Vectorized equivalent of _ndvi_color applied per pixel.

    Same piecewise-linear interpolation and int() truncation as the scalar
    path (verified pixel-identical in tests); invalid/no-data -> transparent.
    """
    a = np.asarray(arr, dtype="float64")
    valid = np.isfinite(a) & (a != nodata)
    clipped = np.clip(np.where(valid, a, 0.0), -1.0, 1.0)
    idx = np.searchsorted(_STOP_VALS, clipped, side="right") - 1
    idx = np.clip(idx, 0, len(NDVI_STOPS) - 2)
    v0 = _STOP_VALS[idx]
    v1 = _STOP_VALS[idx + 1]
    c0 = _STOP_COLS[idx]
    c1 = _STOP_COLS[idx + 1]
    t = ((clipped - v0) / (v1 - v0))[..., None]
    rgb = (c0 + t * (c1 - c0)).astype(np.uint8)
    out = np.zeros((*a.shape, 4), dtype=np.uint8)
    out[..., :3] = rgb
    out[..., 3] = np.where(valid, 255, 0).astype(np.uint8)
    out[~valid] = (0, 0, 0, 0)
    return out


def render_png(storage_path, max_size=512):
    with rasterio.open(storage_path) as src:
        arr = src.read(1)
        nodata = src.nodata if src.nodata is not None else NODATA_DEFAULT
        h, w = arr.shape
        # downsample if needed; ceil keeps both dimensions within max_size
        # (max_size is a cap, not a target)
        scale = max(1, math.ceil(max(h, w) / max_size))
        if scale > 1:
            arr = arr[::scale, ::scale]
        rgba = colorize_ndvi(arr, nodata)
        img = Image.fromarray(rgba, mode="RGBA")
        buf = io.BytesIO()
        img.save(buf, format="PNG")
        return base64.b64encode(buf.getvalue()).decode("ascii"), (img.width, img.height)


def fetch_observation(obs_id):
    import psycopg
    dsn = database_url()
    conn = psycopg.connect(dsn, connect_timeout=5)
    cur = conn.cursor()
    cur.execute(
        "SELECT id, field_id, index_type, observed_at, spatial_resolution_m, metadata FROM agri_field_index_observations WHERE id = %s",
        (obs_id,),
    )
    row = cur.fetchone()
    conn.close()
    if not row:
        return None
    cols = ["id", "field_id", "index_type", "observed_at", "resolution", "metadata"]
    rec = dict(zip(cols, row))
    meta = rec["metadata"] or {}
    if isinstance(meta, str):
        meta = json.loads(meta)
    rec["storage_path"] = resolve_storage_path(meta.get("storagePath"))
    rec["crs"] = meta.get("crs")
    rec["provider"] = meta.get("provider")
    rec["time_range"] = meta.get("timeRange")
    return rec