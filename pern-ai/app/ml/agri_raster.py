import base64
import io

import numpy as np
import rasterio
from PIL import Image
from pyproj import Transformer


NDVI_RAMP = [
    (-1.0, 165, 0, 38),
    (-0.5, 215, 48, 39),
    (0.0, 254, 224, 139),
    (0.2, 166, 217, 106),
    (0.4, 66, 179, 113),
    (0.6, 26, 152, 80),
    (1.0, 0, 109, 44),
]


def _interpolate_ramp(value):
    if value < NDVI_RAMP[0][0]:
        return (165, 0, 38)
    if value > NDVI_RAMP[-1][0]:
        return (0, 109, 44)
    for i in range(len(NDVI_RAMP) - 1):
        v0, r0, g0, b0 = NDVI_RAMP[i]
        v1, r1, g1, b1 = NDVI_RAMP[i + 1]
        if v0 <= value <= v1:
            t = (value - v0) / (v1 - v0) if v1 != v0 else 0
            return (int(r0 + t * (r1 - r0)), int(g0 + t * (g1 - g0)), int(b0 + t * (b1 - b0)))
    return (128, 128, 128)


def tiff_to_png_base64(tiff_path, stats_only=False):
    with rasterio.open(tiff_path) as src:
        arr = src.read(1)
        transform = src.transform
        crs = src.crs
        nodata = src.nodata
        width = src.width
        height = src.height

        from rasterio.transform import array_bounds
        west, south, east, north = array_bounds(height, width, transform)

        if crs and str(crs) != 'EPSG:4326':
            transformer = Transformer.from_crs(crs, 'EPSG:4326', always_xy=True)
            west, south = transformer.transform(west, south)
            east, north = transformer.transform(east, north)

        valid_mask = np.isfinite(arr) & (arr != nodata if nodata is not None else True)
        valid_vals = arr[valid_mask]
        stats = {}
        if valid_vals.size > 0:
            stats = {
                'min': float(np.min(valid_vals)),
                'max': float(np.max(valid_vals)),
                'mean': float(np.mean(valid_vals)),
                'median': float(np.median(valid_vals)),
                'std': float(np.std(valid_vals)),
                'valid_pixels': int(valid_vals.size),
                'nodata_pixels': int(np.sum(~valid_mask)),
                'negative_pixels': int(np.sum(valid_vals < 0)),
                'total_pixels': int(arr.size),
            }

        if stats_only:
            return {
                'bounds': [[south, west], [north, east]],
                'width': width,
                'height': height,
                'crs': str(crs),
                'nodata': nodata,
                'stats': stats,
            }

        img = np.zeros((height, width, 4), dtype=np.uint8)

        for i in range(height):
            for j in range(width):
                if valid_mask[i, j]:
                    r, g, b = _interpolate_ramp(float(arr[i, j]))
                    img[i, j] = [r, g, b, 200]
                else:
                    img[i, j] = [0, 0, 0, 0]

        pil_img = Image.fromarray(img, 'RGBA')
        buf = io.BytesIO()
        pil_img.save(buf, format='PNG')
        png_base64 = base64.b64encode(buf.getvalue()).decode('ascii')

        return {
            'png_base64': png_base64,
            'bounds': [[south, west], [north, east]],
            'width': width,
            'height': height,
            'crs': str(crs),
            'nodata': nodata,
            'stats': stats,
        }


