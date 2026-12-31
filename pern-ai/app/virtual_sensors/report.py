"""Unified per-model experiment report builder (Phase 11 Stage 4 W8).

This is the single pure assembly point for the report schema documented in
``docs/phase11/stage4/experiments/EVALUATION_CONTRACT.md`` (schema version
``REPORT_SCHEMA_VERSION``).

Design contract
---------------
* **Pure data transformation.** No file/network/DB access and no clock. The
  caller supplies ``generated_at`` (and any artifact checksums); output is
  byte-deterministic for equal inputs, which keeps checked-in reports and
  tests stable.
* **Reuse, not duplication.** Point metrics, residual quantiles and
  per-group breakdowns come from :mod:`app.virtual_sensors.metrics`; leakage
  and uncertainty results are produced by their own modules and passed in.
* **Null, never fabricated.** Missing evidence (no leakage audit, no
  calibration, no predictions, no criteria) serialises as ``None`` /
  ``not_evaluated``. The helper never invents a threshold, a coverage number,
  a checksum or an approver.
* **Two input modes per compared method.** Each entry in ``baselines`` /
  ``candidates`` is either:
    - an array-like of predictions aligned with ``y_true`` (metrics, residual
      and breakdowns are computed), or
    - a mapping with a precomputed ``metrics`` block (the shape older studies
      such as ``pm25-cairo-temporal-bias-study/results.json`` persist), or
    - a metadata-only mapping (registered but not yet scored).
* **No universal acceptance thresholds.** Acceptance rules are supplied per
  experiment / per track and evaluated generically. With no criteria the
  decision is ``not_evaluated``; the helper never bakes in the PM2.5
  500-pair / 20-station gate or any percentage margin.

The module is intentionally not re-exported from ``virtual_sensors/__init__.py``
(like ``uncertainty`` and ``drift``); import it via the full path.
"""
from __future__ import annotations

import math
from datetime import datetime
from typing import Any, Optional, Sequence

import numpy as np

from .metrics import (
    bias as _bias,
    mae as _mae,
    per_group_metrics,
    r2 as _r2,
    residual_summary,
    rmse as _rmse,
)

REPORT_SCHEMA_VERSION = "1.0"
GENERATOR_NAME = "app.virtual_sensors.report.build_experiment_report"

_METRIC_KEYS = ("n", "mae", "rmse", "bias", "r2")
_ERROR_METRICS = ("mae", "rmse")
_OPS = {
    "<=": lambda a, b: a <= b,
    ">=": lambda a, b: a >= b,
    "<": lambda a, b: a < b,
    ">": lambda a, b: a > b,
    "==": lambda a, b: a == b,
}


# --------------------------------------------------------------------------- #
# JSON normalisation / small helpers
# --------------------------------------------------------------------------- #

def _jsonable(obj: Any) -> Any:
    """Recursively make a report JSON-serialisable and strict-JSON safe.

    NumPy scalars/arrays become Python values; non-finite floats become
    ``None`` (strict JSON has no NaN/Infinity). Datetimes become ISO strings.
    """
    if isinstance(obj, dict):
        return {str(k): _jsonable(v) for k, v in obj.items()}
    if isinstance(obj, (list, tuple)):
        return [_jsonable(v) for v in obj]
    if isinstance(obj, np.generic):
        return _jsonable(obj.item())
    if isinstance(obj, np.ndarray):
        return [_jsonable(v) for v in obj.tolist()]
    if isinstance(obj, bool):
        return bool(obj)
    if isinstance(obj, int):
        return int(obj)
    if isinstance(obj, float):
        return float(obj) if math.isfinite(obj) else None
    if isinstance(obj, datetime):
        return obj.isoformat()
    if obj is None or isinstance(obj, str):
        return obj
    return str(obj)


def _parse_dt(value: Any) -> Optional[datetime]:
    if isinstance(value, datetime):
        return value
    # pandas.Timestamp and friends expose to_pydatetime.
    to_py = getattr(value, "to_pydatetime", None)
    if callable(to_py):
        try:
            return to_py()
        except Exception:  # pragma: no cover - defensive
            return None
    if isinstance(value, str):
        try:
            return datetime.fromisoformat(value.replace("Z", "+00:00"))
        except ValueError:
            return None
    return None


