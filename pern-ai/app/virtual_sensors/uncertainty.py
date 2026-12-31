"""Split-conformal uncertainty for ML virtual-sensor point estimators.

Honesty contract
----------------
This module produces *calibrated* intervals only when it has been fitted on
a calibration set (disjoint from training and from any evaluation set) with
at least ``MIN_CALIBRATION_N`` usable points. Below that it refuses: it
returns ``status="insufficient_calibration"`` and ``lower=upper=None``
rather than a zero-width or otherwise fabricated interval.

A fitted split-conformal interval carries a *marginal* coverage guarantee
at ``coverage_target`` under exchangeability of calibration and future
points. It is NOT a per-reading probability, NOT a confidence score, and
must never be conflated with the heuristic ``conf()`` percentages used by
the frontend formula estimators (documented there as ungraded). Callers
must keep ``method``/``coverage_target``/``calibration_n`` attached to any
interval they display (see the ``EstimateResult.uncertainty`` field in
``docs/phase11/track-d-architecture.md`` §3.1).

Reuse, not duplication: the finite-sample qhat computation lives in
``app.ml.conformal.quantile_residual_intervals`` (already used by the
forecasting stack). This wrapper only adds the calibration-size guard,
single-point/batch prediction plumbing, and the EstimateResult-aligned
uncertainty dict.
"""
from __future__ import annotations

import numpy as np

from app.ml.conformal import quantile_residual_intervals

MIN_CALIBRATION_N = 30
METHOD = "split_conformal"


def empirical_coverage(y_true, lower, upper):
    """Fraction of ``y_true`` inside ``[lower, upper]`` (inclusive).

    Returns ``None`` for empty/non-finite input instead of a fake 0.0/1.0.
    This measures coverage on whatever set the caller passes (an eval set);
    it is never computed on the calibration set itself by this module --
    calibration coverage is optimistically biased by construction.
    """
    y = np.asarray(y_true, dtype=float)
    lo = np.asarray(lower, dtype=float)
    hi = np.asarray(upper, dtype=float)
    if y.size == 0 or lo.shape != y.shape or hi.shape != y.shape:
        return None
    ok = np.isfinite(y) & np.isfinite(lo) & np.isfinite(hi)
    if not ok.any():
        return None
    return float(np.mean((y[ok] >= lo[ok]) & (y[ok] <= hi[ok])))


