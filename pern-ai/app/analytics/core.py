"""Environmental analytics core (compute-only).

This module is the Python counterpart of
``pern-backend/services/environmental-analytics.js``: the same statistical
definitions, thresholds and gating rules, implemented without database access
so the AI engine can analyse supplied series and the backend remains the data
owner. Numeric fixtures are shared between
``pern-backend/__tests__/int-5-analytics.test.js`` and
``pern-ai/tests/test_analytics.py`` to prevent drift.

Scientific rules (docs/intelligence/CONTRACTS.md):
- units, temporal alignment and missingness are gated before any number;
- correlation is association, never causation;
- anomalies are statistical outliers, never verified events;
- no composite scores; indicators are physical quantities with units.
"""
from __future__ import annotations

import math
from datetime import datetime, timedelta, timezone
from typing import Any, Iterable, Optional, Sequence

ANALYTICS_VERSION = "py-env-analytics/1.0"

MIN_DISTRIBUTION_N = 8
MIN_TREND_N = 10
MIN_TREND_SPAN_DAYS = 5
MIN_CORR_PAIRS = 12
MIN_CORR_COMPLETENESS = 0.7
MIN_PERIOD_N = 5
MIN_SEASONAL_SPAN_MONTHS = 24
MIN_SEASONAL_MONTHS_PRESENT = 18
MIN_SEASONAL_N = 24
ANOMALY_Z_THRESHOLD = 3.5
ANOMALY_MAX_RETURNED = 100
MIN_CHANGE_BUCKETS = 12  # Pettitt change-point needs at least this many buckets
MIN_CHANGE_SEGMENT = 4  # and at least this many buckets on each side of a split

RESOLUTIONS = ("hour", "day", "week", "month")

METHOD_NOTES = {
    "timestamps": (
        "Database timestamps are naive wall-clock values; they are labelled as UTC "
        "without timezone conversion so bucket labels match stored values."
    ),
    "correlation": (
        "Pearson r with Fisher-z 95% interval; Spearman rho as a rank check. "
        "Association only: observational data, no confounder control, no causal claim."
    ),
    "trend": (
        "OLS slope per day with t-based two-sided p-value and Theil-Sen robust slope. "
        "A detectable trend (p<0.05) is a statistical statement about this series, "
        "not a forecast or a causal attribution."
    ),
    "anomaly": (
        "Modified z-score using median and scaled MAD (1.4826*MAD) on seasonal "
        "residuals when >=2 annual cycles exist, else on the global median. "
        "Threshold |z|>=3.5. Isolation Forest is intentionally NOT used: series are "
        "short (<100 points per source), unlabeled, and its contamination assumption "
        "cannot be validated here; median/MAD is deterministic, interpretable and "
        "requires no training. Outliers are statistical, not verified environmental events."
    ),
    "aggregation": (
        "Records are aggregated exactly as stored (provider duplicates are not "
        "deduplicated). Mean/median are intensive; sum is extensive and only "
        "complete when the bucket is fully covered."
    ),
    "units": (
        "Values are compared only within one physical dimension. Missing units are "
        "never assumed; a dimensionless variable (NDVI, AQI, aerosol index) is the "
        "only case where an empty unit is accepted."
    ),
    "geography": (
        "point/station/field supports are local; regional/raster products are area "
        "supports. Cross-support comparisons are refused unless explicitly requested, "
        "and are then labelled cross_scale_exploratory."
    ),
    "seasonality": (
        "A seasonal profile requires at least 24 months of span with 18 months present "
        "and >=24 observations. Short records (weeks) cannot support seasonal claims."
    ),
    "change_detection": (
        "Pettitt nonparametric change-point test on calendar-bucket means: U_k sums "
        "sign(x_i - x_j) across the split, the split maximising |U_k| (with >=4 buckets "
        "each side) is reported, and the approximate two-sided p-value is "
        "2*exp(-6K^2/(n^3+n^2)). It is run per station/location stratum, never on a "
        "pooled multi-station series, because pooling different stations can manufacture "
        "an apparent shift. A non-significant best split is descriptive only, not a "
        "detected change."
    ),
    "anomaly_runs": (
        "Bucket means are screened with the same modified-z (median/MAD, |z|>=3.5) rule "
        "as record anomalies; maximal runs of consecutive flagged buckets in the same "
        "direction are reported as runs. A run is a statistical pattern in this series, "
        "not a verified environmental episode."
    ),
    "spatial_comparison": (
        "Pairwise Mann-Whitney U (two-sided, normal approximation with tie correction, "
        "no continuity correction) between station/location strata of the same variable, "
        "unit dimension and spatial support. P-values are exploratory and unadjusted for "
        "multiple comparisons; they are not causal and do not validate either station. "
        "Strata sharing the same rounded location but differing in station_id labelling "
        "are flagged (same_rounded_location): that split may be a labelling/provenance "
        "artifact rather than two distinct sites. A p that rounds to 0 at 6 decimals is "
        "reported as p < 1e-6, never as exactly impossible."
    ),
}

CAUSATION_NOTE = "Correlation does not establish causation."

# ---------------------------------------------------------------------------
# Numeric helpers
# ---------------------------------------------------------------------------


def _finite(x: Any) -> bool:
    return isinstance(x, (int, float)) and not isinstance(x, bool) and math.isfinite(float(x))


def round6(x: Optional[float], digits: int = 6) -> Optional[float]:
    if x is None or not _finite(x):
        return None
    factor = 10 ** digits
    return math.copysign(math.floor(abs(float(x)) * factor + 0.5) / factor, float(x))


def mean(values: Sequence[float]) -> Optional[float]:
    v = [float(x) for x in values if _finite(x)]
    return sum(v) / len(v) if v else None


def median(values: Sequence[float]) -> Optional[float]:
    v = sorted(float(x) for x in values if _finite(x))
    if not v:
        return None
    mid = len(v) // 2
    return v[mid] if len(v) % 2 else (v[mid - 1] + v[mid]) / 2


def quantile(values: Sequence[float], p: float) -> Optional[float]:
    """Type-7 quantile (numpy/pandas default); identical to the JS implementation."""
    v = sorted(float(x) for x in values if _finite(x))
    if not v:
        return None
    if p <= 0:
        return v[0]
    if p >= 1:
        return v[-1]
    h = (len(v) - 1) * p
    lo = math.floor(h)
    hi = min(lo + 1, len(v) - 1)
    frac = h - lo
    return v[lo] * (1 - frac) + v[hi] * frac


def sd(values: Sequence[float]) -> Optional[float]:
    v = [float(x) for x in values if _finite(x)]
    if len(v) < 2:
        return None
    m = mean(v)
    return math.sqrt(sum((x - m) ** 2 for x in v) / (len(v) - 1))


def mad(values: Sequence[float]) -> Optional[float]:
    v = [float(x) for x in values if _finite(x)]
    m = median(v)
    if m is None:
        return None
    return median([abs(x - m) for x in v])


def skewness(values: Sequence[float]) -> Optional[float]:
    v = [float(x) for x in values if _finite(x)]
    n = len(v)
    if n < 3:
        return None
    m = mean(v)
    s = sd(v)
    if not s:
        return None
    total = sum(((x - m) / s) ** 3 for x in v)
    return (n / ((n - 1) * (n - 2))) * total


# ---------------------------------------------------------------------------
# Time handling
# ---------------------------------------------------------------------------


