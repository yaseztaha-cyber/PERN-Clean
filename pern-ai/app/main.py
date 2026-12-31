"""PERN AI Trust & Prediction Engine (v4.0).

Exposes the trained conformalized-quantile model as a confidence scoring API:
    POST /v1/confidence { latitude, longitude, feature_group, features, ts? }
        -> { score, center, lower, upper, coverage, method, model_version }
    POST /v1/forecast { latitude, longitude, horizon, target_date,
                        obs_temperature?, nwp_temperature? }
        -> { center, lower, upper, coverage, confidence, method, ... }
The forecast endpoint serves the Phase-4 ForecastEngine (accuracy plan §4):
lead-based center hierarchy + conditional-conformal intervals from
`models/forecast_artifact.joblib`.
"""
import os
from datetime import datetime, timezone

import numpy as np
from typing import Any
from fastapi import FastAPI
from pydantic import BaseModel, Field

from app.ml.backtest import confidence_score
from app.ml.models import LightGBMQuantile, SklearnQuantile
from app.atlas.api import router as atlas_router

MODEL_PATH = os.environ.get("PERN_AI_MODEL", "models/artifact.joblib")
FORECAST_ARTIFACT_PATH = os.environ.get("PERN_AI_FORECAST_ARTIFACT",
                                        "models/forecast_artifact.joblib")
MULTIVARIATE_ARTIFACT_PATH = os.environ.get(
    "PERN_AI_MULTIVARIATE_ARTIFACT", "models/forecast_multivariate.joblib")
BENCHMARK_PATH = os.environ.get("PERN_AI_BENCHMARK", "models/benchmark.json")
VERSION = "0.4.0"

app = FastAPI(
    title="PERN AI Trust & Prediction Engine",
    version=VERSION,
)

app.include_router(atlas_router)

from app.analytics.api import router as analytics_router  # noqa: E402
app.include_router(analytics_router)

_artifact = None
_artifact_loaded = False

_forecast_engine = None
_forecast_engine_loaded = False

_benchmark = None
_benchmark_loaded = False


class ConfidenceRequest(BaseModel):
    latitude: float = Field(..., ge=-90, le=90)
    longitude: float = Field(..., ge=-180, le=180)
    feature_group: str = "agriculture"
    features: dict[str, float] = Field(default_factory=dict)
    ts: str | None = None


class ForecastRequest(BaseModel):
    latitude: float = Field(..., ge=-90, le=90)
    longitude: float = Field(..., ge=-180, le=180)
    horizon: int = Field(..., ge=1, le=30)
    target_date: str
    obs_temperature: float | None = None
    nwp_temperature: float | None = None


class ForecastTaskRequest(BaseModel):
    task: str
    latitude: float = Field(..., ge=-90, le=90)
    longitude: float = Field(..., ge=-180, le=180)
    horizon: int = Field(..., ge=1, le=365)
    target_date: str
    observed: float | None = None
    nwp: float | None = None
    field_id: str | None = None


def _load_artifact():
    global _artifact, _artifact_loaded
    if not _artifact_loaded:
        import joblib

        if os.path.exists(MODEL_PATH):
            _artifact = joblib.load(MODEL_PATH)
        _artifact_loaded = True
    return _artifact


def _feature_row(req: ConfidenceRequest) -> np.ndarray:
    feat = dict(req.features)
    if "latitude" not in feat:
        feat["latitude"] = req.latitude
    if "longitude" not in feat:
        feat["longitude"] = req.longitude
    if "month" not in feat and req.ts:
        ts = datetime.fromisoformat(req.ts)
        feat["month"] = ts.month
        feat["day_of_year"] = ts.timetuple().tm_yday
        feat["day_of_week"] = ts.weekday()
    cols = _artifact["features"]
    # Honesty: silently scoring missing features as 0.0 fabricates an
    # on-distribution input. Fail loudly so callers fall back instead.
    missing = [c for c in cols if c not in feat]
    if missing:
        from fastapi import HTTPException
        raise HTTPException(
            status_code=422,
            detail=f"missing_features: {', '.join(missing)}",
        )
    return np.array([[float(feat[c]) for c in cols]], dtype=float)


@app.get("/health")
def health() -> dict:
    return {"status": "ok", "service": "pern-ai", "version": VERSION}


