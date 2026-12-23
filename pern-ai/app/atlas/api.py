"""Atlas raster API: metadata + PNG preview for stored GeoTIFF products."""
from __future__ import annotations
import os

from fastapi import APIRouter, HTTPException
from fastapi.responses import Response

from .raster import fetch_observation, read_metadata, render_png, database_url
from .tiles import render_tile
from .difference import compute_difference

router = APIRouter(prefix="/v1/atlas", tags=["atlas"])


@router.get("/raster/{obs_id}/metadata")
def raster_metadata(obs_id: str):
    obs = fetch_observation(obs_id)
    if not obs or not obs.get("storage_path"):
        raise HTTPException(status_code=404, detail="observation or storage path not found")
    path = obs["storage_path"]
    if not os.path.exists(path):
        raise HTTPException(status_code=404, detail=f"raster file not found: {path}")
    meta = read_metadata(path)
    meta["observation"] = {
        "id": obs["id"],
        "field_id": obs["field_id"],
        "index_type": obs["index_type"],
        "observed_at": str(obs["observed_at"]),
        "resolution": obs["resolution"],
        "provider": obs["provider"],
        "time_range": obs["time_range"],
        "crs": obs["crs"],
    }
    return meta


@router.get("/raster/{obs_id}/preview")
def raster_preview(obs_id: str, max_size: int = 512):
    max_size = max(64, min(1024, max_size))
    obs = fetch_observation(obs_id)
    if not obs or not obs.get("storage_path"):
        raise HTTPException(status_code=404, detail="observation or storage path not found")
    path = obs["storage_path"]
    if not os.path.exists(path):
        raise HTTPException(status_code=404, detail=f"raster file not found: {path}")
    b64, (w, h) = render_png(path, max_size=max_size)
    meta = read_metadata(path)
    return {
        "obs_id": obs_id,
        "field_id": obs["field_id"],
        "observed_at": str(obs["observed_at"]),
        "provider": obs["provider"],
        "width": w,
        "height": h,
        "bounds_wgs84": meta["bounds_wgs84"],
        "crs": meta["crs"],
        "stats": meta["stats"],
        "nodata": meta["nodata"],
        "png_base64": b64,
    }


@router.get("/raster/difference")
def raster_difference(obs_1: str, obs_2: str):
    result = compute_difference(obs_1, obs_2)
    if "error" in result:
        raise HTTPException(status_code=400, detail=result["error"])
    return result

@router.get("/raster/{obs_id}/tile/{z}/{x}/{y}")
def raster_tile(obs_id: str, z: int, x: int, y: int):
    obs = fetch_observation(obs_id)
    if not obs or not obs.get("storage_path"):
        raise HTTPException(status_code=404, detail="observation or storage path not found")
    path = obs["storage_path"]
    if not os.path.exists(path):
        raise HTTPException(status_code=404, detail=f"raster file not found: {path}")
    if z < 0 or z > 18 or x < 0 or y < 0 or x >= (1 << z) or y >= (1 << z):
        raise HTTPException(status_code=400, detail="invalid tile coordinates")
    b64 = render_tile(path, z, x, y)
    if b64 is None:
        return Response(status_code=204)
    import base64
    return Response(content=base64.b64decode(b64), media_type="image/png")

@router.get("/fields")
def list_fields():
    import psycopg
    conn = psycopg.connect(database_url(), connect_timeout=5)
    try:
        cur = conn.cursor()
        cur.execute("SELECT id, name, boundary_geojson, crop_type, area_hectares, farm_id FROM agri_fields")
        rows = []
        for r in cur.fetchall():
            rows.append({"id": r[0], "name": r[1], "geometry": r[2], "crop_type": r[3], "area_hectares": float(r[4]) if r[4] is not None else None, "farm_id": r[5]})
        return {"fields": rows}
    finally:
        conn.close()


@router.get("/fields/{field_id}/observations")
def field_observations(field_id: str):
    import psycopg, json
    conn = psycopg.connect(database_url(), connect_timeout=5)
    try:
        cur = conn.cursor()
        cur.execute(
            "SELECT id, index_type, mean_value, median_value, min_value, max_value, valid_pixel_pct, spatial_resolution_m, observed_at, metadata FROM agri_field_index_observations WHERE field_id=%s ORDER BY observed_at",
            (field_id,),
        )
        rows = []
        for r in cur.fetchall():
            meta = r[9]
            if isinstance(meta, str):
                meta = json.loads(meta)
            rows.append({
                "id": r[0], "index_type": r[1],
                "mean": float(r[2]) if r[2] is not None else None,
                "median": float(r[3]) if r[3] is not None else None,
                "min": float(r[4]) if r[4] is not None else None,
                "max": float(r[5]) if r[5] is not None else None,
                "valid_pixel_pct": float(r[6]) if r[6] is not None else None,
                "resolution": float(r[7]) if r[7] is not None else None,
                "observed_at": str(r[8]),
                "provider": (meta or {}).get("provider"),
                "storage_path": (meta or {}).get("storagePath"),
                "crs": (meta or {}).get("crs"),
                "time_range": (meta or {}).get("timeRange"),
            })
        return {"field_id": field_id, "observations": rows}
    finally:
        conn.close()