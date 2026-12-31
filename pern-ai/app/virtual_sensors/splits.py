"""Anti-leakage splits for virtual-sensor evaluation (Phase 11 W5).

Patterns reused (not duplicated) from locked-holdout discipline in
``app/model_lab.py``: splits are by time and/or whole station, never random
rows; invariants are asserted after construction.

All functions accept a list of aligned-pair dicts ``rows`` or a pandas
DataFrame. Indices returned are positional (0-based into the input order),
as plain python lists via a :class:`Split` that also unpacks as
``train_idx, test_idx = split``.
"""
from __future__ import annotations

import hashlib
from dataclasses import dataclass
from typing import Any, Iterable, Optional

TIME_FIELD_CANDIDATES = ("ts", "time", "timestamp", "observed_at",
                         "recorded_at", "datetime", "date")
STATION_FIELD_CANDIDATES = ("station_id", "station", "site_id",
                            "device_id", "location_id", "site")


@dataclass
class Split:
    train: list
    test: list
    meta: Optional[dict] = None

    def __iter__(self):
        yield self.train
        yield self.test

    def __len__(self):
        return 2


def _records(rows) -> list:
    if rows is None:
        raise ValueError("rows must not be None")
    if hasattr(rows, "to_dict") and hasattr(rows, "columns"):  # DataFrame-like
        return rows.to_dict("records")
    recs = list(rows)
    for r in recs:
        if not isinstance(r, dict):
            raise TypeError("rows must be dicts or a DataFrame")
    return recs


def _pick_field(recs, explicit, candidates, label):
    if explicit:
        return explicit
    if not recs:
        raise ValueError(f"cannot infer {label} field from empty rows")
    for c in candidates:
        if c in recs[0]:
            return c
    keys = sorted(recs[0].keys())
    raise ValueError(f"no {label} field found; tried {candidates}, row keys={keys}")


def _time_key(v):
    """Comparable key for timestamps (numbers, strings, datetimes all sortable
    within one homogeneous column; normalise via str for mixed types only as
    fallback ordering is still deterministic)."""
    return v


def _station_order(stations, seed=0):
    """Deterministic station ordering: sha256(seed:station) — stable across
    runs/machines, independent of input row order (GroupKFold-style grouping)."""
    def key(s):
        return hashlib.sha256(f"{seed}:{s}".encode()).hexdigest()
    return sorted(stations, key=key)


def assert_no_station_overlap(recs, train_idx, test_idx, station_field):
    train_st = {recs[i].get(station_field) for i in train_idx}
    test_st = {recs[i].get(station_field) for i in test_idx}
    overlap = train_st & test_st
    if overlap:
        raise AssertionError(
            f"station overlap between train and test: {sorted(map(str, overlap))}")
    return True


def assert_no_temporal_leakage(recs, train_idx, test_idx, time_field):
    if not train_idx or not test_idx:
        return True
    train_times = [recs[i].get(time_field) for i in train_idx]
    test_times = [recs[i].get(time_field) for i in test_idx]
    if any(t is None for t in train_times + test_times):
        raise AssertionError("missing time values make temporal isolation unverifiable")
    if not (max(train_times) < min(test_times)):
        raise AssertionError(
            f"temporal leakage: max train t ({max(train_times)!r}) must be < "
            f"min test t ({min(test_times)!r})")
    return True


def temporal_holdout(rows, time_field=None, test_frac=0.3, cutoff=None):
    """Hold out the latest ``test_frac`` of time. Train t always < test t.

    ``cutoff`` (exclusive lower bound for test) overrides ``test_frac``.
    Returns :class:`Split` with positional indices.
    """
    recs = _records(rows)
    tf = _pick_field(recs, time_field, TIME_FIELD_CANDIDATES, "time")
    if not (0.0 < float(test_frac) < 1.0):
        raise ValueError(f"test_frac must be in (0,1), got {test_frac!r}")
    order = sorted(range(len(recs)), key=lambda i: (_time_key(recs[i].get(tf)), i))
    if cutoff is not None:
        test = [i for i in order if recs[i].get(tf) >= cutoff]
    else:
        n_test = max(1, int(round(len(order) * float(test_frac))))
        # Keep the boundary strict: if the cutoff timestamp is shared, move
        # shared-timestamp rows into train so max(train t) < min(test t).
        test = order[len(order) - n_test:] if n_test < len(order) else order[:]
        if test and len(test) < len(order):
            boundary = recs[test[0]].get(tf)
            while test and recs[test[0]].get(tf) == boundary:
                test.pop(0)
    test_set = set(test)
    train = [i for i in order if i not in test_set]
    if not train or not test:
        raise ValueError("temporal_holdout produced an empty train or test split")
    assert_no_temporal_leakage(recs, train, test, tf)
    return Split(train=train, test=test,
                 meta={"mode": "temporal", "time_field": tf,
                       "cutoff": recs[test[0]].get(tf) if test else None})