def parse_ts(value: Any) -> Optional[datetime]:
    """Parse to a naive wall-clock datetime (timezone-aware input is converted to UTC)."""
    if value is None:
        return None
    if isinstance(value, datetime):
        if value.tzinfo is not None:
            return value.astimezone(timezone.utc).replace(tzinfo=None)
        return value
    s = str(value).strip()
    if not s:
        return None
    try:
        d = datetime.fromisoformat(s.replace("Z", "+00:00").replace(" ", "T"))
    except ValueError:
        return None
    if d.tzinfo is not None:
        d = d.astimezone(timezone.utc).replace(tzinfo=None)
    return d


def to_iso(d: Optional[datetime]) -> Optional[str]:
    if d is None:
        return None
    return d.strftime("%Y-%m-%dT%H:%M:%S.") + f"{d.microsecond // 1000:03d}" + "Z"


def _pad2(n: int) -> str:
    return f"{n:02d}"


def bucket_key(d: datetime, resolution: str) -> str:
    if resolution == "hour":
        return f"{d.year}-{_pad2(d.month)}-{_pad2(d.day)}T{_pad2(d.hour)}"
    if resolution == "day":
        return f"{d.year}-{_pad2(d.month)}-{_pad2(d.day)}"
    if resolution == "month":
        return f"{d.year}-{_pad2(d.month)}"
    monday = d - timedelta(days=d.weekday())
    return f"{monday.year}-{_pad2(monday.month)}-{_pad2(monday.day)}"


def bucket_start(key: str, resolution: str) -> datetime:
    if resolution == "month":
        y, m = key.split("-")
        return datetime(int(y), int(m), 1)
    if resolution == "hour":
        date, hour = key.split("T")
        y, m, d = date.split("-")
        return datetime(int(y), int(m), int(d), int(hour))
    y, m, d = key.split("-")
    return datetime(int(y), int(m), int(d))


def next_bucket(key: str, resolution: str) -> str:
    d = bucket_start(key, resolution)
    if resolution == "hour":
        d += timedelta(hours=1)
    elif resolution == "day":
        d += timedelta(days=1)
    elif resolution == "week":
        d += timedelta(days=7)
    else:
        month = d.month % 12 + 1
        year = d.year + (1 if d.month == 12 else 0)
        d = datetime(year, month, 1)
    return bucket_key(d, resolution)


def enumerate_buckets(first: str, last: str, resolution: str, cap: int = 100000) -> list[str]:
    out: list[str] = []
    k = first
    while k and len(out) < cap:
        out.append(k)
        if k == last:
            break
        k = next_bucket(k, resolution)
    return out


def infer_resolution(points: Iterable[dict]) -> str:
    ts = sorted(p["t"] for p in points if p.get("t") is not None)
    gaps = [(b - a).total_seconds() for a, b in zip(ts, ts[1:]) if b > a]
    if not gaps:
        return "day"
    med_hours = median(gaps) / 3600.0
    if med_hours <= 2:
        return "hour"
    if med_hours <= 36:
        return "day"
    if med_hours <= 8 * 24:
        return "week"
    return "month"


# ---------------------------------------------------------------------------
# Statistics
# ---------------------------------------------------------------------------


def linear_trend(points: Sequence[dict]) -> Optional[dict]:
    pts = sorted(
        (p for p in points if p.get("t") is not None and _finite(p.get("value"))),
        key=lambda p: p["t"],
    )
    n = len(pts)
    if n < 2:
        return None
    t0 = pts[0]["t"]
    xs = [(p["t"] - t0).total_seconds() / 86400.0 for p in pts]
    ys = [float(p["value"]) for p in pts]
    mx, my = mean(xs), mean(ys)
    sxx = sum((x - mx) ** 2 for x in xs)
    sxy = sum((x - mx) * (y - my) for x, y in zip(xs, ys))
    syy = sum((y - my) ** 2 for y in ys)
    if not sxx:
        return {"n": n, "slope": None, "intercept": None, "r2": None, "se": None, "t": None, "p": None,
                "span_days": xs[-1] - xs[0], "reason": "no_temporal_spread"}
    slope = sxy / sxx
    intercept = my - slope * mx
    r2 = (sxy * sxy) / (sxx * syy) if syy else None
    df = n - 2
    se = t_stat = p_value = None
    if df > 0:
        sse = max(0.0, syy - slope * sxy)
        s2 = sse / df
        se = math.sqrt(s2 / sxx)
        if se > 0:
            t_stat = slope / se
            p_value = student_t_two_sided_p(t_stat, df)
    return {
        "n": n,
        "slope": round6(slope),
        "slope_per": "day",
        "intercept": round6(intercept),
        "r2": round6(r2),
        "se": round6(se),
        "t": round6(t_stat),
        "p": round6(p_value),
        "span_days": round6(xs[-1] - xs[0]),
        "direction": "increasing" if slope > 0 else ("decreasing" if slope < 0 else "flat"),
    }


def theil_sen(points: Sequence[dict]) -> Optional[dict]:
    pts = sorted(
        (p for p in points if p.get("t") is not None and _finite(p.get("value"))),
        key=lambda p: p["t"],
    )
    if len(pts) < 3:
        return None
    capped = pts[-400:]
    t0 = capped[0]["t"]
    xs = [(p["t"] - t0).total_seconds() / 86400.0 for p in capped]
    ys = [float(p["value"]) for p in capped]
    slopes = []
    for i in range(len(xs)):
        for j in range(i + 1, len(xs)):
            dx = xs[j] - xs[i]
            if dx > 0:
                slopes.append((ys[j] - ys[i]) / dx)
    if not slopes:
        return None
    return {
        "n": len(capped),
        "slope": round6(median(slopes)),
        "slope_per": "day",
        "ci95": [round6(quantile(slopes, 0.025)), round6(quantile(slopes, 0.975))],
        "method": "theil_sen_median_pairwise_slope",
    }


def pearson(x: Sequence[float], y: Sequence[float]) -> dict:
    n = min(len(x), len(y))
    if n < 2:
        return {"r": None, "n": n}
    xs, ys = list(x[:n]), list(y[:n])
    mx, my = mean(xs), mean(ys)
    sxx = sum((v - mx) ** 2 for v in xs)
    syy = sum((v - my) ** 2 for v in ys)
    sxy = sum((a - mx) * (b - my) for a, b in zip(xs, ys))
    if not sxx or not syy:
        return {"r": None, "n": n, "reason": "x_no_variance" if not sxx else "y_no_variance"}
    return {"r": sxy / math.sqrt(sxx * syy), "n": n}


def _ranks(values: Sequence[float]) -> list[float]:
    order = sorted(range(len(values)), key=lambda i: values[i])
    out = [0.0] * len(values)
    i = 0
    while i < len(order):
        j = i
        while j + 1 < len(order) and values[order[j + 1]] == values[order[i]]:
            j += 1
        avg = (i + j) / 2 + 1
        for k in range(i, j + 1):
            out[order[k]] = avg
        i = j + 1
    return out


def spearman(x: Sequence[float], y: Sequence[float]) -> dict:
    n = min(len(x), len(y))
    if n < 3:
        return {"rho": None, "n": n}
    return {"rho": pearson(_ranks(list(x[:n])), _ranks(list(y[:n])))["r"], "n": n}


def fisher_ci(r: Optional[float], n: int, z: float = 1.959963984540054) -> Optional[list[float]]:
    if r is None or n < 4 or abs(r) >= 1:
        return None
    zr = 0.5 * math.log((1 + r) / (1 - r))
    se = 1 / math.sqrt(n - 3)
    return [round6(math.tanh(zr - z * se)), round6(math.tanh(zr + z * se))]


def correlation_p_value(r: Optional[float], n: int) -> Optional[float]:
    if r is None or n < 3:
        return None
    if abs(r) >= 1:
        return 0.0
    t = r * math.sqrt((n - 2) / (1 - r * r))
    return student_t_two_sided_p(t, n - 2)


