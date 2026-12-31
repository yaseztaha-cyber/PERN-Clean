"""Forecast task serving for PERN.

The shared ``ForecastResult`` contract (docs/intelligence/CONTRACTS.md §3) is
produced here for variable-specific tasks:

- :mod:`.tasks` -- task registry + the contract-enforcing result factory.
- :mod:`.engine` -- serves temperature/humidity/precipitation/wind/air-quality
  (and NDVI when a field-index artifact exists) from a multi-variable
  artifact; unsupported horizons return ``insufficient_data`` with a reason.
- :mod:`.external` -- Open-Meteo (and friends) normalized as
  ``model.kind == "external"``, strictly separated from PERN models.
- :mod:`.build` -- fits the multi-variable artifact from labeled history.

The served temperature ``ForecastEngine`` in ``app/ml/forecast.py`` remains
the single-artifact reader used by ``POST /v1/forecast``; this package wraps
it rather than duplicating it.
"""
from .engine import MultiVariableForecastEngine
from .external import (
    EXTERNAL_PROVIDERS,
    external_provider_catalog,
    is_external,
    normalize_external_rows,
)
from .tasks import (
    CONTRACT_KEYS,
    TASKS,
    TaskSpec,
    make_forecast_result,
    task_catalog,
    task_for_variable,
    task_spec,
    validate_forecast_result,
)

__all__ = [
    "CONTRACT_KEYS",
    "EXTERNAL_PROVIDERS",
    "MultiVariableForecastEngine",
    "TASKS",
    "TaskSpec",
    "external_provider_catalog",
    "is_external",
    "make_forecast_result",
    "normalize_external_rows",
    "task_catalog",
    "task_for_variable",
    "task_spec",
    "validate_forecast_result",
]