def _test_stations(recs, station_field, test_frac, seed, explicit_test_stations):
    stations = []
    seen = set()
    counts = {}
    for r in recs:
        s = r.get(station_field)
        counts[s] = counts.get(s, 0) + 1
        if s not in seen:
            seen.add(s)
            stations.append(s)
    if explicit_test_stations is not None:
        test_st = {s for s in explicit_test_stations}
        unknown = test_st - seen
        if unknown:
            raise ValueError(f"test stations not present in rows: {sorted(map(str, unknown))}")
        return test_st
    if len(stations) < 2:
        raise ValueError("station_holdout needs at least 2 distinct stations")
    ordered = _station_order(stations, seed=seed)
    # Greedy GroupKFold-style assignment: walk deterministic order, assign a
    # station to test until target row fraction reached (at least 1 station).
    target = float(test_frac) * len(recs)
    test_st, acc = set(), 0
    for s in ordered:
        if test_st and acc >= target:
            break
        test_st.add(s)
        acc += counts[s]
    if len(test_st) >= len(stations):
        test_st.discard(ordered[-1])
    return test_st


def station_holdout(rows, station_field=None, test_frac=0.3, seed=0,
                    test_stations=None, time_field=None):
    """Hold out whole stations (GroupKFold-style, deterministic).

    No station appears on both sides. ``test_stations`` may name the held-out
    stations explicitly; otherwise stations are taken in deterministic
    sha256(seed:station) order until roughly ``test_frac`` of rows is held out.
    """
    recs = _records(rows)
    sf = _pick_field(recs, station_field, STATION_FIELD_CANDIDATES, "station")
    if not (0.0 < float(test_frac) < 1.0):
        raise ValueError(f"test_frac must be in (0,1), got {test_frac!r}")
    test_st = _test_stations(recs, sf, test_frac, seed, test_stations)
    test = [i for i, r in enumerate(recs) if r.get(sf) in test_st]
    train = [i for i, r in enumerate(recs) if r.get(sf) not in test_st]
    if not train or not test:
        raise ValueError("station_holdout produced an empty train or test split")
    assert_no_station_overlap(recs, train, test, sf)
    meta = {"mode": "station", "station_field": sf,
            "test_stations": sorted(map(str, test_st)), "seed": seed}
    tf = time_field or next((c for c in TIME_FIELD_CANDIDATES if recs and c in recs[0]), None)
    if tf:
        meta["max_train_t"] = max(recs[i].get(tf) for i in train)
        meta["min_test_t"] = min(recs[i].get(tf) for i in test)
    return Split(train=train, test=test, meta=meta)


def station_time_holdout(rows, station_field=None, time_field=None,
                         test_frac=0.3, seed=0, test_stations=None, cutoff=None):
    """Combined spatial + temporal holdout.

    Test  = held-out stations AND t >= cutoff.
    Train = remaining stations AND t < cutoff.
    Rows in held-out stations before cutoff (and train stations after it)
    belong to neither side — they are the isolation gap. Both invariants
    therefore hold: no station overlap and max(train t) < min(test t).
    """
    recs = _records(rows)
    sf = _pick_field(recs, station_field, STATION_FIELD_CANDIDATES, "station")
    tf = _pick_field(recs, time_field, TIME_FIELD_CANDIDATES, "time")
    t_split = temporal_holdout(recs, time_field=tf, test_frac=test_frac, cutoff=cutoff)
    cut = cutoff if cutoff is not None else recs[t_split.test[0]].get(tf)
    test_st = _test_stations(recs, sf, test_frac, seed, test_stations)
    train = [i for i in t_split.train if recs[i].get(sf) not in test_st]
    test = [i for i in t_split.test if recs[i].get(sf) in test_st]
    if not train or not test:
        raise ValueError(
            "station_time_holdout produced an empty side; choose test_stations/"
            "cutoff so held-out stations have rows at/after the cutoff and other "
            "stations have rows before it")
    assert_no_station_overlap(recs, train, test, sf)
    assert_no_temporal_leakage(recs, train, test, tf)
    return Split(train=train, test=test,
                 meta={"mode": "station_time", "station_field": sf,
                       "time_field": tf, "cutoff": cut,
                       "test_stations": sorted(map(str, test_st)), "seed": seed})
