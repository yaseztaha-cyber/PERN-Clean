"""FastAPI surface for the analytics core (compute-only).

Every endpoint accepts supplied observation series and returns
AnalyticsResult-shaped payloads. No database access: evidence retrieval and
reference attachment belong to the backend, which owns the records.

Mount in ``app/main.py``::

    from app.analytics.api import router as analytics_router
    app.include_router(analytics_router)
"""
from __future__ import annotations

from typing import Optional, Union

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from . import core

router = APIRouter(prefix="/v1/analytics", tags=["analytics"])


class Point(BaseModel):
    t: str
    value: float
    unit: Optional[str] = None
    id: Optional[Union[str, int]] = None
    source_type: Optional[str] = None


class SeriesRequest(BaseModel):
    points: list[Point]
    resolution: Optional[str] = None


class AggregateRequest(SeriesRequest):
    statistic: str = "mean"


class AnomalyRequest(SeriesRequest):
    threshold: float = Field(default=core.ANOMALY_Z_THRESHOLD, gt=0, le=10)
    use_seasonal: Union[bool, str] = "auto"


class CorrelateSide(BaseModel):
    variable: str
    points: list[Point]
    source: Optional[str] = None


class CorrelateRequest(BaseModel):
    x: CorrelateSide
    y: CorrelateSide
    resolution: str = "day"


def _points(items: list[Point]) -> list[dict]:
    out = []
    for p in items:
        t = core.parse_ts(p.t)
        if t is None:
            raise HTTPException(status_code=422, detail=f"invalid timestamp: {p.t}")
        out.append({"t": t, "value": p.value, "unit": p.unit or "", "id": p.id, "source_type": p.source_type})
    return out


def _resolution(requested: Optional[str], points: list[dict]) -> str:
    r = requested or core.infer_resolution(points)
    if r not in core.RESOLUTIONS:
        raise HTTPException(status_code=422, detail=f"resolution must be one of {', '.join(core.RESOLUTIONS)}")
    return r


def _inputs(points: list[dict], variable: str) -> list[dict]:
    if not points:
        return [{"source_type": "unknown", "variable": variable, "n": 0}]
    ids = [p.get("id") for p in points if p.get("id") is not None]
    sources = sorted({p.get("source_type") or "unknown" for p in points})
    return [{
        "source_type": "+".join(sources),
        "variable": variable,
        "n": len(points),
        "first_at": core.to_iso(points[0]["t"]),
        "last_at": core.to_iso(points[-1]["t"]),
        "id_range": [min(ids), max(ids)] if ids and all(isinstance(i, int) for i in ids) else None,
    }]


def _evidence(points: list[dict], variable: str, cap: int = 5) -> Optional[dict]:
    with_ids = [p for p in points if p.get("id") is not None]
    if not with_ids:
        return None
    ids = [p["id"] for p in with_ids]
    numeric = [i for i in ids if isinstance(i, int)]
    return {
        "table": "caller_supplied",
        "count": len(with_ids),
        "id_min": min(numeric) if numeric and len(numeric) == len(ids) else None,
        "id_max": max(numeric) if numeric and len(numeric) == len(ids) else None,
        "sample": [{"id": p["id"], "timestamp": core.to_iso(p["t"]), "source_type": p.get("source_type"), "variable": variable}
                   for p in with_ids[:cap]],
        "sample_note": f"sample capped at {cap}; references belong to the caller's records",
    }


def _scope(points: list[dict]) -> dict:
    return {"field_id": None, "bbox": None, "lat": None, "lon": None}


def _period(points: list[dict]) -> dict:
    if not points:
        return {"start": None, "end": None}
    return {"start": core.to_iso(points[0]["t"]), "end": core.to_iso(points[-1]["t"])}


@router.get("/contract")
def contract() -> dict:
    return core.CONTRACT


@router.get("/indicators")
def indicators() -> dict:
    return {
        "version": core.ANALYTICS_VERSION,
        "indicators": core.INDICATORS,
        "method_notes": core.METHOD_NOTES,
        "constants": {
            "min_distribution_n": core.MIN_DISTRIBUTION_N,
            "min_trend_n": core.MIN_TREND_N,
            "min_corr_pairs": core.MIN_CORR_PAIRS,
            "min_seasonal_span_months": core.MIN_SEASONAL_SPAN_MONTHS,
            "anomaly_z_threshold": core.ANOMALY_Z_THRESHOLD,
        },
    }


