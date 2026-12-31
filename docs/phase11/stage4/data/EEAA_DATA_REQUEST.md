# EEAA Air-Quality Data Request Package — 2023–2025 Station Measurements & Metadata

# 🚫 DRAFT — NOT APPROVED — DO NOT SEND 🚫

| Control field | Value |
|---|---|
| Document status | **DRAFT TEMPLATE prepared by Stage 4 W2 (research sub-agent), 2026-12-31** |
| Send status | **NOT SENT. No email, form, API call or other external communication was made.** |
| Intended recipient | Egyptian Environmental Affairs Agency (EEAA), **eeaa@moenv.gov.eg** (verify before sending — see §I.1) |
| Intended sender | **[SENDER FULL NAME]**, **[TITLE]**, **[ORGANISATION / UNIVERSITY / COMPANY]** — must be completed by a real authorised person |
| Owner before send | **[PROJECT LEAD / AUTHORISED SIGNATORY]** |
| Companion document | `docs/phase11/stage4/data/EGYPT_AIR_QUALITY_EXPANSION.md` (inventory, evidence and internal acquisition plan) |
| Evidence baseline | `docs/phase11/data/egypt/EGYPT_DATA_SOURCE_CATALOGUE.md` (Stage 3 W2, 2026-12-30) and two EEAA pages re-fetched 2026-12-31 (§H) |

> **How this package is meant to be used.** It contains a copy-ready English
> email (§2) plus detailed appendices (§A–§I) that can either be attached as a
> PDF/DOCX or pasted below the email. Before sending, a human owner must (1)
> fill every `[BRACKETED PLACEHOLDER]`, (2) confirm the recipient address and
> any required portal/form route, (3) attach institutional letterhead or a
> signed PDF if appropriate, and (4) record the send in the project log. The
> agent that drafted this file has no authority to send it and will not do so.

---

## 1. Request summary (for quick review)

We respectfully request, for **non-commercial scientific research and
environmental modelling**, access to:

1. **Station metadata** for the EEAA National Ambient Air Monitoring Network
   (the official current total is **120 stations**), including station
   identifiers, names (English and/or Arabic), governorate/region, site type,
   coordinates and datum, elevation, inlet height, instrument
   manufacturer/model/method, operating dates and current status.
2. **Air-pollutant concentration time series, 1 January 2023 – 31 December
   2025**, at the finest available resolution and as hourly/daily aggregates,
   for **PM2.5, PM10, NO₂ (and NO/NOx if available), O₃, CO and SO₂**, in
   native units with unit definitions.
3. **Averaging-period definitions** (e.g. 1-hour, 8-hour, 24-hour) and
   timestamp conventions.
4. **Quality-assurance / quality-control documentation and per-record flags**
   (validation/ratification level, calibration, missing/invalid codes,
   detection limits).
5. **Preferred delivery:** CSV (UTF-8, tidy/long format) plus a metadata/data
   dictionary; a documented API or secure portal download is equally welcome.
6. **Written terms** covering research use, attribution, publication of
   results, and whether raw records may be redistributed.

We are glad to sign a data-use agreement, state the intended methodology, and
share the resulting report/publication with EEAA, consistent with the
researcher condition published on the EEAA reports page.

---

## 2. Copy-ready email

**To:** `eeaa@moenv.gov.eg`
**Cc:** `[CC EMAIL 1]`; `[CC EMAIL 2 — optional]`
**Subject:** Formal research data request — EEAA National Ambient Air Monitoring Network: station metadata and 2023–2025 PM/NO₂/O₃/CO/SO₂ measurements

Dear EEAA Air-Quality Monitoring and Data Team,

My name is **[SENDER FULL NAME]**, **[TITLE]**, at **[ORGANISATION / UNIVERSITY / RESEARCH CENTRE / COMPANY]**, Egypt. **[ONE SENTENCE DESCRIBING THE ORGANISATION AND ITS ENVIRONMENTAL RESEARCH/EDUCATION MANDATE.]** I am writing to respectfully request access to air-quality monitoring data held by the Egyptian Environmental Affairs Agency (EEAA) for a **non-commercial research project on air-quality data coverage, station-based model validation and environmental data infrastructure in Egypt** (the "Project").

We have studied the information published on the EEAA website, including the National Network for Monitoring Ambient Air Pollutants page, which currently describes **120 monitoring stations** distributed as Greater Cairo 55, Alexandria 10, Delta 21, Upper Egypt 25, and Sinai & Canal cities 9, across industrial, urban/residential, traffic, reference, mixed-activity and mobile site types. We also note the published list of monitored pollutants (nitrogen oxides/NO₂, sulphur dioxide, particulate matter below 10 µm, carbon monoxide and ozone). We would be grateful for data that allow our research to use these national reference observations correctly and with proper attribution.

