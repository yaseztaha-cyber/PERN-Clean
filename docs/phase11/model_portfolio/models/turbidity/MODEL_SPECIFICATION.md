# turbidity — Turbidity Estimation

- **Model ID:** `turbidity`
- **Target:** turbidity, NTU (or FNU for ISO 7027 instruments)
- **Domain:** water
- **Type:** `environmental_regression` / optical proxy calibration
- **Related existing:** Tier-4 `vtb` is **disabled** (TDS/DO/pH
  correlation is not a defensible turbidity model).
- **Class:** **C — research-only** · **Status:** `DATA_INSUFFICIENT`

## Scientific restriction

Turbidity is an **optical** property (light scattering). It cannot be
identified from dissolved-solids/chemistry variables without a
site-specific calibrated relationship, and TDS is not a turbidity proxy.
A defensible ML path requires either (a) optical/backscatter features
(e.g. Sentinel-2 water reflectance bands with in-situ calibration) or
(b) co-located probe turbidity + ancillary water-quality series.

## Possible remote path (research)

Sentinel-2 surface reflectance → turbidity regression for inland/coastal
water, calibrated against in-situ NTU/FNU measurements. PERN has
Sentinel raster infrastructure but **no in-situ turbidity labels**, so
this cannot be validated for Egypt now.

## Reference data

In-situ turbidity with instrument method (EPA 180.1 vs ISO 7027),
water-body id, depth, time; or published regional algorithms with local
validation. PERN canonical turbidity rows = **0**.

## Baselines

Single-band/band-ratio empirical algorithms (e.g. red/NIR ratio) before
any ML; climatology.

## Validation

Group by water body; hold out dates and water bodies; report NTU/FNU
regime-stratified error and high-turbidity event detection.

## Gate

Co-located in-situ turbidity + features across ≥2 water bodies and
seasons. Unmet. No Arena prompt; `vtb` stays disabled.