@router.post("/aggregate")
def aggregate(req: AggregateRequest) -> dict:
    points = _points(req.points)
    gate = core.gate_units(points, variable="")
    if not gate["ok"]:
        return core.analytics_result(
            "timeseries_aggregate", "cross", scope=_scope(points), period=_period(points),
            value=None, unit="", method="bucket_aggregate",
            inputs=_inputs(points, "value"),
            quality={"n": len(points), "completeness": 0, "missing_frac": 1},
            limitations=[f"Inputs incompatible: {gate['reason']} ({gate['detail']})"],
            status="incompatible", reason=f"{gate['reason']}: {gate['detail']}",
            evidence=_evidence(points, "value"),
        )
    res = _resolution(req.resolution, gate["values"])
    buckets = core.aggregate_buckets(gate["values"], res)
    cov = core.coverage_stats(gate["values"], res)
    return {
        **core.analytics_result(
            "timeseries_aggregate", "cross", scope=_scope(gate["values"]), period=_period(gate["values"]),
            value=core.round6(core.mean([b["mean"] for b in buckets])),
            unit=gate["unit"], method=f"bucket_{req.statistic}_{res}",
            inputs=_inputs(gate["values"], "value"),
            quality={"n": len(gate["values"]), "completeness": cov["completeness"], "missing_frac": cov["missing_frac"]},
            limitations=[core.METHOD_NOTES["aggregation"], core.METHOD_NOTES["timestamps"]],
            provenance="external_observation", evidence=_evidence(gate["values"], "value"),
        ),
        "buckets": buckets,
        "coverage": cov,
        "resolution": res,
    }


@router.post("/trend")
def trend(req: SeriesRequest) -> dict:
    points = _points(req.points)
    gate = core.gate_units(points, variable="")
    if not gate["ok"]:
        return core.analytics_result(
            "trend", "cross", scope=_scope(points), period=_period(points), value=None, unit="",
            method="ols_and_theil_sen", inputs=_inputs(points, "value"),
            limitations=[core.METHOD_NOTES["trend"], f"Inputs incompatible: {gate['reason']}"],
            status="incompatible", reason=f"{gate['reason']}: {gate['detail']}", evidence=_evidence(points, "value"),
        )
    res = _resolution(req.resolution, gate["values"])
    buckets = [{"t": core.bucket_start(b["bucket"], res), "value": b["mean"]}
               for b in core.aggregate_buckets(gate["values"], res) if b["mean"] is not None]
    n = len(buckets)
    span = (buckets[-1]["t"] - buckets[0]["t"]).total_seconds() / 86400 if n > 1 else 0
    cov = core.coverage_stats(gate["values"], res)
    if n < core.MIN_TREND_N or span < core.MIN_TREND_SPAN_DAYS:
        return core.analytics_result(
            "trend", "cross", scope=_scope(gate["values"]), period=_period(gate["values"]), value=None,
            unit=gate["unit"], method="ols_and_theil_sen", inputs=_inputs(gate["values"], "value"),
            quality={"n": n, "completeness": cov["completeness"], "missing_frac": cov["missing_frac"]},
            limitations=[core.METHOD_NOTES["trend"]], status="insufficient_data",
            reason=f"trend needs >={core.MIN_TREND_N} {res} buckets spanning >={core.MIN_TREND_SPAN_DAYS} days; have {n} buckets over {core.round6(span)} days",
            evidence=_evidence(gate["values"], "value"),
        )
    ols = core.linear_trend(buckets)
    ts = core.theil_sen(buckets)
    return {
        **core.analytics_result(
            "trend", "cross", scope=_scope(gate["values"]), period=_period(gate["values"]),
            value=ols["slope"], unit=f"{gate['unit']}/day", method=f"ols_slope_per_day_{res}_buckets",
            inputs=_inputs(gate["values"], "value"),
            quality={"n": n, "completeness": cov["completeness"], "missing_frac": cov["missing_frac"]},
            limitations=[core.METHOD_NOTES["trend"]], evidence=_evidence(gate["values"], "value"),
        ),
        "ols": ols,
        "theil_sen": ts,
        "resolution": res,
    }