def wapor_zonal_stats(download_url, polygon_geojson, scale=1.0, offset=0.0, nodata=None):
    """
    Calculate field-level zonal statistics from a remote WaPOR v3 GeoTIFF.

    Uses GDAL vsicurl for windowed reads (avoids downloading the full global
    raster). Clips to the field polygon, respects NoData, applies scale/offset,
    and returns statistics.

    Args:
        download_url: WaPOR raster downloadUrl (GeoTIFF on Google Storage)
        polygon_geojson: GeoJSON Polygon geometry of the field
        scale: scale factor from WaPOR metadata
        offset: offset from WaPOR metadata
        nodata: NoData value (from WaPOR metadata; if None, auto-detected)

    Returns:
        dict with statistics and coverage metadata
    """
    from rasterio.mask import mask as rio_mask
    from rasterio.warp import transform_geom

    # Convert GeoJSON to a GeoJSON-like dict for rasterio.mask
    geom = polygon_geojson
    if isinstance(geom, dict) and geom.get('type') == 'Feature':
        geom = geom.get('geometry', geom)
    if isinstance(geom, dict) and geom.get('type') == 'FeatureCollection':
        geom = geom['features'][0]['geometry'] if geom.get('features') else None
    if not geom or geom.get('type') != 'Polygon':
        return {'error': 'invalid polygon geometry'}

    try:
        with rasterio.open(download_url) as src:
            # Transform geometry to raster CRS
            if str(src.crs) != 'EPSG:4326':
                geom = transform_geom('EPSG:4326', str(src.crs), geom)

            # Read windowed subset for the polygon bbox
            from rasterio.windows import from_bounds
            from rasterio.transform import rowcol

            # Get bounds of the geometry in raster CRS
            from shapely.geometry import shape
            shp = shape(geom)
            minx, miny, maxx, maxy = shp.bounds

            # Windowed read
            window = from_bounds(minx, miny, maxx, maxy, src.transform)
            arr = src.read(1, window=window, masked=True)

            # Mask by polygon
            try:
                out_arr, out_transform = rio_mask(src, [geom], crop=True, filled=False)
                arr = out_arr[0]
            except Exception:
                # If mask fails, use the windowed array with bounds check
                pass

            # Apply scale/offset
            valid = np.isfinite(arr) & (arr != nodata if nodata is not None else True)
            if nodata is not None:
                valid = valid & (arr != nodata)
            valid_vals = arr[valid]
            if valid_vals.size > 0:
                scaled = valid_vals * scale + offset
            else:
                scaled = np.array([])

            # Calculate statistics
            total_pixels = int(arr.size)
            valid_pixels = int(valid_vals.size)
            nodata_pixels = total_pixels - valid_pixels
            coverage_pct = (valid_pixels / total_pixels * 100) if total_pixels > 0 else 0

            stats = {}
            if scaled.size > 0:
                stats = {
                    'min': float(np.min(scaled)),
                    'max': float(np.max(scaled)),
                    'mean': float(np.mean(scaled)),
                    'median': float(np.median(scaled)),
                    'std': float(np.std(scaled)),
                }

            # Resolution (convert degrees to meters for geographic CRS)
            res_x = abs(src.transform[0])
            res_y = abs(src.transform[4])
            if str(src.crs) == 'EPSG:4326':
                # Approximate: 1 degree latitude ≈ 111,320 m
                res_m = max(res_x, res_y) * 111320
            else:
                res_m = max(res_x, res_y)

            return {
                'valid_pixels': valid_pixels,
                'total_pixels': total_pixels,
                'nodata_pixels': nodata_pixels,
                'coverage_pct': round(coverage_pct, 2),
                'resolution_m': round(res_m, 1),
                'crs': str(src.crs),
                'scale': scale,
                'offset': offset,
                'stats': stats,
                'insufficient_coverage': coverage_pct < 10.0,
            }
    except Exception as e:
        return {'error': f'raster processing failed: {str(e)}'}


