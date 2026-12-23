"""XYZ raster tile serving from stored GeoTIFF products."""
from __future__ import annotations

import base64
import io
import math
from functools import lru_cache

import numpy as np
import rasterio
from PIL import Image
from rasterio.windows import from_bounds
from rasterio.warp import transform_bounds


def _tile_bounds(z, x, y):
    # Web Mercator tile bounds
    n = 2 ** z
    lon_left = x / n * 360.0 - 180.0
    lon_right = (x + 1) / n * 360.0 - 180.0
    lat_top = math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * y / n))))
    lat_bottom = math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * (y + 1) / n))))
    return lon_left, lat_bottom, lon_right, lat_top


def colorize_tile(arr, mask):
    """Vectorized equivalent of the former per-pixel tile colorizer.

    Same piecewise formulas and int() truncation (uint8 cast), alpha 200
    for valid pixels and 0 for masked ones.
    """
    a = np.asarray(arr, dtype="float64")
    v = np.clip(np.where(mask, a, 0.0), -1.0, 1.0)
    t = np.abs(v)
    pos = v >= 0
    r = np.where(pos, 255 * (1 - t) + 34 * t, 139 * t + 255 * (1 - t))
    g = np.where(pos, 255 * (1 - t) + 139 * t, 69 * t + 255 * (1 - t))
    b = np.where(pos, 255 * (1 - t), 19 * t + 255 * (1 - t))
    out = np.zeros((*a.shape, 4), dtype=np.uint8)
    out[..., 0] = r.astype(np.uint8)
    out[..., 1] = g.astype(np.uint8)
    out[..., 2] = b.astype(np.uint8)
    out[..., 3] = np.where(mask, 200, 0).astype(np.uint8)
    out[~mask] = (0, 0, 0, 0)
    return out


# Tiles are pure functions of (file, z, x, y): cache them so panning back or
# multiple browser sessions do not re-decode the GeoTIFF every time.
@lru_cache(maxsize=512)
def render_tile(storage_path, z, x, y, size=256):
    with rasterio.open(storage_path) as src:
        src_crs = src.crs
        nodata = src.nodata if src.nodata is not None else -9999.0
        # tile bounds in WGS84 -> source CRS
        w, s, e, n = _tile_bounds(z, x, y)
        try:
            t_left, t_bottom, t_right, t_top = transform_bounds("EPSG:4326", src_crs, w, s, e, n)
        except Exception:
            return None
        if t_left >= t_right or t_bottom >= t_top:
            return None
        # intersection of the tile with the raster bounds
        rb = src.bounds
        left = max(t_left, rb.left)
        bottom = max(t_bottom, rb.bottom)
        right = min(t_right, rb.right)
        top = min(t_top, rb.top)
        if left >= right or bottom >= top:
            return None
        # The intersection covers only part of the tile when the raster ends
        # inside it. Place it at the matching sub-rectangle of the canvas
        # instead of stretching it over the whole tile (which misplaced the
        # imagery by up to a full tile).
        px0 = int(round((left - t_left) / (t_right - t_left) * size))
        px1 = int(round((right - t_left) / (t_right - t_left) * size))
        py0 = int(round((t_top - top) / (t_top - t_bottom) * size))
        py1 = int(round((t_top - bottom) / (t_top - t_bottom) * size))
        px0 = min(max(px0, 0), size - 1)
        py0 = min(max(py0, 0), size - 1)
        px1 = min(max(px1, px0 + 1), size)
        py1 = min(max(py1, py0 + 1), size)
        window = from_bounds(left, bottom, right, top, transform=src.transform)
        # read window into the canvas sub-rectangle
        sub = src.read(1, window=window, out_shape=(py1 - py0, px1 - px0),
                       resampling=rasterio.enums.Resampling.bilinear)
        arr = np.zeros((size, size), dtype="float64")
        mask = np.zeros((size, size), dtype=bool)
        arr[py0:py1, px0:px1] = sub
        mask[py0:py1, px0:px1] = np.isfinite(sub) & (sub != nodata)
        img = Image.fromarray(colorize_tile(arr, mask), mode="RGBA")
        buf = io.BytesIO()
        img.save(buf, format="PNG")
        return base64.b64encode(buf.getvalue()).decode("ascii")
