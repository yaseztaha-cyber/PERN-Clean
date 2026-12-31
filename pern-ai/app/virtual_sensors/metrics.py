"""Evaluation metrics for virtual sensors (Phase 11 W5).

Point metrics delegate to the forecast-track implementations in
``app/ml/metrics.py`` and the locked-holdout ``metric_block`` in
``app/model_lab.py`` (reused, not duplicated). This module adds the
virtual-sensor shapes on top: non-finite filtering, degenerate-R2 guarding,
per-group (per-station) breakdowns and residual quantiles.
"""
from __future__ import annotations

from typing import Iterable, Optional

import numpy as np

from app.ml.metrics import mae as _ml_mae
from app.ml.metrics import rmse as _ml_rmse
from app.model_lab import metric_block


def _paired(y_true, y_pred):
    y = np.asarray(y_true, dtype=float).ravel()
    p = np.asarray(y_pred, dtype=float).ravel()
    if y.shape != p.shape:
        raise ValueError(f"y_true/y_pred length mismatch: {y.shape} vs {p.shape}")
    keep = np.isfinite(y) & np.isfinite(p)
    return y[keep], p[keep]


def mae(y_true, y_pred) -> Optional[float]:
    y, p = _paired(y_true, y_pred)
    return None if len(y) == 0 else float(_ml_mae(y, p))


def rmse(y_true, y_pred) -> Optional[float]:
    y, p = _paired(y_true, y_pred)
    return None if len(y) == 0 else float(_ml_rmse(y, p))


def bias(y_true, y_pred) -> Optional[float]:
    """Mean signed error, pred - true (positive = over-prediction)."""
    y, p = _paired(y_true, y_pred)
    return None if len(y) == 0 else float(np.mean(p - y))


def r2(y_true, y_pred) -> Optional[float]:
    """R2 with degenerate guard: None when y has zero variance or n == 0."""
    y, p = _paired(y_true, y_pred)
    if len(y) == 0:
        return None
    ss_tot = float(np.sum((y - y.mean()) ** 2))
    if ss_tot <= 0:
        return None
    return float(1.0 - np.sum((y - p) ** 2) / ss_tot)


def metric_block_virtual(y_true, y_pred) -> dict:
    """model_lab.metric_block (locked-holdout shape), reused for consistency."""
    return metric_block(y_true, y_pred)


def per_group_metrics(y_true, y_pred=None, groups=None, group_field="station_id",
                      target_field="target", pred_field=None) -> dict:
    """Metrics per group (default: per station).

    Accepts either parallel sequences ``(y_true, y_pred, groups)`` or, when
    ``y_true`` is a list of aligned-pair dicts, record-style:
    ``per_group_metrics(rows, target_field=..., pred_field=..., group_field=...)``
    — detect via ``groups is None`` and dict rows.
    """
    if groups is None:
        if not y_true:
            return {}
        if isinstance(y_true[0], dict):
            rows = list(y_true)
            if pred_field is None:
                pred_field = y_pred if isinstance(y_pred, str) else "prediction"
            if pred_field is None:
                pred_field = "prediction"
            yt = [r.get(target_field) for r in rows]
            yp = [r.get(pred_field) for r in rows]
            gr = [r.get(group_field) for r in rows]
        else:
            # Allow (y_true, y_pred) without groups -> single group.
            yt, yp = list(y_true), list(y_pred) if y_pred is not None else list(y_true)
            gr = [None] * len(yt)
    else:
        yt, yp, gr = list(y_true), list(y_pred), list(groups)
        if len(yt) != len(gr):
            raise ValueError("y_true/y_pred/groups length mismatch")
        if len(yp) != len(gr):
            raise ValueError("y_true/y_pred/groups length mismatch")
    out = {}
    for g in sorted({str(x) for x in gr}):
        idx = [i for i, x in enumerate(gr) if str(x) == g]
        out[g] = {
            "n": int(len(idx)),
            "mae": mae([yt[i] for i in idx], [yp[i] for i in idx]),
            "rmse": rmse([yt[i] for i in idx], [yp[i] for i in idx]),
            "bias": bias([yt[i] for i in idx], [yp[i] for i in idx]),
            "r2": r2([yt[i] for i in idx], [yp[i] for i in idx]),
        }
    return out


def per_group_metrics_from_records(rows, target_field="target",
                                   pred_field="prediction",
                                   group_field="station_id") -> dict:
    yt = [r.get(target_field) for r in rows]
    yp = [r.get(pred_field) for r in rows]
    gr = [r.get(group_field) for r in rows]
    return per_group_metrics(yt, yp, gr)


def residual_summary(*args, **kwargs) -> dict:
    """Residual (pred - true) summary with quantiles.

    ``residual_summary(residuals)`` or ``residual_summary(y_true, y_pred)``.
    Quantiles: min/q05/q25/median/q75/q95/max plus mean/std and mae/rmse.
    """
    if len(args) == 1 and not kwargs:
        resid = np.asarray(args[0], dtype=float).ravel()
        resid = resid[np.isfinite(resid)]
        yt = yp = None
    elif len(args) == 2:
        yt, yp = _paired(args[0], args[1])
        resid = yp - yt
    elif "residuals" in kwargs:
        resid = np.asarray(kwargs["residuals"], dtype=float).ravel()
        resid = resid[np.isfinite(resid)]
    else:
        raise TypeError("residual_summary(residuals) or residual_summary(y_true, y_pred)")
    if len(resid) == 0:
        return {"n": 0, "mean": None, "std": None, "mae": None, "rmse": None,
                "quantiles": {k: None for k in
                              ("min", "q05", "q25", "median", "q75", "q95", "max")}}
    qs = np.quantile(resid, [0.0, 0.05, 0.25, 0.5, 0.75, 0.95, 1.0])
    keys = ("min", "q05", "q25", "median", "q75", "q95", "max")
    return {
        "n": int(len(resid)),
        "mean": float(np.mean(resid)),
        "std": float(np.std(resid)),
        "mae": float(np.mean(np.abs(resid))),
        "rmse": float(np.sqrt(np.mean(resid ** 2))),
        "quantiles": {k: float(v) for k, v in zip(keys, qs)},
    }
