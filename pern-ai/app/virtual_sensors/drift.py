"""Drift wrappers for ML virtual sensors, over ``app.ml.drift``.

The detectors themselves (PSI, residual CUSUM) already exist and are tested
in ``app.ml.drift``; this module only adds
  * insufficient-data honesty (no PSI/CUSUM verdict on tiny samples),
  * a uniform ``{status, psi, cusum_stat, ...}`` report shape, and
  * status mapping: PSI > PSI_SEVERE alert, PSI > PSI_MODERATE warn,
    else ok -- reusing ``app.ml.drift``'s thresholds verbatim.

Integration point (NOT wired this wave, per Phase 11 W6 scope): a scheduled
job over persisted (input, prediction, actual-when-available) logs, as
specified in ``docs/phase11/track-d-architecture.md`` §3.4 Phase 5 --
comparing a reference window against the recent window and able to regress
a sensor's status to ``stale_model``. Nothing in serving calls this yet;
the forecast stack's per-request z-hint on ``/v1/confidence`` is a separate,
pre-existing mechanism and is not reused here.
"""
from __future__ import annotations

import numpy as np

from app.ml.drift import (
    PSI_MODERATE,
    PSI_SEVERE,
    population_stability_index,
    residual_cusum,
)

MIN_DRIFT_N = 30


def _clean(values):
    if values is None:
        return None
    arr = np.asarray(values, dtype=float).ravel()
    return arr[np.isfinite(arr)]


def _psi_status(psi):
    if psi > PSI_SEVERE:
        return "alert"
    if psi > PSI_MODERATE:
        return "warn"
    return "ok"


def _insufficient(kind, n_reference, n_current, psi=None):
    return {
        "status": "insufficient_data",
        "psi": psi,
        "cusum_stat": None,
        "cusum_alerts": None,
        "kind": kind,
        "n_reference": n_reference,
        "n_current": n_current,
        "psi_moderate": PSI_MODERATE,
        "psi_severe": PSI_SEVERE,
        "reasons": ["insufficient_data: not enough finite points for a "
                    "drift verdict (no psi/cusum claim made)"],
    }


def check_feature_drift(reference, current, *, min_n=MIN_DRIFT_N, n_bins=10):
    """PSI drift verdict for one feature's reference vs current sample.

    Returns ``{status: ok|warn|alert|insufficient_data, psi, cusum_stat,
    ...}``. ``cusum_stat`` is always ``None`` here (CUSUM needs residuals;
    see ``check_prediction_drift``). Fewer than ``min_n`` finite points on
    either side yields ``insufficient_data`` with ``psi=None`` -- PSI on a
    handful of points is noise, not a verdict.
    """
    ref, cur = _clean(reference), _clean(current)
    n_ref = 0 if ref is None else int(ref.size)
    n_cur = 0 if cur is None else int(cur.size)
    if n_ref < min_n or n_cur < min_n:
        return _insufficient("feature", n_ref, n_cur)
    psi = population_stability_index(ref, cur, n_bins=n_bins)
    status = _psi_status(psi)
    reasons = []
    if status == "alert":
        reasons.append(f"feature PSI {psi:.3f} > severe {PSI_SEVERE}")
    elif status == "warn":
        reasons.append(f"feature PSI {psi:.3f} > moderate {PSI_MODERATE}")
    return {
        "status": status,
        "psi": float(psi),
        "cusum_stat": None,
        "cusum_alerts": None,
        "kind": "feature",
        "n_reference": n_ref,
        "n_current": n_cur,
        "psi_moderate": PSI_MODERATE,
        "psi_severe": PSI_SEVERE,
        "reasons": reasons,
    }


def check_prediction_drift(reference=None, current=None, *,
                           reference_residuals=None, current_residuals=None,
                           ref_std=None, min_n=MIN_DRIFT_N, n_bins=10):
    """Drift verdict over predictions (PSI) and/or residuals (CUSUM).

    Either signal may be supplied:
      * predictions: ``reference`` vs ``current`` samples -> PSI;
      * residuals: ``current_residuals`` checked by CUSUM against a scale
        from ``ref_std`` if given, else the std of ``reference_residuals``
        if given. With neither scale source, CUSUM is skipped
        (``cusum_stat=None``) rather than inventing a reference scale.

    ``cusum_stat`` is the dimensionless max CUSUM statistic divided by the
    reference std (decision interval H=5 in those units, per
    ``app.ml.drift.CUSUM_H``). Any signal below ``min_n`` finite points
    makes the whole verdict ``insufficient_data``. Overall status is the
    worst of the computed signals (alert > warn > ok).
    """
    ref, cur = _clean(reference), _clean(current)
    ref_res, cur_res = _clean(reference_residuals), _clean(current_residuals)
    n_ref = 0 if ref is None else int(ref.size)
    n_cur = 0 if cur is None else int(cur.size)
    if ref is not None and cur is not None and (n_ref < min_n or n_cur < min_n):
        return _insufficient("prediction", n_ref, n_cur)
    if cur_res is not None and cur_res.size < min_n:
        return _insufficient(
            "prediction", 0 if ref_res is None else int(ref_res.size),
            int(cur_res.size))

    psi, cusum_stat, cusum_alerts = None, None, None
    status, reasons = "ok", []

    if ref is not None and cur is not None:
        psi = float(population_stability_index(ref, cur, n_bins=n_bins))
        status = _psi_status(psi)
        if status != "ok":
            reasons.append(
                f"prediction PSI {psi:.3f} "
                f"{'> severe ' + str(PSI_SEVERE) if status == 'alert' else '> moderate ' + str(PSI_MODERATE)}")

    if cur_res is not None:
        scale = None
        if ref_std is not None and np.isfinite(ref_std) and float(ref_std) > 0:
            scale = float(ref_std)
        elif ref_res is not None and ref_res.size:
            sd = float(np.std(ref_res))
            scale = sd if sd > 0 else None
        if scale is not None:
            s_hi, s_lo, alerts = residual_cusum(cur_res, ref_std=scale)
            cusum_stat = float(max(s_hi.max(initial=0.0),
                                   s_lo.max(initial=0.0)) / scale)
            cusum_alerts = alerts
            if alerts["high"] > 0 or alerts["low"] > 0:
                status = "alert"
                reasons.append(
                    f"residual CUSUM fired high {alerts['high']}x / "
                    f"low {alerts['low']}x (errors drifting)")
        else:
            reasons.append("CUSUM skipped: no reference residual scale "
                           "(ref_std / reference_residuals) supplied")

    if psi is None and cusum_stat is None and cur_res is None:
        return _insufficient("prediction", n_ref, n_cur)
    return {
        "status": status,
        "psi": psi,
        "cusum_stat": cusum_stat,
        "cusum_alerts": cusum_alerts,
        "kind": "prediction",
        "n_reference": n_ref,
        "n_current": n_cur,
        "n_reference_residuals": None if ref_res is None else int(ref_res.size),
        "n_current_residuals": None if cur_res is None else int(cur_res.size),
        "psi_moderate": PSI_MODERATE,
        "psi_severe": PSI_SEVERE,
        "reasons": reasons,
    }
