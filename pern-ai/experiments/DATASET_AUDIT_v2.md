# Dataset audit v2 - pern_clean_dev + local CSVs

Generated: 2026-12-23T18:28:45.848243+00:00

The earlier Sensor.Community audit (`DATASET_FEASIBILITY.md`) is kept unchanged; this file re-queries the live DB and adds the local datasets.

## Database sources (read-only)

| source | rows | sites | span | median gap h | max gap h | provenance |
|---|---|---|---|---|---|---|
| cams | 96 | 1 | 2026-11-15 22:07:12.863000 -> 2026-12-05 14:36:10.925000 | 0.005 | 257.69 | unknown:96 |
| nasa_firms | 100 | 0 | 2026-11-15 22:07:06.318000 -> 2026-12-05 14:36:10.032000 | 0.004 | 257.69 | unknown:100 |
| open_meteo | 1 | 1 | 2026-12-24 02:00:00 -> 2026-12-24 02:00:00 | None | None | forecast:1 |
| openaq | 106 | 1 | 2026-11-15 22:07:04.940000 -> 2026-12-05 14:36:09.944000 | 0.004 | 256.69 | unknown:106 |
| power | 226 | 1 | 2026-11-13 00:00:00 -> 2026-12-23 02:00:00 | 0.0 | 312.0 | external_observation:98, unknown:128 |
| sensor_community | 245 | 3 | 2026-11-15 22:07:05.389000 -> 2026-12-23 20:04:52.337000 | 0.499 | 320.0 | unknown:106, external_observation:139 |
| sentinel_5p | 222 | 1 | 2026-11-13 23:00:00 -> 2026-12-24 01:00:00 | 0.0 | 312.0 | external_observation:96, unknown:126 |
| waqi | 114 | 1 | 2026-11-15 22:07:04.790000 -> 2026-12-05 14:36:09.938000 | 0.008 | 255.94 | unknown:114 |

Parameters and units:

- cams.no2: n=96, units=['ppb'], range 37.0..37.0, distinct=1, sentinel(-999)=0
- cams.o3: n=96, units=['ppb'], range 34.0..34.0, distinct=1, sentinel(-999)=0
- cams.pm10: n=96, units=['ug/m3'], range 79.0..79.0, distinct=1, sentinel(-999)=0
- cams.pm25: n=96, units=['ug/m3'], range 51.0..51.0, distinct=1, sentinel(-999)=0
- cams.so2: n=96, units=['ppb'], range 11.0..11.0, distinct=1, sentinel(-999)=0
- nasa_firms.acq_date: n=100, units=['unspecified'], range 2026.0..2026.0, distinct=1, sentinel(-999)=0
- nasa_firms.brightness: n=100, units=['K'], range 301.08..397.14, distinct=98, sentinel(-999)=0
- nasa_firms.confidence: n=100, units=['unspecified'], range 0.04..0.99, distinct=67, sentinel(-999)=0
- nasa_firms.frp: n=100, units=['MW'], range 1.49..46.58, distinct=98, sentinel(-999)=0
- open_meteo.precipitation: n=1, units=['mm'], range 0.0..0.0, distinct=1, sentinel(-999)=0
- open_meteo.temperature: n=1, units=['C'], range 19.2..19.2, distinct=1, sentinel(-999)=0
- open_meteo.temperature_max: n=1, units=['unspecified'], range 26.9..26.9, distinct=1, sentinel(-999)=0
- open_meteo.temperature_min: n=1, units=['unspecified'], range 13.6..13.6, distinct=1, sentinel(-999)=0
- openaq.co: n=106, units=['ppb'], range 470.0..470.0, distinct=1, sentinel(-999)=0
- openaq.no2: n=106, units=['ppb'], range 37.0..37.0, distinct=1, sentinel(-999)=0
- openaq.o3: n=106, units=['ppb'], range 34.0..34.0, distinct=1, sentinel(-999)=0
- openaq.pm10: n=106, units=['ug/m3'], range 79.0..79.0, distinct=1, sentinel(-999)=0
- openaq.pm25: n=106, units=['ug/m3'], range 51.0..51.0, distinct=1, sentinel(-999)=0
- openaq.so2: n=106, units=['ppb'], range 11.0..11.0, distinct=1, sentinel(-999)=0
- power.humidity: n=226, units=['%'], range -999.0..51.99, distinct=3, sentinel(-999)=220
- power.precipitation: n=226, units=['mm', 'unspecified'], range -999.0..3.4, distinct=3, sentinel(-999)=220
- power.precipitation_today: n=226, units=['unspecified'], range -999.0..3.4, distinct=3, sentinel(-999)=220
- power.temperature: n=226, units=['C'], range -999.0..26.0, distinct=3, sentinel(-999)=220
- power.temperature_max: n=226, units=['unspecified'], range -999.0..31.2, distinct=3, sentinel(-999)=220
- power.temperature_min: n=226, units=['unspecified'], range -999.0..19.8, distinct=3, sentinel(-999)=220
- power.wind_speed: n=226, units=['m/s', 'unspecified'], range -999.0..5.23, distinct=4, sentinel(-999)=220
- sensor_community.humidity: n=106, units=['%'], range 40.16..69.62, distinct=104, sentinel(-999)=0
- sensor_community.pm10: n=237, units=['ug/m3'], range 0.0..721.65, distinct=129, sentinel(-999)=0
- sensor_community.pm25: n=237, units=['ug/m3'], range 0.0..410.55, distinct=123, sentinel(-999)=0
- sensor_community.pressure: n=114, units=['hPa'], range 1000.0..98915.41, distinct=22, sentinel(-999)=0
- sensor_community.temperature: n=114, units=['C'], range 22.01..29.94, distinct=106, sentinel(-999)=0
- sentinel_5p.aerosol_index: n=222, units=['unspecified'], range 0.06..0.21, distinct=12, sentinel(-999)=0
- sentinel_5p.ch4: n=215, units=['ppb'], range 1477.0..2750.87, distinct=26, sentinel(-999)=0
- sentinel_5p.co: n=222, units=['ppb'], range 191.17..815.29, distinct=30, sentinel(-999)=0
- sentinel_5p.no2: n=222, units=['ppb'], range 14.14..46.34, distinct=29, sentinel(-999)=0
- sentinel_5p.o3: n=222, units=['ppb'], range 0.51..44.0, distinct=24, sentinel(-999)=0
- sentinel_5p.pm10: n=222, units=['ug/m3'], range 28.6..137.2, distinct=24, sentinel(-999)=0
- sentinel_5p.pm25: n=222, units=['ug/m3'], range 17.0..88.6, distinct=26, sentinel(-999)=0
- sentinel_5p.so2: n=222, units=['ppb'], range 9.01..53.73, distinct=30, sentinel(-999)=0
- waqi.aqi: n=114, units=['unspecified'], range 92.0..92.0, distinct=1, sentinel(-999)=0
- waqi.co: n=114, units=['ppb'], range 470.0..470.0, distinct=1, sentinel(-999)=0
- waqi.humidity: n=114, units=['%'], range 67.0..67.0, distinct=1, sentinel(-999)=0
- waqi.no2: n=114, units=['ppb'], range 37.0..37.0, distinct=1, sentinel(-999)=0
- waqi.o3: n=114, units=['ppb'], range 34.0..34.0, distinct=1, sentinel(-999)=0
- waqi.pm10: n=114, units=['ug/m3'], range 79.0..79.0, distinct=1, sentinel(-999)=0
- waqi.pm25: n=114, units=['ug/m3'], range 51.0..51.0, distinct=1, sentinel(-999)=0
- waqi.pressure: n=114, units=['hPa'], range 1000.0..1019.0, distinct=20, sentinel(-999)=0
- waqi.so2: n=114, units=['ppb'], range 11.0..11.0, distinct=1, sentinel(-999)=0
- waqi.temperature: n=114, units=['C'], range 22.8..22.8, distinct=1, sentinel(-999)=0
- waqi.wind: n=114, units=['kmh'], range 1.0..20.0, distinct=20, sentinel(-999)=0