### 2.1 Data requested

**(a) Station metadata.** For every station in the National Ambient Air Monitoring Network — including stations added, renamed, relocated or retired during 2023–2025, and the two mobile stations where feasible — please provide the fields listed in **Appendix A**: official station ID and name (English and/or Arabic), governorate and region, site classification, latitude/longitude and coordinate datum, elevation, inlet height, measured parameters, instrument manufacturer/model/serial and measurement principle, calibration information, commissioning/retirement dates, and operational status.

**(b) Pollutant measurements.** For **1 January 2023 through 31 December 2025**, please provide concentration time series at the **finest resolution routinely stored** (for example continuous-analyser averages), together with the standard **hourly and daily aggregates**, for:

- **PM2.5** (fine particulate matter), µg/m³;
- **PM10** (particulate matter below 10 µm), µg/m³;
- **NO₂** (nitrogen dioxide), µg/m³ — and **NO / NOx** if routinely available;
- **O₃** (ozone), µg/m³;
- **CO** (carbon monoxide), mg/m³ or ppm as stored;
- **SO₂** (sulphur dioxide), µg/m³.

If PM2.5 is not measured at all stations, please provide it for the stations where it is available and indicate the parameter list per station. If data before 2023 or after 2025 are readily available, we would welcome them, but our formal request is scoped to 2023–2025.

**(c) Averaging and time conventions.** Please provide the averaging periods used for each reported parameter (for example 1-hour means; 8-hour rolling means for CO/O₃; 24-hour means for PM and SO₂), the statistic used (mean/maximum), the timestamp convention (period start vs period end; local time and UTC offset), and any daylight-saving convention applied.

**(d) QA/QC and documentation.** Please provide the QA/QC manual or summary, calibration and traceability information, the data-validation/ratification workflow, per-record quality flags, missing/invalid data codes, instrument detection limits and uncertainty information, and any known station relocations, instrument changes or data gaps during the requested period.

**(e) Format and delivery.** Our preferred format is **CSV in UTF-8, one row per station–parameter–timestamp (tidy/long format)**, accompanied by a machine-readable station metadata table and a data dictionary. Excel files, a secure download link, or read-only API/portal credentials are equally acceptable. A proposed file layout is in **Appendix E**. We can adapt to EEAA's standard data-release format.

### 2.2 Use, attribution and protection

The data will be used solely for **[non-commercial scientific research / university teaching / thesis work — select and complete]** by the named Project team. We will:

1. store raw data in access-controlled research storage and not share accounts;
2. **not redistribute, republish or sell the raw station-level data** unless EEAA grants written permission;
3. attribute EEAA as the source in every publication, report, dashboard or dataset derived from the data, using the wording EEAA specifies (proposed: *"Source: Egyptian Environmental Affairs Agency (EEAA), National Ambient Air Monitoring Network"*);
4. distinguish EEAA reference observations from any model estimates, satellite products or low-cost sensor data in our systems and publications;
5. share the final research report and any resulting paper with EEAA, and acknowledge EEAA's role;
6. delete or return the raw data at the end of the agreed research period if EEAA so requires.

If EEAA operates a standard data-use agreement, research licence or fee schedule, please send it and we will complete it promptly. We are also happy to route this request through any official data-request form or registered-account process EEAA prefers.

### 2.3 Questions where EEAA guidance would be especially valuable

1. Does the network measure **PM2.5**, and at how many stations? The public pollutants page describes PM10 but does not name PM2.5.
2. Can the combined "Sinai & Canal cities" regional total (9 stations) be split by governorate, including **Suez, Ismailia and Port Said**?
3. What is the earliest year of digitally archived hourly data, and what is the typical latency for validated/ratified data?
4. Is there any documented API, open-data portal or registered-researcher data service?
5. Which ambient-air limit values and averaging periods does EEAA currently assess against (Egyptian regulations and/or WHO guidance)?

Thank you for maintaining and sharing this national reference network. We would be glad to provide a short project description, ethics/institutional approval, or any additional documentation, and to take a short call or meeting at your convenience.

Yours faithfully,

