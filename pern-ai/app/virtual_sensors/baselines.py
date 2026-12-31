"""Pure-function baselines for virtual-sensor evaluation (Phase 11 W5).

All baselines operate on aligned-pair records (dicts). A record describes one
prediction point, e.g.::

    {
      "station_id": "target-station", "ts": ...,
      "lat": 10.0, "lon": 20.0,            # target location
      "target": 42.0,                      # observed truth (never a feature)
      "grid_value": 40.0,                  # co-located grid/model value
      "pm10": 80.0,
      "stations": [                        # neighbour observations, same time
        {"station_id": "other", "lat": 10.1, "lon": 20.0, "value": 44.0},
      ],
    }

Field names are configurable; sensible aliases are probed. The target station
itself is excluded from neighbour baselines (using it would be identity
leakage, not a spatial baseline). No baseline here trains on test rows;
``pm10_ratio_climatology`` fits its ratio on the supplied train rows only.
Functions accept a single dict (return scalar/None) or a list of dicts
(return a list of scalar/None, aligned with input).
"""
from __future__ import annotations

import math
from typing import Optional

EARTH_R_KM = 6371.0088

_LAT = ("lat", "latitude")
_LON = ("lon", "longitude")
_VALUE = ("value", "observed", "reading")
_GRID = ("grid_value", "grid", "direct_grid_value", "direct_grid",
         "model_value", "grid_pm25", "pm25_grid", "value")


def haversine_km(lat1, lon1, lat2, lon2) -> float:
    p1, p2 = math.radians(float(lat1)), math.radians(float(lat2))
    dphi = math.radians(float(lat2) - float(lat1))
    dlmb = math.radians(float(lon2) - float(lon1))
    a = math.sin(dphi / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dlmb / 2) ** 2
    return 2 * EARTH_R_KM * math.asin(min(1.0, math.sqrt(a)))


def _first(row, fields):
    for f in fields:
        if f in row and row[f] is not None:
            return row[f]
    return None


def _is_number(v):
    return isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(float(v))


def _neighbours(row, stations_field, value_field, lat_field=None, lon_field=None):
    """Usable neighbour observations at row's time, target station excluded."""
    raw = row.get(stations_field)
    if raw is None:
        for alt in ("neighbours", "neighbors", "stations_obs", "sources"):
            if alt in row:
                raw = row[alt]
                break
    if not raw:
        return []
    target_station = row.get("station_id", row.get("target_station_id"))
    if lat_field and lat_field in row and row.get(lat_field) is not None:
        tlat = row.get(lat_field)
    else:
        tlat = _first(row, _LAT)
    if lon_field and lon_field in row and row.get(lon_field) is not None:
        tlon = row.get(lon_field)
    else:
        tlon = _first(row, _LON)
    out = []
    for s in raw:
        if not isinstance(s, dict):
            continue
        if target_station is not None and s.get("station_id", s.get("id")) == target_station:
            continue
        val = s.get(value_field) if value_field in s else _first(s, _VALUE)
        if lat_field and lat_field in s and s.get(lat_field) is not None:
            slat = s.get(lat_field)
        else:
            slat = _first(s, _LAT)
        if lon_field and lon_field in s and s.get(lon_field) is not None:
            slon = s.get(lon_field)
        else:
            slon = _first(s, _LON)
        if not _is_number(val):
            continue
        dist = None
        if _is_number(tlat) and _is_number(tlon) and _is_number(slat) and _is_number(slon):
            dist = haversine_km(tlat, tlon, slat, slon)
        out.append({"station_id": s.get("station_id", s.get("id")),
                    "value": float(val), "distance_km": dist})
    return out


def _map(rows_or_row, fn):
    if isinstance(rows_or_row, (list, tuple)):
        return [fn(r) for r in rows_or_row]
    return fn(rows_or_row)


def direct_grid(row, grid_field=None, value_fields=_GRID):
    """Identity predictor: the co-located grid value, unchanged."""
    def one(r):
        if grid_field is not None:
            v = r.get(grid_field)
            return float(v) if _is_number(v) else None
        v = _first(r, value_fields)
        return float(v) if _is_number(v) else None
    return _map(row, one)


def nearest_station(row, stations_field="stations", value_field="value",
                    lat_field=None, lon_field=None):
    """Value of the geographically nearest (different) station."""
    def one(r):
        nb = _neighbours(r, stations_field, value_field, lat_field=lat_field, lon_field=lon_field)
        if not nb:
            return None
        with_dist = [n for n in nb if n["distance_km"] is not None]
        if not with_dist:
            return nb[0]["value"]
        return min(with_dist, key=lambda n: n["distance_km"])["value"]
    return _map(row, one)


def inverse_distance_weighting(row, stations_field="stations", value_field="value",
                               power=2.0, eps_km=1e-9, lat_field=None, lon_field=None):
    """IDW over neighbour stations: sum(v / d**power) / sum(1 / d**power).

    A neighbour at (near-)zero distance dominates and its value is returned.
    """
    def one(r):
        nb = _neighbours(r, stations_field, value_field, lat_field=lat_field, lon_field=lon_field)
        nb = [n for n in nb if n["distance_km"] is not None]
        if not nb:
            return None
        num = den = 0.0
        for n in nb:
            d = max(float(n["distance_km"]), float(eps_km))
            w = 1.0 / d ** float(power)
            num += w * n["value"]
            den += w
        return float(num / den) if den > 0 else None
    return _map(row, one)


# --- PM10-ratio climatology -------------------------------------------------
# ratio = sum(target) / sum(pm10) over TRAIN rows with finite values and
# pm10 > 0 (ratio-of-means, robust to single tiny denominators). Prediction
# for a row is ratio * row[pm10_field]. Fit must never see test rows.

def fit_pm10_ratio(train_rows, target_field="target", predictor_field="pm10"):
    num = den = 0.0
    n = 0
    for r in train_rows or []:
        t, x = r.get(target_field), r.get(predictor_field)
        if _is_number(t) and _is_number(x) and float(x) > 0:
            num += float(t)
            den += float(x)
            n += 1
    if n == 0 or den <= 0:
        return None
    return float(num / den)


def predict_pm10_ratio(row, ratio, predictor_field="pm10"):
    x = row.get(predictor_field) if isinstance(row, dict) else None
    if ratio is None or not _is_number(x):
        return None
    return float(ratio) * float(x)


def pm10_ratio_climatology(rows_or_row, train_rows=None, ratio=None,
                           target_field="target", predictor_field="pm10"):
    """Predict ``target`` from ``pm10`` via a train-only fitted ratio.

    Either pass a fitted ``ratio`` or ``train_rows`` to fit one (train rows
    only). Returns None when no usable ratio / pm10 is available.
    """
    if ratio is None:
        ratio = fit_pm10_ratio(train_rows, target_field, predictor_field)
    return _map(rows_or_row, lambda r: predict_pm10_ratio(r, ratio, predictor_field))


class Pm10RatioClimatology:
    """Stateful form of the ratio climatology (fit on train, then predict)."""

    def __init__(self, target_field="target", predictor_field="pm10"):
        self.target_field = target_field
        self.predictor_field = predictor_field
        self.ratio: Optional[float] = None

    def fit(self, train_rows):
        self.ratio = fit_pm10_ratio(train_rows, self.target_field, self.predictor_field)
        return self

    def predict(self, rows_or_row):
        return _map(rows_or_row,
                    lambda r: predict_pm10_ratio(r, self.ratio, self.predictor_field))

    predict_row = predict
