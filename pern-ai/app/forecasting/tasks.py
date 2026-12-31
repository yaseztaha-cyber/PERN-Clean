"""Forecast task registry and the shared ForecastResult contract.

``ForecastResult`` is the shared shape from
``docs/intelligence/CONTRACTS.md`` §3.  Every forecast that leaves a PERN
service is built by :func:`make_forecast_result`, so the honesty rules are
enforced in one place:

- External provider output is always ``model.kind == "external"`` with an
  ``external:`` model id.  Internal PERN models never use that id space, so a
  provider forecast can never be presented as a PERN prediction.
- A non-``ok`` status carries no number (``center``/``lower``/``upper`` are
  null) and always states a machine-readable ``reason``.
- An ``ok`` result always carries a finite center; interval bounds are either
  both present and ordered around it, or both absent with a limitation that
  says why.

The only fields added on top of the contract are additive metadata:
``unit`` (the contract implies it through ``variable``; we make it
explicit), ``provenance`` (inspectable artifact/data references, contract §6)
and ``reason`` (why a non-ok result has no number).
"""
from __future__ import annotations

import math
from dataclasses import dataclass, field
from datetime import datetime, timezone

CONTRACT_KEYS = (
    "task", "variable", "site", "horizon", "issued_at", "model",
    "center", "lower", "upper", "baseline", "metrics", "status", "limitations",
)

KINDS = ("learned", "baseline", "external")
STATUSES = ("ok", "insufficient_data", "unavailable")


@dataclass(frozen=True)
class TaskSpec:
    """One forecast task: what it predicts, in which unit, from which evidence."""

    task: str
    variable: str
    unit: str
    domain: str
    server: str
    source: str
    requires: tuple = ()
    aliases: tuple = ()
    notes: tuple = field(default=())


TASKS = {
    "temperature": TaskSpec(
        "temperature", "temperature", "degC", "weather", "pern-ai",
        "station history (NASA POWER / Open-Meteo archive) + NWP where the "
        "served artifact carries a MOS layer",
        notes=("Served leads are whatever the loaded artifact carries; they "
               "are never assumed (the temperature artifact serves 1/7/30).",),
    ),
    "humidity": TaskSpec(
        "humidity", "humidity", "%", "weather", "pern-ai",
        "station history relative humidity",
        aliases=("relative_humidity", "rh"),
    ),
    "precipitation": TaskSpec(
        "precipitation", "precipitation", "mm", "weather", "pern-ai",
        "station history daily precipitation sum",
        aliases=("rain", "precip"),
    ),
    "wind": TaskSpec(
        "wind", "wind_speed", "m/s", "weather", "pern-ai",
        "station history wind speed (m/s as stored in the training data)",
        aliases=("wind_speed",),
    ),
    "pm25": TaskSpec(
        "pm25", "pm25", "ug/m3", "air", "pern-ai",
        "air-quality station history PM2.5",
        aliases=("pm2.5", "pm_2_5"),
    ),
    "pm10": TaskSpec(
        "pm10", "pm10", "ug/m3", "air", "pern-ai",
        "air-quality station history PM10",
        aliases=("pm_10",),
    ),
    "no2": TaskSpec(
        "no2", "no2", "ug/m3", "air", "pern-ai",
        "air-quality station history NO2",
        aliases=("nitrogen_dioxide",),
    ),
    "ndvi": TaskSpec(
        "ndvi", "ndvi", "index", "agriculture", "pern-backend",
        "Sentinel-2 field NDVI observations (agri_field_index_observations)",
        notes=("Served by the backend agri-forecast engine from persisted "
               "field observations; pern-ai serves it only when an NDVI "
               "artifact is built from a field index series.",),
    ),
    "virtual_sensor": TaskSpec(
        "virtual_sensor", "virtual_sensor", "", "cross", "pern-backend",
        "registered virtual-sensor formulas applied to compatible input forecasts",
        requires=("temperature", "humidity"),
        notes=("Composed by pern-backend derived-virtual-forecast from input "
               "forecasts; pern-ai never hides a formula behind an opaque "
               "prediction.",),
    ),
}

_ALIASES = {}
for _spec in TASKS.values():
    _ALIASES[_spec.task] = _spec.task
    _ALIASES[_spec.variable] = _spec.task
    for _alias in _spec.aliases:
        _ALIASES[_alias] = _spec.task


def task_spec(name):
    """Resolve a task name (or variable/alias) to its TaskSpec, or None."""
    key = str(name or "").strip().lower()
    task = _ALIASES.get(key)
    return TASKS.get(task) if task else None


def task_for_variable(variable):
    """Resolve a variable name to its forecast task name, or None."""
    spec = task_spec(variable)
    return spec.task if spec else None


def task_catalog():
    """The task registry as JSON-ready records (no invented availability)."""
    out = []
    for spec in TASKS.values():
        out.append({
            "task": spec.task,
            "variable": spec.variable,
            "unit": spec.unit,
            "domain": spec.domain,
            "server": spec.server,
            "source": spec.source,
            "requires": list(spec.requires),
            "notes": list(spec.notes),
        })
    return out


def _number(value, what):
    if value is None:
        return None
    try:
        out = float(value)
    except (TypeError, ValueError):
        raise ValueError(f"{what} must be a number, got {value!r}") from None
    if not math.isfinite(out):
        raise ValueError(f"{what} must be finite, got {value!r}")
    return out


