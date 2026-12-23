"""Georeferencing tests for Atlas XYZ tile rendering.

Synthetic fixtures only: a small GeoTIFF is written to tmp_path, so these
tests do not depend on live storage products or network access.
"""
import base64
import io

import numpy as np
import rasterio
from PIL import Image
from rasterio.transform import from_bounds

from app.atlas.tiles import render_tile, _tile_bounds

SIZE = 256


def _write_tif(path, bounds, value=0.5, width=40, height=40):
    with rasterio.open(
        path, "w", driver="GTiff", width=width, height=height, count=1,
        dtype="float32", crs="EPSG:4326",
        transform=from_bounds(*bounds, width, height), nodata=-9999.0,
    ) as dst:
        dst.write(np.full((height, width), value, dtype="float32"), 1)


def _alpha_bbox(b64):
    img = Image.open(io.BytesIO(base64.b64decode(b64)))
    assert img.size == (SIZE, SIZE)
    return img.split()[-1].getbbox()


def test_partial_tile_keeps_georeferenced_position(tmp_path):
    """A raster covering half the tile must occupy half the canvas.

    The old renderer stretched the intersection window over the full tile,
    so the imagery appeared at the wrong place and scale.
    """
    z, x, y = 10, 512, 512
    w, s, e, n = _tile_bounds(z, x, y)
    bounds = (w + 0.25 * (e - w), s + 0.25 * (n - s),
              w + 0.75 * (e - w), s + 0.75 * (n - s))
    path = tmp_path / "centered.tif"
    _write_tif(path, bounds)
    assert _alpha_bbox(render_tile(str(path), z, x, y)) == (64, 64, 192, 192)


def test_partial_tile_anchor_left_half(tmp_path):
    z, x, y = 10, 512, 512
    w, s, e, n = _tile_bounds(z, x, y)
    bounds = (w, s + 0.25 * (n - s), w + 0.5 * (e - w), s + 0.75 * (n - s))
    path = tmp_path / "left.tif"
    _write_tif(path, bounds)
    assert _alpha_bbox(render_tile(str(path), z, x, y)) == (0, 64, 128, 192)


def test_full_tile_coverage_unchanged(tmp_path):
    z, x, y = 10, 512, 512
    w, s, e, n = _tile_bounds(z, x, y)
    path = tmp_path / "full.tif"
    _write_tif(path, (w, s, e, n))
    assert _alpha_bbox(render_tile(str(path), z, x, y)) == (0, 0, SIZE, SIZE)


def test_tile_outside_raster_returns_none(tmp_path):
    z, x, y = 10, 512, 512
    w, s, e, n = _tile_bounds(z, x, y)
    # Neighbouring tile, fully disjoint from the raster.
    path = tmp_path / "elsewhere.tif"
    _write_tif(path, (w, s, e, n))
    assert render_tile(str(path), z, x + 1, y) is None
