"""Multi-variable forecast serving over the shared forecast artifact.

The artifact (built by :mod:`app.forecasting.build`) carries one record per
variable.  Each record's horizon table has the same shape the temperature
``ForecastEngine`` (``app/ml/forecast.py``) already serves, so anomaly-center
variables are served by that engine directly; variables whose history does
not support seasonal normals are fit as plain persistence with a
split-conformal width and served here with the same month/fallback lookup.

Every result is a ``ForecastResult`` (:mod:`app.forecasting.tasks`).  Nothing
is invented: a variable without an artifact record returns ``unavailable``,
a horizon the artifact does not carry returns ``insufficient_data`` with the
recorded reason, and metrics come only from the artifact's held-out scores.
"""
from __future__ import annotations

import numpy as np
import pandas as pd

from ..ml.forecast import ForecastEngine
from .tasks import make_forecast_result, task_spec

_TASK_NOTE = {
    "ndvi": "NDVI is served from field-index observations by the backend "
            "agri-forecast engine unless an NDVI artifact is built in pern-ai.",
    "virtual_sensor": "Virtual-sensor estimates are composed by pern-backend "
                      "derived-virtual-forecast from compatible input forecasts.",
}

# Physical validity domains for served variables.  Symmetric conformal
# intervals around a persistence or anomaly center can otherwise emit
# impossible values (e.g. negative PM2.5, negative rainfall, humidity > 100%).
_VARIABLE_BOUNDS = {
    "humidity": (0.0, 100.0),
    "precipitation": (0.0, None),
    "wind_speed": (0.0, None),
    "pm25": (0.0, None),
    "pm10": (0.0, None),
    "no2": (0.0, None),
    "ndvi": (-1.0, 1.0),
}


def _clamp_interval(variable, center, lower, upper):
    """Clamp (center, lower, upper) to physical domain bounds if defined."""
    bounds = _VARIABLE_BOUNDS.get(variable)
    if bounds is None or center is None:
        return center, lower, upper, []
    lo_bound, hi_bound = bounds
    notes = []
    c = float(center)
    lo = float(lower) if lower is not None else None
    hi = float(upper) if upper is not None else None

    clamped_lo = False
    clamped_hi = False
    if lo_bound is not None:
        if c < lo_bound:
            c = lo_bound
            clamped_lo = True
        if lo is not None and lo < lo_bound:
            lo = lo_bound
            clamped_lo = True
        if hi is not None and hi < lo_bound:
            hi = lo_bound
            clamped_lo = True
    if hi_bound is not None:
        if c > hi_bound:
            c = hi_bound
            clamped_hi = True
        if lo is not None and lo > hi_bound:
            lo = hi_bound
            clamped_hi = True
        if hi is not None and hi > hi_bound:
            hi = hi_bound
            clamped_hi = True

    if clamped_lo:
        notes.append(f"clamped to physical minimum {lo_bound:g}")
    if clamped_hi:
        notes.append(f"clamped to physical maximum {hi_bound:g}")
    return c, lo, hi, notes


def _parse_target_date(target_date):
    """Return canonical ISO date string (YYYY-MM-DD) or raise ValueError."""
    if target_date is None or str(target_date).strip() == "":
        raise ValueError("target_date is required")
    ts = pd.Timestamp(target_date)
    if pd.isna(ts):
        raise ValueError(f"invalid target_date: {target_date!r}")
    return ts.date().isoformat()


def _center_mode(record):
    return str(record.get("center") or "anomaly")


def _evaluated_coverage_note(rec, horizon, nominal=None):
    """Per-horizon limitation when the artifact's own evaluation under-covers.

    ``rec['coverage']`` is the coverage measured on the build's held-out
    evaluation slice; ``rec['holdout_coverage']`` is the separate
    calibration-holdout check inside conditional_calibration. The two must
    never be conflated in provenance (W1 cycle-8: precipitation evaluated
    at 0.68/0.55/0.52 against a 0.90 nominal while its calibration holdout
    read 0.93).
    """
    evaluated = rec.get("coverage")
    if evaluated is None:
        return None
    if nominal is None:
        alpha = rec.get("alpha_tuned")
        nominal = (1.0 - float(alpha)) if alpha is not None else None
    if nominal is None or float(evaluated) >= nominal - 0.10:
        return None
    return (
        f"h={int(horizon)}: evaluated coverage {float(evaluated):.2f} on the "
        f"build holdout is below the nominal {nominal:.2f}; this interval "
        "under-covers on held-out data for this variable/horizon"
    )


