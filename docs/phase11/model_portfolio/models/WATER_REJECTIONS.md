# Water-domain candidates — screening decisions (W7)

Stage 3 W7 worker was cut off by inference overload; orchestrator completed
the selected-track specs (`water-temp`, `do`, `turbidity`, all
`DATA_INSUFFICIENT`). This file records the remaining candidates so the
portfolio decision is complete and auditable. It does **not** create Arena
prompts: none has reference data.

| Candidate | Decision | Reason (evidence) | Reconsider when |
|---|---|---|---|
| `ph` (water pH ML) | **D — not recommended** | pH is not identifiable from DO/temperature/TDS; existing `vph` estimator was disabled by the 2026-10-27 audit. PERN has 2 canonical `ph` rows, no co-varying panel. | Calibrated pH probe series with co-located chemistry + independent validation. |
| `ec-water` (electrical conductivity) | **D — not recommended** | EC is itself a direct measurement; estimating it from unrelated ions/flow needs a calibrated site model and lithology/flow predictors PERN lacks. No EC labels. | EC probe time series + major-ion lab panel. |
| `nitrate` | **D — not recommended (now)** | Requires lab nitrate or ion-selective probe references plus catchment/land-use predictors; 0 nitrate rows in PERN. | NWQMS/GEMStat nitrate data or a sensor deployment with lab co-location. |
| `bod5` | **D as ML; keep composite formula separate** | BOD5 is a 5-day laboratory assay; the existing `bod` composite is a project formula, not a measurement model. No BOD5 labels. | Lab BOD5 panels paired with real-time predictors. |
| `nh3` absolute concentration | **Not an ML target** | Existing `vnh3` computes the un-ionized **fraction** via Emerson equilibrium from pH/temperature — a deterministic chemistry identity. Absolute NH3 concentration needs a measured TAN input that does not exist. | TAN/NH4 sensor or lab series; then a calibration model, not a fraction formula. |

## Cross-cutting rule

No disabled or unsupported proxy (`vph`, `vtb`, MQ-derived water values) is
revived as an ML model merely to preserve a sensor name. A water ML model
enters the portfolio only with genuine reference measurements, water-body
identity, depth, method metadata, and a grouped (by water body) validation
design — matching `STATION_DATA_ARCHITECTURE.md` and the W1 portfolio bans.
