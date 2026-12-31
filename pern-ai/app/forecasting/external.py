"""External provider forecasts, kept strictly separate from PERN models.

Open-Meteo NWP rows arrive already normalized by the backend adapter
(``pern-backend/services/sources/open-meteo-source.js``): one row per
forecast day with temperature/precipitation and nulls for variables the
adapter does not request.  This module turns those rows into
``ForecastResult`` records labeled ``model.kind == "external"`` -- never
mixed with the internal engine's learned/baseline results.  Simulated
provider output is refused, never served as a forecast.
"""
from __future__ import annotations

import math
from datetime import datetime, timezone

from .tasks import make_forecast_result, task_for_variable, task_spec

EXTERNAL_PROVIDERS = {
    "open-meteo": {
        "model_id": "external:open-meteo",
        "version": "forecast-api-v1",
        "source_id": "open-meteo",
        "supplies": ("temperature", "precipitation"),
    },
}

# Adapter row field per forecast variable (open-meteo-source.js normalizes to
# these names; humidity/wind are null there because it never requests them).
_ROW_FIELDS = {
    "temperature": "temperature",
    "precipitation": "precipitation",
    "humidity": "humidity",
    "wind_speed": "wind_speed",
}


def external_provider_catalog():
    return [{"provider": name, "model_id": rec["model_id"],
             "version": rec["version"], "supplies": list(rec["supplies"])}
            for name, rec in EXTERNAL_PROVIDERS.items()]


def is_external(result):
    """True only for provider forecasts; internal results can never match."""
    return bool((result or {}).get("model")
                and (result["model"] or {}).get("kind") == "external"
                and str((result["model"] or {}).get("id") or "").startswith("external:"))


def _external_result(*, provider, variable, site, horizon, status="ok", center=None,
                     issued_at=None, row=None, reason=None, limitations=()):
    rec = EXTERNAL_PROVIDERS[provider]
    model = {"id": rec["model_id"], "version": rec["version"], "kind": "external"}
    lims = list(limitations) + [
        f"External NWP provider output ({provider}); not a PERN model.",
        "No PERN validation metrics or bias correction are attached.",
    ]
    target_date = None if row is None else row.get("timestamp")
    return make_forecast_result(
        task=task_for_variable(variable) or variable,
        variable=variable,
        site=site,
        horizon=horizon,
        model=model,
        status=status,
        center=center,
        lower=None,
        upper=None,
        baseline=None,
        metrics=None,
        limitations=lims,
        issued_at=issued_at,
        target_date=target_date,
        reason=reason,
        provenance={
            "provider": provider,
            "source_id": rec["source_id"],
            "model_id": rec["model_id"],
            "retrieved_at": issued_at or datetime.now(timezone.utc).isoformat(),
            "target_date": target_date,
            "simulated": False if row is None else bool(row.get("simulated")),
            "nwp_lead_hours": None if row is None else row.get("nwp_lead_hours"),
            "timestamp": target_date,
        },
    )


def normalize_external_rows(rows, *, provider="open-meteo", variable="temperature",
                            latitude=None, longitude=None, issued_at=None):
    """Normalize provider rows into external ForecastResults (never simulated).

    Each row is one forecast day from the backend adapter.  A row without the
    requested variable becomes ``insufficient_data`` with that reason; a
    simulated row becomes ``unavailable``.  No number is ever filled in.
    """
    if provider not in EXTERNAL_PROVIDERS:
        raise ValueError(f"unknown external provider {provider!r}")
    spec = task_spec(variable)
    if spec is None:
        raise ValueError(f"unknown forecast variable {variable!r}")
    rows = list(rows or [])
    if not rows:
        return [_external_result(
            provider=provider, variable=spec.variable,
            site={"latitude": latitude, "longitude": longitude},
            horizon=1, status="unavailable", issued_at=issued_at,
            reason=f"{provider} returned no forecast rows",
        )]

    field = _ROW_FIELDS.get(spec.variable)
    out = []
    for idx, row in enumerate(rows):
        lat = latitude if latitude is not None else row.get("latitude")
        lng = longitude if longitude is not None else row.get("longitude")
        if lat is None or lng is None:
            raise ValueError("external forecast needs latitude and longitude")
        lead = row.get("nwp_lead_hours")
        horizon = (max(0, int(round(float(lead) / 24.0)))
                   if lead is not None and math.isfinite(float(lead)) else idx)
        site = {"latitude": float(lat), "longitude": float(lng), "field_id": None}
        if row.get("simulated"):
            out.append(_external_result(
                provider=provider, variable=spec.variable, site=site,
                horizon=horizon, status="unavailable", issued_at=issued_at, row=row,
                reason="simulated provider output refused",
                limitations=["The adapter fell back to simulation; a simulated row "
                             "is never served as a forecast."]))
            continue
        value = row.get(field) if field else None
        if value is None or not math.isfinite(float(value)):
            out.append(_external_result(
                provider=provider, variable=spec.variable, site=site,
                horizon=horizon, status="insufficient_data", issued_at=issued_at,
                row=row,
                reason=f"{provider} adapter did not supply {spec.variable} for this lead"))
            continue
        out.append(_external_result(
            provider=provider, variable=spec.variable, site=site, horizon=horizon,
            center=float(value), issued_at=issued_at, row=row,
            limitations=["Provider rows carry no uncertainty interval in this adapter."]))
    return out
