"""
Independent regression tests for the production shared-mask SoilGrids texture
pipeline (app.ml.agri_raster.soilgrids_texture_zonal_stats).

Covers: shared valid-pixel mask, NoData leakage regression, scale conversion,
composition validation, grid compatibility, polygon geometry, insufficient data.
Uses small deterministic GeoTIFF fixtures (EPSG:4326) — no network.
"""
import numpy as np
import rasterio
from rasterio.transform import from_bounds
import pytest

from app.ml.agri_raster import soilgrids_texture_zonal_stats

NODATA = -32768
SCALE = 0.1  # g/kg -> %


def write_raster(path, arr, nodata=NODATA, bounds=(0, 0, 1, 1), crs="EPSG:4326"):
    h, w = arr.shape
    transform = from_bounds(*bounds, w, h)
    with rasterio.open(
        path, "w", driver="GTiff", height=h, width=w, count=1,
        dtype=arr.dtype, crs=crs, nodata=nodata, transform=transform,
    ) as dst:
        dst.write(arr, 1)
    return str(path)


def poly_full():
    return {"type": "Polygon", "coordinates": [[[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]]]}


def make_triplet(tmp_path, sand, silt, clay, nodata=NODATA):
    return {
        "sand": write_raster(tmp_path / "sand.tif", sand, nodata),
        "silt": write_raster(tmp_path / "silt.tif", silt, nodata),
        "clay": write_raster(tmp_path / "clay.tif", clay, nodata),
    }


# ── A. Shared valid-pixel mask ──
def test_all_valid_shared_mask(tmp_path):
    sand = np.full((10, 10), 400, dtype=np.int16)
    silt = np.full((10, 10), 300, dtype=np.int16)
    clay = np.full((10, 10), 300, dtype=np.int16)
    urls = make_triplet(tmp_path, sand, silt, clay)
    r = soilgrids_texture_zonal_stats(urls, poly_full(), scale=SCALE, nodata=NODATA)
    assert r["shared_valid_pixels"] == 100
    assert r["total_pixels"] == 100
    assert r["shared_coverage_pct"] == 100.0
    assert r["properties"]["sand"]["mean"] == pytest.approx(40.0)
    assert r["properties"]["silt"]["mean"] == pytest.approx(30.0)
    assert r["properties"]["clay"]["mean"] == pytest.approx(30.0)


def test_sand_nodata_excluded(tmp_path):
    sand = np.full((10, 10), 400, dtype=np.int16)
    sand[0, 0] = NODATA
    silt = np.full((10, 10), 300, dtype=np.int16)
    clay = np.full((10, 10), 300, dtype=np.int16)
    urls = make_triplet(tmp_path, sand, silt, clay)
    r = soilgrids_texture_zonal_stats(urls, poly_full(), scale=SCALE, nodata=NODATA)
    assert r["shared_valid_pixels"] == 99
    # NoData must not leak into stats
    assert r["properties"]["sand"]["min"] == pytest.approx(40.0)
    assert r["properties"]["sand"]["max"] == pytest.approx(40.0)


def test_different_nodata_positions_intersection(tmp_path):
    sand = np.full((10, 10), 400, dtype=np.int16)
    silt = np.full((10, 10), 300, dtype=np.int16)
    clay = np.full((10, 10), 300, dtype=np.int16)
    sand[0, 0] = NODATA
    silt[0, 1] = NODATA
    clay[0, 2] = NODATA
    urls = make_triplet(tmp_path, sand, silt, clay)
    r = soilgrids_texture_zonal_stats(urls, poly_full(), scale=SCALE, nodata=NODATA)
    # 3 distinct invalid pixels -> 97 shared valid
    assert r["shared_valid_pixels"] == 97
    assert r["properties"]["sand"]["mean"] == pytest.approx(40.0)
    assert r["properties"]["silt"]["mean"] == pytest.approx(30.0)
    assert r["properties"]["clay"]["mean"] == pytest.approx(30.0)


def test_no_shared_valid_pixels(tmp_path):
    sand = np.full((10, 10), NODATA, dtype=np.int16)
    silt = np.full((10, 10), 300, dtype=np.int16)
    clay = np.full((10, 10), 300, dtype=np.int16)
    urls = make_triplet(tmp_path, sand, silt, clay)
    r = soilgrids_texture_zonal_stats(urls, poly_full(), scale=SCALE, nodata=NODATA)
    assert r["shared_valid_pixels"] == 0
    assert "error" in r