@app.post("/v1/confidence")
def confidence(req: ConfidenceRequest) -> dict:
    artifact = _load_artifact()
    if artifact is None:
        return {
            "score": 0.0,
            "center": None,
            "lower": None,
            "upper": None,
            "coverage": None,
            "method": "unavailable",
            "model_version": None,
            "detail": f"no model artifact at {MODEL_PATH}",
        }

    X = _feature_row(req)
    model = artifact["model"]
    alpha = artifact["alpha"]
    qhat = artifact["qhat"]
    target_std = artifact["target_std"]

    center, lower, upper = model.predict_interval(X, alpha=alpha)
    center = float(center[0])
    lower, upper = float(lower[0]) - qhat, float(upper[0]) + qhat

    transform = artifact.get("target_transform", "level")
    anchored = False
    if transform == "delta":
        feat = dict(req.features)
        if "temperature" in feat and np.isfinite(feat["temperature"]):
            center += feat["temperature"]
            lower += feat["temperature"]
            upper += feat["temperature"]
            anchored = True

    drift = _drift_check(X[0], artifact)
    lower, upper, factors = _adapt_interval(center, lower, upper, req, artifact, drift)

    coverage = 1.0 - alpha
    score = confidence_score(upper - lower, target_std, coverage, alpha=alpha)

    method = f"{artifact.get('model_type', 'quantile')}-quantile+cqr"
    if factors["loc_factor"] > 1.01 or factors["feat_factor"] > 1.01:
        method += "+adaptive"
    if transform == "delta":
        method += "+delta"
        if not anchored:
            method += "(unscaled)"

    return {
        "score": score,
        "center": round(center, 4),
        "lower": round(lower, 4),
        "upper": round(upper, 4),
        "coverage": coverage,
        "interval_width": round(upper - lower, 4),
        "method": method,
        "model_version": artifact.get("trained_ts"),
        "feature_group": req.feature_group,
        "served_ts": datetime.now(timezone.utc).isoformat(),
        "drift": drift,
        "uncertainty": factors,
    }


def _load_forecast_engine():
    global _forecast_engine, _forecast_engine_loaded
    if not _forecast_engine_loaded:
        if os.path.exists(FORECAST_ARTIFACT_PATH):
            from app.ml.forecast import ForecastEngine
            _forecast_engine = ForecastEngine.load(FORECAST_ARTIFACT_PATH)
        _forecast_engine_loaded = True
    return _forecast_engine


_multi_engine = None
_multi_engine_loaded = False


def _load_multivariate_engine():
    global _multi_engine, _multi_engine_loaded
    if not _multi_engine_loaded:
        if os.path.exists(MULTIVARIATE_ARTIFACT_PATH):
            from app.forecasting.engine import MultiVariableForecastEngine
            _multi_engine = MultiVariableForecastEngine.load(MULTIVARIATE_ARTIFACT_PATH)
        _multi_engine_loaded = True
    return _multi_engine


def _load_benchmark():
    """Published tolerance-accuracy tables (benchmark_competitors.py output)."""
    global _benchmark, _benchmark_loaded
    if not _benchmark_loaded:
        import json
        if os.path.exists(BENCHMARK_PATH):
            try:
                with open(BENCHMARK_PATH, encoding="utf-8") as fh:
                    _benchmark = json.load(fh)
            except (OSError, ValueError):
                _benchmark = None
        _benchmark_loaded = True
    return _benchmark


@app.post("/v1/forecast")
def forecast(req: ForecastRequest) -> dict:
    """Multi-horizon forecast with conditional-conformal intervals (§4).

    `horizon` must be a served lead (1 | 7 | 30).  `target_date` is the
    forecast day (YYYY-MM-DD); `obs_temperature` is today's observation
    (required for the 24h anomaly rung, used for the anomaly input
    otherwise); `nwp_temperature` is the NWP forecast for `target_date`
    (required for the 24h/7d NWP+MOS rung).
    """
    engine = _load_forecast_engine()
    if engine is None:
        return {
            "horizon_days": req.horizon,
            "center": None, "lower": None, "upper": None,
            "coverage": None, "confidence": None, "method": "unavailable",
            "detail": f"no forecast artifact at {FORECAST_ARTIFACT_PATH}",
        }
    try:
        out = engine.interval(
            req.horizon, req.latitude, req.longitude, req.target_date,
            obs_temperature=req.obs_temperature,
            nwp_temperature=req.nwp_temperature)
    except ValueError as exc:
        from fastapi import HTTPException
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    out["model_version"] = engine.version
    out["served_ts"] = datetime.now(timezone.utc).isoformat()
    out["latitude"] = req.latitude
    out["longitude"] = req.longitude
    out["target_date"] = req.target_date
    return out


