"""Read-only loader for external air-quality series stored in PostgreSQL.

Third-party observations live in ``external_readings`` with a JSONB
``parameters`` payload such as ``{"pm25": {"value": 12.3, "unit": "ug/m3"}}``.
This module extracts one parameter per source into a tidy frame
``[ts, latitude, longitude, target, source_type, provenance]`` and never
writes to the database.

Connection string resolution order: explicit argument, ``DATABASE_URL``
environment variable, then ``pern-backend/.env`` (the backend's own config).

Usage:
    from app.ml.external_readings import load_external_series
    df = load_external_series(parameter="pm25",
                              provenance_allowlist=("external_observation",))
"""
from __future__ import annotations

import os
from pathlib import Path
from typing import Iterable, Optional

import pandas as pd

DEFAULT_SOURCE = "sensor_community"
# Platform-wide "this value means missing" sentinel (e.g. power series).
SENTINEL_MISSING = (-999.0,)
FRAME_COLUMNS = ["ts", "latitude", "longitude", "target", "source_type", "provenance"]


def repo_root() -> Path:
    """Workspace root: .../pern-ai/app/ml/external_readings.py -> parents[3]."""
    return Path(__file__).resolve().parents[3]


def read_database_url(env_path: Optional[Path] = None) -> Optional[str]:
    """DATABASE_URL from the environment, else from ``pern-backend/.env``."""
    url = os.environ.get("DATABASE_URL")
    if url:
        return url
    path = Path(env_path) if env_path else repo_root() / "pern-backend" / ".env"
    try:
        text = path.read_text(encoding="utf-8", errors="ignore")
    except OSError:
        return None
    for line in text.splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        if key.strip() == "DATABASE_URL":
            return value.strip().strip('"').strip("'") or None
    return None


def _param_value(parameters, key: str) -> Optional[float]:
    """Numeric value of one parameter (``{"value": x}`` wrapper tolerated)."""
    if not isinstance(parameters, dict):
        return None
    value = parameters.get(key)
    if isinstance(value, dict):
        value = value.get("value")
    try:
        value = float(value)
    except (TypeError, ValueError):
        return None
    return value if value == value and value not in (float("inf"), float("-inf")) else None


def rows_to_frame(rows: Iterable[dict], parameter: str = "pm25",
                  source_type: Optional[str] = None,
                  drop_sentinels=SENTINEL_MISSING) -> pd.DataFrame:
    """Pure row -> tidy frame conversion (no DB needed, unit-testable)."""
    recs = []
    for r in rows:
        value = _param_value(r.get("parameters"), parameter)
        ts = r.get("observed_at")
        if ts is None or (not isinstance(ts, str) and pd.isna(ts)):
            ts = r.get("timestamp")
        lat, lon = r.get("latitude"), r.get("longitude")
        if value is None or ts is None or pd.isna(ts) or lat is None or lon is None:
            continue
        if drop_sentinels and any(value == float(s) for s in drop_sentinels):
            continue
        recs.append({
            "ts": pd.to_datetime(ts),
            "latitude": float(lat),
            "longitude": float(lon),
            "target": value,
            "source_type": source_type or r.get("source_type") or "unknown",
            "provenance": r.get("provenance") or "unknown",
        })
    df = pd.DataFrame(recs, columns=FRAME_COLUMNS)
    if len(df):
        df = df.sort_values(["source_type", "latitude", "longitude", "ts"]).reset_index(drop=True)
    return df


def site_summary(df: pd.DataFrame) -> list[dict]:
    """Per-site audit rows: counts, span, cadence, provenance, constancy."""
    out = []
    if not len(df):
        return out
    for (lat, lon), g in df.groupby(["latitude", "longitude"], sort=True):
        gaps = g["ts"].sort_values().diff().dt.total_seconds().dropna() / 3600.0
        out.append({
            "latitude": float(lat), "longitude": float(lon),
            "n": int(len(g)),
            "ts_min": str(g["ts"].min()), "ts_max": str(g["ts"].max()),
            "median_gap_hours": round(float(gaps.median()), 3) if len(gaps) else None,
            "distinct_target_values": int(g["target"].nunique()),
            "target_min": float(g["target"].min()), "target_max": float(g["target"].max()),
            "provenance": {str(k): int(v) for k, v in g["provenance"].value_counts().items()},
        })
    return out


def fetch_external_rows(database_url: Optional[str] = None,
                        source_type: str = DEFAULT_SOURCE,
                        parameters: Iterable[str] = ("pm25", "pm10"),
                        connect_timeout: int = 5) -> list[dict]:
    """SELECT-only fetch of raw rows for one source and parameter set."""
    import psycopg
    from psycopg.rows import dict_row

    url = database_url or read_database_url()
    if not url:
        raise RuntimeError("DATABASE_URL not found (environment or pern-backend/.env)")
    # Fail closed on the original PERN database (same rule as the backend and
    # app.atlas.raster.database_url); this loader must never read the original.
    from ..atlas.raster import assert_isolated_database_url
    url = assert_isolated_database_url(url)
    with psycopg.connect(url, connect_timeout=connect_timeout) as conn:
        with conn.cursor(row_factory=dict_row) as cur:
            cur.execute(
                "SELECT source_type, parameters, timestamp, observed_at, "
                "latitude, longitude, COALESCE(provenance, 'unknown') AS provenance "
                "FROM external_readings WHERE source_type = %s "
                "AND parameters::jsonb ?| %s "
                "ORDER BY COALESCE(observed_at, timestamp), id",
                (source_type, list(parameters)))
            return cur.fetchall()


def load_external_series(parameter: str = "pm25",
                         source_type: str = DEFAULT_SOURCE,
                         database_url: Optional[str] = None,
                         provenance_allowlist: Optional[Iterable[str]] = None,
                         drop_sentinels=SENTINEL_MISSING) -> pd.DataFrame:
    """Load one parameter of one external source as a tidy frame.

    ``provenance_allowlist`` filters rows by provenance (e.g. only
    ``external_observation``) when a source mixes trusted and placeholder rows.
    """
    rows = fetch_external_rows(database_url=database_url, source_type=source_type,
                               parameters=(parameter,))
    df = rows_to_frame(rows, parameter=parameter, source_type=source_type,
                       drop_sentinels=drop_sentinels)
    if provenance_allowlist is not None:
        allowed = {str(p) for p in provenance_allowlist}
        df = df[df["provenance"].isin(allowed)].reset_index(drop=True)
    return df