def _hour_of(value: Any) -> Optional[int]:
    dt = _parse_dt(value)
    return None if dt is None else int(dt.hour)


def _period_from_times(times: Sequence[Any], field: str) -> Optional[dict]:
    parsed = [(v, _parse_dt(v)) for v in times]
    parsed = [(raw, dt) for raw, dt in parsed if dt is not None]
    if not parsed:
        return None
    lo_raw, lo_dt = min(parsed, key=lambda kv: kv[1])
    hi_raw, hi_dt = max(parsed, key=lambda kv: kv[1])
    return {
        "start": lo_raw if isinstance(lo_raw, str) else lo_dt.isoformat(),
        "end": hi_raw if isinstance(hi_raw, str) else hi_dt.isoformat(),
        "field": field,
    }


def _finite_count(y_true, y_pred) -> int:
    y = np.asarray(y_true, dtype=float).ravel()
    p = np.asarray(y_pred, dtype=float).ravel()
    if y.shape != p.shape:
        raise ValueError(f"y_true/y_pred length mismatch: {y.shape} vs {p.shape}")
    return int((np.isfinite(y) & np.isfinite(p)).sum())


def _metrics_from_predictions(y_true, y_pred) -> dict:
    n = _finite_count(y_true, y_pred)
    return {
        "n": n,
        "mae": _mae(y_true, y_pred),
        "rmse": _rmse(y_true, y_pred),
        "bias": _bias(y_true, y_pred),
        "r2": _r2(y_true, y_pred),
    }


def _normalise_metric_block(block: Any) -> dict:
    """Canonical five-key metric block from a precomputed mapping."""
    if not isinstance(block, dict):
        return {k: None for k in _METRIC_KEYS}
    out = {}
    for k in _METRIC_KEYS:
        v = block.get(k)
        if k == "n":
            out[k] = None if v is None else int(v)
        else:
            out[k] = None if v is None else float(v)
    return out


def _as_list(value: Any) -> Optional[list]:
    if value is None:
        return None
    if isinstance(value, np.ndarray):
        return value.tolist()
    if hasattr(value, "tolist"):
        try:
            return value.tolist()
        except Exception:  # pragma: no cover
            pass
    return list(value)


# --------------------------------------------------------------------------- #
# Section builders
# --------------------------------------------------------------------------- #

def _normalise_holdout(holdout: Any) -> Optional[dict]:
    if holdout is None:
        return None
    # splits.Split duck type: .train / .test / .meta
    if hasattr(holdout, "train") and hasattr(holdout, "test") and hasattr(holdout, "meta"):
        meta = dict(holdout.meta or {})
        return {
            "method": meta.get("mode"),
            "train_n": len(holdout.train),
            "test_n": len(holdout.test),
            "calibration_n": meta.get("calibration_n"),
            "isolation_gap_n": meta.get("isolation_gap_n"),
            "cutoff": meta.get("cutoff"),
            "test_stations": meta.get("test_stations"),
            "seed": meta.get("seed"),
            "time_field": meta.get("time_field"),
            "station_field": meta.get("station_field"),
            "invariants": meta.get("invariants"),
            "meta": meta,
        }
    if isinstance(holdout, dict):
        d = dict(holdout)
        train_idx = d.pop("train", None)
        test_idx = d.pop("test", None)
        if train_idx is not None and d.get("train_n") is None:
            d["train_n"] = len(train_idx)
        if test_idx is not None and d.get("test_n") is None:
            d["test_n"] = len(test_idx)
        d.setdefault("method", d.pop("mode", None))
        return d
    raise TypeError("holdout must be a splits.Split, a dict, or None")


def _normalise_uncertainty(u: Any, result_name: Optional[str]) -> Optional[dict]:
    if u is None:
        return None
    if not isinstance(u, dict):
        raise TypeError("uncertainty must be a dict (e.g. evaluate_coverage output)")
    return {
        "result": result_name,
        "method": u.get("method"),
        "status": u.get("status"),
        "coverage_target": u.get("coverage_target"),
        "empirical_coverage": u.get("empirical_coverage"),
        "calibration_n": u.get("calibration_n"),
        "n": u.get("n"),
        "mean_width": u.get("mean_width"),
        "note": u.get("note"),
    }