def _site(site):
    site = site or {}
    lat = _number(site.get("latitude"), "site.latitude")
    lon = _number(site.get("longitude"), "site.longitude")
    if lat is None or lon is None:
        raise ValueError("a forecast site needs latitude and longitude")
    if not -90.0 <= lat <= 90.0 or not -180.0 <= lon <= 180.0:
        raise ValueError(f"site out of range: {lat}, {lon}")
    return {"latitude": lat, "longitude": lon, "field_id": site.get("field_id")}


def make_forecast_result(*, task, variable=None, unit=None, site, horizon, model=None,
                         status="ok", center=None, lower=None, upper=None,
                         baseline=None, metrics=None, limitations=(),
                         issued_at=None, target_date=None, provenance=None, reason=None):
    """Build a contract-valid ForecastResult, or raise on a dishonest one."""
    spec = TASKS.get(task)
    if spec is None:
        raise ValueError(f"unknown forecast task {task!r}; known: {', '.join(TASKS)}")
    if status not in STATUSES:
        raise ValueError(f"unknown forecast status {status!r}")

    model = dict(model or {"id": None, "version": None, "kind": None})
    kind = model.get("kind")
    if kind is not None and kind not in KINDS:
        raise ValueError(f"unknown model kind {kind!r}")
    model_id = model.get("id")
    if kind == "external":
        if not (isinstance(model_id, str) and model_id.startswith("external:")):
            raise ValueError("external forecasts need an 'external:' model id")
    elif isinstance(model_id, str) and model_id.startswith("external:"):
        raise ValueError("internal PERN models must not use the external model id space")

    horizon = int(horizon)
    min_horizon = 0 if kind == "external" else 1
    if horizon < min_horizon:
        raise ValueError(f"horizon must be >= {min_horizon} for this model kind")

    center = _number(center, "center")
    lower = _number(lower, "lower")
    upper = _number(upper, "upper")
    lims = [str(x) for x in (limitations or ()) if x]
    if status == "ok":
        if center is None:
            raise ValueError("an ok forecast needs a finite center")
        if (lower is None) != (upper is None):
            raise ValueError("interval bounds must be both present or both absent")
        if lower is not None and not (lower <= center <= upper):
            raise ValueError("interval must contain the center")
        if lower is None:
            lims.append("no calibrated interval is attached to this result")
    else:
        if any(v is not None for v in (center, lower, upper)):
            raise ValueError("a non-ok forecast must not carry a number")
        if not reason:
            raise ValueError("a non-ok forecast needs a reason")
        if str(reason) not in lims:
            lims.append(str(reason))

    if baseline is not None:
        baseline = {
            "name": str(baseline.get("name") or "persistence"),
            "value": _number(baseline.get("value"), "baseline.value"),
        }
    elif kind == "external":
        lims.append("no PERN baseline is attached to external provider output")

    m = {"mae": None, "rmse": None, "mase": None}
    if metrics:
        for key in m:
            if metrics.get(key) is not None:
                m[key] = _number(metrics[key], f"metrics.{key}")

    result = {
        "task": task,
        "variable": variable if variable is not None else spec.variable,
        "unit": unit if unit is not None else spec.unit,
        "site": _site(site),
        "horizon": horizon,
        "issued_at": issued_at or datetime.now(timezone.utc).isoformat(),
        "model": {
            "id": model.get("id"),
            "version": model.get("version"),
            "kind": kind,
        },
        "center": center,
        "lower": lower,
        "upper": upper,
        "baseline": baseline,
        "metrics": m,
        "status": status,
        "limitations": lims,
    }
    if target_date is not None:
        result["target_date"] = str(target_date)
    if provenance is not None:
        result["provenance"] = provenance
    if reason is not None:
        result["reason"] = str(reason)
    return result


def validate_forecast_result(result):
    """Assert a result satisfies the contract and its honesty invariants."""
    if not isinstance(result, dict):
        raise ValueError("ForecastResult must be a dict")
    missing = [k for k in CONTRACT_KEYS if k not in result]
    if missing:
        raise ValueError(f"missing contract keys: {missing}")
    if result["status"] not in STATUSES:
        raise ValueError(f"bad status {result['status']!r}")
    kind = (result.get("model") or {}).get("kind")
    if kind is not None and kind not in KINDS:
        raise ValueError(f"bad kind {kind!r}")
    if kind == "external":
        if not str((result.get("model") or {}).get("id") or "").startswith("external:"):
            raise ValueError("external result without external model id")
    elif str((result.get("model") or {}).get("id") or "").startswith("external:"):
        raise ValueError("internal result with external model id")
    nums = [result.get("center"), result.get("lower"), result.get("upper")]
    if result["status"] == "ok":
        if result.get("center") is None or not math.isfinite(float(result["center"])):
            raise ValueError("ok result without a finite center")
        if (result.get("lower") is None) != (result.get("upper") is None):
            raise ValueError("half-open interval")
        if result.get("lower") is not None:
            if not float(result["lower"]) <= float(result["center"]) <= float(result["upper"]):
                raise ValueError("interval does not contain the center")
    else:
        if any(v is not None for v in nums):
            raise ValueError("non-ok result carries a number")
        if not result.get("reason"):
            raise ValueError("non-ok result without a reason")
    if kind == "external" and any((result.get("metrics") or {}).get(k) is not None
                                  for k in ("mae", "rmse", "mase")):
        raise ValueError("external provider output must not carry PERN metrics")
    return True
