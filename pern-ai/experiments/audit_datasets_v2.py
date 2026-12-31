"""Dataset feasibility re-audit v2: pern_clean_dev (read-only) + local CSVs.

Keeps the earlier Sensor.Community audit untouched (``dataset_feasibility.*``)
and writes a fresh, broader audit:

    experiments/dataset_audit_v2.json
    experiments/DATASET_AUDIT_v2.md

For the live database it records counts, geography, cadence, units and
provenance per external source, plus physical-reading provenance.  For the
local CSVs it records rows/sites/span/missingness/leakage and classifies the
provenance from the script that generated each file, so synthetic data is
never counted as real evidence.

Run from ``pern-ai/``:

    .venv/Scripts/python.exe experiments/audit_datasets_v2.py
"""
from __future__ import annotations

import json
import sys
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import pandas as pd

HERE = Path(__file__).resolve().parent
PERN_AI = HERE.parent
sys.path.insert(0, str(PERN_AI))

from app.ml.external_readings import read_database_url  # noqa: E402
from app.model_lab import inspect_dataset  # noqa: E402

OUT_JSON = HERE / "dataset_audit_v2.json"
OUT_MD = HERE / "DATASET_AUDIT_v2.md"
DATA = PERN_AI / "data"

# Provenance is read off the script that generated each file (never guessed):
LOCAL_PROVENANCE = {
    "real_labeled.csv": ("NASA POWER daily point API", "external_reanalysis",
                         "make_real_dataset.py", True),
    "real_history.csv": ("NASA POWER daily point API", "external_reanalysis",
                         "make_history_dataset.py", True),
    "real_history_3y.csv": ("NASA POWER daily point API", "external_reanalysis",
                            "make_history_dataset.py", True),
    "real_history_5y.csv": ("NASA POWER daily point API", "external_reanalysis",
                            "make_history_dataset.py", True),
    "nwp_era5.csv": ("Open-Meteo ERA5 archive", "external_reanalysis",
                     "snapshot_nwp.py / eval_nwp.py cache", True),
    "openaq_labeled.csv": ("OpenAQ v3 sensor measurements", "external_observation",
                           "fetch_openaq_multicity.py", True),
    "air_labeled.csv": ("physically-plausible generator", "synthetic",
                        "make_real_air_dataset.py", False),
}
TARGET_VALUE_COL = {
    "real_labeled.csv": "temperature", "real_history.csv": "temperature",
    "real_history_3y.csv": "temperature", "real_history_5y.csv": "temperature",
    "openaq_labeled.csv": "pm25",
}
UNITS_LOCAL = {
    "temperature": "degC", "temperature_max": "degC", "temperature_min": "degC",
    "humidity": "%", "wind_speed": "m/s", "precipitation": "mm/day",
    "pm25": "ug/m3", "pm10": "ug/m3", "no2": "ug/m3", "so2": "ug/m3",
    "o3": "ug/m3", "nwp_mean": "degC", "nwp_max": "degC", "nwp_min": "degC",
}


def _num(value):
    if isinstance(value, dict):
        value = value.get("value")
    try:
        value = float(value)
    except (TypeError, ValueError):
        return None
    return value if np.isfinite(value) else None