def _normalise_leakage(result: Any) -> Optional[dict]:
    if result is None:
        return None
    if not isinstance(result, dict):
        raise TypeError("leakage_result must be the dict from leakage.check_pair_dataset")
    out = dict(result)
    out["passed"] = bool(result.get("ok", False))
    return out


def _result_entry(name: str, spec: Any, role: str, y_true) -> dict:
    """Build one baseline/candidate result report entry."""
    if isinstance(spec, dict):
        preds = spec.get("predictions", spec.get("y_pred"))
        has_preds = preds is not None
        if has_preds:
            if y_true is None:
                raise ValueError(
                    f"result {name!r} supplies predictions but no y_true was given")
            metrics_block = _metrics_from_predictions(y_true, preds)
        elif spec.get("metrics") is not None:
            metrics_block = _normalise_metric_block(spec.get("metrics"))
        else:
            metrics_block = {k: None for k in _METRIC_KEYS}
        artifact = spec.get("artifact")
        uncertainty = _normalise_uncertainty(spec.get("uncertainty"), name)
        return {
            "name": str(name),
            "role": role,
            "kind": spec.get("kind"),
            "model_id": spec.get("model_id"),
            "model_version": spec.get("model_version"),
            "deployment_status": spec.get("deployment_status"),
            "fit_scope": spec.get("fit_scope"),
            "parameters": spec.get("parameters") if isinstance(
                spec.get("parameters"), dict) else None,
            "metrics": metrics_block,
            "artifact": artifact,
            "uncertainty": uncertainty,
            "notes": list(spec["notes"]) if isinstance(spec.get("notes"), (list, tuple))
            else ([spec["notes"]] if spec.get("notes") else []),
        }
    # Bare array-like of predictions.
    if y_true is None:
        raise ValueError(f"result {name!r} is an array but no y_true was given")
    return {
        "name": str(name),
        "role": role,
        "kind": None,
        "model_id": None,
        "model_version": None,
        "deployment_status": None,
        "fit_scope": None,
        "parameters": None,
        "metrics": _metrics_from_predictions(y_true, spec),
        "artifact": None,
        "uncertainty": None,
        "notes": [],
    }


def _find_result(report: dict, name: Optional[str]) -> Optional[dict]:
    if name is None:
        return None
    for key in ("candidates", "baselines"):
        for r in report.get(key, []):
            if r.get("name") == name:
                return r
    return None


def _comparison(report: dict, primary_candidate: Optional[str],
                primary_baseline: Optional[str]) -> dict:
    candidates = report.get("candidates", [])
    baselines = report.get("baselines", [])
    if primary_baseline is None and baselines:
        primary_baseline = baselines[0]["name"]
    base = _find_result(report, primary_baseline) if primary_baseline else None
    base_m = (base or {}).get("metrics") or {}
    deltas = []
    for cand in candidates:
        cm = cand.get("metrics") or {}
        entry = {
            "candidate": cand["name"],
            "baseline": primary_baseline,
            "mae": _delta_block(cm.get("mae"), base_m.get("mae"), lower_better=True),
            "rmse": _delta_block(cm.get("rmse"), base_m.get("rmse"), lower_better=True),
            "bias": {
                "candidate": cm.get("bias"),
                "baseline": base_m.get("bias"),
                "absolute": _safe_sub(cm.get("bias"), base_m.get("bias")),
            },
            "r2": _delta_block(cm.get("r2"), base_m.get("r2"), lower_better=False),
        }
        deltas.append(entry)
    return {
        "primary_candidate": primary_candidate,
        "primary_baseline": primary_baseline,
        "deltas": deltas,
    }


def _safe_sub(a, b):
    if a is None or b is None:
        return None
    return float(a) - float(b)