def _betacf(a: float, b: float, x: float) -> float:
    maxit, eps, fpmin = 200, 3e-12, 1e-300
    qab, qap, qam = a + b, a + 1, a - 1
    c = 1.0
    d = 1 - qab * x / qap
    if abs(d) < fpmin:
        d = fpmin
    d = 1 / d
    h = d
    for m in range(1, maxit + 1):
        m2 = 2 * m
        aa = m * (b - m) * x / ((qam + m2) * (a + m2))
        d = 1 + aa * d
        if abs(d) < fpmin:
            d = fpmin
        c = 1 + aa / c
        if abs(c) < fpmin:
            c = fpmin
        d = 1 / d
        h *= d * c
        aa = -(a + m) * (qab + m) * x / ((a + m2) * (qap + m2))
        d = 1 + aa * d
        if abs(d) < fpmin:
            d = fpmin
        c = 1 + aa / c
        if abs(c) < fpmin:
            c = fpmin
        d = 1 / d
        delta = d * c
        h *= delta
        if abs(delta - 1) < eps:
            break
    return h


def betai(a: float, b: float, x: float) -> float:
    if x <= 0:
        return 0.0
    if x >= 1:
        return 1.0
    bt = math.exp(
        math.lgamma(a + b) - math.lgamma(a) - math.lgamma(b)
        + a * math.log(x) + b * math.log(1 - x)
    )
    if x < (a + 1) / (a + b + 2):
        return bt * _betacf(a, b, x) / a
    return 1 - bt * _betacf(b, a, 1 - x) / b


def student_t_two_sided_p(t: Optional[float], df: Optional[float]) -> Optional[float]:
    if t is None or df is None or df <= 0 or not math.isfinite(t):
        return None
    x = df / (df + t * t)
    p = betai(df / 2, 0.5, x)
    return round6(min(1.0, max(0.0, p)))


def welch_t_test(a: Sequence[float], b: Sequence[float]) -> Optional[dict]:
    av = [float(x) for x in a if _finite(x)]
    bv = [float(x) for x in b if _finite(x)]
    if len(av) < 2 or len(bv) < 2:
        return None
    ma, mb = mean(av), mean(bv)
    va, vb = sd(av) ** 2, sd(bv) ** 2
    na, nb = len(av), len(bv)
    se = math.sqrt(va / na + vb / nb)
    if not se:
        return {"t": None, "df": None, "p": None, "mean_diff": round6(ma - mb), "reason": "zero_variance"}
    t = (ma - mb) / se
    df = (va / na + vb / nb) ** 2 / ((va / na) ** 2 / (na - 1) + (vb / nb) ** 2 / (nb - 1))
    return {
        "t": round6(t), "df": round6(df), "p": student_t_two_sided_p(t, df),
        "mean_diff": round6(ma - mb), "mean_a": round6(ma), "mean_b": round6(mb),
        "n_a": na, "n_b": nb,
    }


def hedges_g(a: Sequence[float], b: Sequence[float]) -> Optional[float]:
    av = [float(x) for x in a if _finite(x)]
    bv = [float(x) for x in b if _finite(x)]
    na, nb = len(av), len(bv)
    if na < 2 or nb < 2:
        return None
    pooled = math.sqrt(((na - 1) * sd(av) ** 2 + (nb - 1) * sd(bv) ** 2) / (na + nb - 2))
    if not pooled:
        return None
    d = (mean(av) - mean(bv)) / pooled
    correction = 1 - 3 / (4 * (na + nb) - 9)
    return round6(d * correction)


# ---------------------------------------------------------------------------
# Units
# ---------------------------------------------------------------------------

UNIT_ALIASES = {
    "ug/m3": "ug/m3", "ugm3": "ug/m3", "ug/m^3": "ug/m3", "microg/m3": "ug/m3", "ugm-3": "ug/m3",
    "mg/m3": "mg/m3",
    "ppb": "ppb", "ppbv": "ppb", "nmol/mol": "ppb",
    "ppm": "ppm", "ppmv": "ppm", "umol/mol": "ppm",
    "c": "c", "degc": "c", "celsius": "c", "degreec": "c",
    "k": "k", "kelvin": "k",
    "f": "f", "degf": "f", "fahrenheit": "f",
    "%": "%", "percent": "%", "pct": "%",
    "m/s": "m/s", "ms-1": "m/s", "mps": "m/s",
    "km/h": "km/h", "kmh": "km/h", "kph": "km/h",
    "mph": "mph",
    "hpa": "hpa", "pa": "pa", "kpa": "kpa",
    "mm": "mm", "cm": "cm", "in": "in", "inch": "in",
    "mm/day": "mm/day", "mmd-1": "mm/day",
    "gc/m2/day": "gc/m2/day", "gc/m2/d": "gc/m2/day",
    "mw": "mw", "index": "index",
}

# dimension + affine transform to base: base = (value - pre) * factor
UNIT_SPECS = {
    "ug/m3": {"dimension": "mass_concentration", "pre": 0.0, "factor": 1.0},
    "mg/m3": {"dimension": "mass_concentration", "pre": 0.0, "factor": 1000.0},
    "ppb": {"dimension": "mixing_ratio", "pre": 0.0, "factor": 1.0},
    "ppm": {"dimension": "mixing_ratio", "pre": 0.0, "factor": 1000.0},
    "c": {"dimension": "temperature", "pre": 0.0, "factor": 1.0},
    "k": {"dimension": "temperature", "pre": 273.15, "factor": 1.0},
    "f": {"dimension": "temperature", "pre": 32.0, "factor": 5 / 9},
    "%": {"dimension": "percent", "pre": 0.0, "factor": 1.0},
    "m/s": {"dimension": "wind_speed", "pre": 0.0, "factor": 1.0},
    "km/h": {"dimension": "wind_speed", "pre": 0.0, "factor": 1 / 3.6},
    "mph": {"dimension": "wind_speed", "pre": 0.0, "factor": 0.44704},
    "hpa": {"dimension": "pressure", "pre": 0.0, "factor": 1.0},
    "pa": {"dimension": "pressure", "pre": 0.0, "factor": 0.01},
    "kpa": {"dimension": "pressure", "pre": 0.0, "factor": 10.0},
    "mm": {"dimension": "precipitation", "pre": 0.0, "factor": 1.0},
    "cm": {"dimension": "precipitation", "pre": 0.0, "factor": 10.0},
    "in": {"dimension": "precipitation", "pre": 0.0, "factor": 25.4},
    "mm/day": {"dimension": "evapotranspiration", "pre": 0.0, "factor": 1.0},
    "gc/m2/day": {"dimension": "carbon_flux", "pre": 0.0, "factor": 1.0},
    "mw": {"dimension": "power", "pre": 0.0, "factor": 1.0},
    "index": {"dimension": "dimensionless", "pre": 0.0, "factor": 1.0},
}

VARIABLE_DIMENSIONS = {
    "pm25": "mass_concentration", "pm10": "mass_concentration",
    "no2": "mixing_ratio", "o3": "mixing_ratio", "so2": "mixing_ratio", "co": "mixing_ratio", "ch4": "mixing_ratio",
    "temperature": "temperature", "temperature_max": "temperature", "temperature_min": "temperature",
    "brightness": "temperature",
    "humidity": "percent", "rsm": "percent",
    "wind": "wind_speed", "wind_speed": "wind_speed",
    "pressure": "pressure",
    "precipitation": "precipitation", "precipitation_today": "precipitation",
    "aqi": "dimensionless", "aerosol_index": "dimensionless", "ndvi": "dimensionless", "confidence": "dimensionless",
    "aeti": "evapotranspiration", "npp": "carbon_flux",
}

