"""Missing-data analysis over an evidence series.

Parity twin of ``pern-backend/services/missing-data.js``: both implementations
are locked to the same fixtures (backend ``intel-missing-data.test.js`` and
``tests/test_cycle_missing_data.py``) so they cannot drift silently.

Three kinds of "missing" stay distinct:

- absent bucket: no record at all for a calendar bucket (provider outage,
  scheduled non-observation, filtering -- the cause is NOT observable);
- present but invalid sample: a record exists but carries no finite value;
- undated entry: a record that cannot be placed on the time axis at all.

Completeness alone is misleading when the cadence is irregular, so the
delivered sampling cadence is reported alongside the gap runs.
"""
from __future__ import annotations

from typing import Any, Iterable, Optional, Sequence

from . import core

BUCKET_MS = {"hour": 3_600_000, "day": 86_400_000, "week": 604_800_000, "month": None}

LIMITATIONS = [
    "Completeness counts calendar buckets with at least one valid record; it says nothing about within-bucket sampling density.",
    "An absent bucket can mean a provider outage, a scheduled non-observation (e.g. cloud-masked satellite pixels) or a filtering decision: absence of a record is not by itself evidence of a missing measurement.",
    "Gaps are bounded by the first and last valid record; missingness before the first or after the last record is not observable from this series.",
    "Cadence is estimated from delivered timestamps; irregular delivery weakens any fixed-resolution interpretation.",
]


def _finite_value(v: Any) -> bool:
    return isinstance(v, (int, float)) and not isinstance(v, bool) and core._finite(v)


def _gap_runs(expected: Sequence[str], present: set[str]) -> list[dict]:
    gaps: list[dict] = []
    start: Optional[int] = None
    length = 0
    for i, key in enumerate(expected):
        if key not in present:
            if start is None:
                start = i
            length += 1
        elif start is not None:
            gaps.append({"start": expected[start], "end": expected[i - 1], "buckets": length})
            start, length = None, 0
    if start is not None:
        gaps.append({"start": expected[start], "end": expected[-1], "buckets": length})
    return gaps


def _cadence_profile(stamps: Sequence[Any], resolution: str) -> dict:
    # Datetime differences (not epoch conversion): a wall-clock series keeps
    # its true spacing across DST changes and timezone offsets.
    diffs = [(stamps[i] - stamps[i - 1]).total_seconds() * 1000.0 for i in range(1, len(stamps))]
    if len(diffs) < 2:
        return {
            "status": "insufficient_data",
            "reason": "cadence needs at least 3 distinct timestamps",
            "median_ms": None, "p25_ms": None, "p75_ms": None, "dispersion": None,
            "regularity": "unknown", "bucket_span": None,
        }
    med = core.median(diffs)
    p25 = core.quantile(diffs, 0.25)
    p75 = core.quantile(diffs, 0.75)
    dispersion = (p75 - p25) / med if med and med > 0 else None
    bucket_ms = BUCKET_MS.get(resolution)
    return {
        "status": "ok",
        "median_ms": med,
        "p25_ms": p25,
        "p75_ms": p75,
        "dispersion": None if dispersion is None else core.round6(dispersion, 4),
        "regularity": "unknown" if dispersion is None
        else "regular" if dispersion <= 0.5
        else "moderately_irregular" if dispersion <= 1.5
        else "irregular",
        "bucket_span": core.round6(med / bucket_ms, 4) if bucket_ms and med and med > 0 else None,
    }


def analyze_missing_data(points: Iterable[dict], resolution: str = "day") -> dict:
    """Analyze missingness of ``[{t, value}]`` points at a calendar resolution."""
    res = resolution or "day"
    if res not in core.RESOLUTIONS:
        raise ValueError(f"resolution must be one of {', '.join(core.RESOLUTIONS)}")

    points = list(points or [])
    valid: list[dict] = []
    invalid: list[dict] = []
    undated = 0
    for p in points:
        t = core.parse_ts((p or {}).get("t"))
        if t is None:
            undated += 1
            continue
        value = (p or {}).get("value")
        if not _finite_value(value):
            shown = None if isinstance(value, float) and value != value else value
            invalid.append({"t": t.isoformat(timespec="milliseconds") + "Z", "value": shown})
            continue
        valid.append({"t": t, "value": float(value)})
    valid.sort(key=lambda p: (p["t"], p["value"]))

    base = {
        "resolution": res,
        "n_input": len(points),
        "n_valid": len(valid),
        "n_invalid": len(invalid),
        "n_undated": undated,
        "invalid_samples": invalid[:20],
    }

    if not valid:
        return {
            **base,
            "status": "no_data",
            "first_bucket": None,
            "last_bucket": None,
            "expected_buckets": 0,
            "observed_buckets": 0,
            "completeness": 0,
            "missing_frac": 1,
            "gaps": [],
            "gap_count": 0,
            "longest_gap": None,
            "duplicate_timestamps": 0,
            "cadence": _cadence_profile([], res),
            "limitations": list(LIMITATIONS),
        }

    keys = sorted({core.bucket_key(p["t"], res) for p in valid})
    expected = core.enumerate_buckets(keys[0], keys[-1], res)
    present = set(keys)
    gaps = _gap_runs(expected, present)
    longest = None
    for g in gaps:
        if longest is None or g["buckets"] > longest["buckets"]:
            longest = g
    completeness = len(keys) / len(expected) if expected else 0

    stamps = sorted({p["t"] for p in valid})
    duplicates = len(valid) - len(stamps)
    limitations = list(LIMITATIONS)
    if duplicates:
        limitations.append("Duplicate timestamps are counted once for coverage; they can over-weight one bucket in value-based statistics.")
    if invalid:
        limitations.append("Records with a non-finite value are reported separately and excluded from coverage; they are not silently treated as absent.")

    return {
        **base,
        "status": "single_point" if len(valid) == 1 else "ok",
        "first_bucket": keys[0],
        "last_bucket": keys[-1],
        "expected_buckets": len(expected),
        "observed_buckets": len(keys),
        "completeness": core.round6(completeness),
        "missing_frac": core.round6(1 - completeness),
        "gaps": gaps[:50],
        "gap_count": len(gaps),
        "longest_gap": longest,
        "duplicate_timestamps": duplicates,
        "cadence": _cadence_profile(stamps, res),
        "limitations": limitations,
    }