def _delta_block(cand, base, *, lower_better: bool) -> dict:
    if cand is None or base is None:
        return {"candidate": cand, "baseline": base, "absolute": None,
                "relative": None, "improves": None}
    cand, base = float(cand), float(base)
    absolute = cand - base
    if lower_better:
        improves = cand < base
        if base > 0:
            relative = (base - cand) / base
        elif cand == base == 0:
            relative = 0.0
        else:
            relative = None
    else:
        improves = cand > base
        denom = abs(base)
        relative = (cand - base) / denom if denom > 0 else (0.0 if cand == base else None)
    return {"candidate": cand, "baseline": base, "absolute": absolute,
            "relative": relative, "improves": improves}


def _compute_diurnal(y_true, predictions, hours) -> Optional[list]:
    if hours is None:
        return None
    y = np.asarray(y_true, dtype=float).ravel()
    p = np.asarray(predictions, dtype=float).ravel()
    h = np.asarray(hours).ravel()
    if not (len(y) == len(p) == len(h)):
        raise ValueError("diurnal: y/predictions/hours length mismatch")
    buckets: dict[int, list[int]] = {}
    for i, hv in enumerate(h):
        hi = _hour_of(hv) if not isinstance(hv, (int, np.integer)) else int(hv)
        if hi is None or not (0 <= hi <= 23):
            continue
        buckets.setdefault(hi, []).append(i)
    if not buckets:
        return None
    out = []
    for hour in sorted(buckets):
        idx = buckets[hour]
        block = _metrics_from_predictions(y[idx], p[idx])
        out.append({"hour": hour, **block})
    return out


def _compute_subgroups(y_true, predictions, dimensions: dict) -> dict:
    out = {}
    for dim, labels in (dimensions or {}).items():
        labels = _as_list(labels)
        if labels is None:
            continue
        out[str(dim)] = per_group_metrics(list(y_true), list(predictions), list(labels))
    return out


# --------------------------------------------------------------------------- #
# Acceptance engine (generic; NO built-in thresholds)
# --------------------------------------------------------------------------- #

def _check(rule_id, rule_type, required, passed, actual, expected, detail=None):
    return {
        "id": rule_id,
        "type": rule_type,
        "required": bool(required),
        "passed": passed,  # True / False / None (not evaluable from evidence)
        "actual": actual,
        "expected": expected,
        "detail": detail,
    }