DIMENSIONLESS_VARIABLES = {"ndvi", "aqi", "aerosol_index", "confidence"}


def normalize_unit(raw: Any) -> dict:
    if raw is None:
        return {"unit": "", "dimension": "unknown", "known": False}
    cleaned = (str(raw).strip().lower().replace("µ", "u").replace("μ", "u")
               .replace("·", "").replace(" ", "").replace("³", "3").replace("²", "2"))
    if cleaned == "":
        return {"unit": "", "dimension": "unknown", "known": False}
    alias = UNIT_ALIASES.get(cleaned, cleaned)
    spec = UNIT_SPECS.get(alias)
    if not spec:
        return {"unit": alias, "dimension": "unknown", "known": False}
    return {"unit": alias, "dimension": spec["dimension"], "known": True}


def convert_unit(value: Optional[float], from_unit: Any, to_unit: Any) -> Optional[float]:
    if not _finite(value):
        return None
    f, t = normalize_unit(from_unit), normalize_unit(to_unit)
    if not f["known"] or not t["known"] or f["dimension"] != t["dimension"]:
        return None
    fs, ts = UNIT_SPECS[f["unit"]], UNIT_SPECS[t["unit"]]
    base = (float(value) - fs["pre"]) * fs["factor"]
    out = base / ts["factor"] + ts["pre"]
    return out if math.isfinite(out) else None


def gate_units(points: Sequence[dict], variable: str, target_unit: Optional[str] = None,
               missing_unit_policy: str = "refuse") -> dict:
    declared = VARIABLE_DIMENSIONS.get(variable)
    if not points:
        return {"ok": False, "reason": "no_data", "detail": f"no records for {variable}", "dropped": 0, "values": []}
    normalized = [dict(p, **normalize_unit(p.get("unit"))) for p in points]
    unknown = [p for p in normalized if not p["known"]]
    usable = normalized
    missing_dropped = 0
    if unknown:
        if declared == "dimensionless" or variable in DIMENSIONLESS_VARIABLES:
            target = target_unit or "index"
            return {"ok": True, "unit": target, "dimension": "dimensionless",
                    "values": [dict(p, unit=target) for p in normalized], "dropped": 0}
        if missing_unit_policy == "drop" and len(unknown) < len(normalized):
            missing_dropped = len(unknown)
            usable = [p for p in normalized if p["known"]]
        else:
            return {"ok": False, "reason": "unit_missing",
                    "detail": f"{len(unknown)} of {len(points)} records have no usable unit for {variable}",
                    "dropped": len(unknown), "values": []}
    dimensions = sorted({p["dimension"] for p in usable})
    if len(dimensions) > 1:
        return {"ok": False, "reason": "mixed_unit_dimensions",
                "detail": f"records mix unit dimensions: {', '.join(dimensions)}",
                "dropped": len(points), "values": []}
    dimension = dimensions[0]
    if declared and declared != dimension:
        return {"ok": False, "reason": "unit_dimension_mismatch",
                "detail": f"{variable} expects {declared}, records carry {dimension}",
                "dropped": len(points), "values": []}
    target = normalize_unit(target_unit) if target_unit else None
    if target and (not target["known"] or target["dimension"] != dimension):
        return {"ok": False, "reason": "target_unit_incompatible",
                "detail": f"target unit {target_unit} is not a {dimension} unit",
                "dropped": len(points), "values": []}
    out_unit = target["unit"] if target else usable[0]["unit"]
    values, dropped = [], missing_dropped
    for p in usable:
        converted = convert_unit(p["value"], p["unit"], target["unit"]) if target else p["value"]
        if not _finite(converted):
            dropped += 1
            continue
        values.append(dict(p, value=converted, unit=out_unit))
    return {"ok": True, "unit": out_unit, "dimension": dimension, "values": values,
            "dropped": dropped, "missing_unit_dropped": missing_dropped}


# ---------------------------------------------------------------------------
# Aggregation / coverage / rolling
# ---------------------------------------------------------------------------


def aggregate_buckets(points: Sequence[dict], resolution: str) -> list[dict]:
    groups: dict[str, list[float]] = {}
    for p in points:
        if p.get("t") is None or not _finite(p.get("value")):
            continue
        groups.setdefault(bucket_key(p["t"], resolution), []).append(float(p["value"]))
    out = []
    for key in sorted(groups):
        v = groups[key]
        out.append({
            "bucket": key,
            "start": to_iso(bucket_start(key, resolution)),
            "n": len(v),
            "mean": round6(mean(v)),
            "median": round6(median(v)),
            "min": round6(min(v)),
            "max": round6(max(v)),
            "sum": round6(sum(v)),
            "sd": round6(sd(v)),
        })
    return out


def coverage_stats(points: Sequence[dict], resolution: str) -> dict:
    valid = [p for p in points if p.get("t") is not None and _finite(p.get("value"))]
    if not valid:
        return {"n": 0, "expected_buckets": 0, "observed_buckets": 0, "completeness": 0, "missing_frac": 1, "gaps": []}
    keys = sorted({bucket_key(p["t"], resolution) for p in valid})
    expected = enumerate_buckets(keys[0], keys[-1], resolution)
    present = set(keys)
    gaps = []
    gap_start = None
    gap_len = 0
    for i, k in enumerate(expected):
        if k not in present:
            if gap_start is None:
                gap_start = i
            gap_len += 1
        elif gap_start is not None:
            gaps.append({"start": expected[gap_start], "end": expected[i - 1], "buckets": gap_len})
            gap_start, gap_len = None, 0
    if gap_start is not None:
        gaps.append({"start": expected[gap_start], "end": expected[-1], "buckets": gap_len})
    completeness = len(keys) / len(expected) if expected else 0
    return {
        "n": len(valid),
        "first_bucket": keys[0],
        "last_bucket": keys[-1],
        "expected_buckets": len(expected),
        "observed_buckets": len(keys),
        "completeness": round6(completeness),
        "missing_frac": round6(1 - completeness),
        "gaps": gaps[:50],
        "gap_count": len(gaps),
    }


def rolling_window(values: Sequence[Optional[float]], window: int, statistic: str = "mean") -> list[Optional[float]]:
    w = max(2, int(window))
    out: list[Optional[float]] = []
    for i in range(len(values)):
        if i < w - 1:
            out.append(None)
            continue
        sl = [float(v) for v in values[i - w + 1:i + 1] if _finite(v)]
        if len(sl) < w:
            out.append(None)
            continue
        out.append(median(sl) if statistic == "median" else mean(sl))
    return out


def distribution_stats(points: Sequence[dict]) -> dict:
    values = [float(p["value"]) for p in points if _finite(p.get("value"))]
    n = len(values)
    if n < MIN_DISTRIBUTION_N:
        return {"status": "insufficient_data", "reason": "n_below_minimum", "n": n,
                "required_n": MIN_DISTRIBUTION_N, "value": None}
    return {
        "status": "ok",
        "n": n,
        "value": round6(mean(values)),
        "mean": round6(mean(values)),
        "median": round6(median(values)),
        "sd": round6(sd(values)),
        "min": round6(min(values)),
        "max": round6(max(values)),
        "q05": round6(quantile(values, 0.05)),
        "q25": round6(quantile(values, 0.25)),
        "q75": round6(quantile(values, 0.75)),
        "q95": round6(quantile(values, 0.95)),
        "iqr": round6(quantile(values, 0.75) - quantile(values, 0.25)),
        "skewness": round6(skewness(values)),
        "zero_variance": sd(values) == 0,
    }


