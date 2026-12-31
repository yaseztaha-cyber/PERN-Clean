"""W1 cycle-8 data audit for forecast variables (read-only, CSV only).

Prints per-dataset, per-variable: rows, sites, rows/site, span, missingness,
whether the shipped 'target' column equals next-row same-site temperature,
and median day gaps. Run from pern-ai/ with the project venv.
"""
from __future__ import annotations

import sys
from pathlib import Path

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

FILES = ["real_history_5y.csv", "real_history_3y.csv", "real_history.csv",
         "air_labeled.csv", "openaq_labeled.csv", "real_labeled.csv"]
VARS = ["temperature", "humidity", "wind_speed", "precipitation",
        "pm25", "pm10", "no2", "so2", "o3"]


def audit(name: str) -> dict:
    df = pd.read_csv(ROOT / "data" / name, parse_dates=["ts"])
    out = {"file": name, "rows": int(len(df)), "columns": list(df.columns)}
    out["n_sites"] = int(df.groupby(["latitude", "longitude"]).ngroups)
    per = df.groupby(["latitude", "longitude"]).size()
    out["rows_per_site_min"] = int(per.min())
    out["rows_per_site_max"] = int(per.max())
    out["ts_min"] = str(df["ts"].min())
    out["ts_max"] = str(df["ts"].max())
    out["span_days"] = float((df["ts"].max() - df["ts"].min()).days)
    gaps = []
    for _, g in df.sort_values("ts").groupby(["latitude", "longitude"], sort=False):
        gaps.extend((g["ts"].diff().dt.total_seconds().dropna() / 86400.0).tolist())
    out["median_gap_days"] = float(np.median(gaps)) if gaps else None
    out["max_gap_days"] = float(np.max(gaps)) if gaps else None
    out["dup_site_ts"] = int(df.duplicated(subset=["ts", "latitude", "longitude"]).sum())
    out["missing_frac"] = {c: round(float(df[c].isna().mean()), 4)
                           for c in VARS if c in df.columns}
    out["n_unique"] = {c: int(df[c].nunique()) for c in VARS if c in df.columns}
    # Is shipped target == next same-site temperature row? (labeled-file convention)
    if "target" in df.columns and "temperature" in df.columns:
        hits = tot = 0
        for _, g in df.sort_values("ts").groupby(["latitude", "longitude"], sort=False):
            nxt = g["temperature"].shift(-1)
            keep = nxt.notna() & g["target"].notna()
            tot += int(keep.sum())
            hits += int(np.isclose(g.loc[keep, "target"], nxt[keep], atol=1e-6).sum())
        out["target_is_next_temperature_frac"] = round(hits / tot, 4) if tot else None
    # calendar regularity after NaN-drop (the build.py _site_series concern):
    # fraction of consecutive same-site pairs exactly 1 day apart.
    exact1 = tot1 = 0
    for _, g in df.sort_values("ts").groupby(["latitude", "longitude"], sort=False):
        d = g["ts"].diff().dt.total_seconds().dropna() / 86400.0
        tot1 += len(d)
        exact1 += int((d == 1.0).sum())
    out["frac_gaps_exactly_1day"] = round(exact1 / tot1, 4) if tot1 else None
    return out


if __name__ == "__main__":
    import json
    for f in FILES:
        print(json.dumps(audit(f), indent=1, default=str))
