"""Raster difference (change detection) for compatible GeoTIFF products."""
from __future__ import annotations

import base64
import io
import os
import json

import numpy as np
import rasterio
from PIL import Image
from rasterio.warp import transform_bounds

from .raster import fetch_observation, read_metadata, _ndvi_color
from .grid import inspect_grid, exact_compatible, common_valid_mask


def colorize_diff(a):
    """Vectorized diverging colorizer (same formulas as the former loop)."""
    a = np.asarray(a, dtype="float64")
    valid = np.isfinite(a)
    v = np.clip(np.where(valid, a, 0.0), -0.5, 0.5)
    t_pos = v / 0.5
    t_neg = -v / 0.5
    r = np.where(v >= 0, 255 * (1 - t_pos) + 34 * t_pos, 139 * t_neg + 255 * (1 - t_neg))
    g = np.where(v >= 0, 255 * (1 - t_pos) + 139 * t_pos, 69 * t_neg + 255 * (1 - t_neg))
    b = np.where(v >= 0, 255 * (1 - t_pos), 19 * t_neg + 255 * (1 - t_neg))
    out = np.zeros((*a.shape, 4), dtype=np.uint8)
    out[..., 0] = r.astype(np.uint8)
    out[..., 1] = g.astype(np.uint8)
    out[..., 2] = b.astype(np.uint8)
    out[..., 3] = np.where(valid, 255, 0).astype(np.uint8)
    out[~valid] = (0, 0, 0, 0)
    return out


def _load_array(path):
    with rasterio.open(path) as src:
        arr = src.read(1).astype("float64")
        nodata = src.nodata if src.nodata is not None else -9999.0
        crs = src.crs
        bounds = src.bounds
        transform = src.transform
        return arr, nodata, crs, bounds, transform


def compute_difference(obs_id_1, obs_id_2):
    o1 = fetch_observation(obs_id_1)
    o2 = fetch_observation(obs_id_2)
    if not o1 or not o1.get("storage_path") or not o2 or not o2.get("storage_path"):
        return {"error": "observation or storage path not found"}
    p1, p2 = o1["storage_path"], o2["storage_path"]
    if not (os.path.exists(p1) and os.path.exists(p2)):
        return {"error": "raster file not found"}

    a1, nd1, crs1, b1, t1 = _load_array(p1)
    a2, nd2, crs2, b2, t2 = _load_array(p2)

    # Compatibility checks
    g1 = inspect_grid(p1)
    g2 = inspect_grid(p2)
    compatible, reasons = exact_compatible(g1, g2)
    compat = {
        "same_crs": g1.crs == g2.crs,
        "same_shape": g1.shape == g2.shape,
        "same_transform": g1.transform == g2.transform,
        "same_resolution": g1.resolution == g2.resolution,
        "same_origin": g1.origin == g2.origin,
        "same_bounds": g1.bounds == g2.bounds,
        "reasons": reasons,
    }
    if not compatible:
        return {
            "error": "incompatible rasters: " + "; ".join(reasons),
            "compatibility": compat,
            "obs_1": {"id": obs_id_1, "crs": g1.crs, "shape": list(g1.shape), "transform": list(g1.transform), "bounds": list(g1.bounds)},
            "obs_2": {"id": obs_id_2, "crs": g2.crs, "shape": list(g2.shape), "transform": list(g2.transform), "bounds": list(g2.bounds)},
        }

    mask1 = np.isfinite(a1) & (a1 != nd1 if nd1 is not None else np.ones_like(a1, dtype=bool))
    mask2 = np.isfinite(a2) & (a2 != nd2 if nd2 is not None else np.ones_like(a2, dtype=bool))
    common = common_valid_mask(a1, nd1, a2, nd2, g1, g2)

    diff = np.full_like(a1, np.nan)
    diff[common] = a2[common] - a1[common]

    valid = diff[common]
    stats = {}
    if valid.size:
        stats = {
            "min": round(float(valid.min()), 4),
            "max": round(float(valid.max()), 4),
            "mean": round(float(valid.mean()), 4),
            "median": round(float(np.median(valid)), 4),
            "std": round(float(valid.std()), 4),
            "valid_pixels": int(valid.size),
            "total_pixels": int(diff.size),
            "coverage_pct": round(100.0 * valid.size / diff.size, 2),
            "positive_pixels": int((valid > 0.05).sum()),
            "negative_pixels": int((valid < -0.05).sum()),
            "stable_pixels": int((np.abs(valid) <= 0.05).sum()),
        }

    # Render difference PNG (diverging: brown -> white -> green), vectorized
    # with the same piecewise formulas as the previous per-pixel loop.
    h, w = diff.shape
    scale = max(1, max(h, w) // 512)
    if scale > 1:
        diff = diff[::scale, ::scale]
    img = Image.fromarray(colorize_diff(diff), mode="RGBA")
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    b64 = base64.b64encode(buf.getvalue()).decode("ascii")

    with rasterio.open(p1) as src:
        bounds = src.bounds
        wgs = transform_bounds(src.crs, "EPSG:4326", bounds.left, bounds.bottom, bounds.right, bounds.top)

    return {
        "obs_1": {"id": obs_id_1, "observed_at": str(o1["observed_at"]), "provider": o1["provider"]},
        "obs_2": {"id": obs_id_2, "observed_at": str(o2["observed_at"]), "provider": o2["provider"]},
        "compatibility": compat,
        "common_valid_pixels": int(common.sum()),
        "stats": stats,
        "bounds_wgs84": [wgs[0], wgs[1], wgs[2], wgs[3]],
        "png_base64": b64,
        "method": "pixel-wise NDVI difference on common valid mask (NoData excluded); no resampling applied",
        "disclaimer": "NDVI difference is a spectral vegetation-indicator change, not a diagnosis of crop damage or yield loss.",
    }