Table counts: external_readings=1110, sensor_readings=17, device_readings=1607, virtual_sensors=10, model_registry=0, research_experiments=159.

## Local datasets

| file | provenance | source | rows | sites | span | target miss | median gap d | usable as real evidence |
|---|---|---|---|---|---|---|---|---|
| air_labeled.csv | synthetic | physically-plausible generator | 1904 | 16 | 2026-04-13 00:00:00 -> 2026-08-09 00:00:00 | 0 | 1.0 | NO (synthetic) |
| nwp_era5.csv | external_reanalysis | Open-Meteo ERA5 archive | 17488 | None | None -> None | None | None | yes |
| openaq_labeled.csv | external_observation | OpenAQ v3 sensor measurements | 231 | 4 | 2022-10-03 00:00:00 -> 2023-11-06 00:00:00 | 0 | 1.0 | yes |
| real_history.csv | external_reanalysis | NASA POWER daily point API | 11648 | 16 | 2024-08-10 00:00:00 -> 2026-08-07 00:00:00 | 0 | 1.0 | yes |
| real_history_3y.csv | external_reanalysis | NASA POWER daily point API | 17488 | 16 | 2023-08-11 00:00:00 -> 2026-08-07 00:00:00 | 0 | 1.0 | yes |
| real_history_5y.csv | external_reanalysis | NASA POWER daily point API | 29168 | 16 | 2021-08-11 00:00:00 -> 2026-08-07 00:00:00 | 0 | 1.0 | yes |
| real_labeled.csv | external_reanalysis | NASA POWER daily point API | 1888 | 16 | 2026-04-12 00:00:00 -> 2026-08-07 00:00:00 | 0 | 1.0 | yes |

## Leakage / validity notes

- external_readings.observed_at is NULL for most sources, so the ingestion timestamp is the observation time (late ingestion reorders the series).
- external_readings has placeholder/backfill sites with provenance 'unknown' and constant values (e.g. sensor_community pm25=43.5, pm10=65); they are reported, never trained on.
- The real Sensor.Community station appears under two longitudes (pm-bearing 31.424 and temperature/pressure-only 31.426).
- Local real_*.csv files are LABELED: target = the NEXT day's T2M at the same site (fraction ~1.0 in the audit), so the shipped target column must be dropped at origin or it leaks the future.
- openaq_labeled.csv is labeled with next-day PM2.5; it has no weather features (temperature/humidity/wind are all NaN) and two 'Cairo' entries can resolve to the same OpenAQ station.
- data/nwp_era5.csv is a reanalysis for the target date, not an issued forecast: using it at the target date leaks the outcome.
- data/air_labeled.csv is SYNTHETIC (generated), so it is excluded from real-evidence experiments.
