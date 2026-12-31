"""Evidence-grounded forecast interpretation helpers (pern-ai).

This is the scientific reference implementation of the interpretation rules
shared with the backend (``docs/intelligence/CONTRACTS.md``,
``InterpretationResult``):

* provenance classes are explicit and never interchangeable;
* a forecast is model output, not an observation;
* benchmark status comes from supplied metrics, never from optimism;
* uncertainty comes from the supplied interval (or is unknown);
* no interpretive number may exist outside the evidence array.

The module is a pure library: no I/O, no LLM, no network.
"""
from __future__ import annotations

import math
import re
from typing import Any, Dict, Iterable, List, Optional, Sequence

INTERPRETATION_VERSION = "pern-ai-interpretation-1.0"

EVIDENCE_CLASSES: Dict[str, str] = {
    "physical_observation": "physical observation (in-situ measurement)",
    "satellite_derived": "satellite-derived product",
    "regional_model": "regional model / reanalysis",
    "external_forecast": "external forecast",
    "internal_prediction": "internal PERN prediction",
    "virtual_sensor_estimate": "virtual-sensor estimate",
    "deterministic_calculation": "deterministic calculation",
    "ai_interpretation": "AI interpretation",
    "simulated": "simulated data (never evidence)",
    "unknown": "unknown provenance",
}

UNCERTAINTY_LEVELS = ("low", "medium", "high", "unknown")
CONFIDENCE_STATES = ("verified", "provisional", "insufficient_evidence")
BENCHMARK_STATUSES = (
    "beats_baseline", "matches_baseline", "worse_than_baseline",
    "unvalidated", "unavailable",
)


def _finite(value: Any) -> Optional[float]:
    if value is None or value == "":
        return None
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    return number if math.isfinite(number) else None


def _round(value: Any, digits: int = 2) -> Optional[float]:
    """Half-away-from-zero rounding (matches the JS API-side formatter)."""
    number = _finite(value)
    if number is None:
        return None
    factor = 10 ** digits
    rounded = math.floor(abs(number) * factor + 0.5) / factor
    rounded = rounded if number >= 0 else -rounded
    return 0.0 if rounded == 0 else rounded


def _fmt(value: Any) -> str:
    rounded = _round(value)
    if rounded is None:
        return "unknown"
    if rounded == int(rounded):
        return str(int(rounded))
    return ("%.2f" % rounded).rstrip("0").rstrip(".")


# ---------------------------------------------------------------------------
# Benchmark status
# ---------------------------------------------------------------------------

def benchmark_status(metrics: Optional[Dict[str, Any]]) -> str:
    """Classify a forecast against its benchmark from supplied metrics only.

    MASE is scale-free and compares against the naive baseline by definition:
    below one beats it, above one is worse. Missing/invalid metrics are
    ``unvalidated`` - never silently treated as success.
    """
    mase = _finite((metrics or {}).get("mase"))
    if mase is None:
        return "unvalidated"
    if mase < 1.0:
        return "beats_baseline"
    if math.isclose(mase, 1.0, rel_tol=0.0, abs_tol=1e-9):
        return "matches_baseline"
    return "worse_than_baseline"


# ---------------------------------------------------------------------------
# Interval uncertainty and calibration diagnostics
# ---------------------------------------------------------------------------

def interval_uncertainty(center: Any, lower: Any, upper: Any) -> Dict[str, Any]:
    """Relative interval width -> uncertainty level (never a guarantee)."""
    c = _finite(center)
    lo = _finite(lower)
    hi = _finite(upper)
    if c is None or lo is None or hi is None or hi < lo:
        return {
            "level": "unknown",
            "relative_width": None,
            "note": "No calibrated interval was supplied, so the uncertainty cannot be quantified.",
        }
    relative = (hi - lo) / max(abs(c), 1e-9)
    level = "low" if relative <= 0.2 else "medium" if relative <= 0.5 else "high"
    notes = {
        "low": "The supplied interval is narrow relative to the central estimate; coverage is still a model claim, not a guarantee.",
        "medium": "The supplied interval is moderately wide relative to the central estimate.",
        "high": "The supplied interval is wide relative to the central estimate; the forecast is not precise.",
    }
    return {"level": level, "relative_width": _round(relative, 4), "note": notes[level]}