# ---------------------------------------------------------------------------
# Alignment / correlation
# ---------------------------------------------------------------------------


def align_series(x_points: Sequence[dict], y_points: Sequence[dict], resolution: str = "day") -> dict:
    xb = {b["bucket"]: b["mean"] for b in aggregate_buckets(x_points, resolution) if _finite(b["mean"])}
    yb = {b["bucket"]: b["mean"] for b in aggregate_buckets(y_points, resolution) if _finite(b["mean"])}
    if not xb or not yb:
        return {"pairs": [], "n": 0, "expected_overlap": 0, "completeness": 0, "missing_frac": 1}
    xk, yk = sorted(xb), sorted(yb)
    start = max(xk[0], yk[0])
    end = min(xk[-1], yk[-1])
    expected = enumerate_buckets(start, end, resolution) if start <= end else []
    pairs = [{"bucket": k, "x": xb[k], "y": yb[k]} for k in expected if k in xb and k in yb]
    completeness = len(pairs) / len(expected) if expected else 0
    return {
        "pairs": pairs, "n": len(pairs), "expected_overlap": len(expected),
        "completeness": round6(completeness), "missing_frac": round6(1 - completeness),
    }


def correlate_series(x: dict, y: dict, resolution: str = "day", min_pairs: int = MIN_CORR_PAIRS) -> dict:
    x_gate = gate_units(x.get("points", []), x["variable"])
    y_gate = gate_units(y.get("points", []), y["variable"])
    base = {
        "x": {"variable": x["variable"], "source": x.get("source"), "unit": x_gate.get("unit"),
              "n": len(x.get("points", [])), "gate": "ok" if x_gate["ok"] else x_gate["reason"]},
        "y": {"variable": y["variable"], "source": y.get("source"), "unit": y_gate.get("unit"),
              "n": len(y.get("points", [])), "gate": "ok" if y_gate["ok"] else y_gate["reason"]},
        "resolution": resolution,
    }
    limitations: list[str] = []
    if not x_gate["ok"] or not y_gate["ok"]:
        reasons = []
        if not x_gate["ok"]:
            reasons.append(f"{x['variable']}: {x_gate['reason']} ({x_gate['detail']})")
        if not y_gate["ok"]:
            reasons.append(f"{y['variable']}: {y_gate['reason']} ({y_gate['detail']})")
        return {**base, "status": "incompatible", "reason": "; ".join(reasons),
                "r": None, "rho": None, "p": None, "ci95": None, "n_pairs": 0, "limitations": limitations}
    aligned = align_series(x_gate["values"], y_gate["values"], resolution)
    if aligned["n"] < min_pairs:
        return {**base, "status": "insufficient_data",
                "reason": f"only {aligned['n']} paired {resolution} buckets (minimum {min_pairs})",
                "r": None, "rho": None, "p": None, "ci95": None, "n_pairs": aligned["n"],
                "alignment": {"expected_overlap": aligned["expected_overlap"], "completeness": aligned["completeness"]},
                "limitations": limitations}
    if aligned["completeness"] < MIN_CORR_COMPLETENESS:
        return {**base, "status": "insufficient_data",
                "reason": f"paired coverage {aligned['completeness']} of overlapping buckets (minimum {MIN_CORR_COMPLETENESS})",
                "r": None, "rho": None, "p": None, "ci95": None, "n_pairs": aligned["n"],
                "alignment": {"expected_overlap": aligned["expected_overlap"], "completeness": aligned["completeness"]},
                "limitations": limitations}
    xs = [p["x"] for p in aligned["pairs"]]
    ys = [p["y"] for p in aligned["pairs"]]
    pr = pearson(xs, ys)
    if pr["r"] is None:
        return {**base, "status": "insufficient_data", "reason": pr.get("reason", "no_variance"),
                "r": None, "rho": None, "p": None, "ci95": None, "n_pairs": aligned["n"],
                "alignment": {"expected_overlap": aligned["expected_overlap"], "completeness": aligned["completeness"]},
                "limitations": limitations}
    limitations.append(CAUSATION_NOTE)
    limitations.append(f"Observational association at {resolution} resolution; no confounder control, no lag analysis, no causal inference.")
    return {
        **base, "status": "ok",
        "r": round6(pr["r"]),
        "rho": round6(spearman(xs, ys)["rho"]),
        "p": correlation_p_value(pr["r"], aligned["n"]),
        "ci95": fisher_ci(pr["r"], aligned["n"]),
        "n_pairs": aligned["n"],
        "alignment": {"expected_overlap": aligned["expected_overlap"], "completeness": aligned["completeness"]},
        "method": "pearson_r_daily_bucket_means",
        "limitations": limitations,
    }


# ---------------------------------------------------------------------------
# Seasonality / anomalies
# ---------------------------------------------------------------------------


def seasonal_profile(points: Sequence[dict]) -> dict:
    valid = [p for p in points if p.get("t") is not None and _finite(p.get("value"))]
    if not valid:
        return {"status": "insufficient_data", "reason": "no_data"}
    ts = [p["t"] for p in valid]
    first, last = min(ts), max(ts)
    span_months = (last.year - first.year) * 12 + (last.month - first.month) + 1
    # Distinct calendar months with data (YYYY-MM), not month-of-year.
    months_present = len({(p["t"].year, p["t"].month) for p in valid})
    by_month: dict[int, list[float]] = {}
    for p in valid:
        by_month.setdefault(p["t"].month, []).append(float(p["value"]))
    observed = {"span_months": span_months, "months_present": months_present, "n": len(valid)}
    required = {"span_months": MIN_SEASONAL_SPAN_MONTHS, "months_present": MIN_SEASONAL_MONTHS_PRESENT, "n": MIN_SEASONAL_N}
    if span_months < MIN_SEASONAL_SPAN_MONTHS or months_present < MIN_SEASONAL_MONTHS_PRESENT or len(valid) < MIN_SEASONAL_N:
        return {
            "status": "insufficient_data",
            "reason": "history_too_short_for_seasonality",
            "required": required,
            "observed": observed,
            "detail": (
                f"Seasonality needs ~2 annual cycles (>={MIN_SEASONAL_SPAN_MONTHS} months span, "
                f">={MIN_SEASONAL_MONTHS_PRESENT} months present, >={MIN_SEASONAL_N} observations); "
                f"the series has {span_months} months span, {months_present} months present, {len(valid)} observations."
            ),
        }
    monthly = [{"month": m, "n": len(v), "median": round6(median(v)), "mean": round6(mean(v))}
               for m, v in sorted(by_month.items())]
    month_median = {m["month"]: m["median"] for m in monthly}
    residuals = [float(p["value"]) - month_median[p["t"].month] for p in valid]
    total_var = sd([p["value"] for p in valid]) ** 2
    resid_var = sd(residuals) ** 2
    strength = max(0.0, min(1.0, 1 - resid_var / total_var)) if total_var > 0 else None
    medians = [m["median"] for m in monthly]
    return {
        "status": "ok",
        "method": "monthly_median_climatology",
        "monthly": monthly,
        "amplitude": round6(max(medians) - min(medians)),
        "phase": {"max_month": monthly[medians.index(max(medians))]["month"],
                  "min_month": monthly[medians.index(min(medians))]["month"]},
        "seasonal_strength": round6(strength),
        "required": required,
        "observed": observed,
        "limitations": [
            "Monthly medians from a finite record; strength is variance explained, not a significance test.",
            "Seasonal attribution requires >=2 full annual cycles; other drivers (trend, sensor drift) are not separated.",
        ],
    }


