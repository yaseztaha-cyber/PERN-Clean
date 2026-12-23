# Dataset feasibility - Sensor.Community PM on pern_clean_dev

Generated: 2026-12-23T16:13:52.384697+00:00

Profiles: `raw` = everything stored for the source (both sites, both
provenances); `real` = provenance `external_observation` only, the
subset the experiments train on.

| parameter | profile | rows | sites | span h | hour slots | coverage | median gap h | max gap h | gaps >24h | distinct values |
|---|---|---|---|---|---|---|---|---|---|---|
| pm25 | raw | 234 | 2 | 907.88 | 96 | 0.1056 | 0.5 | 320.0 | 6 | 121 |
| pm25 | external_observation_only | 128 | 1 | 763.0 | 85 | 0.1113 | 0.5 | 320.0 | 4 | 120 |
| pm10 | raw | 234 | 2 | 907.88 | 96 | 0.1056 | 0.5 | 320.0 | 6 | 126 |
| pm10 | external_observation_only | 128 | 1 | 763.0 | 85 | 0.1113 | 0.5 | 320.0 | 4 | 125 |

## Sites (raw)

- pm25 @ 30.008, 31.424: n=128, span 2026-11-21 23:00:03.395000 -> 2026-12-23 18:00:03.995000, distinct=120, provenance={'external_observation': 128}
- pm25 @ 30.0444, 31.2357: n=106, span 2026-11-15 22:07:05.389000 -> 2026-12-05 14:36:10.026000, distinct=1, provenance={'unknown': 106}
- pm10 @ 30.008, 31.424: n=128, span 2026-11-21 23:00:03.395000 -> 2026-12-23 18:00:03.995000, distinct=125, provenance={'external_observation': 128}
- pm10 @ 30.0444, 31.2357: n=106, span 2026-11-15 22:07:05.389000 -> 2026-12-05 14:36:10.026000, distinct=1, provenance={'unknown': 106}

## Leakage / validity risks

- observed_at is NULL for every sensor_community row, so the ingestion timestamp is used as observation time: late/clock-skewed ingestion would reorder the series (unverifiable from the data alone).
- One site (30.0444, 31.2357) has provenance 'unknown' with constant placeholder values (pm25=43.5, pm10=65); training on it would fit a constant. The experiment scripts filter provenance=external_observation.
- The real station appears under two longitudes (31.424 pm-bearing, 31.426 temperature/pressure only); features are pooled per site.
- model_lab._site_frames floors timestamps to the hour and averages all observations inside that hour, so the origin value includes the rest of the origin hour (effective issue time = end of hour). With horizon>=1 the target hour never overlaps the origin hour, but a horizon=0 experiment would leak the target into its own feature.
- Multi-day gaps + row-quantile splits can place calibration/test inside a gap; the split is still strictly chronological, never random.
- Single site: site lat/lon features are constant, so no spatial generalization can be measured and geographic holdout is empty.

## Conclusion

Feasible for a negative-result audit only: one real site, 11.1% of hourly slots observed over 763 h, max gap 320 h, median gap 0.5 h. The locked-test split has at most 8 rows. No credible model can be trained or validated on this series; model_registry stays empty.