def _eval_rule(rule: dict, report: dict, facts: dict) -> dict:
    rid = rule.get("id") or rule.get("type")
    rtype = rule.get("type")
    required = rule.get("required", True)

    if rtype == "custom":
        return _check(rid, rtype, required, rule.get("passed"),
                      rule.get("actual"), rule.get("expected"), rule.get("detail"))

    if rtype == "leakage_clean":
        leak = report.get("leakage")
        if leak is None:
            return _check(rid, rtype, required, None, None, "leakage audit present and ok",
                          "no leakage_result supplied")
        return _check(rid, rtype, required, bool(leak.get("passed")),
                      {"ok": leak.get("ok"), "flags": leak.get("flags")},
                      {"ok": True})

    if rtype == "min_counts":
        ds = report.get("dataset") or {}
        n = ds.get(rule.get("n_field", "n"))
        n_st = ds.get("n_stations")
        min_n = rule.get("min_n")
        min_st = rule.get("min_stations")
        actual = {"n": n, "n_stations": n_st}
        if n is None and n_st is None:
            return _check(rid, rtype, required, None, actual,
                          {"min_n": min_n, "min_stations": min_st}, "counts unavailable")
        ok = True
        if min_n is not None:
            if n is None:
                ok = None
            else:
                ok = ok and n >= min_n
        if min_st is not None:
            if n_st is None:
                ok = None if ok is not False else False
            else:
                ok = ok and n_st >= min_st
        return _check(rid, rtype, required, ok, actual,
                      {"min_n": min_n, "min_stations": min_st})

    if rtype in ("metric_compare", "relative_improvement", "coverage_range",
                 "fact_threshold"):
        if rtype == "metric_compare":
            res = _find_result(report, rule.get("result")) or _primary_result(report)
            metric = rule.get("metric", "mae")
            val = ((res or {}).get("metrics") or {}).get(metric)
            if rule.get("absolute") and val is not None:
                val = abs(val)
            return _compare_value(rid, rtype, required, val, rule)

        if rtype == "relative_improvement":
            cand = _find_result(report, rule.get("candidate"))
            base = _find_result(report, rule.get("baseline"))
            metric = rule.get("metric", "mae")
            cv = ((cand or {}).get("metrics") or {}).get(metric)
            bv = ((base or {}).get("metrics") or {}).get(metric)
            direction = rule.get("direction")
            lower_better = (direction == "lower_better") if direction else (metric != "r2")
            block = _delta_block(cv, bv, lower_better=lower_better)
            rel = block.get("relative")
            min_rel = rule.get("min_relative")
            ci_hi = rule.get("delta_ci95_high")
            passed = None
            detail = None
            if rel is not None and min_rel is not None:
                passed = rel >= min_rel
            if ci_hi is not None:
                ci_ok = ci_hi < 0
                passed = ci_ok if passed is None else (passed and ci_ok)
                detail = "paired-bootstrap delta CI supplied by caller"
            if rel is None and ci_hi is None:
                passed = None
            return _check(rid, rtype, required, passed,
                          {"relative": rel, "delta_ci95_high": ci_hi,
                           "candidate": cv, "baseline": bv},
                          {"min_relative": min_rel, "delta_ci95_high_below": 0}, detail)

        if rtype == "coverage_range":
            u = report.get("uncertainty")
            cov = (u or {}).get("empirical_coverage") if u else None
            target = rule.get("target")
            tol = rule.get("tolerance")
            lo = rule.get("min_coverage")
            hi = rule.get("max_coverage")
            if lo is None and target is not None and tol is not None:
                lo, hi = target - tol, target + tol
            if cov is None:
                return _check(rid, rtype, required, None, None,
                              {"min": lo, "max": hi}, "no evaluated coverage")
            passed = True
            if lo is not None:
                passed = passed and cov >= lo
            if hi is not None:
                passed = passed and cov <= hi
            return _check(rid, rtype, required, passed,
                          {"empirical_coverage": cov}, {"min": lo, "max": hi})

        if rtype == "fact_threshold":
            fact = rule.get("fact")
            val = (facts or {}).get(fact)
            return _compare_value(rid, rtype, required, val, rule,
                                  expected={"fact": fact, "op": rule.get("op"),
                                            "value": rule.get("value")})

    return _check(rid, rtype, required, None, None, None,
                  f"unsupported rule type {rtype!r}; supply a custom rule result")


def _primary_result(report: dict) -> Optional[dict]:
    cands = report.get("candidates") or []
    if cands:
        return cands[0]
    bases = report.get("baselines") or []
    return bases[0] if bases else None


def _compare_value(rid, rtype, required, val, rule, expected=None):
    op = rule.get("op", "<=")
    target = rule.get("value")
    if expected is None:
        expected = {"op": op, "value": target}
    if val is None:
        return _check(rid, rtype, required, None, None, expected,
                      "metric/fact unavailable")
    fn = _OPS.get(op)
    if fn is None:
        return _check(rid, rtype, required, None, val, expected, f"unknown op {op!r}")
    return _check(rid, rtype, required, bool(fn(val, target)), val, expected)


def _evaluate_acceptance(criteria: Optional[dict], report: dict,
                         facts: Optional[dict]) -> dict:
    if not criteria:
        return {
            "decision": "not_evaluated",
            "decision_source": "none",
            "criteria": None,
            "checks": [],
            "blocking_failures": [],
            "human_approval": None,
            "notes": ["No pre-registered acceptance_criteria supplied; this report "
                      "is descriptive evidence only. No threshold is implied."],
        }
    if isinstance(criteria, list):
        rules = criteria
        criteria_ref = {"criteria_id": None, "version": None, "source": None,
                        "pre_registered": None}
    else:
        rules = criteria.get("rules", []) if isinstance(criteria, dict) else []
        criteria_ref = {
            "criteria_id": criteria.get("criteria_id") if isinstance(criteria, dict) else None,
            "version": criteria.get("version") if isinstance(criteria, dict) else None,
            "source": criteria.get("source") if isinstance(criteria, dict) else None,
            "pre_registered": criteria.get("pre_registered") if isinstance(criteria, dict) else None,
        }
    checks = [_eval_rule(r, report, facts or {}) for r in rules]
    failures = [c["id"] for c in checks if c["required"] and c["passed"] is False]
    unknown = [c["id"] for c in checks if c["required"] and c["passed"] is None]
    if failures:
        precheck = "rejected"
    elif unknown:
        precheck = "inconclusive"
    else:
        precheck = "accepted"
    return {
        "decision": precheck,
        "decision_source": "automated_precheck",
        "criteria": criteria_ref,
        "checks": checks,
        "blocking_failures": failures,
        "inconclusive_checks": unknown,
        "human_approval": None,
        "notes": [],
    }