def detect_anomalies(points: Sequence[dict], threshold: float = ANOMALY_Z_THRESHOLD,
                     use_seasonal: Any = "auto") -> dict:
    valid = [p for p in points if p.get("t") is not None and _finite(p.get("value"))]
    if len(valid) < MIN_DISTRIBUTION_N:
        return {"status": "insufficient_data", "reason": "n_below_minimum", "n": len(valid),
                "required_n": MIN_DISTRIBUTION_N, "anomalies": [], "anomaly_count": 0}
    baseline_method = "global_median_mad"
    residuals = [float(p["value"]) for p in valid]
    seasonal = None
    if use_seasonal in (True, "auto"):
        sp = seasonal_profile(valid)
        if sp["status"] == "ok":
            seasonal = sp
            baseline_method = "seasonal_month_median_residual"
            month_median = {m["month"]: m["median"] for m in sp["monthly"]}
            residuals = [float(p["value"]) - month_median[p["t"].month] for p in valid]
        elif use_seasonal is True:
            return {"status": "insufficient_data", "reason": "seasonality_requested_but_unsupported",
                    "detail": sp.get("detail", sp.get("reason")), "anomalies": [], "anomaly_count": 0, "n": len(valid)}
    center = median(residuals)
    raw_mad = mad(residuals)
    scale = 1.4826 * raw_mad if raw_mad is not None else None
    scale_method = "mad_1.4826"
    if not scale:
        q1, q3 = quantile(residuals, 0.25), quantile(residuals, 0.75)
        scale = (q3 - q1) / 1.349
        scale_method = "iqr_over_1.349"
    if not scale:
        return {
            "status": "no_dispersion",
            "reason": "all residuals identical; no statistical outlier can be defined",
            "n": len(valid),
            "baseline": {"center": round6(center), "scale": 0, "method": scale_method},
            "anomalies": [], "anomaly_count": 0,
            "limitations": ["A constant series has no statistical baseline for outliers; this is not evidence that no anomaly exists."],
        }
    scored = []
    for p, r in zip(valid, residuals):
        z = (r - center) / scale
        scored.append({"t": to_iso(p["t"]), "value": p["value"], "residual": round6(r), "z": round6(z),
                       "direction": "above_baseline" if z > 0 else "below_baseline"})
    flagged = sorted([s for s in scored if abs(s["z"]) >= threshold], key=lambda s: -abs(s["z"]))
    anomalies = [{**s, "label": "statistical_outlier", "confirmation": "requires independent environmental confirmation"}
                 for s in flagged[:ANOMALY_MAX_RETURNED]]
    return {
        "status": "ok",
        "method": f"modified_zscore_{baseline_method}",
        "threshold": threshold,
        "n": len(valid),
        "baseline": {"center": round6(center), "scale": round6(scale), "method": scale_method,
                     "unit": valid[0].get("unit")},
        "anomaly_count": len(flagged),
        "returned": len(anomalies),
        "anomalies": anomalies,
        "seasonal_used": ({"amplitude": seasonal["amplitude"], "strength": seasonal["seasonal_strength"]}
                          if seasonal else None),
        "limitations": [
            "Outliers are statistical deviations from this series' own baseline; they are not verified environmental events or instrument faults.",
            "No labelled anomalies exist, so no precision/recall claim is made.",
            "Isolation Forest is intentionally not used for short unlabeled series (see METHOD_NOTES['anomaly']).",
        ],
    }


# ---------------------------------------------------------------------------
# Change detection / anomaly runs / spatial comparison (Phase 9 W4 parity)
#
# Mirrors the JS implementations in environmental-analytics.js
# (pettittChangePoint, detectAnomalyRuns, mannWhitneyU) so the compute-only
# Python surface offers the same change-intelligence contract as the
# backend. One deliberate difference: the normal two-sided p-value is
# computed with math.erfc (exact) instead of the JS erf approximation;
# a p that rounds to 0 at 6 decimals still carries the same p_note.
# ---------------------------------------------------------------------------


def pettitt_change_point(points: Sequence[dict]) -> dict:
    pts = sorted(
        (p for p in points if p.get("t") is not None and _finite(p.get("value"))),
        key=lambda p: p["t"],
    )
    n = len(pts)
    if n < MIN_CHANGE_BUCKETS:
        return {"status": "insufficient_data", "reason": "n_below_minimum", "n": n,
                "required_n": MIN_CHANGE_BUCKETS, "required_segment": MIN_CHANGE_SEGMENT, "value": None}
    values = [float(p["value"]) for p in pts]
    if all(v == values[0] for v in values):
        return {"status": "no_dispersion",
                "reason": "all bucket values identical; no change point can be defined",
                "n": n, "value": None, "detected": False}
    best_k, best_u = -1, 0
    for k in range(MIN_CHANGE_SEGMENT, n - MIN_CHANGE_SEGMENT + 1):
        u = 0
        for i in range(k):
            for j in range(k, n):
                d = values[i] - values[j]
                if d > 0:
                    u += 1
                elif d < 0:
                    u -= 1
        if abs(u) > abs(best_u):
            best_u, best_k = u, k
    big_k = abs(best_u)
    p_approx = min(1.0, 2 * math.exp((-6 * big_k * big_k) / (n ** 3 + n ** 2)))
    before, after = values[:best_k], values[best_k:]
    gt = sum(1 for a in after for b in before if a > b)
    lt = sum(1 for a in after for b in before if a < b)
    pairs = len(before) * len(after)
    return {
        "status": "ok",
        "method": "pettitt_nonparametric_change_point",
        "n": n,
        "required_segment": MIN_CHANGE_SEGMENT,
        "split_index": best_k,
        "split_at": to_iso(pts[best_k]["t"]),
        "split_bucket": pts[best_k].get("bucket"),
        "statistic_K": big_k,
        "p": round6(p_approx),
        "p_method": "pettitt_approx_2exp(-6K^2/(n^3+n^2))",
        "detected": p_approx < 0.05,
        "direction": "increase_after_split" if best_u < 0 else ("decrease_after_split" if best_u > 0 else "none"),
        "median_before": round6(median(before)),
        "median_after": round6(median(after)),
        "median_difference": round6((median(after) or 0) - (median(before) or 0)),
        "n_before": len(before),
        "n_after": len(after),
        "prob_after_gt_before": round6(gt / pairs) if pairs else None,
        "prob_after_lt_before": round6(lt / pairs) if pairs else None,
    }


def detect_anomaly_runs(buckets: Sequence[dict], resolution: str = "day",
                        threshold: float = ANOMALY_Z_THRESHOLD) -> dict:
    pts = [{"t": parse_ts(b.get("start")) or b.get("t"), "value": b.get("mean"), "bucket": b.get("bucket")}
           for b in (buckets or []) if b and _finite(b.get("mean"))]
    # JS accepts Date objects directly; caller-supplied buckets already carry
    # an ISO 'start', which parse_ts above resolves. Points keep input order
    # (aggregate_buckets output is sorted), matching JS bucket indexing.
    if len(pts) < MIN_DISTRIBUTION_N:
        return {"status": "insufficient_data", "reason": "n_below_minimum", "n": len(pts),
                "required_n": MIN_DISTRIBUTION_N, "runs": [], "run_count": 0}
    det = detect_anomalies(pts, threshold=threshold)
    if det["status"] != "ok":
        return {**det, "runs": [], "run_count": 0}
    by_iso = {a["t"]: a for a in det["anomalies"]}
    runs: list[dict] = []
    for idx, p in enumerate(pts):
        hit = by_iso.get(to_iso(p["t"]))
        if not hit:
            continue
        last = runs[-1] if runs else None
        if last and idx == last["end_index"] + 1 and hit["direction"] == last["direction"]:
            last["end_index"] = idx
            last["end_bucket"] = p.get("bucket")
            last["end_at"] = to_iso(p["t"])
            last["buckets"] += 1
            last["values"].append(p["value"])
            if abs(hit["z"]) > abs(last["max_abs_z"]):
                last["max_abs_z"] = hit["z"]
        else:
            runs.append({
                "start_index": idx, "end_index": idx,
                "start_bucket": p.get("bucket"), "end_bucket": p.get("bucket"),
                "start_at": to_iso(p["t"]), "end_at": to_iso(p["t"]),
                "buckets": 1, "direction": hit["direction"], "values": [p["value"]],
                "max_abs_z": hit["z"], "label": "statistical_anomaly_run",
                "confirmation": "requires independent environmental confirmation",
            })
    return {
        "status": "ok", "method": "modified_zscore_bucket_runs", "threshold": threshold,
        "resolution": resolution, "n_buckets": len(pts), "baseline": det["baseline"],
        "run_count": len(runs), "runs": runs,
        "limitations": [
            "Runs are consecutive bucket means flagged against this series own robust baseline; they are not verified environmental episodes.",
            "Breaking a run on direction change is a stated display rule.",
        ],
    }