class MultiVariableForecastEngine:
    """ForecastResult-serving engine over a multi-variable artifact."""

    def __init__(self, artifact, artifact_path=None):
        if not isinstance(artifact, dict) or not artifact.get("variables"):
            raise ValueError("forecast artifact has no 'variables' records")
        self.artifact = artifact
        self.artifact_path = artifact_path
        self.version = artifact.get("version")
        self.build_ts = artifact.get("build_ts")
        self.config = artifact.get("config") or {}
        self.variables = artifact["variables"]
        self._engines = {}
        self._coords = {}
        for variable, record in self.variables.items():
            sites = record.get("sites") or []
            horizons = record.get("horizons") or {}
            if not sites:
                continue
            self._coords[variable] = (
                np.array([float(s["latitude"]) for s in sites]),
                np.array([float(s["longitude"]) for s in sites]),
            )
            if horizons and _center_mode(record) == "anomaly":
                self._engines[variable] = ForecastEngine({
                    "version": self.version,
                    "build_ts": self.build_ts,
                    "sites": sites,
                    "horizons": horizons,
                })

    @classmethod
    def load(cls, path):
        import joblib  # noqa: PLC0415

        return cls(joblib.load(path), artifact_path=str(path))

    # ---- capability introspection -----------------------------------------
    def supported_horizons(self, variable):
        """Leads the artifact actually carries for a variable (never assumed)."""
        record = self.variables.get(variable) or {}
        return tuple(sorted(int(h) for h in (record.get("horizons") or {})))

    def supported_tasks(self):
        """{task: sorted supported horizons} for every served variable."""
        out = {}
        for variable in self.variables:
            spec = task_spec(variable)
            if spec is None:
                continue
            horizons = self.supported_horizons(variable)
            if horizons:
                out[spec.task] = list(horizons)
        return out

    def metadata(self):
        """Artifact-quality summary (only what the artifact recorded)."""
        variables = {}
        for variable, record in self.variables.items():
            horizons = {}
            for h, rec in (record.get("horizons") or {}).items():
                horizons[str(h)] = {
                    "center": rec.get("center"),
                    "coverage": rec.get("coverage"),
                    "evaluated_coverage": rec.get("coverage"),
                    "holdout_coverage": rec.get("holdout_coverage"),
                    "interval_width": rec.get("interval_width"),
                    "rmse": rec.get("rmse"),
                    "mae": rec.get("mae"),
                    "mase": rec.get("mase"),
                    "n_cal": rec.get("n_cal"),
                    "n_ev": rec.get("n_ev"),
                }
            variables[variable] = {
                "unit": record.get("unit"),
                "dataset": record.get("dataset"),
                "data_span": record.get("data_span"),
                "n_sites": record.get("n_sites"),
                "supported_horizons": list(self.supported_horizons(variable)),
                "unsupported_horizons": record.get("unsupported_horizons") or {},
                "limitations": list(record.get("limitations") or []),
                "horizons": horizons,
            }
        return {
            "version": self.version,
            "build_ts": self.build_ts,
            "artifact": self.artifact_path,
            "config": self.config,
            "variables": variables,
        }

    # ---- site resolution ---------------------------------------------------
    def _nearest_site(self, variable, latitude, longitude):
        coords = self._coords.get(variable)
        if coords is None:
            return None
        lats, lngs = coords
        d2 = (lats - float(latitude)) ** 2 + (lngs - float(longitude)) ** 2
        idx = int(np.argmin(d2))
        return {
            "index": idx,
            "distance_deg": float(np.sqrt(d2[idx])),
            "latitude": float(lats[idx]),
            "longitude": float(lngs[idx]),
        }

    def _base_kwargs(self, spec, site, horizon, limitations):
        return {
            "task": spec.task,
            "variable": spec.variable,
            "unit": spec.unit,
            "site": site,
            "horizon": int(horizon),
            "limitations": limitations,
        }

    def _no_number(self, spec, site, horizon, status, reason, limitations=(),
                   model=None, target_date=None):
        return make_forecast_result(
            **self._base_kwargs(spec, site, horizon, limitations),
            model=model or {"id": None, "version": None, "kind": None},
            status=status,
            reason=reason,
            target_date=target_date,
            provenance={
                "artifact": self.artifact_path,
                "artifact_version": self.version,
                "build_ts": self.build_ts,
                "target_date": target_date,
            },
        )

    # ---- serving -----------------------------------------------------------
    def forecast(self, task, latitude, longitude, horizon, target_date,
                 observed=None, nwp=None, field_id=None):
        """Serve one ForecastResult for a task, or an honest non-ok result."""
        spec = task_spec(task)
        if spec is None:
            raise ValueError(f"unknown forecast task {task!r}")
        site = {"latitude": latitude, "longitude": longitude, "field_id": field_id}
        limitations = list(spec.notes)
        if spec.task in _TASK_NOTE:
            limitations.append(_TASK_NOTE[spec.task])
        record = self.variables.get(spec.variable)
        if record is None:
            return self._no_number(
                spec, site, horizon, "unavailable",
                f"no forecast artifact for {spec.variable}",
                limitations,
            )

        for note in (record.get("limitations") or []):
            if note and note not in limitations:
                limitations.append(str(note))

        try:
            target_date_iso = _parse_target_date(target_date)
        except ValueError as exc:
            return self._no_number(
                spec, site, horizon, "insufficient_data", str(exc), limitations,
                model={"id": f"pern.{spec.variable}", "version": self.build_ts, "kind": None},
            )

        horizon = int(horizon)
        horizons = record.get("horizons") or {}
        if str(horizon) not in horizons:
            reason = (record.get("unsupported_horizons") or {}).get(str(horizon))
            if not reason:
                supported = ", ".join(str(h) for h in self.supported_horizons(spec.variable))
                reason = f"horizon {horizon} not served for {spec.variable} (supported: {supported or 'none'})"
            return self._no_number(
                spec, site, horizon, "insufficient_data", reason, limitations,
                model={"id": f"pern.{spec.variable}", "version": self.build_ts, "kind": None},
                target_date=target_date_iso,
            )

        rec = horizons[str(horizon)]
        observed_num = None
        if observed is not None:
            try:
                observed_num = float(observed)
            except (TypeError, ValueError):
                observed_num = None
            if observed_num is not None and not np.isfinite(observed_num):
                observed_num = None

        nearest = self._nearest_site(spec.variable, latitude, longitude)
        if nearest is not None and nearest["distance_deg"] > 0.5:
            limitations.append(
                f"nearest training site is {nearest['distance_deg']:.2f} deg away; "
                "this is a spatial extrapolation")

        mode = _center_mode(record)
        if mode == "anomaly":
            result = self._serve_anomaly(spec, record, rec, site, horizon, target_date_iso,
                                        observed_num, nwp, nearest, limitations)
        else:
            result = self._serve_persistence(spec, record, rec, site, horizon,
                                             target_date_iso, observed_num, nearest,
                                             limitations)
        return result

    def _serve_anomaly(self, spec, record, rec, site, horizon, target_date,
                       observed_num, nwp, nearest, limitations):
        engine = self._engines.get(spec.variable)
        if engine is None:
            return self._no_number(
                spec, site, horizon, "unavailable",
                f"{spec.variable} artifact has no servable horizon table",
                limitations)
        try:
            out = engine.interval(horizon, site["latitude"], site["longitude"],
                                  target_date, obs_temperature=observed_num,
                                  nwp_temperature=nwp)
        except ValueError as exc:
            return self._no_number(
                spec, site, horizon, "insufficient_data", str(exc), limitations,
                model={"id": f"pern.{spec.variable}", "version": self.build_ts, "kind": None})

        method = out.get("method")
        kind = "learned" if method in ("nwp_mos", "ensemble") else "baseline"
        if kind == "baseline":
            limitations.append(
                "baseline center (seasonal normal + anomaly persistence), not a learned model")
        coverage_note = _evaluated_coverage_note(rec, horizon, nominal=out.get("coverage"))
        if coverage_note and coverage_note not in limitations:
            limitations.append(coverage_note)
        if observed_num is None:
            limitations.append(
                "no observation supplied; the anomaly persistence term is 0 "
                "(climatological center)")
        model = {
            "id": f"pern.{spec.variable}.{method}",
            "version": self.build_ts or str(self.version),
            "kind": kind,
        }
        center, lower, upper, clamp_notes = _clamp_interval(
            spec.variable, out.get("center"), out.get("lower"), out.get("upper"))
        limitations.extend(clamp_notes)
        provenance = {
            "artifact": self.artifact_path,
            "artifact_version": self.version,
            "build_ts": self.build_ts,
            "dataset": record.get("dataset"),
            "target_date": target_date,
            "method": method,
            "center_mode": "anomaly",
            "supported_horizons": list(self.supported_horizons(spec.variable)),
            "observed_supplied": observed_num is not None,
            "nwp_supplied": nwp is not None,
            "bin_key": out.get("bin_key"),
            "site_index": out.get("site_index"),
            "nearest_site": nearest,
            "nominal_coverage": out.get("coverage"),
            "alpha": out.get("alpha"),
            "inflation": out.get("inflation"),
            "empirical_holdout_coverage": rec.get("holdout_coverage"),
            "evaluated_coverage": rec.get("coverage"),
            "source_class": (
                "trained-ml" if method == "ensemble"
                else "traditional-ml-mos" if method == "nwp_mos"
                else "statistical-baseline"),
            "bounds_clamped": bool(clamp_notes),
        }
        return make_forecast_result(
            **self._base_kwargs(spec, site, horizon, limitations),
            model=model,
            target_date=target_date,
            center=center,
            lower=lower,
            upper=upper,
            baseline={"name": "persistence", "value": observed_num},
            metrics={"mae": rec.get("mae"), "rmse": rec.get("rmse"),
                     "mase": rec.get("mase")},
            provenance=provenance,
        )

    def _serve_persistence(self, spec, record, rec, site, horizon, target_date,
                           observed_num, nearest, limitations):
        if observed_num is None:
            return self._no_number(
                spec, site, horizon, "insufficient_data",
                f"{spec.variable} persistence forecast needs an observed value "
                "at the forecast origin",
                limitations,
                model={"id": f"pern.{spec.variable}.persistence",
                       "version": self.build_ts, "kind": "baseline"})
        month = pd.Timestamp(target_date).month
        qhats = rec.get("qhats") or {}
        qhat = qhats.get(f"m{month:02d}")
        if qhat is None:
            qhat = rec.get("global_fallback")
        if qhat is None:
            return self._no_number(
                spec, site, horizon, "insufficient_data",
                f"no calibrated interval width for {spec.variable}", limitations,
                model={"id": f"pern.{spec.variable}.persistence",
                       "version": self.build_ts, "kind": "baseline"})
        half = float(qhat) * float(rec.get("inflation", 1.0))
        center, lower, upper, clamp_notes = _clamp_interval(
            spec.variable, observed_num, observed_num - half, observed_num + half)
        limitations.append(
            "persistence center with split-conformal width; no seasonal "
            "normals were fit from this history")
        coverage_note = _evaluated_coverage_note(rec, horizon)
        if coverage_note and coverage_note not in limitations:
            limitations.append(coverage_note)
        limitations.extend(clamp_notes)
        return make_forecast_result(
            **self._base_kwargs(spec, site, horizon, limitations),
            model={"id": f"pern.{spec.variable}.persistence",
                   "version": self.build_ts, "kind": "baseline"},
            target_date=target_date,
            center=center,
            lower=lower,
            upper=upper,
            baseline={"name": "persistence", "value": observed_num},
            metrics={"mae": rec.get("mae"), "rmse": rec.get("rmse"),
                     "mase": rec.get("mase")},
            provenance={
                "artifact": self.artifact_path,
                "artifact_version": self.version,
                "build_ts": self.build_ts,
                "dataset": record.get("dataset"),
                "target_date": target_date,
                "method": "persistence",
                "center_mode": "persistence",
                "supported_horizons": list(self.supported_horizons(spec.variable)),
                "qhat": float(qhat),
                "inflation": float(rec.get("inflation", 1.0)),
                "nearest_site": nearest,
                "empirical_holdout_coverage": rec.get("holdout_coverage"),
                "evaluated_coverage": rec.get("coverage"),
                "source_class": "statistical-baseline",
                "bounds_clamped": bool(clamp_notes),
            },
        )