# --------------------------------------------------------------------------- #
# Main entry point
# --------------------------------------------------------------------------- #

def build_experiment_report(
    *,
    experiment_id: str,
    dataset_id: str,
    baselines: Optional[dict] = None,
    candidates: Optional[dict] = None,
    y_true: Optional[Sequence] = None,
    rows: Optional[Sequence[dict]] = None,
    target_field: str = "target",
    station_field: str = "station_id",
    time_field: str = "ts",
    model_key: Optional[str] = None,
    experiment_kind: str = "holdout_comparison",
    report_id: Optional[str] = None,
    generated_at: Optional[str] = None,
    dataset: Optional[dict] = None,
    stations: Optional[Sequence] = None,
    period: Optional[dict] = None,
    holdout: Any = None,
    groups: Optional[Sequence] = None,
    timestamps: Optional[Sequence] = None,
    hours: Optional[Sequence] = None,
    subgroup_dimensions: Optional[dict] = None,
    primary_result: Optional[str] = None,
    primary_baseline: Optional[str] = None,
    leakage_result: Optional[dict] = None,
    uncertainty: Optional[dict] = None,
    artifacts: Optional[Sequence[dict]] = None,
    diagnostics: Optional[dict] = None,
    acceptance_criteria: Optional[dict] = None,
    acceptance_decision: Optional[dict] = None,
    human_approval: Optional[dict] = None,
    facts: Optional[dict] = None,
    code_version: Optional[dict] = None,
    notes: Optional[Sequence[str]] = None,
) -> dict:
    """Build the unified experiment report dict (see module docstring).

    The returned dict is JSON-serialisable; run it through :func:`json.dumps`
    directly. Nothing is written to disk and no clock is read.
    """
    if not experiment_id or not isinstance(experiment_id, str):
        raise ValueError("experiment_id is required (non-empty str)")
    if not dataset_id or not isinstance(dataset_id, str):
        raise ValueError("dataset_id is required (non-empty str)")

    # -- derive aligned columns from rows when not supplied -----------------
    if y_true is None and rows is not None:
        y_true = [r.get(target_field) for r in rows]
    if timestamps is None and rows is not None and rows and time_field in rows[0]:
        timestamps = [r.get(time_field) for r in rows]
    if groups is None and rows is not None and rows and station_field in rows[0]:
        groups = [r.get(station_field) for r in rows]

    y_list = _as_list(y_true) if y_true is not None else None

    # -- dataset section -----------------------------------------------------
    ds = dict(dataset or {})
    ds.setdefault("dataset_id", dataset_id)
    if y_list is not None:
        ds.setdefault("n", len(y_list))
    elif "n" not in ds:
        ds["n"] = None
    station_list = list(stations) if stations is not None else ds.get("stations")
    if station_list is None and groups is not None:
        station_list = sorted({str(g) for g in groups if g is not None})
    if station_list is not None:
        ds["stations"] = list(station_list)
        ds.setdefault("n_stations", len(station_list))
    else:
        ds.setdefault("stations", [])
        ds.setdefault("n_stations", ds.get("n_stations"))
    if period is not None:
        ds["period"] = dict(period)
    elif ds.get("period") is None and timestamps is not None:
        inferred = _period_from_times(timestamps, time_field)
        if inferred is not None:
            ds["period"] = inferred
    ds.setdefault("target", {"name": target_field, "unit": None})

    # -- results -------------------------------------------------------------
    baseline_entries = [
        _result_entry(name, spec, "baseline", y_list)
        for name, spec in (baselines or {}).items()
    ]
    candidate_entries = [
        _result_entry(name, spec, "candidate", y_list)
        for name, spec in (candidates or {}).items()
    ]

    if primary_result is None and candidate_entries:
        primary_result = candidate_entries[0]["name"]
    if primary_result is None and baseline_entries:
        primary_result = baseline_entries[0]["name"]

    # -- report-level residual/diurnal/subgroups for the primary result -----
    residual_block = None
    diurnal_block = None
    subgroup_block: dict = {}
    candidate_names = {c["name"] for c in candidate_entries}
    comparison_primary_candidate = (
        primary_result if primary_result in candidate_names
        else (candidate_entries[0]["name"] if candidate_entries else None))
    primary_preds = None
    if primary_result is not None:
        for coll in (candidates or {}, baselines or {}):
            spec = coll.get(primary_result)
            if isinstance(spec, dict):
                primary_preds = spec.get("predictions", spec.get("y_pred"))
            elif spec is not None:
                primary_preds = spec
            if primary_preds is not None:
                break
    if primary_preds is not None and y_list is not None:
        residual_block = residual_summary(y_list, primary_preds)
        if hours is not None or timestamps is not None:
            hour_labels = hours if hours is not None else timestamps
            diurnal_block = _compute_diurnal(y_list, primary_preds, hour_labels)
        dims = dict(subgroup_dimensions or {})
        if groups is not None and "station" not in dims:
            dims["station"] = groups
        subgroup_block = _compute_subgroups(y_list, primary_preds, dims)

    # -- uncertainty / leakage / artifacts ----------------------------------
    uncertainty_block = _normalise_uncertainty(uncertainty, primary_result)
    leakage_block = _normalise_leakage(leakage_result)

    artifact_list: list = []
    for a in artifacts or []:
        if isinstance(a, dict):
            artifact_list.append(dict(a))
    for entry in baseline_entries + candidate_entries:
        a = entry.get("artifact")
        if isinstance(a, dict):
            rec = dict(a)
            rec.setdefault("result", entry["name"])
            artifact_list.append(rec)

    report = {
        "schema_version": REPORT_SCHEMA_VERSION,
        "report_id": report_id or experiment_id,
        "experiment_id": experiment_id,
        "model_key": model_key,
        "experiment_kind": experiment_kind,
        "generated_at": generated_at,
        "dataset": ds,
        "holdout": _normalise_holdout(holdout),
        "baselines": baseline_entries,
        "candidates": candidate_entries,
        "primary_result": primary_result,
        "comparison": _comparison(
            {"candidates": candidate_entries, "baselines": baseline_entries},
            comparison_primary_candidate, primary_baseline),
        "residual": residual_block,
        "diurnal": diurnal_block,
        "subgroups": subgroup_block,
        "uncertainty": uncertainty_block,
        "leakage": leakage_block,
        "artifacts": artifact_list,
        "diagnostics": diagnostics if isinstance(diagnostics, dict) else None,
        "acceptance": None,  # filled below
        "provenance": {
            "generator": GENERATOR_NAME,
            "schema_version": REPORT_SCHEMA_VERSION,
            "code_version": code_version,
        },
        "notes": list(notes or []),
    }

    # -- acceptance ----------------------------------------------------------
    if acceptance_decision is not None:
        if not isinstance(acceptance_decision, dict) or not acceptance_decision.get("decision"):
            raise ValueError("acceptance_decision must be a dict with a 'decision'")
        acceptance = dict(acceptance_decision)
        acceptance.setdefault("decision_source", "caller_supplied")
        acceptance.setdefault("checks", [])
        acceptance.setdefault("blocking_failures", [])
        acceptance.setdefault("human_approval", human_approval)
    else:
        acceptance = _evaluate_acceptance(acceptance_criteria, report, facts)
        if human_approval is not None:
            acceptance["human_approval"] = human_approval
            hd = human_approval.get("decision")
            if hd in ("accepted", "rejected"):
                acceptance["decision"] = hd
                acceptance["decision_source"] = "human"
    report["acceptance"] = acceptance

    return _jsonable(report)
