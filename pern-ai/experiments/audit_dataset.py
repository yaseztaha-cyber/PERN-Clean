"""Dataset feasibility audit for the Sensor.Community PM series (read-only).

Reads ``pern_clean_dev`` through ``app.ml.external_readings`` (SELECT only),
records counts / coverage / gaps / provenance and the leakage risks of the
current pipeline, and writes ``experiments/dataset_feasibility.json`` plus a
short Markdown summary.  Nothing in the database is modified.

Run from ``pern-ai/``:

    .venv/Scripts/python.exe experiments/audit_dataset.py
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

from app.ml.external_readings import (  # noqa: E402
    load_external_series,
    read_database_url,
    site_summary,
)

OUT_JSON = HERE / "dataset_feasibility.json"
OUT_MD = HERE / "DATASET_FEASIBILITY.md"


def series_profile(df: pd.DataFrame) -> dict:
    """Coverage / gap profile of one tidy frame."""
    prof: dict = {"rows": int(len(df)), "sites": site_summary(df)}
    if not len(df):
        return prof
    g = df.sort_values("ts")
    span_h = float((g["ts"].max() - g["ts"].min()).total_seconds() / 3600.0)
    hours = g["ts"].dt.floor("h")
    gaps = g.groupby(["latitude", "longitude"])["ts"].diff().dt.total_seconds().dropna() / 3600.0
    prof.update({
        "span_hours": round(span_h, 2),
        "distinct_hour_slots": int(hours.nunique()),
        "hour_slot_coverage_frac": round(hours.nunique() / (span_h + 1), 4) if span_h >= 0 else None,
        "median_gap_hours": round(float(gaps.median()), 3) if len(gaps) else None,
        "max_gap_hours": round(float(gaps.max()), 2) if len(gaps) else None,
        "gaps_over_24h": int((gaps > 24).sum()),
        "gaps_over_48h": int((gaps > 48).sum()),
        "duplicate_timestamps": int(g["ts"].duplicated().sum()),
        "distinct_target_values": int(g["target"].nunique()),
        "target_min": float(g["target"].min()),
        "target_max": float(g["target"].max()),
        "target_zero_frac": round(float((g["target"] == 0).mean()), 4),
    })
    return prof


def main() -> int:
    url = read_database_url()
    if not url:
        print("DATABASE_URL not found", file=sys.stderr)
        return 2
    audit = {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "database": "pern_clean_dev (read-only SELECTs via app.ml.external_readings)",
        "source_type": "sensor_community",
        "parameters": {},
        "leakage_risks": [
            "observed_at is NULL for every sensor_community row, so the ingestion "
            "timestamp is used as observation time: late/clock-skewed ingestion "
            "would reorder the series (unverifiable from the data alone).",
            "One site (30.0444, 31.2357) has provenance 'unknown' with constant "
            "placeholder values (pm25=43.5, pm10=65); training on it would fit a "
            "constant. The experiment scripts filter provenance=external_observation.",
            "The real station appears under two longitudes (31.424 pm-bearing, "
            "31.426 temperature/pressure only); features are pooled per site.",
            "model_lab._site_frames floors timestamps to the hour and averages all "
            "observations inside that hour, so the origin value includes the rest "
            "of the origin hour (effective issue time = end of hour). With "
            "horizon>=1 the target hour never overlaps the origin hour, but a "
            "horizon=0 experiment would leak the target into its own feature.",
            "Multi-day gaps + row-quantile splits can place calibration/test inside "
            "a gap; the split is still strictly chronological, never random.",
            "Single site: site lat/lon features are constant, so no spatial "
            "generalization can be measured and geographic holdout is empty.",
        ],
    }
    for parameter in ("pm25", "pm10"):
        df = load_external_series(parameter=parameter, database_url=url)
        real = df[df["provenance"].isin(("external_observation",))].reset_index(drop=True)
        audit["parameters"][parameter] = {"raw": series_profile(df),
                                          "external_observation_only": series_profile(real)}
    real_prof = audit["parameters"]["pm25"]["external_observation_only"]
    audit["conclusion"] = (
        f"Feasible for a negative-result audit only: one real site, "
        f"{real_prof.get('hour_slot_coverage_frac', 0):.1%} of hourly slots observed "
        f"over {real_prof.get('span_hours', 0):.0f} h, max gap "
        f"{real_prof.get('max_gap_hours', 0):.0f} h, median gap "
        f"{real_prof.get('median_gap_hours')} h. The locked-test split has at most "
        f"8 rows. No credible model can be trained or validated on this series; "
        f"model_registry stays empty.")
    OUT_JSON.write_text(json.dumps(audit, indent=2, default=str), encoding="utf-8")

    lines = ["# Dataset feasibility - Sensor.Community PM on pern_clean_dev", "",
             f"Generated: {audit['generated_at']}", "",
             "Profiles: `raw` = everything stored for the source (both sites, both",
             "provenances); `real` = provenance `external_observation` only, the",
             "subset the experiments train on.", "",
             "| parameter | profile | rows | sites | span h | hour slots | coverage | median gap h | max gap h | gaps >24h | distinct values |",
             "|---|---|---|---|---|---|---|---|---|---|---|"]
    for p, profiles in audit["parameters"].items():
        for label, prof in profiles.items():
            lines.append(f"| {p} | {label} | {prof['rows']} | {len(prof['sites'])} | {prof['span_hours']} | "
                         f"{prof['distinct_hour_slots']} | {prof['hour_slot_coverage_frac']} | "
                         f"{prof['median_gap_hours']} | {prof['max_gap_hours']} | "
                         f"{prof['gaps_over_24h']} | {prof['distinct_target_values']} |")
    lines += ["", "## Sites (raw)", ""]
    for p, profiles in audit["parameters"].items():
        for s in profiles["raw"]["sites"]:
            lines.append(f"- {p} @ {s['latitude']}, {s['longitude']}: n={s['n']}, "
                         f"span {s['ts_min']} -> {s['ts_max']}, "
                         f"distinct={s['distinct_target_values']}, provenance={s['provenance']}")
    lines += ["", "## Leakage / validity risks", ""]
    lines += [f"- {r}" for r in audit["leakage_risks"]]
    lines += ["", "## Conclusion", "", audit["conclusion"], ""]
    OUT_MD.write_text("\n".join(lines), encoding="utf-8")
    print(f"wrote {OUT_JSON} and {OUT_MD}")
    for p, profiles in audit["parameters"].items():
        for label, prof in profiles.items():
            print(p, label, "rows", prof["rows"], "sites", len(prof["sites"]),
                  "coverage", prof["hour_slot_coverage_frac"],
                  "max_gap_h", prof["max_gap_hours"])
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
