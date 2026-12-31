# turbidity — Data Readiness

- Canonical turbidity rows: **0**; `vtb` estimator disabled by audit.
- Optical features: Sentinel-2 raster plane exists (102 acquisitions) but
  no water-mask/reflectance extraction pipeline for water bodies and no
  in-situ labels.
- External reference: GEMStat turbidity coverage UNKNOWN; research
  datasets possible but not Egypt-validated.

**Verdict:** `DATA_INSUFFICIENT`. Missing: in-situ NTU/FNU labels with
method + water-body identity, and (for the remote path) water-reflectance
feature extraction.