**[SENDER FULL NAME]**
**[TITLE]**
**[ORGANISATION / UNIVERSITY / COMPANY]**
Address: **[POSTAL ADDRESS]**
Email: **[SENDER INSTITUTIONAL EMAIL]** · Phone: **[PHONE WITH COUNTRY CODE]**
Project: PERN Environmental Intelligence — Air-Quality Data Coverage & Validation
**[INSTITUTIONAL LETTERHEAD / SIGNATURE BLOCK]**

---

## Appendix A — Station metadata fields requested

One row per station (and per station version if relocated/re-equipped). Fields marked **(required)** are the minimum needed for correct identity and spatial matching; the rest are strongly desired.

| # | Field | Example / allowed values | Why needed |
|---|---|---|---|
| A1 | `station_id` **(required)** | EEAA official code | Stable identity; prevents duplicate/merged records |
| A2 | `station_name_en` | e.g. "…" (do not invent) | Human-readable identity |
| A3 | `station_name_ar` | Arabic official name | Cross-checking with Arabic reports |
| A4 | `governorate` **(required)** | Cairo, Alexandria, Giza, Qalyubia, Dakahlia, … | Regional inventory; splits Canal/Suez/Sinai |
| A5 | `region_label` | Greater Cairo / Alexandria / Delta / Canal / Suez / Upper Egypt / Sinai / … | Matches EEAA regional reporting |
| A6 | `site_type` **(required)** | industrial / urban-residential / traffic / reference / mixed / mobile | Quality classification and representativeness |
| A7 | `latitude` **(required)** | decimal degrees | Spatial matching |
| A8 | `longitude` **(required)** | decimal degrees | Spatial matching |
| A9 | `coordinate_datum` / EPSG | WGS84 / Egyptian datum / … | Avoid coordinate shifts |
| A10 | `elevation_m_asl` | metres above mean sea level | Elevation/representativeness |
| A11 | `inlet_height_m` | metres above ground/roof | Sampling representativeness |
| A12 | `parameters_measured` | PM2.5, PM10, NO₂, NO, O₃, CO, SO₂, met, … | Per-station pollutant availability |
| A13 | `instrument_manufacturer` | per station | Method/QA context |
| A14 | `instrument_model` | per station | Comparability |
| A15 | `instrument_serial` | per station (if shareable) | Audit trail |
| A16 | `measurement_principle` | e.g. beta attenuation, TEOM, chemiluminescence, NDIR, UV photometry, DOAS | Method uncertainty and unit handling |
| A17 | `calibration_frequency_and_standard` | e.g. zero/span schedule, traceable standard | QA assessment |
| A18 | `commissioning_date` | YYYY-MM-DD | Record start |
| A19 | `retirement_date` / relocation history | date + reason | Breaks in series |
| A20 | `operational_status` | operating / intermittent / retired / mobile | Current inventory |
| A21 | `mobile_route_or_area` | for the 2 mobile stations | Mobile data are not fixed-point series |
| A22 | `metadata_notes` | free text | Local conditions, nearby sources, security restrictions |

## Appendix B — Measurements, units, resolution and period

| Parameter | Requested native unit(s) | Finest resolution requested | Standard aggregates | Period |
|---|---|---|---|---|
| PM2.5 | µg/m³ | finest stored (continuous) | hourly mean; daily (24 h) mean | 2023-01-01 → 2025-12-31 |
| PM10 | µg/m³ | finest stored | hourly mean; daily (24 h) mean | same |
| NO₂ | µg/m³ (or ppb + conversion) | finest stored | hourly mean; daily mean | same |
| NO / NOx (if available) | µg/m³ or ppb | finest stored | hourly mean | same |
| O₃ | µg/m³ (or ppb) | finest stored | hourly mean; daily max 8-h mean | same |
| CO | mg/m³ (or ppm) | finest stored | hourly mean; daily max 8-h mean | same |
| SO₂ | µg/m³ (or ppb) | finest stored | hourly mean; daily mean | same |
| Meteorology (if co-located; optional) | wind speed m/s, wind direction °, temp °C, RH %, pressure hPa, precipitation mm, solar radiation W/m² | finest stored | hourly | same |

Notes:

- Please provide values in the **native stored unit** and, if possible, a
  column with the unit explicitly repeated per file or per row; do not convert
  on our behalf without documenting the conversion (temperature/pressure basis
  for gas µg/m³↔ppb conversions matters).
- If only **validated daily reports** exist for older periods, daily data are
  still valuable; please indicate where hourly raw data are unavailable.
- If data are reported as **Air Quality Index (AQI/IAQI)** rather than
  concentrations, please also provide the underlying concentrations; index
  values alone cannot support scientific model validation.

