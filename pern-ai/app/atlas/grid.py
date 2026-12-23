"""Raster grid compatibility validation for geospatial comparisons."""
from __future__ import annotations

from dataclasses import dataclass
from typing import Tuple

import numpy as np
import rasterio
from rasterio.warp import transform_bounds


@dataclass
class GridInfo:
    crs: str
    shape: Tuple[int, int]
    transform: tuple
    bounds: tuple
    resolution: Tuple[float, float]
    origin: Tuple[float, float]
    nodata: float


def inspect_grid(path):
    with rasterio.open(path) as src:
        t = src.transform
        return GridInfo(
            crs=str(src.crs),
            shape=(src.height, src.width),
            transform=tuple(t),
            bounds=(src.bounds.left, src.bounds.bottom, src.bounds.right, src.bounds.top),
            resolution=(abs(t.a), abs(t.e)),
            origin=(t.c, t.f),
            nodata=src.nodata if src.nodata is not None else None,
        )


def exact_compatible(g1: GridInfo, g2: GridInfo) -> tuple:
    """Return (compatible: bool, reasons: list[str])."""
    reasons = []
    if g1.crs != g2.crs:
        reasons.append(f"CRS mismatch: {g1.crs} vs {g2.crs}")
    if g1.shape != g2.shape:
        reasons.append(f"shape mismatch: {g1.shape} vs {g2.shape}")
    if g1.transform != g2.transform:
        reasons.append(f"affine transform mismatch: {g1.transform} vs {g2.transform}")
    if g1.resolution != g2.resolution:
        reasons.append(f"resolution mismatch: {g1.resolution} vs {g2.resolution}")
    if g1.origin != g2.origin:
        reasons.append(f"origin mismatch: {g1.origin} vs {g2.origin}")
    if g1.bounds != g2.bounds:
        reasons.append(f"bounds mismatch: {g1.bounds} vs {g2.bounds}")
    return (len(reasons) == 0, reasons)


def overlap_bounds(g1, g2):
    left = max(g1.bounds[0], g2.bounds[0])
    bottom = max(g1.bounds[1], g2.bounds[1])
    right = min(g1.bounds[2], g2.bounds[2])
    top = min(g1.bounds[3], g2.bounds[3])
    if left >= right or bottom >= top:
        return None
    return (left, bottom, right, top)


def common_valid_mask(a1, nd1, a2, nd2, g1, g2):
    m1 = np.isfinite(a1) & (a1 != nd1 if nd1 is not None else np.ones_like(a1, dtype=bool))
    m2 = np.isfinite(a2) & (a2 != nd2 if nd2 is not None else np.ones_like(a2, dtype=bool))
    return m1 & m2