@router.post("/distribution")
def distribution(req: SeriesRequest) -> dict:
    points = _points(req.points)
    gate = core.gate_units(points, variable="")
    if not gate["ok"]:
        return core.analytics_result(
            "distribution", "cross", scope=_scope(points), period=_period(points), value=None, unit="",
            method="robust_summary", inputs=_inputs(points, "value"),
            limitations=[f"Inputs incompatible: {gate['reason']}"],
            status="incompatible", reason=f"{gate['reason']}: {gate['detail']}", evidence=_evidence(points, "value"),
        )
    stats = core.distribution_stats(gate["values"])
    cov = core.coverage_stats(gate["values"], core.infer_resolution(gate["values"]))
    base = dict(
        scope=_scope(gate["values"]), period=_period(gate["values"]), unit=gate["unit"],
        method="mean_sd_quantiles_type7", inputs=_inputs(gate["values"], "value"),
        quality={"n": len(gate["values"]), "completeness": cov["completeness"], "missing_frac": cov["missing_frac"]},
        limitations=[core.METHOD_NOTES["aggregation"], core.METHOD_NOTES["timestamps"]],
        evidence=_evidence(gate["values"], "value"),
    )
    if stats["status"] != "ok":
        return core.analytics_result(
            "distribution", "cross", value=None, **base, status="insufficient_data",
            reason=f"n={stats['n']} below minimum {stats['required_n']} for spread/quantiles",
        )
    return {**core.analytics_result("distribution", "cross", value=stats["mean"], **base), "distribution": stats}


@router.post("/coverage")
def coverage(req: SeriesRequest) -> dict:
    points = _points(req.points)
    gate = core.gate_units(points, variable="")
    if not gate["ok"]:
        return core.analytics_result(
            "coverage", "cross", scope=_scope(points), period=_period(points), value=None, unit="fraction",
            method="bucket_coverage", inputs=_inputs(points, "value"),
            limitations=[f"Inputs incompatible: {gate['reason']}"],
            status="incompatible", reason=f"{gate['reason']}: {gate['detail']}", evidence=_evidence(points, "value"),
        )
    res = _resolution(req.resolution, gate["values"])
    cov = core.coverage_stats(gate["values"], res)
    return {
        **core.analytics_result(
            "coverage", "cross", scope=_scope(gate["values"]), period=_period(gate["values"]),
            value=cov["completeness"], unit="fraction", method=f"bucket_coverage_{res}",
            inputs=_inputs(gate["values"], "value"),
            quality={"n": len(gate["values"]), "completeness": cov["completeness"], "missing_frac": cov["missing_frac"]},
            limitations=[
                "Completeness is the fraction of calendar buckets with at least one valid record between the first and last record; it says nothing about within-bucket sampling.",
                "Expected cadence depends on the chosen resolution.",
                core.METHOD_NOTES["timestamps"],
            ],
            evidence=_evidence(gate["values"], "value"),
        ),
        "coverage": cov,
        "resolution": res,
    }


@router.post("/seasonal")
def seasonal(req: SeriesRequest) -> dict:
    points = _points(req.points)
    gate = core.gate_units(points, variable="")
    if not gate["ok"]:
        return core.analytics_result(
            "seasonal_profile", "cross", scope=_scope(points), period=_period(points), value=None, unit="",
            method="monthly_median_climatology", inputs=_inputs(points, "value"),
            limitations=[core.METHOD_NOTES["seasonality"], f"Inputs incompatible: {gate['reason']}"],
            status="incompatible", reason=f"{gate['reason']}: {gate['detail']}", evidence=_evidence(points, "value"),
        )
    profile = core.seasonal_profile(gate["values"])
    cov = core.coverage_stats(gate["values"], "month")
    base = dict(
        scope=_scope(gate["values"]), period=_period(gate["values"]), unit=gate["unit"],
        method="monthly_median_climatology", inputs=_inputs(gate["values"], "value"),
        quality={"n": len(gate["values"]), "completeness": cov["completeness"], "missing_frac": cov["missing_frac"]},
        limitations=[core.METHOD_NOTES["seasonality"], core.METHOD_NOTES["timestamps"]],
        evidence=_evidence(gate["values"], "value"),
    )
    if profile["status"] != "ok":
        return core.analytics_result(
            "seasonal_profile", "cross", value=None, **base, status="insufficient_data",
            reason=profile.get("detail") or profile.get("reason"),
        )
    return {
        **core.analytics_result("seasonal_profile", "cross", value=profile["amplitude"], **base),
        "seasonal": {
            "amplitude": profile["amplitude"], "phase": profile["phase"],
            "seasonal_strength": profile["seasonal_strength"], "monthly": profile["monthly"],
        },
    }


