# do — Dissolved Oxygen (measured concentration) Estimation

- **Model ID:** `do`
- **Target:** dissolved oxygen concentration, mg/L (NOT % saturation)
- **Domain:** water
- **Type:** `environmental_regression`
- **Related existing:** Tier-4 `vdo` is a **deterministic saturation
  polynomial** from temperature — a different quantity and not an ML model.
- **Class:** **C — research-only** · **Status:** `DATA_INSUFFICIENT`

## Scientific distinction (mandatory)

DO **saturation** is derivable from temperature (and pressure/salinity).
Actual DO **concentration** depends on biology, aeration, organic load,
nutrients, flow and time of day. A model that outputs saturation must not
be labelled as measured DO, and the existing `vdo` formula must remain a
formula.

## Inputs (only where available at inference)

Water temperature (itself unavailable — see `water-temp`), pH,
conductivity/TDS, turbidity, nutrients (N/P), BOD, flow/discharge,
chlorophyll, time-of-day, season. PERN currently has essentially none of
these as validated co-located series.

## Reference data

Calibrated optical/electrochemical DO probes or Winkler titration lab
panels, with water-body id, depth, time, method and QA. PERN canonical
`dO` rows = **0**. External: GEMStat DO records (coverage/access to be
verified), Egyptian NWQMS, literature datasets.

## Baselines

Saturation-based estimate (existing formula) as the weakest baseline;
persistence/seasonal climatology; then regression (RF/GBM) only if
co-located multi-variable panels exist.

## Validation

Leave-one-water-body-out + seasonal holdout; compare against the
saturation formula to prove ML adds information; report bias by
temperature/oxygen regime and low-DO event recall.

## Gate

≥3 water bodies, ≥1 season, paired DO + predictor panel, documented
calibration. Currently unmet. No Arena prompt issued.