@app.get("/v1/forecast/tasks")
def forecast_task_catalog() -> dict:
    """Variable-specific forecast task catalog (artifact-backed)."""
    engine = _load_multivariate_engine()
    return {
        "artifact": MULTIVARIATE_ARTIFACT_PATH,
        "available": engine is not None,
        "tasks": engine.supported_tasks() if engine is not None else [],
    }


@app.post("/v1/forecast/tasks")
def forecast_task(req: ForecastTaskRequest) -> dict:
    """Serve one variable-specific forecast task (ForecastResult contract).

    Unsupported task/horizon or a missing artifact returns an honest non-ok
    result with null numbers instead of a fabricated prediction.
    """
    engine = _load_multivariate_engine()
    if engine is None:
        return {
            "task": req.task, "status": "unavailable",
            "center": None, "lower": None, "upper": None,
            "detail": f"no multivariate forecast artifact at {MULTIVARIATE_ARTIFACT_PATH}",
        }
    try:
        return engine.forecast(
            req.task, req.latitude, req.longitude, req.horizon, req.target_date,
            observed=req.observed, nwp=req.nwp, field_id=req.field_id)
    except ValueError as exc:
        from fastapi import HTTPException
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@app.get("/v1/benchmark")
def benchmark() -> dict:
    """Published tolerance-accuracy tables (§4): PERN within-tolerance shares
    and the provider yardstick numbers they are measured against.  Sourced from
    models/benchmark.json (written by benchmark_competitors.py)."""
    data = _load_benchmark()
    if data is None:
        return {
            "available": False,
            "detail": f"no benchmark tables at {BENCHMARK_PATH}",
        }
    return {
        "available": True,
        "generated_utc": data.get("generated_utc"),
        "yardstick": data.get("yardstick"),
        "protocol": data.get("protocol"),
        "anomaly_normal": data.get("anomaly_normal"),
        "anomaly_per_site": data.get("anomaly_per_site"),
        "anomaly_harmonics": data.get("anomaly_harmonics"),
        "anomaly_window": data.get("anomaly_window"),
        "pern": data.get("pern"),
        "competitors": data.get("competitors"),
        "comparison": data.get("comparison"),
        "comparison_no_nwp": data.get("comparison_no_nwp"),
        "history_sensitivity": data.get("history_sensitivity"),
        "caveats": data.get("caveats"),
    }


def _nearest_training_site_deg(req: ConfidenceRequest, artifact: dict) -> float:
    """Distance (degrees) from the request site to the nearest training site."""
    sites = artifact.get("training_sites") or []
    if not sites:
        return 0.0
    best = float("inf")
    for la, lo in sites:
        d = (req.latitude - la) ** 2 + (req.longitude - lo) ** 2
        if d < best:
            best = d
    return float(best ** 0.5)


def _adapt_interval(center, lower, upper, req, artifact, drift):
    """Widen the calibrated interval for uncertain inputs.

    - loc_factor: new/sparse sites (far from the training grid) get wider
      intervals — spatial leave-locations-out coverage (77%) shows unseen
      sites swing more than the calibration assumes.
    - feat_factor: off-distribution feature values (large |z| vs the training
      reference) get wider intervals.

    Factors are 1.0 in the nominal case so in-grid, in-distribution requests
    are unchanged; the reported coverage stays the calibrated 1 - alpha.
    """
    qhat = artifact.get("qhat", 0.0)

    d_deg = _nearest_training_site_deg(req, artifact)
    penalty = max(0.0, min(1.0, (d_deg - 0.25) / 1.5))
    loc_factor = 1.0 + 0.6 * penalty

    z_max = drift.get("max_abs_z", 0.0)
    feat_factor = 1.0 + max(0.0, min(3.0, z_max - 1.0)) * 0.35

    width = (upper - lower) * loc_factor * feat_factor
    half = width / 2.0
    return (
        center - half,
        center + half,
        {
            "loc_factor": round(loc_factor, 3),
            "feat_factor": round(feat_factor, 3),
            "nearest_training_site_deg": round(d_deg, 3),
            "max_abs_z": z_max,
        },
    )