@router.post("/anomalies")
def anomalies(req: AnomalyRequest) -> dict:
    points = _points(req.points)
    gate = core.gate_units(points, variable="")
    if not gate["ok"]:
        return core.analytics_result(
            "anomaly_detection", "cross", scope=_scope(points), period=_period(points), value=None, unit="count",
            method="modified_zscore_median_mad", inputs=_inputs(points, "value"),
            limitations=[f"Inputs incompatible: {gate['reason']}"],
            status="incompatible", reason=f"{gate['reason']}: {gate['detail']}", evidence=_evidence(points, "value"),
        )
    det = core.detect_anomalies(gate["values"], threshold=req.threshold, use_seasonal=req.use_seasonal)
    cov = core.coverage_stats(gate["values"], core.infer_resolution(gate["values"]))
    return {
        **core.analytics_result(
            "anomaly_detection", "cross", scope=_scope(gate["values"]), period=_period(gate["values"]),
            value=det["anomaly_count"], unit="count", method=det.get("method", "modified_zscore_median_mad"),
            inputs=_inputs(gate["values"], "value"),
            quality={"n": det.get("n", len(gate["values"])), "completeness": cov["completeness"], "missing_frac": cov["missing_frac"]},
            limitations=det.get("limitations", []),
            status="ok" if det["status"] == "ok" else det["status"],
            reason=None if det["status"] == "ok" else det.get("reason"),
            evidence=_evidence(gate["values"], "value"),
        ),
        "detection": det,
    }


@router.post("/correlate")
def correlate(req: CorrelateRequest) -> dict:
    if req.resolution not in core.RESOLUTIONS:
        raise HTTPException(status_code=422, detail=f"resolution must be one of {', '.join(core.RESOLUTIONS)}")
    x_points = _points(req.x.points)
    y_points = _points(req.y.points)
    comparison = core.correlate_series(
        {"variable": req.x.variable, "source": req.x.source, "points": x_points},
        {"variable": req.y.variable, "source": req.y.source, "points": y_points},
        resolution=req.resolution,
    )
    all_points = x_points + y_points
    limitations = list(comparison.get("limitations", []))
    if comparison["status"] != "ok":
        return core.analytics_result(
            "cross_domain.correlation", "cross", scope=_scope(all_points), period=_period(all_points),
            value=None, unit="Pearson r (dimensionless)", method=f"unit_and_time_gated_correlation_{req.resolution}",
            inputs=_inputs(x_points, req.x.variable) + _inputs(y_points, req.y.variable),
            quality={"n": comparison.get("n_pairs", 0),
                     "completeness": (comparison.get("alignment") or {}).get("completeness", 0),
                     "missing_frac": round(1 - (comparison.get("alignment") or {}).get("completeness", 0), 6)},
            limitations=limitations, status=comparison["status"], reason=comparison.get("reason"),
            evidence=_evidence(all_points, f"{req.x.variable}~{req.y.variable}"),
        )
    return {
        **core.analytics_result(
            "cross_domain.correlation", "cross", scope=_scope(all_points), period=_period(all_points),
            value=comparison["r"], unit="Pearson r (dimensionless)",
            method=f"unit_and_time_gated_correlation_{req.resolution}",
            inputs=_inputs(x_points, req.x.variable) + _inputs(y_points, req.y.variable),
            quality={"n": comparison["n_pairs"], "completeness": comparison["alignment"]["completeness"],
                     "missing_frac": round(1 - comparison["alignment"]["completeness"], 6)},
            limitations=limitations, evidence=_evidence(all_points, f"{req.x.variable}~{req.y.variable}"),
        ),
        "comparison": comparison,
        "interpretation": "Statistical association only. Not evidence that one variable causes the other; see limitations.",
    }