def mann_whitney_u(a: Sequence[float], b: Sequence[float]) -> Optional[dict]:
    av = [float(x) for x in a if _finite(x)]
    bv = [float(x) for x in b if _finite(x)]
    na, nb = len(av), len(bv)
    if na < 2 or nb < 2:
        return None
    combined = sorted([(v, 0) for v in av] + [(v, 1) for v in bv])
    rank_sum_a = 0.0
    tie_squares = 0
    i = 0
    while i < len(combined):
        j = i
        while j + 1 < len(combined) and combined[j + 1][0] == combined[i][0]:
            j += 1
        avg_rank = (i + j) / 2 + 1
        tie_count = j - i + 1
        if tie_count > 1:
            tie_squares += tie_count ** 3 - tie_count
        for k in range(i, j + 1):
            if combined[k][1] == 0:
                rank_sum_a += avg_rank
        i = j + 1
    n = na + nb
    u_a = rank_sum_a - (na * (na + 1)) / 2
    u_b = na * nb - u_a
    mean_u = (na * nb) / 2
    var_u = (na * nb / 12) * ((n + 1) - tie_squares / (n * (n - 1)))
    if not var_u > 0:
        return {"n_a": na, "n_b": nb, "u_a": round6(u_a), "u_b": round6(u_b),
                "z": None, "p": None, "rank_biserial": None, "reason": "no_variance"}
    z = (u_a - mean_u) / math.sqrt(var_u)
    p = round6(math.erfc(abs(z) / math.sqrt(2)))
    return {
        "n_a": na, "n_b": nb, "u_a": round6(u_a), "u_b": round6(u_b),
        "z": round6(z), "p": p,
        "p_note": "p < 0.000001 (rounded; erf approximation saturates for large |z|)" if p == 0 else None,
        "rank_biserial": round6((2 * u_a) / (na * nb) - 1),
        "method": "mann_whitney_u_normal_approx_tie_corrected",
    }


# ---------------------------------------------------------------------------
# Result contract
# ---------------------------------------------------------------------------


def analytics_result(indicator: str, domain: str, *, scope: Optional[dict] = None,
                     period: Optional[dict] = None, value: Optional[float] = None,
                     unit: str = "", method: str = "unspecified",
                     inputs: Optional[list] = None, quality: Optional[dict] = None,
                     limitations: Optional[list] = None, provenance: str = "derived",
                     status: str = "ok", reason: Optional[str] = None,
                     evidence: Optional[dict] = None) -> dict:
    q = quality or {}
    out = {
        "indicator": indicator,
        "domain": domain,
        "scope": {
            "field_id": (scope or {}).get("field_id"),
            "bbox": (scope or {}).get("bbox"),
            "lat": (scope or {}).get("lat"),
            "lon": (scope or {}).get("lon"),
        },
        "period": {"start": (period or {}).get("start"), "end": (period or {}).get("end")},
        "value": value,
        "unit": unit,
        "method": method,
        "inputs": inputs or [],
        "quality": {"n": q.get("n", 0), "completeness": q.get("completeness", 0), "missing_frac": q.get("missing_frac", 0)},
        "limitations": limitations or [],
        "computed_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "provenance": provenance,
        "status": status,
        "analytics_version": ANALYTICS_VERSION,
    }
    if reason:
        out["reason"] = reason
    if evidence:
        out["evidence"] = evidence
    return out


CONTRACT = {
    "$id": "pern://environmental-analytics/python-contract",
    "version": ANALYTICS_VERSION,
    "description": (
        "Compute-only analytics endpoints. They accept supplied observation series and return "
        "AnalyticsResult-shaped payloads (docs/intelligence/CONTRACTS.md). The backend owns "
        "evidence retrieval; this service never touches the database."
    ),
    "null_policy": "value is null whenever status is not 'ok'.",
    "schemas": {
        "AnalyticsResult": {
            "type": "object",
            "required": ["indicator", "domain", "scope", "period", "value", "unit", "method", "inputs",
                         "quality", "limitations", "computed_at", "provenance"],
        },
    },
    "endpoints": [
        {"method": "GET", "path": "/v1/analytics/contract"},
        {"method": "GET", "path": "/v1/analytics/indicators"},
        {"method": "POST", "path": "/v1/analytics/aggregate", "body": {"points": "[{t, value, unit?}]", "resolution": "hour|day|week|month", "statistic": "mean|median"}},
        {"method": "POST", "path": "/v1/analytics/trend", "body": {"points": "[{t, value}]", "resolution": "?"}},
        {"method": "POST", "path": "/v1/analytics/distribution", "body": {"points": "[{t, value}]"}},
        {"method": "POST", "path": "/v1/analytics/coverage", "body": {"points": "[{t, value}]", "resolution": "?"}},
        {"method": "POST", "path": "/v1/analytics/seasonal", "body": {"points": "[{t, value}]"}},
        {"method": "POST", "path": "/v1/analytics/anomalies", "body": {"points": "[{t, value}]", "threshold": "?", "use_seasonal": "auto|true|false"}},
        {"method": "POST", "path": "/v1/analytics/correlate", "body": {"x": "{variable, points}", "y": "{variable, points}", "resolution": "?"} },
        {"method": "POST", "path": "/v1/analytics/change-detection", "body": {"points": "[{t, value}] (one stratum; caller owns stratification)", "resolution": "hour|day|week|month?"}, "response": "AnalyticsResult + pettitt + anomaly_runs + finding"},
        {"method": "POST", "path": "/v1/analytics/mann-whitney", "body": {"a_values": "[number]", "b_values": "[number]"}},
        {"method": "POST", "path": "/v1/analytics/brief", "body": {"points": "[{t, value, unit?}] (one stratum)", "resolution": "?"}, "response": "environmental_analytics_brief: main/supporting findings + change_detection + missing_data summaries; causal_claim=false"},
    ],
}


# ---------------------------------------------------------------------------
# Indicator catalog (same definitions as the backend catalog)
# ---------------------------------------------------------------------------