## Appendix C — Averaging periods and timestamps

1. For each parameter, state the exact averaging window and statistic
   (instantaneous, 10-min, 1-h mean, 8-h rolling mean, 24-h mean, daily
   maximum, etc.).
2. State whether an hourly timestamp labels the **beginning** or **end** of
   the averaging interval.
3. Provide local time with its UTC offset; if UTC timestamps are also stored,
   include both. State any daylight-saving-time practice used in the archive.
4. For daily values, state the day boundary (local midnight) and the
   completeness rule (minimum valid hours for a daily mean).
5. For rolling 8-hour statistics (CO, O₃), state whether the series contains
   the rolling values or only the daily maximum.

## Appendix D — QA/QC documentation and flags requested

1. QA/QC manual or summary document, including calibration, zero/span checks,
   flow checks, filter handling (PM), gas calibration standards and
   traceability.
2. Data validation levels (e.g. raw / preliminary / validated / ratified) and
   whether the 2023–2025 series may still be revised.
3. Per-record quality flag column(s), for example: valid, missing,
   instrument fault, calibration, power/communication outage,
   below detection limit, suspected contamination, invalidated.
4. Missing-value and invalid-value codes (e.g. `-999`, `NA`) and their exact
   meanings.
5. Detection limits and measurement uncertainty by method/station where
   available.
6. Known events affecting the series: station relocations, inlet changes,
   instrument replacements, construction, exceptional dust or fire events.
7. Any audit/comparison studies, inter-calibration exercises or published
   annual air-quality reports that describe network performance.

## Appendix E — Preferred file / API format (proposal; EEAA standard takes precedence)

**Option 1 — CSV bundle (preferred for a file release):**

```
eeaa_air_quality_2023_2025/
  stations.csv                 # Appendix A fields, one row per station
  measurements.csv             # tidy/long: one row per station-param-time
  data_dictionary.csv          # every column, type, unit, allowed values
  qa_flags.csv                 # flag code -> meaning (or columns in measurements)
  README.md / README.pdf       # period, timezone, averaging, contacts, citation
  SHA256SUMS.txt               # optional integrity checksums
```

`measurements.csv` columns (illustrative):

```
station_id,station_name,governorate,parameter,value,unit,
observed_at_local,utc_offset_hours,observed_at_utc,
averaging_period,statistic,quality_flag,validation_level,source_file
```

- UTF-8 encoding; comma-separated; quote text fields; ISO-8601 timestamps.
- One file per parameter or per year is fine if a single file is too large.
- Please avoid PDF-only tables for time series if a tabular export exists.

**Option 2 — API / portal / database access:**

- Base URL and authentication method (API key, token, IP allow-list, account);
- endpoints or query parameters for stations, parameters and date ranges;
- rate limits and permitted use;
- a machine-readable data dictionary.

**Option 3 — Secure transfer:** download link, SFTP or encrypted archive;
please state expiry and any password channel (send passwords separately from
the data link).

## Appendix F — Licensing, attribution and permitted use (terms requested)

We ask EEAA to confirm the following in the release email or a data-use
agreement; this is a request for terms, not a claim that such terms already
exist:

1. **Permitted use:** non-commercial research, education and publication of
   scientific results, including machine-learning model training and
   validation.
2. **Attribution:** requested citation/acknowledgement wording; proposed
   default: *"Data source: Egyptian Environmental Affairs Agency (EEAA),
   National Ambient Air Monitoring Network."*
3. **Raw-data redistribution:** whether the raw CSV/API records may be stored
   in the Project's access-controlled research repository and shared with
   named collaborators, and whether any public redistribution is permitted.
   We will **not** publicly redistribute raw records without written permission.
4. **Derived works:** permission to publish aggregated statistics, charts,
   model outputs and excerpts needed for reproducible research, with
   attribution and without implying EEAA endorsement of the model.
5. **Duration:** retention period for the research copy; return/deletion on
   request.
6. **Fees:** whether any processing, media or licensing fee applies.
7. **Accuracy note:** whether EEAA requires a disclaimer that validated/ratified
   data supersede preliminary releases.

## Appendix G — Specific open questions (consolidated)

1. Is **PM2.5** measured by the network? At which stations, since when, and by
   which method?
2. Can the **Sinai & Canal cities (9)** total be split by governorate
   (Suez, Ismailia, Port Said, North/South Sinai)?
3. What is the digital archive start year, and are hourly values available for
   the full 2023–2025 period at all 120 stations?