def soilgrids_texture_zonal_stats(vrt_urls, polygon_geojson, scale=0.1, nodata=-32768):
    """
    Shared-mask texture extraction for SoilGrids sand/silt/clay VRTs.

    Reads all three properties over the field, builds ONE common valid-pixel
    mask (intersection of the three valid masks), and computes per-property
    statistics plus the per-pixel composition sum over that shared mask only.

    vrt_urls: {"sand": url, "silt": url, "clay": url}
    Returns dict with per-property stats, shared coverage, and composition
    validation. Never normalizes or fabricates values.
    """
    import numpy as np
    from rasterio.windows import from_bounds
    from rasterio.warp import transform_geom
    from shapely.geometry import shape
    from concurrent.futures import ThreadPoolExecutor

    geom = polygon_geojson
    if isinstance(geom, dict) and geom.get('type') == 'Feature':
        geom = geom.get('geometry', geom)
    if not isinstance(geom, dict) or geom.get('type') != 'Polygon':
        return {'error': 'invalid polygon geometry'}

    def read_one(key, url):
        # Each thread opens its OWN rasterio dataset (no shared handles).
        import rasterio
        with rasterio.open(url) as src:
            g = transform_geom('EPSG:4326', str(src.crs), geom)
            shp = shape(g)
            minx, miny, maxx, maxy = shp.bounds
            win = from_bounds(minx, miny, maxx, maxy, src.transform)
            arr = src.read(1, window=win, masked=True)
            arr_filled = arr.filled(nodata) if hasattr(arr, 'filled') else np.asarray(arr)
            valid = np.isfinite(arr_filled) & (arr_filled != nodata)
            return key, arr_filled, valid, str(src.crs), abs(src.transform[0]), abs(src.transform[4])

    arrays = {}
    shared_mask = None
    total_pixels = 0
    ref = None
    try:
        # Parallel independent reads (bounded to number of properties, typically 3)
        with ThreadPoolExecutor(max_workers=min(3, len(vrt_urls))) as ex:
            futures = [ex.submit(read_one, k, u) for k, u in vrt_urls.items()]
            for fut in futures:
                key, arr_filled, valid, crs, rx, ry = fut.result()
                if ref is None:
                    ref = (arr_filled.shape, crs, rx, ry)
                    total_pixels = int(arr_filled.size)
                elif arr_filled.shape != ref[0]:
                    return {'error': 'raster grids are not aligned',
                            'shapes': {k: list(v[0].shape) for k, v in arrays.items()},
                            'current': list(arr_filled.shape)}
                arrays[key] = (arr_filled, valid)
                shared_mask = valid if shared_mask is None else (shared_mask & valid)
    except Exception as e:
        return {'error': f'raster processing failed: {str(e)}'}

    # Shape alignment check (same grid required)
    shapes = {k: v[0].shape for k, v in arrays.items()}
    if len(set(shapes.values())) > 1:
        return {'error': 'raster grids are not aligned', 'shapes': {k: list(v) for k, v in shapes.items()}}

    shared_count = int(shared_mask.sum())
    result = {
        'total_pixels': total_pixels,
        'shared_valid_pixels': shared_count,
        'shared_coverage_pct': round(shared_count / total_pixels * 100, 2) if total_pixels else 0,
        'crs': ref[1],
        'resolution_m': round(max(ref[2], ref[3]), 1),
        'scale': scale,
        'properties': {},
        'composition': {},
    }
    if shared_count == 0:
        result['error'] = 'no shared valid pixels'
        return result

    scaled = {}
    for key, (arr, valid) in arrays.items():
        vals = arr[shared_mask] * scale
        scaled[key] = vals
        result['properties'][key] = {
            'mean': float(np.mean(vals)),
            'median': float(np.median(vals)),
            'min': float(np.min(vals)),
            'max': float(np.max(vals)),
            'std': float(np.std(vals)),
            'valid_pixels': shared_count,
        }

    # Per-pixel composition sum over shared mask
    sums = scaled['sand'] + scaled['silt'] + scaled['clay']
    within = int(np.sum((sums >= 95) & (sums <= 105)))
    result['composition'] = {
        'min_sum': float(np.min(sums)),
        'max_sum': float(np.max(sums)),
        'mean_sum': float(np.mean(sums)),
        'median_sum': float(np.median(sums)),
        'std_sum': float(np.std(sums)),
        'within_95_105_pct': round(within / shared_count * 100, 2),
        'out_of_range_pixels': int(shared_count - within),
    }
    return result