class SplitConformalUncertainty:
    """Split-conformal wrapper around a point estimator.

    ``predict_center_fn`` maps inputs ``X`` to point predictions (scalar or
    array-like), matching the convention of
    ``app.ml.conformal.quantile_residual_intervals``.

    Lifecycle: construct -> ``fit(X_cal, y_cal)`` on a held-out calibration
    set -> ``predict_interval(x)`` / ``predict_intervals(X)`` /
    ``uncertainty_dict(...)``. Re-fitting replaces the previous qhat.
    """

    def __init__(self, predict_center_fn, coverage_target=0.90,
                 min_calibration_n=MIN_CALIBRATION_N):
        if not callable(predict_center_fn):
            raise TypeError("predict_center_fn must be callable")
        coverage_target = float(coverage_target)
        if not (0.0 < coverage_target < 1.0):
            raise ValueError("coverage_target must be in (0, 1)")
        if int(min_calibration_n) < 1:
            raise ValueError("min_calibration_n must be >= 1")
        self.predict_center_fn = predict_center_fn
        self.coverage_target = coverage_target
        self.min_calibration_n = int(min_calibration_n)
        self._qhat = None
        self._calibration_n = 0

    # -- fitting ---------------------------------------------------------
    def fit(self, X_cal, y_cal):
        """Calibrate qhat on held-out residuals. Returns the uncertainty dict.

        Points with non-finite y or non-finite predictions are dropped and
        do not count toward ``calibration_n``. With fewer than
        ``min_calibration_n`` usable points the wrapper stays uncalibrated
        (any previous fit is discarded) and reports
        ``insufficient_calibration``.
        """
        y = np.asarray(y_cal, dtype=float).ravel()
        if y.size == 0:
            self._qhat, self._calibration_n = None, 0
            return self.uncertainty_dict()
        preds = np.asarray(self.predict_center_fn(X_cal), dtype=float).ravel()
        if preds.shape != y.shape:
            # Batch fn returned something unexpected; count nothing rather
            # than silently misaligning calibration pairs.
            self._qhat, self._calibration_n = None, 0
            return self.uncertainty_dict()
        # Guard against X/y length mismatch before any subsetting.
        try:
            x_n = len(X_cal)
        except TypeError:
            try:
                x_n = int(np.asarray(X_cal).reshape(-1).shape[0]) if np.asarray(X_cal).ndim else 1
            except Exception:
                x_n = y.size
        if x_n != y.size:
            self._qhat, self._calibration_n = None, 0
            return self.uncertainty_dict()
        usable = np.isfinite(y) & np.isfinite(preds)
        n = int(usable.sum())
        self._calibration_n = n
        if n < self.min_calibration_n:
            self._qhat = None
            return self.uncertainty_dict()
        idx = np.flatnonzero(usable)
        if hasattr(X_cal, "iloc"):
            X_use = X_cal.iloc[idx]
        elif isinstance(X_cal, (list, tuple)):
            X_use = [X_cal[i] for i in idx]
        else:
            X_arr = np.asarray(X_cal)
            if X_arr.shape[:1] == (y.size,):
                X_use = X_arr[idx]
                if X_arr.dtype == object:
                    X_use = [X_cal[i] for i in idx] if hasattr(X_cal, "__getitem__") else X_use
            else:
                X_use = X_cal
        center, _lo, hi = quantile_residual_intervals(
            self.predict_center_fn, X_use, y[usable],
            X_use, alpha=1.0 - self.coverage_target,
        )
        qhat = float(np.asarray(hi, dtype=float).ravel()[0]
                     - np.asarray(center, dtype=float).ravel()[0])
        self._qhat = qhat if np.isfinite(qhat) and qhat >= 0 else None
        return self.uncertainty_dict()

    @property
    def calibrated(self):
        return self._qhat is not None

    @property
    def qhat(self):
        return self._qhat

    @property
    def calibration_n(self):
        return self._calibration_n

    # -- prediction ------------------------------------------------------
    def predict_interval(self, x):
        """Interval for one input ``x``.

        Returns ``(lower, upper, method, coverage_target, calibration_n)``;
        ``lower``/``upper`` are ``None`` when uncalibrated -- never a
        fabricated zero-width interval.
        """
        if not self.calibrated:
            return (None, None, METHOD, self.coverage_target,
                    self._calibration_n)
        center = float(np.asarray(self.predict_center_fn(x), dtype=float).ravel()[0])
        if not np.isfinite(center):
            return (None, None, METHOD, self.coverage_target,
                    self._calibration_n)
        return (center - self._qhat, center + self._qhat, METHOD,
                self.coverage_target, self._calibration_n)

    def predict_intervals(self, X):
        """Batch intervals: ``(center, lower, upper)`` arrays, or Nones."""
        center = np.asarray(self.predict_center_fn(X), dtype=float)
        if not self.calibrated:
            return center, None, None
        return center, center - self._qhat, center + self._qhat

    # -- EstimateResult-aligned reporting --------------------------------
    def uncertainty_dict(self, lower=None, upper=None):
        """Uncertainty field aligned to ``EstimateResult.uncertainty``.

        Fields: ``{method, lower, upper, coverage_target, calibration_n,
        status}`` plus ``calibrated`` (bool) and an explicit ``note``.
        ``status`` is ``"ok"`` only when calibrated; otherwise
        ``"insufficient_calibration"`` with ``lower=upper=None``.
        """
        status = "ok" if self.calibrated else "insufficient_calibration"
        if not self.calibrated:
            lower = upper = None
            note = ("No calibrated interval: fewer than "
                    f"{self.min_calibration_n} usable calibration points. "
                    "This is NOT a calibrated interval and must not be "
                    "displayed as one; heuristic confidence is not a "
                    "coverage guarantee.")
        else:
            note = ("Split-conformal interval from held-out calibration "
                    "residuals; marginal coverage at coverage_target under "
                    "exchangeability. Not a per-reading probability.")
        return {
            "method": METHOD,
            "lower": None if lower is None else float(lower),
            "upper": None if upper is None else float(upper),
            "coverage_target": self.coverage_target,
            "alpha": 1.0 - self.coverage_target,
            "calibration_n": self._calibration_n,
            "status": status,
            "calibrated": self.calibrated,
            "note": note,
        }

    def attach(self, x):
        """Uncertainty dict with lower/upper filled for input ``x``."""
        lo, hi, *_ = self.predict_interval(x)
        return self.uncertainty_dict(lower=lo, upper=hi)

    # -- evaluation (separate from calibration) --------------------------
    def evaluate_coverage(self, X_eval, y_eval):
        """Empirical coverage on an *evaluation* set, reported separately.

        The eval set must be disjoint from the calibration set; this helper
        cannot verify disjointness (the caller owns splitting -- see W5's
        harness), so it reports ``n`` and ``calibration_n`` side by side to
        make conflation visible. Returns coverage ``None`` (with an honest
        status) when uncalibrated or the eval set has no usable points.
        """
        y = np.asarray(y_eval, dtype=float).ravel()
        base = {
            "coverage_target": self.coverage_target,
            "calibration_n": self._calibration_n,
            "n": int(y.size),
            "empirical_coverage": None,
            "mean_width": None,
        }
        if not self.calibrated:
            return {**base, "status": "insufficient_calibration"}
        _center, lo, hi = self.predict_intervals(X_eval)
        cov = empirical_coverage(y, np.asarray(lo).ravel(), np.asarray(hi).ravel())
        if cov is None:
            return {**base, "status": "insufficient_data"}
        width = np.asarray(hi, dtype=float).ravel() - np.asarray(lo, dtype=float).ravel()
        ok = np.isfinite(width)
        return {
            **base,
            "empirical_coverage": cov,
            "mean_width": float(np.mean(width[ok])) if ok.any() else None,
            "status": "ok",
        }