def interval_diagnostics(
    center: Any,
    lower: Any,
    upper: Any,
    residuals: Sequence[Any],
    screening_coverage: float = 0.8,
) -> Dict[str, Any]:
    """Empirical coverage/sharpness of a supplied interval.

    ``residuals`` are observed minus predicted values from a held-out period.
    Coverage is the fraction of residuals inside the interval offsets; the
    screening threshold is a reference, not the model's nominal level.
    """
    c = _finite(center)
    lo = _finite(lower)
    hi = _finite(upper)
    values = [v for v in (_finite(r) for r in (residuals or [])) if v is not None]
    if c is None or lo is None or hi is None or not values:
        return {
            "status": "insufficient_evidence", "n": len(values),
            "covered": None, "coverage": None, "sharpness": None,
        }
    offsets = (lo - c, hi - c)
    covered = sum(1 for r in values if offsets[0] <= r <= offsets[1])
    coverage = covered / len(values)
    return {
        "status": "ok" if coverage >= screening_coverage else "undercovered",
        "n": len(values),
        "covered": covered,
        "coverage": _round(coverage, 4),
        "sharpness": _round(hi - lo, 4),
    }


# ---------------------------------------------------------------------------
# Evidence-consistency guard
# ---------------------------------------------------------------------------

_ISO_DATE = re.compile(r"\b\d{4}-\d{2}-\d{2}(?:[T ][\d:.]+(?:Z|[+-]\d{2}:?\d{2})?)?\b")
_UNDERSCORE_ID = re.compile(r"\b[a-zA-Z][a-zA-Z0-9]*(?:_[a-zA-Z0-9]+)+\b")
_PARAM_NAME = re.compile(r"\b(?:pm2\.5|pm25|pm10|no2|so2|o3|co2|ch4|aqi|v\d+)\b", re.IGNORECASE)
_NUMBER = re.compile(r"(?<![A-Za-z0-9_.])[-+]?\d+(?:\.\d+)?(?![A-Za-z0-9_])")


def _strip_references(text: str) -> str:
    text = _ISO_DATE.sub(" ", str(text))
    text = _UNDERSCORE_ID.sub(lambda m: " " if any(ch.isdigit() for ch in m.group(0)) else m.group(0), text)
    return _PARAM_NAME.sub(" ", text)


def numeric_tokens(text: Any) -> List[str]:
    if not text:
        return []
    # Collapse thousands separators first ("1,234" is one quantity), matching
    # the backend guard so a comma-grouped invented number cannot slip past
    # as two individually-backed fragments.
    stripped = re.sub(r"(\d),(?=\d{3}(?:\D|$))", r"\1", _strip_references(text))
    return _NUMBER.findall(stripped)


def _numbers_in_unit(unit: Any) -> List[float]:
    out = []
    for token in numeric_tokens(unit or ""):
        value = _finite(token)
        if value is not None:
            out.append(value)
    return out


def evidence_numbers(evidence: Iterable[Dict[str, Any]]) -> List[float]:
    allowed: List[float] = []
    for entry in evidence or []:
        value = _finite((entry or {}).get("value"))
        if value is not None:
            allowed.append(value)
        allowed.extend(_numbers_in_unit((entry or {}).get("unit")))
    return allowed


def _allowed(token: str, allowed: Sequence[float]) -> bool:
    value = _finite(token)
    if value is None:
        return False
    return any(abs(a - value) <= 1e-9 * max(1.0, abs(a)) for a in allowed)