class MannWhitneyRequest(BaseModel):
    a_values: list[float]
    b_values: list[float]


def _bucket_points(points: list[dict], resolution: str) -> list[dict]:
    return [{"t": core.bucket_start(b["bucket"], resolution), "value": b["mean"], "bucket": b["bucket"]}
            for b in core.aggregate_buckets(points, resolution) if b["mean"] is not None]


def _change_finding(pettitt: dict, unit: str, resolution: str) -> dict:
    if pettitt.get("status") == "ok":
        statement = (
            f"Best split at {pettitt.get('split_at')} ({pettitt.get('n_before')} buckets before, "
            f"{pettitt.get('n_after')} after): median {pettitt.get('median_before')} -> "
            f"{pettitt.get('median_after')} {unit} (difference {pettitt.get('median_difference')}); "
            f"Pettitt p={pettitt.get('p')}, so a distributional shift at this split is statistically "
            "detectable in this series." if pettitt.get("detected") else
            f"Best split at {pettitt.get('split_at')} ({pettitt.get('n_before')} buckets before, "
            f"{pettitt.get('n_after')} after): median {pettitt.get('median_before')} -> "
            f"{pettitt.get('median_after')} {unit} (difference {pettitt.get('median_difference')}); "
            f"Pettitt p={pettitt.get('p')}, so no shift is statistically detected (the best split is descriptive only)."
        )
        return {"type": "change_point", "title": "Shift test", "statement": statement,
                "method": pettitt.get("method"), "n": pettitt.get("n"), "unit": unit,
                "status": "ok", "detected": bool(pettitt.get("detected")),
                "limitations": [core.METHOD_NOTES["change_detection"]]}
    return {"type": "change_point", "title": "Shift test",
            "statement": f"No change point computed: {pettitt.get('reason')} (n={pettitt.get('n')} buckets).",
            "method": "pettitt_nonparametric_change_point", "n": pettitt.get("n"), "unit": unit,
            "status": pettitt.get("status", "insufficient_data"), "detected": False,
            "limitations": [core.METHOD_NOTES["change_detection"]]}


@router.post("/change-detection")
def change_detection(req: SeriesRequest) -> dict:
    """Pettitt change-point + anomaly runs on bucket means of ONE supplied series.

    Compute-only: stratification is the caller's responsibility (the backend
    stratifies by station/location before calling its own implementation);
    pooling unlike strata here can manufacture an apparent shift.
    """
    points = _points(req.points)
    gate = core.gate_units(points, variable="")
    res = _resolution(req.resolution, gate["values"]) if gate["ok"] and gate["values"] else (req.resolution or "day")
    if res not in core.RESOLUTIONS:
        raise HTTPException(status_code=422, detail=f"resolution must be one of {', '.join(core.RESOLUTIONS)}")
    if not gate["ok"]:
        return core.analytics_result(
            "environmental_change_detection", "cross", scope=_scope(points), period=_period(points),
            value=None, unit="", method="pettitt_nonparametric_change_point",
            inputs=_inputs(points, "value"),
            quality={"n": len(points), "completeness": 0, "missing_frac": 1},
            limitations=[core.METHOD_NOTES["change_detection"], f"Inputs incompatible: {gate['reason']} ({gate['detail']})"],
            status="incompatible", reason=f"{gate['reason']}: {gate['detail']}", evidence=_evidence(points, "value"),
        )
    buckets = core.aggregate_buckets(gate["values"], res)
    pettitt = core.pettitt_change_point(_bucket_points(gate["values"], res))
    runs = core.detect_anomaly_runs(buckets, resolution=res)
    cov = core.coverage_stats(gate["values"], res)
    finding = _change_finding(pettitt, gate["unit"], res)
    return {
        **core.analytics_result(
            "environmental_change_detection", "cross", scope=_scope(gate["values"]), period=_period(gate["values"]),
            value=pettitt.get("median_difference") if pettitt.get("status") == "ok" else None,
            unit=gate["unit"], method=f"pettitt_nonparametric_change_point_{res}",
            inputs=_inputs(gate["values"], "value"),
            quality={"n": len(gate["values"]), "completeness": cov["completeness"], "missing_frac": cov["missing_frac"]},
            limitations=[core.METHOD_NOTES["change_detection"], core.METHOD_NOTES["anomaly_runs"]],
            status="ok" if pettitt.get("status") == "ok" else pettitt.get("status", "insufficient_data"),
            reason=None if pettitt.get("status") == "ok" else pettitt.get("reason"),
            evidence=_evidence(gate["values"], "value"),
        ),
        "kind": "change_detection", "resolution": res,
        "pettitt": pettitt, "anomaly_runs": runs, "findings": [finding],
    }