4. Do stations measure **NO/NOx, CO and SO₂** at the same sites as PM, or are
   gas analyzers restricted to traffic/industrial stations?
5. What are the current Egyptian ambient-air limit values and required
   averaging periods, and are these published in a regulation EEAA can share?
6. Does EEAA offer a registered-researcher portal, API or standing data-sharing
   agreement?
7. Are the two **reference** stations (currently shown in the Sinai & Canal
   bucket) part of an international network or co-located with AERONET/EMA
   sites?
8. Can EEAA share the station **coordinates** even if the time series release
   requires a longer agreement? Coordinates alone would substantially improve
   spatial matching.

## Appendix H — Verified basis for this request (no invented facts)

The request references only figures and pages verified in this project's
research trail:

- EEAA network page (fetched 2026-12-31):
  <https://www.eeaa.gov.eg/Topics/77/25/Details> and canonical child
  <https://www.eeaa.gov.eg/Topics/77/25/40/Details> — **120 stations**;
  regional totals 55 / 10 / 21 / 25 / 9; site-type totals 20 industrial,
  63 urban-residential, 11 traffic, 2 reference, 22 mixed, 2 mobile; no public
  data table, API or station list on the page.
- EEAA pollutants page (fetched 2026-12-31):
  <https://www.eeaa.gov.eg/Topics/77/25/41/Details> — NO₂/NOx, SO₂, PM10, CO,
  O₃ described; PM2.5 not named.
- EEAA reports/guides gate:
  <https://www.eeaa.gov.eg/QualityReport/Index> — downloads require
  registration (name, organisation, phone, email, password, purpose, captcha);
  the page asks researchers to send final reports/papers to
  **eeaa@moenv.gov.eg**.
- EEAA contact page (confirm address/route before sending):
  <https://www.eeaa.gov.eg/ContactUs/Index>.
- Internal evidence document:
  `docs/phase11/data/egypt/EGYPT_DATA_SOURCE_CATALOGUE.md` §4.5 and §10 P0
  (Stage 3 W2, 2026-12-30), and
  `docs/phase11/stage4/data/EGYPT_AIR_QUALITY_EXPANSION.md`.

No EEAA station names, IDs, coordinates, instruments, historical depths or
data volumes are claimed in this package beyond the aggregate figures above;
everything else is requested as information from EEAA.

## Appendix I — Send checklist and response intake

### I.1 Before sending (human owner)

- [ ] Replace **every** `[BRACKETED PLACEHOLDER]`; remove this checklist if the
      package is sent as a clean letter, or keep appendices as an attachment.
- [ ] Confirm `eeaa@moenv.gov.eg` via <https://www.eeaa.gov.eg/ContactUs/Index>
      or the current reports page; record the verification date.
- [ ] Decide route: direct email vs official contact form vs registered portal
      account; if a form is used, paste §2 and attach the appendices.
- [ ] Attach letterhead/signed PDF if required by the sender's organisation.
- [ ] Confirm the sender is authorised to make the use/retention commitments in
      §2.2 and Appendix F; adjust them to the organisation's policy.
- [ ] Do **not** attach any API keys, `.env` files, tokens or internal database
      credentials.
- [ ] Log the planned send in the Stage-4 progress/ledger with date, sender,
      recipient and attachments. **The W2 sub-agent does not send.**

### I.2 When a response or dataset arrives

- [ ] Record sender, date, channel, scope and any agreement/licence terms.
- [ ] Save the original files read-only under the project's raw-data area with
      source provenance (do not overwrite or "clean" originals).
- [ ] Verify checksums if provided; count stations/parameters/date coverage
      against Appendices A–D and report gaps back to EEAA politely.
- [ ] Register each station through the project's station-registry workflow
      with `provider = 'eeaa'`, the source document/agreement reference,
      coordinates and QA metadata; do not auto-merge with OpenAQ/WAQI/SC
      records by name or proximity.
- [ ] Preserve native units and averaging periods; map to canonical units only
      through reviewed conversion rules; keep QA flags.
- [ ] Treat EEAA records as expected **Class A/B regulatory labels** after QA
      review; never mix them with model/grid products or IAQI index values.
- [ ] If EEAA provides an API/portal, document it with the agreement and probe
      it read-only before writing any adapter; do not guess endpoints.

---

*End of DRAFT package. This file is a documentation artifact in the PERN-Clean
repository. It was created on 2026-12-31 by the Stage 4 W2 research worker; no
external message was transmitted and no commitment was made on EEAA's or the
sender's behalf.*