def evidence_violations(result: Dict[str, Any]) -> List[str]:
    """Numeric tokens in interpretive prose that are absent from evidence."""
    result = result or {}
    uncertainty = result.get("uncertainty") or {}
    texts: List[Any] = [
        result.get("finding"),
        result.get("method"),
        uncertainty.get("note"),
        *(result.get("limitations") or []),
        *(result.get("next_steps") or []),
    ]
    allowed = evidence_numbers(result.get("evidence") or [])
    violations: List[str] = []
    for text in texts:
        for token in numeric_tokens(text):
            if not _allowed(token, allowed) and token not in violations:
                violations.append(token)
    return violations


def unbacked_numbers(text: Any, allowed: Sequence[float] = ()) -> List[str]:
    """Numeric tokens in ``text`` not matching any value in ``allowed``.

    Allows rounding a supplied evidence value to the token's own decimal
    precision so quoting 12.345 as ``12.3`` or ``12`` is not flagged, while
    invented quantities are rejected.
    """
    allowed_nums = [v for v in (_finite(a) for a in (allowed or ())) if v is not None]
    bad: List[str] = []
    for token in numeric_tokens(text):
        val = _finite(token)
        if val is None:
            continue
        decimals = len(token.split(".")[1]) if "." in token else 0
        tol = 0.5 * (10 ** -decimals) + 1e-9
        backed = any(abs(a - val) <= tol + 1e-9 * max(1.0, abs(a)) for a in allowed_nums)
        if not backed and token not in bad:
            bad.append(token)
    return bad


def _evidence_class_of(entry: Dict[str, Any]) -> str:
    declared = (entry or {}).get("evidence_class")
    if declared in EVIDENCE_CLASSES:
        return str(declared)
    source = str((entry or {}).get("source") or "")
    for key, label in EVIDENCE_CLASSES.items():
        if label in source:
            return key
    return "unknown"


_PROVENANCE_CLAIMS = (
    (re.compile(r"\bsatellite\b", re.I), ("satellite_derived",), "unsupported_satellite_claim"),
    (re.compile(r"\b(?:measured|in-situ|ground[- ]station|physical observation)\b", re.I), ("physical_observation",), "unsupported_measurement_claim"),
    (re.compile(r"\bvirtual(?:[- ]sensor)?\s+(?:estimate|sensor)\b", re.I), ("virtual_sensor_estimate",), "unsupported_virtual_claim"),
    (re.compile(r"\bexternal forecast\b", re.I), ("external_forecast",), "unsupported_external_forecast_claim"),
    (re.compile(r"\binternal (?:PERN )?prediction\b", re.I), ("internal_prediction",), "unsupported_internal_prediction_claim"),
)


def audit_grounding(result: Dict[str, Any]) -> Dict[str, Any]:
    """Provenance audit (parity with backend ``auditEvidenceGrounding``).

    Blocking: simulated rows cited as evidence (except a data_quality finding
    counting them) and provenance claims in the finding with no matching
    evidence class. Warnings: unknown class, missing time/unit/ref, or no
    evidence under a non-insufficient confidence state.
    """
    result = result or {}
    evidence = list(result.get("evidence") or [])
    classes = [_evidence_class_of(e) for e in evidence]
    warnings: List[str] = []
    blocking: List[str] = []
    if not evidence and result.get("confidence_state") not in (None, "insufficient_evidence"):
        warnings.append("no_evidence_entries")
    for entry, cls in zip(evidence, classes):
        entry = entry or {}
        if cls == "simulated" and result.get("kind") != "data_quality" and "simulated_cited_as_evidence" not in blocking:
            blocking.append("simulated_cited_as_evidence")
        if cls == "unknown" and "unknown_provenance" not in warnings:
            warnings.append("unknown_provenance")
        if not (entry.get("time") or entry.get("observed_at")) and "missing_observation_time" not in warnings:
            warnings.append("missing_observation_time")
        if not entry.get("unit") and "missing_unit" not in warnings:
            warnings.append("missing_unit")
        if not entry.get("ref") and "missing_evidence_ref" not in warnings:
            warnings.append("missing_evidence_ref")
    finding_text = str(result.get("finding") or "")
    for pattern, allowed_classes, code in _PROVENANCE_CLAIMS:
        if pattern.search(finding_text) and not any(c in allowed_classes for c in classes):
            if code not in blocking:
                blocking.append(code)
    return {"warnings": warnings, "blocking": blocking, "evidence_classes": list(dict.fromkeys(classes))}