def db_audit(url: str) -> dict:
    import psycopg
    from psycopg.rows import dict_row

    out: dict = {"available": True, "sources": {}, "physical": {},
                 "agri_ndvi": [], "counts": {}}
    with psycopg.connect(url, connect_timeout=5) as conn:
        cur = conn.cursor(row_factory=dict_row)
        cur.execute("SELECT source_type, parameters, timestamp, observed_at, latitude, "
                    "longitude, COALESCE(provenance,'unknown') p, virtual_sensor_id "
                    "FROM external_readings ORDER BY COALESCE(observed_at, timestamp), id")
        rows = cur.fetchall()
        for r in rows:
            b = out["sources"].setdefault(r["source_type"], {
                "rows": 0, "sites": set(), "ts": [], "provenance": {},
                "virtual_sensor_linked": 0, "parameters": {},
                "observed_at_present": 0})
            b["rows"] += 1
            b["sites"].add((r["latitude"], r["longitude"]))
            ts = r["observed_at"] or r["timestamp"]
            if ts is not None:
                b["ts"].append(pd.Timestamp(ts))
            if r["observed_at"] is not None:
                b["observed_at_present"] += 1
            if r["virtual_sensor_id"] is not None:
                b["virtual_sensor_linked"] += 1
            b["provenance"][r["p"]] = b["provenance"].get(r["p"], 0) + 1
            params = r["parameters"] or {}
            for key, raw in params.items():
                val = _num(raw)
                unit = raw.get("unit") if isinstance(raw, dict) else None
                p = b["parameters"].setdefault(key, {
                    "n": 0, "units": set(), "min": None, "max": None,
                    "distinct": set(), "sentinels": 0})
                if val is None:
                    continue
                p["n"] += 1
                p["units"].add(unit or "unspecified")
                p["min"] = val if p["min"] is None else min(p["min"], val)
                p["max"] = val if p["max"] is None else max(p["max"], val)
                if len(p["distinct"]) < 500:
                    p["distinct"].add(round(val, 4))
                if val == -999:
                    p["sentinels"] += 1
        for src, b in out["sources"].items():
            gaps = (pd.Series(sorted(b["ts"])).diff().dt.total_seconds().dropna() / 3600.0)
            missing = sum(1 for a, c in b["sites"] if a is None or c is None)
            b["sites"] = [[float(a), float(c)] for a, c in
                          sorted((a, c) for a, c in b["sites"]
                                 if a is not None and c is not None)]
            b["sites_missing_coords"] = missing
            b["span"] = ([str(min(b["ts"])), str(max(b["ts"]))] if b["ts"] else None)
            b["median_gap_hours"] = round(float(gaps.median()), 3) if len(gaps) else None
            b["max_gap_hours"] = round(float(gaps.max()), 2) if len(gaps) else None
            b["ts"] = len(b["ts"])
            for p in b["parameters"].values():
                p["units"] = sorted(p["units"])
                p["distinct"] = len(p["distinct"])
                p["min"] = round(p["min"], 3) if p["min"] is not None else None
                p["max"] = round(p["max"], 3) if p["max"] is not None else None
        for tbl in ("sensor_readings", "device_readings"):
            cur.execute(f"SELECT COALESCE(provenance,'unknown') p, "
                        f"COALESCE(source_type,'?') st, COUNT(*) n, "
                        f"COUNT(DISTINCT device_id) devs FROM {tbl} GROUP BY 1,2 ORDER BY n DESC")
            out["physical"][tbl] = cur.fetchall()
        cur.execute("SELECT index_type, quality_status, COUNT(*) n, COUNT(DISTINCT field_id) "
                    "fields, MIN(observed_at) mn, MAX(observed_at) mx "
                    "FROM agri_field_index_observations GROUP BY 1,2 ORDER BY n DESC")
        out["agri_ndvi"] = cur.fetchall()
        for t in ("external_readings", "sensor_readings", "device_readings",
                  "virtual_sensors", "model_registry", "research_experiments"):
            cur.execute(f'SELECT COUNT(*) n FROM "{t}"')
            out["counts"][t] = int(cur.fetchone()["n"])
    return json.loads(json.dumps(out, default=str))


def local_audit() -> dict:
    out = {}
    for path in sorted(DATA.glob("*.csv")):
        name = path.name
        source, provenance, generator, usable = LOCAL_PROVENANCE.get(
            name, ("unknown", "unknown", "unknown", False))
        value_col = TARGET_VALUE_COL.get(name)
        stats = inspect_dataset(path, target_col="target",
                                value_cols=(value_col,) if value_col else ())
        out[name] = {
            "source": source, "provenance": provenance, "generator": generator,
            "usable_as_real_evidence": usable,
            "units": {c: u for c, u in UNITS_LOCAL.items() if c in stats["columns"]},
            "stats": stats,
        }
    return out