def _drift_check(row: np.ndarray, artifact: dict) -> dict:
    """Per-request drift hint: z-score of each feature vs the training reference."""
    stats = artifact.get("reference_stats") or {}
    features = artifact.get("features") or []
    flagged = []
    max_abs_z = 0.0
    for i, col in enumerate(features):
        s = stats.get(col)
        if not s or not np.isfinite(s["std"]) or s["std"] <= 0 or i >= len(row):
            continue
        z = abs(float(row[i]) - s["mean"]) / s["std"]
        max_abs_z = max(max_abs_z, z)
        if z > 4.0:
            flagged.append({"feature": col, "z": round(z, 2)})
    return {
        "max_abs_z": round(max_abs_z, 3),
        "flagged": flagged,
        "hint": "off-distribution" if flagged else "in-distribution",
    }


from app.validation.sensor_validation import epa_aqi, nws_heat_index, validate_observation, enforce_provenance
from app.research_benchmark import register_routes as register_research_routes
from app.generalization_benchmark import register_routes as register_gen_routes


class ValidateRequest(BaseModel):
    sensor_id: str
    raw: Any = None
    converted: Any = None
    ts_valid: bool = True
    stale: bool = False
    calib_status: str = "uncalibrated"
    provenance: str = "unknown"
    ts_future: bool = False
    duplicate: bool = False


class AqiRequest(BaseModel):
    pollutants: dict[str, Any] = Field(default_factory=dict)


class HeatRequest(BaseModel):
    temp_c: float
    rh: float


@app.post("/v1/validate")
def validate(req: ValidateRequest) -> dict:
    return validate_observation(req.sensor_id, req.raw, req.converted, req.ts_valid,
                               req.stale, req.calib_status, req.provenance,
                               req.ts_future, req.duplicate)


@app.post("/v1/aqi")
def aqi(req: AqiRequest) -> dict:
    return epa_aqi(req.pollutants)


@app.post("/v1/heat-index")
def heat_index(req: HeatRequest) -> dict:
    return nws_heat_index(req.temp_c, req.rh)


@app.post("/v1/provenance/check")
def provenance_check(record: dict[str, Any]) -> dict:
    try:
        enforce_provenance(record)
        return {"ok": True}
    except ValueError as exc:
        return {"ok": False, "error": str(exc)}


@app.post("/v1/agriculture/raster-to-png")
async def agriculture_raster_to_png(payload: dict):
    """Convert a stored GeoTIFF to a base64 PNG with bounds and stats."""
    try:
        from app.ml.agri_raster import tiff_to_png_base64
        tiff_path = payload.get("tiff_path")
        if not tiff_path or not os.path.exists(tiff_path):
            return {"error": "TIFF file not found"}
        result = tiff_to_png_base64(tiff_path, stats_only=bool(payload.get("stats_only")))
        return result
    except Exception as e:
        return {"error": str(e)}


@app.post("/v1/agriculture/ndvi-diff")
async def agriculture_ndvi_diff(payload: dict):
    """Compute NDVI difference between two stored GeoTIFFs."""
    try:
        from app.ml.agri_diff import compute_ndvi_diff
        result = compute_ndvi_diff(
            tiff_a_path=payload.get("tiff_a_path"),
            tiff_b_path=payload.get("tiff_b_path"),
            field_geojson=payload.get("field_geojson"),
        )
        return result
    except Exception as e:
        return {"status": "FAILED", "error": str(e)}
@app.post("/v1/agriculture/ndvi")
async def agriculture_ndvi(payload: dict):
    """Process Sentinel-2 NDVI for an agricultural field."""
    try:
        from app.ml.agri_ndvi import compute_ndvi_from_urls
        import os
        result = compute_ndvi_from_urls(
            b04_url=payload.get("b04_url"),
            b08_url=payload.get("b08_url"),
            scl_url=payload.get("scl_url"),
            field_geojson=payload.get("field_geojson"),
            token=payload.get("token") or os.environ.get("COPERNICUS_TOKEN"),
            b04_scale=payload.get("b04_scale", 0.0001),
            b04_offset=payload.get("b04_offset", -0.1),
            b08_scale=payload.get("b08_scale", 0.0001),
            b08_offset=payload.get("b08_offset", -0.1),
        )
        return result
    except Exception as e:
        return {"status": "FAILED", "error": str(e)}