def guard_interpretation(result: Dict[str, Any]) -> Dict[str, Any]:
    """Return ``{result, violations, withheld}``; withhold inconsistent output."""
    violations = evidence_violations(result)
    audit = audit_grounding(result)
    if not violations and not audit["blocking"] and not audit["warnings"]:
        # Attach the clean audit too (JS parity): consumers read
        # result["evidence_grounding"] on every served interpretation.
        return {"result": {**result, "evidence_grounding": audit}, "violations": [], "withheld": False}
    allowed = evidence_numbers(result.get("evidence") or [])
    clean_limitations = [
        line for line in (result.get("limitations") or [])
        if isinstance(line, str) and not unbacked_numbers(line, allowed)
    ]
    if violations or audit["blocking"]:
        reason = (
            "could not be fully reconciled with its evidence"
            if violations else
            "provenance claims are not supported by the cited evidence classes"
        )
        withheld = {
            "finding": f"Environmental pattern detected in evidence; the generated interpretation was withheld because it {reason}.",
            "evidence": list(result.get("evidence") or []),
            "context": result.get("context") or {"geo": "unknown", "time": "unknown"},
            "method": "Evidence-consistency guard applied: interpretive numbers are only emitted when they appear in the evidence array.",
            "uncertainty": {"level": "unknown", "note": "Interpretation withheld by the evidence-consistency guard."},
            "limitations": list(dict.fromkeys([*clean_limitations, "The generating rule produced a claim without matching evidence."])),
            "next_steps": ["Inspect the listed evidence records and recompute the interpretation."],
            "confidence_state": "insufficient_evidence",
            "domain": result.get("domain", "cross"),
            "kind": result.get("kind", "forecast"),
            "evidence_grounding": audit,
        }
        return {"result": withheld, "violations": violations, "withheld": True}
    capped = dict(result)
    if capped.get("confidence_state") == "verified":
        capped["confidence_state"] = "provisional"
    capped["limitations"] = list(dict.fromkeys([
        *(capped.get("limitations") or []),
        "Some cited evidence lacks full provenance, observation-time or unit metadata; confidence is capped and the finding is not verified.",
    ]))
    capped["evidence_grounding"] = audit
    return {"result": capped, "violations": [], "withheld": False}


# ---------------------------------------------------------------------------
# Forecast interpretation
# ---------------------------------------------------------------------------

def _classify_forecast(forecast: Dict[str, Any]) -> str:
    kind = str((forecast.get("model") or {}).get("kind") or "").lower()
    if kind == "external":
        return "external_forecast"
    if kind == "baseline":
        return "deterministic_calculation"
    if kind == "learned":
        return "internal_prediction"
    return "unknown"