def main() -> int:
    url = read_database_url()
    audit = {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "database": "pern_clean_dev (read-only SELECTs)",
        "database_audit": db_audit(url) if url else {"available": False,
                                                     "error": "DATABASE_URL not found"},
        "local_datasets": local_audit(),
        "leakage_notes": [
            "external_readings.observed_at is NULL for most sources, so the ingestion "
            "timestamp is the observation time (late ingestion reorders the series).",
            "external_readings has placeholder/backfill sites with provenance 'unknown' "
            "and constant values (e.g. sensor_community pm25=43.5, pm10=65); they are "
            "reported, never trained on.",
            "The real Sensor.Community station appears under two longitudes (pm-bearing "
            "31.424 and temperature/pressure-only 31.426).",
            "Local real_*.csv files are LABELED: target = the NEXT day's T2M at the same "
            "site (fraction ~1.0 in the audit), so the shipped target column must be "
            "dropped at origin or it leaks the future.",
            "openaq_labeled.csv is labeled with next-day PM2.5; it has no weather "
            "features (temperature/humidity/wind are all NaN) and two 'Cairo' entries "
            "can resolve to the same OpenAQ station.",
            "data/nwp_era5.csv is a reanalysis for the target date, not an issued "
            "forecast: using it at the target date leaks the outcome.",
            "data/air_labeled.csv is SYNTHETIC (generated), so it is excluded from "
            "real-evidence experiments.",
        ],
    }
    OUT_JSON.write_text(json.dumps(audit, indent=2, default=str), encoding="utf-8")

    db = audit["database_audit"]
    lines = ["# Dataset audit v2 - pern_clean_dev + local CSVs", "",
             f"Generated: {audit['generated_at']}", "",
             "The earlier Sensor.Community audit (`DATASET_FEASIBILITY.md`) is kept "
             "unchanged; this file re-queries the live DB and adds the local datasets.", ""]
    if db.get("available"):
        lines += ["## Database sources (read-only)", "",
                  "| source | rows | sites | span | median gap h | max gap h | provenance |",
                  "|---|---|---|---|---|---|---|"]
        for src, b in sorted(db["sources"].items()):
            span = f"{b['span'][0]} -> {b['span'][1]}" if b["span"] else "-"
            prov = ", ".join(f"{k}:{v}" for k, v in b["provenance"].items())
            lines.append(f"| {src} | {b['rows']} | {len(b['sites'])} | {span} | "
                         f"{b['median_gap_hours']} | {b['max_gap_hours']} | {prov} |")
        lines += ["", "Parameters and units:", ""]
        for src, b in sorted(db["sources"].items()):
            for p, s in sorted(b["parameters"].items()):
                lines.append(f"- {src}.{p}: n={s['n']}, units={s['units']}, "
                             f"range {s['min']}..{s['max']}, distinct={s['distinct']}, "
                             f"sentinel(-999)={s['sentinels']}")
        lines += ["", "Table counts: " + ", ".join(
            f"{k}={v}" for k, v in db["counts"].items()) + ".", ""]
    else:
        lines += ["## Database sources", "", f"- unavailable: {db.get('error')}", ""]
    lines += ["## Local datasets", "",
              "| file | provenance | source | rows | sites | span | target miss | "
              "median gap d | usable as real evidence |",
              "|---|---|---|---|---|---|---|---|---|"]
    for name, d in audit["local_datasets"].items():
        s = d["stats"]
        lines.append(f"| {name} | {d['provenance']} | {d['source']} | {s.get('rows')} | "
                     f"{s.get('n_sites')} | {s.get('ts_min')} -> {s.get('ts_max')} | "
                     f"{s.get('target_missing')} | {s.get('median_gap_days')} | "
                     f"{'yes' if d['usable_as_real_evidence'] else 'NO (synthetic)'} |")
    lines += ["", "## Leakage / validity notes", ""]
    lines += [f"- {n}" for n in audit["leakage_notes"]]
    OUT_MD.write_text("\n".join(lines) + "\n", encoding="utf-8")
    print(f"wrote {OUT_JSON} and {OUT_MD}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