INDICATORS: dict[str, dict] = {
    "pm25_daily_mean": {
        "name": "PM2.5 daily mean", "domain": "air", "unit": "ug/m3",
        "meaning": "Mean fine particulate concentration for one calendar day at one station.",
        "inputs": [{"table": "external_readings", "variable": "pm25", "unit": "ug/m3"}],
        "geo_scope": "station or regional (never merged)", "time_resolution": "day",
        "calculation": "Arithmetic mean of valid PM2.5 records per day; sentinel/missing values removed before aggregation.",
        "required_completeness": ">= 60% of expected hourly records per day for a representative daily mean",
        "limitations": ["Optical sensors are humidity-sensitive and need site calibration.",
                        "A regional model PM2.5 is not a station measurement."],
        "validation_tests": ["int-5-analytics.test.js: timeseries gating and sentinel filtering",
                             "test_analytics.py: test_aggregate_daily"],
    },
    "pm25_rolling_7d": {
        "name": "PM2.5 7-day rolling mean", "domain": "air", "unit": "ug/m3",
        "meaning": "Trailing 7-day mean of daily PM2.5 means; smooths day-to-day variability.",
        "inputs": [{"table": "external_readings", "variable": "pm25", "unit": "ug/m3"}],
        "geo_scope": "same as input", "time_resolution": "day (window 7)",
        "calculation": "Rolling mean over 7 consecutive daily buckets; a window is emitted only when all 7 buckets exist.",
        "required_completeness": "7 of 7 daily buckets",
        "limitations": ["Lags real change by up to 6 days.",
                        "Autocorrelated by construction: do not treat consecutive values as independent."],
        "validation_tests": ["int-5-analytics.test.js: rolling window", "test_analytics.py: test_rolling_window"],
    },
    "temperature_daily_mean": {
        "name": "Temperature daily mean", "domain": "weather", "unit": "C",
        "meaning": "Mean air temperature for one calendar day at one location/support.",
        "inputs": [{"table": "external_readings", "variable": "temperature", "unit": "C"}],
        "geo_scope": "regional model or station", "time_resolution": "day",
        "calculation": "Arithmetic mean of valid temperature records per day.",
        "required_completeness": ">= 75% of expected records for a representative daily mean",
        "limitations": ["Regional model temperature is an areal value, not a station reading."],
        "validation_tests": ["int-5-analytics.test.js: power temperature series excludes -999",
                             "test_analytics.py: test_aggregate_daily"],
    },
    "precipitation_30d_sum": {
        "name": "30-day precipitation total", "domain": "weather", "unit": "mm",
        "meaning": "Cumulative precipitation over a trailing 30-day window.",
        "inputs": [{"table": "external_readings", "variable": "precipitation", "unit": "mm"}],
        "geo_scope": "regional model", "time_resolution": "day (extensive sum)",
        "calculation": "Sum of daily precipitation values over 30 days; only published when >= 80% of days are present (partial sums are lower bounds).",
        "required_completeness": ">= 80% of the 30 days",
        "limitations": ["Gridded precipitation underestimates local convective events.",
                        "A partial sum is a lower bound and is labelled as such."],
        "validation_tests": ["int-5-analytics.test.js: sum completeness gate", "test_analytics.py: test_extensive_sum_gate"],
    },
    "ndvi_field_mean": {
        "name": "Field NDVI mean", "domain": "agriculture", "unit": "index",
        "meaning": "Mean normalized difference vegetation index for a field at one acquisition.",
        "inputs": [{"table": "agri_field_index_observations", "variable": "NDVI", "unit": "index"}],
        "geo_scope": "field", "time_resolution": "per acquisition",
        "calculation": "Mean of usable NDVI observations (valid pixel pct >= 50); cloud/insufficient pixels excluded.",
        "required_completeness": "valid_pixel_pct >= 50",
        "limitations": ["NDVI saturates in dense canopies.",
                        "Comparisons across fields require similar acquisition dates and sensors."],
        "validation_tests": ["int-5-analytics.test.js: field index series excludes invalid pixels",
                             "test_analytics.py: test_indicator_catalog_contract"],
    },
    "ndvi_trend": {
        "name": "Field NDVI trend", "domain": "agriculture", "unit": "index/day",
        "meaning": "Direction and rate of change of field NDVI over time (index/day).",
        "inputs": [{"table": "agri_field_index_observations", "variable": "NDVI", "unit": "index"}],
        "geo_scope": "field", "time_resolution": "per acquisition",
        "calculation": "Theil-Sen and OLS slope over usable acquisitions; requires >= 10 acquisitions spanning >= 5 days.",
        "required_completeness": ">= 10 usable acquisitions",
        "limitations": ["Cloud gaps bias the slope when missingness is seasonal.",
                        "Phenology is not removed; a trend over weeks mixes growth stage with condition."],
        "validation_tests": ["int-5-analytics.test.js: NDVI trend status on sparse field data",
                             "test_analytics.py: test_trend_insufficient"],
    },
    "et_field_mean": {
        "name": "Actual evapotranspiration (field)", "domain": "water", "unit": "mm/day",
        "meaning": "Mean actual evapotranspiration for a field over a WaPOR period.",
        "inputs": [{"table": "agri_wapor_observations", "variable": "aeti", "unit": "mm/day"}],
        "geo_scope": "field", "time_resolution": "WaPOR period (8-10 days)",
        "calculation": "Mean of WaPOR AETI valid pixels for the period.",
        "required_completeness": "as reported by valid_pixel_pct",
        "limitations": ["Model-based estimate, not a flux tower measurement.",
                        "Periods differ from NDVI acquisition dates."],
        "validation_tests": ["int-5-analytics.test.js: wapor series units", "test_analytics.py: test_indicator_catalog_contract"],
    },
    "soil_moisture_field_mean": {
        "name": "Root-zone soil moisture (field)", "domain": "land", "unit": "%",
        "meaning": "Mean root-zone soil moisture for a field over a WaPOR period.",
        "inputs": [{"table": "agri_wapor_observations", "variable": "rsm", "unit": "%"}],
        "geo_scope": "field", "time_resolution": "WaPOR period",
        "calculation": "Mean of WaPOR RSM valid pixels for the period.",
        "required_completeness": "as reported by valid_pixel_pct",
        "limitations": ["Remote-sensing model estimate with its own footprint and assumptions.",
                        "Percent is volumetric; do not compare with humidity percent as if the same quantity."],
        "validation_tests": ["int-5-analytics.test.js: wapor series units", "test_analytics.py: test_indicator_catalog_contract"],
    },
    "pm25_anomalies": {
        "name": "PM2.5 statistical anomalies", "domain": "air", "unit": "ug/m3",
        "meaning": "Records deviating from the series' own robust baseline beyond the threshold.",
        "inputs": [{"table": "external_readings", "variable": "pm25", "unit": "ug/m3"}],
        "geo_scope": "same as input", "time_resolution": "record",
        "calculation": "Modified z-score with median and 1.4826*MAD (seasonal residuals when >= 2 annual cycles exist); |z| >= 3.5.",
        "required_completeness": ">= 8 valid records",
        "limitations": ["Statistical outlier, not a verified pollution event.", "No labelled anomalies: no accuracy claim."],
        "validation_tests": ["int-5-analytics.test.js: anomaly labelling and no-dispersion",
                             "test_analytics.py: test_anomaly_detection"],
    },
    "source_completeness": {
        "name": "Source temporal completeness", "domain": "cross", "unit": "fraction",
        "meaning": "Fraction of calendar buckets with at least one valid record between first and last record.",
        "inputs": [{"table": "external_readings", "variable": "any", "unit": "fraction"}],
        "geo_scope": "same as input", "time_resolution": "chosen bucket",
        "calculation": "observed buckets / expected buckets at the chosen resolution.",
        "required_completeness": "not applicable (it is the measure)",
        "limitations": ["Bucket presence is not within-bucket completeness.",
                        "Resolution choice changes the number by construction."],
        "validation_tests": ["int-5-analytics.test.js: coverage gap counting", "test_analytics.py: test_coverage"],
    },
}
