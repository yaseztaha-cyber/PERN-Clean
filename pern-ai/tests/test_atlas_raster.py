"""Equivalence + performance tests for vectorized Atlas rendering.

Synthetic fixtures are labeled as such; the scalar reference below is the
former per-pixel loop implementation copied verbatim for comparison.
"""
import time

import numpy as np
import pytest

from app.atlas.raster import _ndvi_color, colorize_ndvi, _pixel_stats
from app.atlas.difference import colorize_diff
from app.atlas.tiles import colorize_tile

NODATA = -9999.0


def _scalar_ndvi(arr):
    h, w = arr.shape
    out = np.zeros((h, w, 4), dtype=np.uint8)
    for y in range(h):
        for x in range(w):
            v = arr[y, x]
            if (not np.isfinite(v)) or v == NODATA:
                out[y, x] = (0, 0, 0, 0)
            else:
                out[y, x] = _ndvi_color(float(v))
    return out


def _scalar_diff(arr):
    def _diff_color(v):
        if not np.isfinite(v):
            return (0, 0, 0, 0)
        v = float(np.clip(v, -0.5, 0.5))
        if v >= 0:
            t = v / 0.5
            return (int(255 * (1 - t) + 34 * t), int(255 * (1 - t) + 139 * t), int(255 * (1 - t)), 255)
        t = -v / 0.5
        return (int(139 * t + 255 * (1 - t)), int(69 * t + 255 * (1 - t)), int(19 * t + 255 * (1 - t)), 255)

    h, w = arr.shape
    out = np.zeros((h, w, 4), dtype=np.uint8)
    for y in range(h):
        for x in range(w):
            out[y, x] = _diff_color(arr[y, x])
    return out


@pytest.fixture()
def synthetic_ndvi():
    rng = np.random.default_rng(42)
    arr = rng.uniform(-1.2, 1.2, size=(120, 160)).astype("float32")
    arr[0, :10] = NODATA
    arr[1, :10] = np.nan
    arr[2, 0] = -1.0
    arr[2, 1] = 1.0
    arr[2, 2] = 0.0
    return arr


def test_colorize_ndvi_matches_scalar_loop(synthetic_ndvi):
    assert np.array_equal(colorize_ndvi(synthetic_ndvi, NODATA), _scalar_ndvi(synthetic_ndvi))


def test_colorize_diff_matches_scalar_loop():
    rng = np.random.default_rng(7)
    arr = rng.uniform(-0.9, 0.9, size=(80, 100))
    arr[0, :5] = np.nan
    assert np.array_equal(colorize_diff(arr), _scalar_diff(arr))


def test_vectorized_is_faster_than_scalar_loop(synthetic_ndvi):
    big = np.tile(synthetic_ndvi, (4, 4))
    t0 = time.perf_counter()
    _scalar_ndvi(big)
    t_scalar = time.perf_counter() - t0
    t0 = time.perf_counter()
    colorize_ndvi(big, NODATA)
    t_vec = time.perf_counter() - t0
    assert t_vec < t_scalar


def _scalar_tile(arr, mask):
    h, w = arr.shape
    out = np.zeros((h, w, 4), dtype=np.uint8)
    for yy in range(h):
        for xx in range(w):
            v = arr[yy, xx]
            if not mask[yy, xx]:
                out[yy, xx] = (0, 0, 0, 0)
            else:
                vv = float(np.clip(v, -1.0, 1.0))
                if vv >= 0:
                    t = vv
                    out[yy, xx] = (int(255*(1-t)+34*t), int(255*(1-t)+139*t), int(255*(1-t)), 200)
                else:
                    t = -vv
                    out[yy, xx] = (int(139*t+255*(1-t)), int(69*t+255*(1-t)), int(19*t+255*(1-t)), 200)
    return out


def test_colorize_tile_matches_scalar_loop():
    rng = np.random.default_rng(11)
    arr = rng.uniform(-1.3, 1.3, size=(40, 50)).astype('float32')
    arr[1, :5] = np.nan
    mask = np.isfinite(arr)
    mask[0, :5] = False
    assert np.array_equal(colorize_tile(arr, mask), _scalar_tile(arr, mask))


def test_pixel_stats_histogram_and_percentiles():
    # Known distribution: uniform over [-1, 1] in 1600 samples.
    rng = np.random.default_rng(3)
    valid = rng.uniform(-1.0, 1.0, size=1600)
    stats = _pixel_stats(valid, 2000)
    assert stats["valid_pixels"] == 1600
    assert stats["total_pixels"] == 2000
    assert stats["coverage_pct"] == 80.0
    hist = stats["histogram"]
    assert len(hist["edges"]) == 17
    assert len(hist["counts"]) == 16
    assert sum(hist["counts"]) == 1600
    assert hist["edges"][0] == -1.0
    assert hist["edges"][-1] == 1.0
    # Percentiles are ordered and bracket the median.
    assert stats["p10"] <= stats["p25"] <= stats["median"] <= stats["p75"] <= stats["p90"]
    # Uniform distribution: roughly equal bins (within sampling noise).
    for c in hist["counts"]:
        assert 60 <= c <= 145


def test_pixel_stats_empty():
    assert _pixel_stats(np.array([]), 0) == {}


def test_render_png_respects_max_size(tmp_path):
    import rasterio
    from rasterio.transform import from_bounds
    from app.atlas.raster import render_png

    path = tmp_path / "big.tif"
    with rasterio.open(
        path, "w", driver="GTiff", width=300, height=200, count=1,
        dtype="float32", crs="EPSG:4326",
        transform=from_bounds(30.0, 30.0, 31.0, 31.0, 300, 200), nodata=-9999.0,
    ) as dst:
        dst.write(np.full((200, 300), 0.5, dtype="float32"), 1)

    _, (w, h) = render_png(str(path), max_size=64)
    assert w <= 64 and h <= 64
