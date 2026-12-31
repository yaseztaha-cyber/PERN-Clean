"""Leakage checks for aligned-pair datasets (Phase 11 W5).

``check_pair_dataset`` flags the four failure modes that invalidate a
virtual-sensor evaluation before any metric is trusted:

- ``future_features``: a feature timestamp strictly after the target time.
- ``same_station_both_sides`` (spatial mode only): the target station also
  supplies features, or one station appears in both train and test splits.
- ``target_derived_features``: a feature name is (derived from) the target.
- ``duplicate_station_time``: repeated (station, time) pairs.

Returns a dict with per-flag booleans (under ``flags`` and mirrored at top
level), counts/details, an ``issues`` list, and ``ok`` (True iff no flag).
"""
from __future__ import annotations

from typing import Iterable, Optional

DEFAULT_TARGET_DERIVED = ("target", "y_true", "label", "truth", "observed_target")

_TARGET_STATION_FIELDS = ("target_station_id", "target_station")
_SOURCE_STATION_FIELDS = ("source_station_id", "feature_station_id",
                          "source_station", "feature_station", "neighbour_station_id",
                          "neighbor_station_id")


def _records(rows) -> list:
    if hasattr(rows, "to_dict") and hasattr(rows, "columns"):
        return rows.to_dict("records")
    return [r for r in rows if isinstance(r, dict)]


def _as_list(v):
    if v is None:
        return []
    if isinstance(v, str):
        return [v]
    return list(v)


def _first_present(row, fields):
    for f in fields:
        if f in row and row[f] is not None:
            return row[f], f
    return None, None


def check_pair_dataset(rows, feature_time_field="feature_ts",
                       target_time_field="target_ts", *, spatial=False,
                       station_field="station_id", time_field=None,
                       target_field="target",
                       target_station_field=None, source_station_field=None,
                       feature_fields=None, target_derived_features=None,
                       forbidden_feature_names=None, split_field="split"):
    """Inspect aligned-pair rows for leakage. See module docstring."""
    recs = _records(rows)
    feat_times = _as_list(feature_time_field)
    tgt_time = target_time_field
    dup_time_field = time_field or target_time_field

    # --- future features ----------------------------------------------------
    future_count, future_examples = 0, []
    for i, r in enumerate(recs):
        tt = r.get(tgt_time) if tgt_time else None
        if tt is None:
            ft, _ = _first_present(r, ("ts", "time", "timestamp"))
            tt = ft
        if tt is None:
            continue
        for ff in feat_times:
            fv = r.get(ff)
            if fv is not None and fv > tt:
                future_count += 1
                if len(future_examples) < 5:
                    future_examples.append({"row": i, "feature_time_field": ff,
                                            "feature_t": str(fv), "target_t": str(tt)})
                break

    # --- same station both sides (spatial mode) ----------------------------
    same_station_count, same_examples = 0, []
    tst_fields = [target_station_field] if target_station_field else list(_TARGET_STATION_FIELDS)
    src_fields = [source_station_field] if source_station_field else list(_SOURCE_STATION_FIELDS)
    for i, r in enumerate(recs):
        tv, _ = _first_present(r, tst_fields)
        sv, _ = _first_present(r, src_fields)
        if tv is not None and sv is not None and tv == sv:
            same_station_count += 1
            if len(same_examples) < 5:
                same_examples.append({"row": i, "station": str(tv),
                                      "kind": "target_equals_source"})
    split_station_overlap = []
    if spatial and split_field and recs and split_field in recs[0]:
        by_split = {}
        for r in recs:
            by_split.setdefault(r.get(split_field), set()).add(r.get(station_field))
        splits = list(by_split)
        for a in range(len(splits)):
            for b in range(a + 1, len(splits)):
                inter = by_split[splits[a]] & by_split[splits[b]]
                # train/test overlap is the leak; calib with either also counts
                if inter:
                    split_station_overlap.append(
                        {"splits": [str(splits[a]), str(splits[b])],
                         "stations": sorted(map(str, inter))[:5]})
        if split_station_overlap:
            same_station_count += sum(
                len(recs) for _ in [0]) * 0 + len(split_station_overlap)
            if len(same_examples) < 5:
                same_examples.append({"kind": "station_in_multiple_splits",
                                      "detail": split_station_overlap[0]})
    same_station_flag = bool(spatial and same_station_count > 0)

    # --- target-derived features by name ------------------------------------
    forbidden = set()
    for src in (target_derived_features, forbidden_feature_names):
        if src:
            forbidden.update(_as_list(src) if isinstance(src, str) else list(src))
    if not target_derived_features and not forbidden_feature_names:
        forbidden.update(DEFAULT_TARGET_DERIVED)
    if target_field:
        forbidden.update({target_field, f"{target_field}_value"})
    feat_names = _as_list(feature_fields) if feature_fields else []
    if not feat_names and recs:
        # Per-row "features" lists, else keys that look like features.
        listed = []
        for r in recs:
            fl = r.get("features") or r.get("feature_fields") or []
            if isinstance(fl, (list, tuple)):
                listed.extend(fl)
        feat_names = sorted(set(listed)) if listed else \
            sorted({k for r in recs for k in r.keys()
                    if k.startswith("feature_") or k.startswith("feat_")})
    derived_hits = []
    for name in feat_names:
        if name in forbidden or (target_field and name == target_field):
            derived_hits.append(name)
        elif str(name).startswith(f"{target_field}_feat") or \
                str(name) in DEFAULT_TARGET_DERIVED:
            derived_hits.append(name)
    derived_hits = sorted(set(derived_hits))

    # --- duplicate (station, time) ------------------------------------------
    counts, pair_counts = {}, {}
    for r in recs:
        if dup_time_field not in r and station_field not in r:
            continue
        key = (r.get(station_field), r.get(dup_time_field))
        if key == (None, None):
            continue
        counts[key] = counts.get(key, 0) + 1
    dup_pairs = {str(k): v for k, v in counts.items() if v > 1}

    flags = {
        "future_features": bool(future_count > 0),
        "same_station_both_sides": same_station_flag,
        "target_derived_features": bool(derived_hits),
        "duplicate_station_time": bool(dup_pairs),
    }
    issues = []
    if flags["future_features"]:
        issues.append(f"future_features: {future_count} row(s) use features after target time")
    if flags["same_station_both_sides"]:
        issues.append("same_station_both_sides: spatial mode but a station feeds both sides")
    if flags["target_derived_features"]:
        issues.append(f"target_derived_features: {derived_hits}")
    if flags["duplicate_station_time"]:
        issues.append(f"duplicate_station_time: {len(dup_pairs)} duplicated (station,time) pair(s)")
    result = {
        "ok": not any(flags.values()),
        "flags": flags,
        "issues": issues,
        "n_rows": len(recs),
        "spatial": bool(spatial),
        "details": {
            "future_features": {"count": future_count, "examples": future_examples},
            "same_station_both_sides": {
                "count": int(same_station_count), "examples": same_examples,
                "split_station_overlap": split_station_overlap},
            "target_derived_features": {"features": derived_hits,
                                        "checked_feature_names": feat_names},
            "duplicate_station_time": {"n_pairs": len(dup_pairs),
                                       "pairs": dict(list(dup_pairs.items())[:10])},
        },
    }
    # Top-level flat aliases for convenience.
    result.update(flags)
    return result