@router.post("/mann-whitney")
def mann_whitney(req: MannWhitneyRequest) -> dict:
    result = core.mann_whitney_u(req.a_values, req.b_values)
    if result is None:
        raise HTTPException(status_code=422, detail="each side needs at least 2 finite values")
    return {**result, "limitations": [core.METHOD_NOTES["spatial_comparison"]]}


@router.post("/brief")
def brief(req: SeriesRequest) -> dict:
    """Compute-only environmental analytics brief over supplied points.

    Reuses the gated core (distribution / trend / anomalies / Pettitt /
    anomaly-runs / missing-data) and introduces no calculation beyond
    them. Mirrors the backend GET /api/environmental-analytics/brief
    shape for one caller-supplied stratum.
    """
    from . import missing_data

    points = _points(req.points)
    gate = core.gate_units(points, variable="")
    if not gate["ok"]:
        finding = {"type": "incompatible", "title": "Inputs incompatible",
                   "statement": f"No findings computed: {gate['reason']} ({gate['detail']}).",
                   "method": "unit_gating", "n": len(points), "unit": "", "status": "incompatible",
                   "limitations": []}
        return {
            "kind": "environmental_analytics_brief", "indicator": "environmental_analytics_brief",
            "domain": "cross", "source": None, "variable": "value", "resolution": req.resolution or "day",
            "scope": _scope(points), "period": _period(points), "unit": "", "status": "incompatible",
            "reason": finding["statement"], "main_findings": [], "supporting_findings": [finding],
            "finding_count": 1, "ok_finding_count": 0, "change_detection": None, "missing_data": None,
            "causal_claim": False, "evidence": _evidence(points, "value"),
            "limitations": ["Brief summarises gated computations only; no new calculation, no causal claim."],
            "analytics_version": core.ANALYTICS_VERSION,
        }
    res = _resolution(req.resolution, gate["values"])
    values = gate["values"]
    buckets = core.aggregate_buckets(values, res)
    bucket_points = _bucket_points(values, res)
    pettitt = core.pettitt_change_point(bucket_points)
    runs = core.detect_anomaly_runs(buckets, resolution=res)
    dist = core.distribution_stats(values)
    det = core.detect_anomalies(values)
    missing = missing_data.analyze_missing_data(values, res)
    findings: list[dict] = []
    if dist.get("status") == "ok":
        findings.append({"type": "distribution", "title": "Distribution",
                         "statement": f"Median {dist['median']} {gate['unit']} (IQR {dist['q25']} to {dist['q75']}, mean {dist['mean']}, SD {dist['sd']}, range {dist['min']} to {dist['max']}) over n={dist['n']} records; skewness {dist['skewness']}.",
                         "method": "mean_sd_quantiles_type7", "n": dist["n"], "unit": gate["unit"],
                         "status": "ok", "limitations": [core.METHOD_NOTES["aggregation"]]})
    else:
        findings.append({"type": "distribution", "title": "Distribution",
                         "statement": f"Distribution not computed: n={dist.get('n')} below minimum {dist.get('required_n')}.",
                         "method": "robust_summary", "n": dist.get("n", 0), "unit": gate["unit"],
                         "status": dist.get("status", "insufficient_data"), "limitations": []})
    if len(bucket_points) >= core.MIN_TREND_N and bucket_points:
        span_days = (bucket_points[-1]["t"] - bucket_points[0]["t"]).total_seconds() / 86400
        if span_days >= core.MIN_TREND_SPAN_DAYS:
            ols = core.linear_trend(bucket_points)
            ts = core.theil_sen(bucket_points)
            if ols:
                findings.append({"type": "trend", "title": "Trend",
                                 "statement": f"OLS slope {ols.get('slope')} {gate['unit']}/day (p={ols.get('p')}, R-squared {ols.get('r2')}, {ols.get('n')} {res} buckets over {ols.get('span_days')} days); Theil-Sen slope {(ts or {}).get('slope')} {gate['unit']}/day. Statistical statement about this series, not a forecast or causal attribution.",
                                 "method": "ols_and_theil_sen", "n": ols.get("n"), "unit": f"{gate['unit']}/day",
                                 "status": "ok", "limitations": [core.METHOD_NOTES["trend"]]})
    findings.append(_change_finding(pettitt, gate["unit"], res))
    if det.get("status") == "ok":
        findings.append({"type": "anomalies", "title": "Record anomalies",
                         "statement": f"{det.get('anomaly_count')} record(s) flagged at |z|>={det.get('threshold')} against this series own robust baseline. Statistical outliers only, not verified events.",
                         "method": det.get("method"), "n": det.get("n"), "unit": gate["unit"],
                         "status": "ok", "limitations": det.get("limitations", [])})
    if runs.get("status") == "ok":
        findings.append({"type": "anomaly_run", "title": "Anomaly runs",
                         "statement": f"{runs.get('run_count')} run(s) of consecutive flagged {res} buckets (n={runs.get('n_buckets')} screened). Statistical pattern only.",
                         "method": runs.get("method"), "n": runs.get("n_buckets"), "unit": gate["unit"],
                         "status": "ok", "limitations": runs.get("limitations", [])})
    findings.append({"type": "missing_data", "title": "Missing-data intelligence",
                     "statement": f"Completeness {core.round6((missing.get('completeness') or 0) * 100)}% at {res} resolution ({missing.get('observed_buckets')} of {missing.get('expected_buckets')} buckets; {missing.get('gap_count')} gap(s)); cadence regularity '{(missing.get('cadence') or {}).get('regularity')}'; {missing.get('n_invalid')} invalid, {missing.get('n_undated')} undated.",
                     "method": "bucket_coverage_and_cadence", "n": missing.get("n_valid"), "unit": "fraction",
                     "status": "insufficient_data" if missing.get("status") == "no_data" or (missing.get("n_valid") or 0) < (dist.get("required_n") or 8) else "ok",
                     "limitations": missing.get("limitations", [])})
    main_findings = [f for f in findings if f.get("status") == "ok"]
    return {
        "kind": "environmental_analytics_brief", "indicator": "environmental_analytics_brief",
        "domain": "cross", "source": None, "variable": "value", "resolution": res,
        "scope": _scope(values), "period": _period(values), "unit": gate["unit"],
        "status": "ok" if main_findings else "insufficient_data",
        "main_findings": main_findings,
        "supporting_findings": [f for f in findings if f.get("status") != "ok"],
        "finding_count": len(findings), "ok_finding_count": len(main_findings),
        "change_detection": {
            "status": pettitt.get("status"), "value": pettitt.get("median_difference") if pettitt.get("status") == "ok" else None,
            "unit": gate["unit"], "method": pettitt.get("method"),
            "strata_count": 1, "detected_strata_count": 1 if pettitt.get("detected") else 0,
            "detected": bool(pettitt.get("detected")),
            "strata": [{"group": None, "n_buckets": len(bucket_points),
                        "pettitt": pettitt,
                        "anomaly_runs": {"status": runs.get("status"), "run_count": runs.get("run_count")}}],
        },
        "missing_data": {
            "status": missing.get("status"), "resolution": res,
            "completeness": missing.get("completeness"), "missing_frac": missing.get("missing_frac"),
            "expected_buckets": missing.get("expected_buckets"), "observed_buckets": missing.get("observed_buckets"),
            "gap_count": missing.get("gap_count"), "longest_gap": missing.get("longest_gap"),
            "n_valid": missing.get("n_valid"), "n_invalid": missing.get("n_invalid"),
            "n_undated": missing.get("n_undated"),
            "cadence_regularity": (missing.get("cadence") or {}).get("regularity"),
        },
        "causal_claim": False, "evidence": _evidence(values, "value"),
        "limitations": [
            "Brief summarises the gated computations above; it introduces no calculation of its own and no composite score.",
            "Correlation and change-point statements are statistical descriptions of this series only: no causal claim is made.",
            core.METHOD_NOTES["timestamps"],
        ],
        "analytics_version": core.ANALYTICS_VERSION,
    }