def build_forecast_interpretation(
    forecast: Dict[str, Any],
    observed: Optional[Dict[str, Any]] = None,
    previous: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """Build an ``InterpretationResult`` from a ``ForecastResult``.

    Only values present in ``forecast`` (or ``observed``/``previous``) are
    emitted; nothing is inferred. The result is passed through the
    evidence-consistency guard before it is returned.
    """
    forecast = forecast or {}
    model = forecast.get("model") or {}
    model_id = str(model.get("id") or "unknown")
    version = str(model.get("version") or "unknown")
    kind = str(model.get("kind") or "unknown").lower()
    evidence_class = _classify_forecast(forecast)
    class_label = EVIDENCE_CLASSES[evidence_class]

    center = _finite(forecast.get("center"))
    lower = _finite(forecast.get("lower"))
    upper = _finite(forecast.get("upper"))
    horizon = _finite(forecast.get("horizon"))
    unit = forecast.get("unit") if isinstance(forecast.get("unit"), str) else ""
    unit_suffix = f" {unit}" if unit else ""
    issued = forecast.get("issued_at") if isinstance(forecast.get("issued_at"), str) else None
    status = str(forecast.get("status") or ("ok" if center is not None else "unavailable"))
    baseline = forecast.get("baseline") if isinstance(forecast.get("baseline"), dict) else {}
    baseline_value = _finite(baseline.get("value"))
    baseline_name = str(baseline.get("name") or "baseline")
    metrics = forecast.get("metrics") if isinstance(forecast.get("metrics"), dict) else {}
    mase = _finite(metrics.get("mase"))
    ref_base = f"forecast:{model_id}@{issued or 'issued-at-unknown'}"

    evidence: List[Dict[str, Any]] = []

    def push(suffix: str, value: Any, ev_unit: str = "", source: Optional[str] = None) -> None:
        number = _finite(value)
        if number is None:
            return
        evidence.append({
            "ref": ref_base + suffix,
            "value": _round(number),
            "unit": ev_unit or "",
            "source": source or f"{class_label} ({model_id} v{version})",
            "time": issued,
            "evidence_class": evidence_class,
            "observed_at": issued,
            "retrieved_at": None,
        })

    push(":center", center, unit)
    push(":lower", lower, unit, f"{class_label} lower bound")
    push(":upper", upper, unit, f"{class_label} upper bound")
    push(":horizon", horizon, "horizon", f"{class_label} horizon")
    if baseline_value is not None:
        push(":baseline", baseline_value, unit, f"{baseline_name} baseline")
    if mase is not None:
        push(":mase", mase, "MASE", "benchmark metric (supplied)")
    delta_baseline = None
    if baseline_value is not None and center is not None:
        delta_baseline = center - baseline_value
        evidence.append({
            "ref": f"derived:delta_vs_baseline({model_id})",
            "value": _round(delta_baseline),
            "unit": unit,
            "source": "deterministic calculation",
            "time": issued,
            "evidence_class": "deterministic_calculation",
            "observed_at": issued,
            "retrieved_at": None,
        })
    if observed and _finite(observed.get("value")) is not None:
        evidence.append({
            "ref": str(observed.get("ref") or "observation:unknown"),
            "value": _round(observed.get("value")),
            "unit": observed.get("unit") or unit,
            "source": observed.get("source") or "latest matching observation",
            "time": observed.get("time"),
            "evidence_class": observed.get("evidence_class") if observed.get("evidence_class") in EVIDENCE_CLASSES else _evidence_class_of(observed),
            "observed_at": observed.get("observed_at") or observed.get("time"),
            "retrieved_at": observed.get("retrieved_at"),
            "geo_scope": observed.get("geo_scope") or "unknown",
        })
    prev_center = _finite((previous or {}).get("center"))
    if prev_center is not None:
        push(":previous-center", prev_center, unit, f"{class_label} previously issued center")
        if center is not None:
            evidence.append({
                "ref": f"derived:revision({model_id})",
                "value": _round(center - prev_center),
                "unit": unit,
                "source": "deterministic calculation",
                "time": issued,
                "evidence_class": "deterministic_calculation",
                "observed_at": issued,
                "retrieved_at": None,
            })

    uncertainty = interval_uncertainty(center, lower, upper)
    if uncertainty["relative_width"] is not None:
        evidence.append({
            "ref": f"derived:relative_width({model_id})",
            "value": uncertainty["relative_width"],
            "unit": "fraction",
            "source": "deterministic calculation",
            "time": issued,
            "evidence_class": "deterministic_calculation",
            "observed_at": issued,
            "retrieved_at": None,
        })

    benchmark = benchmark_status({"mase": mase})
    if status != "ok" or center is None:
        finding = f"{class_label} for {forecast.get('variable') or forecast.get('task') or 'the requested variable'} is not usable: the forecast engine reported {status}."
    else:
        finding = f"{class_label} for {forecast.get('variable') or forecast.get('task') or 'the requested variable'} at the requested site"
        if horizon is not None:
            finding += f" (horizon {_fmt(horizon)})"
        finding += f": center {_fmt(center)}{unit_suffix}"
        if lower is not None and upper is not None:
            finding += f", interval {_fmt(lower)} to {_fmt(upper)}"
        if baseline_value is not None:
            finding += f", {baseline_name} baseline {_fmt(baseline_value)}"
        if delta_baseline is not None:
            finding += f", change versus baseline {_fmt(delta_baseline)}"
        if observed and _finite(observed.get("value")) is not None:
            finding += f", latest matching observation {_fmt(observed.get('value'))}"
        if prev_center is not None:
            finding += f", previous issued center {_fmt(prev_center)}"
        if mase is not None:
            finding += f", supplied MASE {_fmt(mase)}"
        finding += "."

    limitations = list(dict.fromkeys([
        "A forecast is model output, not an observation.",
        "Interval coverage depends on the model calibration; an interval is not a guarantee.",
        *(["No benchmark metric was supplied; this forecast is unvalidated."] if benchmark == "unvalidated" else []),
        *(["Supplied metrics do not show an improvement over the reference baseline."] if benchmark == "worse_than_baseline" else []),
        *(["External provider forecast; it is not a PERN prediction."] if evidence_class == "external_forecast" else []),
        *([f"The forecast engine reported status {status}; no usable prediction is available."] if status != "ok" else []),
        *[str(item)[:300] for item in (forecast.get("limitations") or []) if isinstance(item, str) and item.strip()],
    ]))
    next_steps = list(dict.fromkeys([
        "Compare with the latest matching observation and its uncertainty before use.",
        "Inspect the model card and validation protocol for this forecast.",
        *(["Treat as experimental until a locked-holdout benchmark is published."] if benchmark == "unvalidated" else []),
        *(["Cross-check the provider forecast against PERN evidence."] if evidence_class == "external_forecast" else []),
    ]))

    result = {
        "finding": finding,
        "evidence": evidence,
        "context": {
            "geo": f"forecast site · {uncertainty['level']} interval uncertainty",
            "time": issued or "issue time not supplied",
        },
        "method": "Forecast fields read directly from the supplied ForecastResult; interval uncertainty = (upper - lower) / |center|; benchmark status from supplied MASE against the unit baseline. No value is inferred when the forecast omits it.",
        "uncertainty": {"level": uncertainty["level"], "note": uncertainty["note"]},
        "limitations": limitations,
        "next_steps": next_steps,
        "confidence_state": (
            "insufficient_evidence" if status != "ok" or center is None else "provisional"
        ),
        "domain": "weather" if re.search(r"temp|wind|rain|humidity", str(forecast.get("variable") or ""), re.I) else "cross",
        "kind": "forecast_revision" if prev_center is not None else "forecast",
        "model": {"id": model_id, "version": version, "kind": kind or "unknown"},
        "benchmark_status": benchmark,
    }
    return guard_interpretation(result)["result"]


__all__ = [
    "INTERPRETATION_VERSION",
    "EVIDENCE_CLASSES",
    "UNCERTAINTY_LEVELS",
    "CONFIDENCE_STATES",
    "BENCHMARK_STATUSES",
    "benchmark_status",
    "interval_uncertainty",
    "interval_diagnostics",
    "numeric_tokens",
    "evidence_numbers",
    "evidence_violations",
    "unbacked_numbers",
    "audit_grounding",
    "guard_interpretation",
    "build_forecast_interpretation",
]