# ── B. NoData leakage regression (the -32768 / -3276.8 defect) ──
def test_nodata_never_appears_in_stats(tmp_path):
    sand = np.full((10, 10), 400, dtype=np.int16)
    silt = np.full((10, 10), 300, dtype=np.int16)
    clay = np.full((10, 10), 300, dtype=np.int16)
    # inject nodata in all three at different spots
    sand[5, 5] = NODATA
    silt[5, 6] = NODATA
    clay[5, 7] = NODATA
    urls = make_triplet(tmp_path, sand, silt, clay)
    r = soilgrids_texture_zonal_stats(urls, poly_full(), scale=SCALE, nodata=NODATA)
    for key in ("sand", "silt", "clay"):
        p = r["properties"][key]
        assert p["min"] != pytest.approx(-3276.8)
        assert p["min"] >= 0.0  # no negative leak
        assert p["mean"] >= 0.0
    # composition sums must be ~100, never hugely negative
    assert r["composition"]["min_sum"] > 90
    assert r["composition"]["max_sum"] < 110


# ── C. Scale / unit conversion ──
def test_scale_applied_once(tmp_path):
    sand = np.full((5, 5), 1000, dtype=np.int16)  # 1000 g/kg -> 100%
    silt = np.full((5, 5), 0, dtype=np.int16)
    clay = np.full((5, 5), 0, dtype=np.int16)
    urls = make_triplet(tmp_path, sand, silt, clay)
    r = soilgrids_texture_zonal_stats(urls, poly_full(), scale=SCALE, nodata=NODATA)
    assert r["properties"]["sand"]["mean"] == pytest.approx(100.0)  # 1000*0.1
    assert r["properties"]["silt"]["mean"] == pytest.approx(0.0)


# ── D. Composition validation ──
def test_composition_exact_100(tmp_path):
    sand = np.full((10, 10), 423, dtype=np.int16)
    silt = np.full((10, 10), 291, dtype=np.int16)
    clay = np.full((10, 10), 286, dtype=np.int16)  # 42.3+29.1+28.6=100.0
    urls = make_triplet(tmp_path, sand, silt, clay)
    r = soilgrids_texture_zonal_stats(urls, poly_full(), scale=SCALE, nodata=NODATA)
    assert r["composition"]["within_95_105_pct"] == 100.0
    assert r["composition"]["out_of_range_pixels"] == 0
    assert r["composition"]["mean_sum"] == pytest.approx(100.0, abs=0.01)


def test_composition_out_of_range_not_normalized(tmp_path):
    sand = np.full((10, 10), 800, dtype=np.int16)  # 80%
    silt = np.full((10, 10), 100, dtype=np.int16)  # 10%
    clay = np.full((10, 10), 100, dtype=np.int16)  # 10% -> sum 100
    sand2 = sand.copy(); sand2[0, 0] = 900  # 90% -> sum 110 (out of range)
    urls = make_triplet(tmp_path, sand2, silt, clay)
    r = soilgrids_texture_zonal_stats(urls, poly_full(), scale=SCALE, nodata=NODATA)
    assert r["composition"]["out_of_range_pixels"] >= 1
    # original values preserved (not normalized)
    assert r["properties"]["sand"]["max"] == pytest.approx(90.0)


# ── E. Raster compatibility ──
def test_misaligned_grids_rejected(tmp_path):
    sand = np.full((10, 10), 400, dtype=np.int16)
    silt = np.full((8, 8), 300, dtype=np.int16)  # different shape
    clay = np.full((10, 10), 300, dtype=np.int16)
    urls = make_triplet(tmp_path, sand, silt, clay)
    r = soilgrids_texture_zonal_stats(urls, poly_full(), scale=SCALE, nodata=NODATA)
    assert "error" in r
    assert "not aligned" in r["error"]


# ── F. Polygon geometry ──
def test_invalid_geometry(tmp_path):
    sand = np.full((5, 5), 400, dtype=np.int16)
    urls = make_triplet(tmp_path, sand, sand, sand)
    r = soilgrids_texture_zonal_stats(urls, {"type": "Point", "coordinates": [0, 0]}, scale=SCALE, nodata=NODATA)
    assert "error" in r


def test_polygon_outside_raster(tmp_path):
    sand = np.full((5, 5), 400, dtype=np.int16)
    urls = make_triplet(tmp_path, sand, sand, sand)
    far = {"type": "Polygon", "coordinates": [[[10, 10], [11, 10], [11, 11], [10, 11], [10, 10]]]}
    r = soilgrids_texture_zonal_stats(urls, far, scale=SCALE, nodata=NODATA)
    # outside raster -> no shared valid pixels
    assert r["shared_valid_pixels"] == 0 or "error" in r


# ── G. Insufficient data ──
def test_all_nodata_insufficient(tmp_path):
    sand = np.full((5, 5), NODATA, dtype=np.int16)
    urls = make_triplet(tmp_path, sand, sand, sand)
    r = soilgrids_texture_zonal_stats(urls, poly_full(), scale=SCALE, nodata=NODATA)
    assert r["shared_valid_pixels"] == 0
    assert "error" in r
    assert "properties" not in r or not r.get("properties")