@app.post("/v1/wapor/zonal-stats")
async def wapor_zonal_stats_endpoint(payload: dict):
    """
    Calculate field-level zonal statistics from a remote WaPOR v3 GeoTIFF.
    Uses GDAL vsicurl for windowed reads (avoids downloading full global raster).
    Returns proper non-200 statuses for failures (never 200 with an error body).
    """
    from fastapi.responses import JSONResponse
    download_url = payload.get("download_url")
    polygon = payload.get("polygon_geojson")
    if not download_url:
        return JSONResponse(status_code=400, content={"error": "download_url is required", "stage": "validation"})
    if not isinstance(polygon, dict) or polygon.get("type") != "Polygon":
        return JSONResponse(status_code=422, content={"error": "valid Polygon geometry required", "stage": "geometry"})
    try:
        from app.ml.agri_raster import wapor_zonal_stats
    except ModuleNotFoundError:
        return JSONResponse(status_code=500, content={"error": "processing dependency missing", "stage": "dependency"})
    try:
        result = wapor_zonal_stats(
            download_url=download_url,
            polygon_geojson=polygon,
            scale=payload.get("scale", 1.0),
            offset=payload.get("offset", 0.0),
            nodata=payload.get("nodata"),
        )
    except Exception:
        # Do not leak internal paths/stack traces to callers.
        return JSONResponse(status_code=500, content={"error": "raster processing failed", "stage": "processing"})
    if isinstance(result, dict) and result.get("error"):
        msg = str(result.get("error", "")).lower()
        if "polygon" in msg or "geometry" in msg:
            return JSONResponse(status_code=422, content={"error": "invalid geometry", "stage": "geometry"})
        return JSONResponse(status_code=500, content={"error": "raster processing failed", "stage": "processing"})
    return result


@app.post("/v1/soil/zonal-stats")
async def soil_zonal_stats_endpoint(payload: dict):
    """
    Calculate field-level zonal statistics from base64-encoded raster bytes.
    Used by the SoilGrids WCS integration where the backend downloads the
    raster subset and forwards it as base64.
    """
    try:
        import base64
        import tempfile
        import os
        from app.ml.agri_raster import wapor_zonal_stats

        raster_b64 = payload.get("raster_base64")
        if not raster_b64:
            return {"error": "raster_base64 is required"}
        raster_bytes = base64.b64decode(raster_b64)
        # Write to temp file for rasterio
        with tempfile.NamedTemporaryFile(suffix=".tif", delete=False) as tmp:
            tmp.write(raster_bytes)
            tmp_path = tmp.name
        try:
            result = wapor_zonal_stats(
                download_url=tmp_path,
                polygon_geojson=payload.get("polygon_geojson"),
                scale=payload.get("scale", 1.0),
                offset=payload.get("offset", 0.0),
                nodata=payload.get("nodata"),
            )
        finally:
            try:
                os.unlink(tmp_path)
            except OSError:
                pass
        return result
    except Exception as e:
        return {"error": str(e)}


@app.post("/v1/soil/texture-zonal-stats")
async def soil_texture_zonal_stats_endpoint(payload: dict):
    """
    Shared-mask sand/silt/clay texture extraction from SoilGrids VRTs.
    Reads all three, builds one common valid-pixel mask, computes per-property
    stats and per-pixel composition validation. Never normalizes values.
    """
    from fastapi.responses import JSONResponse
    vrt_urls = payload.get("vrt_urls")
    polygon = payload.get("polygon_geojson")
    if not isinstance(vrt_urls, dict) or not all(k in vrt_urls for k in ("sand", "silt", "clay")):
        return JSONResponse(status_code=400, content={"error": "vrt_urls with sand/silt/clay required", "stage": "validation"})
    if not isinstance(polygon, dict) or polygon.get("type") != "Polygon":
        return JSONResponse(status_code=422, content={"error": "valid Polygon geometry required", "stage": "geometry"})
    try:
        from app.ml.agri_raster import soilgrids_texture_zonal_stats
    except ModuleNotFoundError:
        return JSONResponse(status_code=500, content={"error": "processing dependency missing", "stage": "dependency"})
    try:
        result = soilgrids_texture_zonal_stats(
            vrt_urls=vrt_urls,
            polygon_geojson=polygon,
            scale=payload.get("scale", 0.1),
            nodata=payload.get("nodata", -32768),
        )
    except Exception:
        return JSONResponse(status_code=500, content={"error": "texture processing failed", "stage": "processing"})
    if isinstance(result, dict) and result.get("error"):
        stage = "geometry" if "polygon" in result["error"].lower() else "processing"
        return JSONResponse(status_code=422 if stage == "geometry" else 500, content={"error": "texture processing failed", "stage": stage})
    return result

register_research_routes(app)
register_gen_routes(app)
