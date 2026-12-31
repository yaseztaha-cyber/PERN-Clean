# Atlas 2.0 — Cartography & Basemap Guidelines (W3)

- **Owner:** W3 Basemap & Cartography Specialist
- **Date:** 2026-12-31
- **Status:** First durable deliverable; endpoint facts live-verified this cycle
- **Code:** `pern-frontend/src/components/atlas2/styles/basemapCatalog.ts`, `…/styles/colorRamps.ts`
- **Tests:** `pern-frontend/src/__tests__/atlas2-cartography.test.ts` — **49/49 passing** (`npx vitest run src/__tests__/atlas2-cartography.test.ts`, vitest 2.1.9)
- **Scope rule:** W3 adds docs + isolated style-spec/color TS only. No installs, no edits to `App.tsx` or existing pages, no changes to other workers' files.

> **Evidence tags (per `ATLAS_2_EXECUTION.md`):**
> **VERIFIED** = checked against a live endpoint, installed package, or repository file on 2026-12-31 ·
> **PROPOSED** = cartographic/engineering recommendation not yet locked by a product decision ·
> **UNVERIFIED** = plausible but not checked this cycle ·
> **BLOCKED** = cannot verify without credentials/access.

---

## 0. TL;DR — decisions Atlas 2.0 should build against

| Need | Choice | Why |
|---|---|---|
| Default street basemap (MapLibre) | **OpenFreeMap Liberty** vector style | Free, no key, unlimited views, OSM data, Arabic-capable tiles+glyphs; style URL `https://tiles.openfreemap.org/styles/liberty` **VERIFIED** |
| Street fallback / current Leaflet parity | **OSM Standard raster** `https://tile.openstreetmap.org/{z}/{x}/{y}.png` | Already used by 7 existing pages; Arabic labels visually verified; fair-use policy limits production scale |
| Light science basemap | **OpenFreeMap Positron** or inline **`MINIMAL_SCIENCE_STYLE`** | Quiet, low-layer-count, overlay-first; inline style has zero external style-JSON dependency beyond OFM tiles/glyphs |
| Dark science basemap | **OpenFreeMap Dark** (or **Esri Dark Gray Canvas** Base+Reference, already used in `Explorer.tsx`) | Dark surfaces make glowing rasters/points legible; Esri option is terms-restricted |
| Terrain | **OpenTopoMap** raster to **z17**; **Esri World Shaded Relief** to **z13** | Contours/hillshade for field/agri context; both verified live |
| Satellite | **Esri World Imagery** (`{z}/{y}/{x}` order) | Best free-ish global imagery with attribution; **terms-restricted**, practical ceiling ~z19 in sampled Cairo coverage; no offline export |
| Minimal reference / Env analysis | Inline **`MINIMAL_SCIENCE_STYLE`** / **`ENV_ANALYSIS_STYLE`** | Project-owned v8 style objects; labels-on vs labels-off; bound to the scientific color ramps |
| Arabic labels | Data + glyphs ready; **custom `name:ar` expression + MapLibre RTL plugin required** for Arabic-first vector maps | Default OFM styles are Latin+non-Latin bilingual, not Arabic-first; OSM raster already renders Arabic |
| Secrets | **No API keys in client code or bundle** | Use keyless free providers or a backend proxy; `VITE_*` variables are public and must never hold secrets |

---

## 1. Verification method & evidence base

On 2026-12-31 the W3 worker, operating from `pern-frontend`, performed read-only checks:

1. Fetched OpenFreeMap marketing/quick-start/TOS pages and the five default style JSONs (`liberty`, `bright`, `positron`, `dark`, `fiord`) — all HTTP 200. `/styles/3d` returned **404** (the homepage "3D" entry is a demo/feature, not a style id).
2. Fetched the OFM planet **TileJSON** (`https://tiles.openfreemap.org/planet`) and enumerated `vector_layers[].fields`.
3. Downloaded and decoded OFM glyph PBF ranges with a dependency-free protobuf reader (font stack name + glyph ids).
4. Requested representative raster tiles from OSM, OpenTopoMap and Esri; inspected ambiguous tiles as images; probed service `MapServer?f=json` metadata for LOD ranges and copyright strings.
5. Read the installed `maplibre-gl@5.24.2` type definitions for RTL plugin support.
6. Grepped the existing frontend for current tile usage and read `src/lib/units.ts`, `src/lib/epa-standards.ts`, and `pern-backend/services/map-layer-registry.js` to align units, breakpoints and existing legends.

No map tiles were bulk-downloaded; only a handful of verification tiles were requested with an identifiable User-Agent.

---

## 2. The two basemap families

Atlas 2.0 deliberately separates **reference cartography** from **analysis cartography**. Mixing the two is the most common way environmental dashboards become unreadable.

### 2.1 Family A — Street & terrain (`street-terrain`)

General-purpose reference maps whose job is orientation: roads, settlements, terrain shape, imagery. They carry their own strong visual identity and are used for:

- area/field/device location context and deep-links from Area Intelligence;
- agriculture field boundaries, access roads and terrain;
- satellite/ground-truth inspection;
- public-facing Atlas views where users expect a familiar map.

Members in the catalog: `ofm-liberty`, `ofm-bright`, `osm-standard-raster`, `opentopomap-raster`, `esri-world-imagery`, `esri-world-shaded-relief`, `ofm-fiord`.

**Rule:** when a data overlay (raster, heat, choropleth) is the primary subject, do **not** put Liberty/OpenTopoMap at full opacity beneath it. Switch to Family B or reduce the reference layer opacity.

### 2.2 Family B — Scientific & environmental (`scientific-environmental`)

Overlay-first maps whose job is to make the **data layer** the subject. They are low-saturation, label-restrained and paired with the ramps in `colorRamps.ts`. Used for:

- AQ/meteorological interpolated surfaces and sensor heatmaps;
- NDVI/soil/raster analysis and difference rasters;
- multi-layer environmental comparison and print/export figures;
- dark-mode operation centers.

Members: `ofm-positron`, `ofm-dark`, `esri-dark-gray-canvas`, `minimal-science`, `env-analysis`.

**Rule:** the basemap must never share a hue with the data ramp in a way that creates false classes (e.g. green vegetation under a green NDVI ramp). Prefer the neutral inline styles or Positron for classified environmental surfaces.

### 2.3 Selection matrix

| Atlas task | Basemap | Data coloring |
|---|---|---|
| Sensor point map, city scale | `ofm-liberty` (or OSM raster today) | AQI class ramp for PM; neutral markers otherwise |
| PM₂.₅/PM₁₀/NO₂/O₃ interpolated surface | `minimal-science` / `ofm-positron` | EPA class ramps (step) or viridis CB ramp (linear) |
| Temperature / humidity / radiation field | `minimal-science` (light) or `ofm-dark` | `met-*` ramps |
| NDVI / crop health | `env-analysis` or `ofm-positron` | `veg-ndvi` (matches existing registry legend) |
| Soil moisture / SoilGrids texture | `env-analysis` | `soil-moisture-vwc` / `soil-texture-pct` |
| Field boundary + terrain/access | `opentopomap-raster` (≤z17) | field polygons only |
| Satellite visual validation | `esri-world-imagery` + labels overlay | none / field outlines |
| Dark operations dashboard | `ofm-dark` or `esri-dark-gray-canvas` | bright/CB ramps; dark no-data swatch |
| Print / report figure | `minimal-science` or `env-analysis` | CB-safe ramps; explicit legend + units + no-data |

---

## 3. Style catalogue

All entries are typed in `basemapCatalog.ts` (`BasemapCatalogEntry`) and covered by `atlas2-cartography.test.ts`. Zoom numbers below are **native/verified** ceilings; vector styles overzoom client-side.

### 3.1 Summary table

| Catalogue role | Catalog id | Provider | Endpoint | Zoom | Arabic labels | License family |
|---|---|---|---|---|---|---|
| **Street** (primary) | `ofm-liberty` | OpenFreeMap/OpenMapTiles/OSM | `https://tiles.openfreemap.org/styles/liberty` | 0–14 native (overzoom) | partial — data+glyphs yes, default style bilingual Latin/non-Latin | ODbL data + OFM ToS + MIT style code |
| Street (light alt) | `ofm-bright` | same | `…/styles/bright` | 0–14 | partial | same |
| Street (raster fallback) | `osm-standard-raster` | OSMF | `https://tile.openstreetmap.org/{z}/{x}/{y}.png` | 0–19 **VERIFIED** | **yes** (Cairo z17 visual) | ODbL + OSMF Tile Policy |
| **Light science** | `ofm-positron` | OpenFreeMap | `…/styles/positron` | 0–14 | partial | OFM/ODbL |
| **Dark science** | `ofm-dark` | OpenFreeMap | `…/styles/dark` | 0–14 | partial | OFM/ODbL |
| Dark science (raster alt) | `esri-dark-gray-canvas` | Esri/HERE/Garmin/OSM | Base + Reference `…/Canvas/World_Dark_Gray_{Base,Reference}/MapServer/tile/{z}/{y}/{x}` | 0–19 recommended; LODs to 23 | partial/UNVERIFIED | Esri MLA |
| **Terrain** | `opentopomap-raster` | OpenTopoMap/OSM/SRTM | `https://{a,b,c}.tile.opentopomap.org/{z}/{x}/{y}.png` | 0–17 **VERIFIED** | partial | CC-BY-SA-3.0 + ODbL |
| Terrain relief overlay | `esri-world-shaded-relief` | Esri | `…/World_Shaded_Relief/MapServer/tile/{z}/{y}/{x}` | 0–13 **VERIFIED** | none | Esri MLA |
| **Satellite** | `esri-world-imagery` | Esri/Vantor/Earthstar/GIS community | `…/World_Imagery/MapServer/tile/{z}/{y}/{x}` | 0–19 practical; scheme 0–23 | none (imagery) | Esri MLA; no offline export |
| **Minimal reference** | `minimal-science` | PERN style + OFM tiles | inline `MINIMAL_SCIENCE_STYLE` | source z0–14 | partial (EN-first expression; AR-first provided) | project style; OFM/ODbL data |
| **Env analysis** | `env-analysis` | PERN style + OFM tiles | inline `ENV_ANALYSIS_STYLE` | source z0–14 | labels off by design | same |
| Stylized dark street (bonus) | `ofm-fiord` | OpenFreeMap | `…/styles/fiord` | 0–14 | partial | OFM/ODbL |

### 3.2 Street — OpenFreeMap Liberty (primary), Bright, OSM raster fallback

**OpenFreeMap Liberty — VERIFIED 2026-12-31**
- Style URL: `https://tiles.openfreemap.org/styles/liberty` (HTTP 200, 43,311 bytes).
- Vector source (from style JSON): `openmaptiles` → TileJSON `https://tiles.openfreemap.org/planet`; glyphs `https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf`; sprite `https://tiles.openfreemap.org/sprites/ofm_f384/ofm`.
- TileJSON: TileJSON 3.0.0, `minzoom 0`, `maxzoom 14`, attribution HTML exactly: *OpenFreeMap © OpenMapTiles Data from OpenStreetMap*.
- Layers: 111 (line 67, symbol 25, fill 16, fill-extrusion 1, raster 1, background 1). Liberty is the only OFM default style that renders the `ne2_shaded` Natural Earth raster source (`natural_earth` raster layer, source maxzoom 6).
- **Suitability:** full street/POI/land-use context; the strongest general-purpose MapLibre default.
- **Performance:** heaviest OFM preset; vector PBFs are cached efficiently; MapLibre overzooms z14 tiles beyond z14.

**OpenFreeMap Bright — VERIFIED:** `…/styles/bright` (HTTP 200, 48,762 bytes), 119 layers; lighter visual weight, same source/zoom/license.

**OSM Standard raster — VERIFIED:**
- URL exactly `https://tile.openstreetmap.org/{z}/{x}/{y}.png` (the OSMF policy says other subdomains/hostnames may be withdrawn; the current app's `{s}.tile.openstreetmap.org` works but the canonical no-subdomain URL is preferred).
- Zoom: z19 Cairo tile returned map content (19,815 bytes); z20 returned **HTTP 400** → ceiling z19.
- Arabic labels visually confirmed on Cairo z17 (`شارع أحمد حلمي`, `شارع …`, `6 أكتوبر`).
- **Suitability:** zero-migration fallback — `GlobalSensorMap.tsx:394`, `GlobalSensorsV3.tsx:186`, `RealSensorMap.tsx:170`, `Map.tsx:153`, `PlumeMap.tsx:195`, `Agriculture.tsx:1178,2263` all use OSM raster today (VERIFIED via grep).
- **Performance/policy:** PNG tiles, baked labels, no restyle; community-funded service, no SLA; see §6.1.

### 3.3 Light science — OpenFreeMap Positron + inline Minimal Science

**Positron — VERIFIED:** `…/styles/positron` (HTTP 200, 25,202 bytes), 55 layers, background `rgb(242,243,240)`. Same OFM source/glyphs and z0–14 range. It is the recommended **hosted** light overlay-first style.

**Minimal Science (inline) — VERIFIED as data/spec; runtime render UNVERIFIED in a browser this cycle:**
- Exported as `MINIMAL_SCIENCE_STYLE` from `basemapCatalog.ts`: v8 spec, one vector source (`openmaptiles` TileJSON with attribution embedded), OFM glyphs, 9 layers (background, water, waterway, country/region/disputed boundaries, country/state/place labels).
- Palette: paper `#f6f8fa`, water `#d9e4ec`, country boundary `#8794a3`, region dashed `#b6c0ca`, labels `#46545f/#5d6b78/#52606d` with paper halos.
- Boundary filters follow the **verified** OpenMapTiles `boundary` schema used by Positron (`admin_level` 2 countries, 3–6 subnational, `maritime`, `disputed`).
- **Suitability:** default for choropleth/surface/raster overlays and print.
- **Performance:** 9 layers, no sprite/icons required.

### 3.4 Dark science — OpenFreeMap Dark; Esri Dark Gray Canvas

**OFM Dark — VERIFIED:** `…/styles/dark` (HTTP 200, 20,960 bytes), 47 layers, background `rgb(12,12,12)`. Use the dark no-data swatch `NO_DATA_COLOR_DARK = #3a3f4b` and check ramp luminance contrast.

**Esri Dark Gray Canvas — VERIFIED endpoints/metadata:**
- Base: `https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}` (JPEG).
- Reference labels: `…/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}` (transparent PNG).
- Both advertise 24 LODs (0–23); live copyright: *Esri, HERE, Garmin, (c) OpenStreetMap contributors, and the GIS user community*.
- Already used by `src/pages/Explorer.tsx:309-310` (read-only observation; W3 did not modify it).
- **Cost note:** two raster services = roughly double tile requests; place the Reference layer above data overlays if labels must remain readable.

### 3.5 Terrain — OpenTopoMap + Esri Shaded Relief

**OpenTopoMap — VERIFIED:**
- Tiles: `https://{a|b|c}.tile.opentopomap.org/{z}/{x}/{y}.png` (all three subdomains are valid; catalog lists three explicit URLs for MapLibre).
- Zoom ceiling **17**: z17 Cairo tile returned real cartography (23,607 bytes); the z18 response (4,343 bytes) is an actual rendered tile reading **"max zoom layer = 17"** (visually inspected).
- Attribution (required text from `https://opentopomap.org/about`, fetched 2026-12-31):
  `Map data: © OpenStreetMap contributors, SRTM | Map representation: © OpenTopoMap (CC-BY-SA)`.
- License: map style/tiles **CC-BY-SA-3.0**; OSM data ODbL; SRTM public-domain elevation. Commercial use allowed with attribution + share-alike; embedding in apps is explicitly welcomed as long as the volunteer server is not overloaded. No SLA; the project announced a smaller render server on 2026-01-05 and a backup host.
- Arabic: local-name rendering; Arabic glyph fragments were visible on the inspected Cairo z17 tile but label density was low — systematic Arabic typography **UNVERIFIED**.

**Esri World Shaded Relief — VERIFIED metadata:** `…/World_Shaded_Relief/MapServer`; 14 LODs, last level **13**; copyright `Copyright:(c) 2014 Esri`. Use as a low-zoom relief backdrop/overlay, not a detailed terrain map.

**Clarification:** `ofm-fiord` (HTTP 200, 22,234 bytes, background `#45516E`) is a dark blue-grey **street** style with **zero hillshade layers** (verified in its style JSON). It is not a terrain/contour product.

### 3.6 Satellite — Esri World Imagery

- Tile URL (note Esri REST order is **level/row/column = z/y/x**, unlike OSM z/x/y):
  `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}`
- Service metadata **VERIFIED**: 256 px tiles, 24 LODs (0–23), description: 15 m TerraColor worldwide, Vantor Vivid products (0.3 m select metros, 0.5 m US/W Europe, ~1 m elsewhere) plus community aerial.
- Live `copyrightText`: **"Source: Esri, Vantor, Earthstar Geographics, and the GIS User Community"**.
- Coverage/zoom **VERIFIED by sampling Cairo**: z17 (20,924 B), z18 (18,828 B, visually confirmed high-res buildings/rail), z19 (17,019 B) real imagery; the sampled z20 tile returned the grey **"Map data not yet available"** placeholder (2,521 B, visually inspected). The LOD scheme reaches 23 but actual depth is place-dependent. Catalog `maxZoom` is therefore **19** (conservative Atlas ceiling) with `providerMaxZoom: 23` documented.
- **Terms:** ArcGIS item `10df2279f9684e4a9f6a7f08febac2a9` is `access: public`, licensed under the **Esri Master License Agreement**; its `licenseInfo` explicitly states the layer **"is not intended to be used to export tiles for offline"** (a separate *World Imagery (for Export)* layer exists for licensed offline workflows). Attribution is mandatory. See §6.5.
- **Arabic:** none — imagery has no labels; add a reference/place overlay.

### 3.7 Minimal reference & Env analysis (project-owned presets)

- `MINIMAL_SCIENCE_STYLE` — labels-on reference (§3.3).
- `ENV_ANALYSIS_STYLE` — derived by removing every `symbol` layer; keeps background/water/waterway/boundaries (6 chrome layers). Designed for raster/COG/heat/choropleth work where labels collide with data.
- Both use the free OFM vector source and therefore carry the same OSM/OpenMapTiles/OpenFreeMap attribution obligations.
- Recommended ramp ids are embedded in each catalog entry and the test verifies every id resolves in `colorRamps.ts`.

---

## 4. Arabic & English label reality (verified)

This is the subtlest part of the stack. "The tiles support Arabic" and "the default map shows Arabic-first labels" are different claims.

### 4.1 What the vector tiles contain — VERIFIED

The OFM planet TileJSON (fetched 2026-12-31) lists `name:en` **and** `name:ar` fields on **nine** label-bearing layers:

`aerodrome_label`, `boundary`, `mountain_peak`, `park`, `place`, `poi`, `transportation_name`, `water_name`, `waterway`.

The `place` layer additionally exposes legacy/compatibility fields `name_en`, `name_de`, `name_int`, `name:latin`, `name:nonlatin` and ~70 language tags (`name:fr`, `name:ru`, `name:zh`, …).

**Caveat:** field presence in the schema is not per-feature value coverage. A feature has `name:ar` only when OSM contributors tagged it. Arabic coverage is strong in MENA cities and sparse elsewhere; global fill percentages are **UNVERIFIED** (would require tile sampling/planet analysis).

### 4.2 What the default OFM styles actually render — VERIFIED

All five shipped styles use expressions like (Liberty example):

```json
["case",
  ["has", "name:nonlatin"],
  ["concat", ["get", "name:latin"], " ", ["get", "name:nonlatin"]],
  ["coalesce", ["get", "name_en"], ["get", "name"]]
]
```

Counts in the downloaded JSONs: zero direct references to `name:en` or `name:ar`; 12–40 references to `name:latin`/`name:nonlatin`/`name_en`. Consequences:

- In Arabic regions the default styles typically show **Latin local/English + Arabic (non-Latin) together**, not an Arabic-first single label.
- There is no language switch in the hosted style URL. Language control requires a **custom style JSON** (host it yourself, per the OFM Quick Start) or an inline style object like `MINIMAL_SCIENCE_STYLE`.

### 4.3 Glyph/shaping support — VERIFIED (glyphs) + integration UNVERIFIED (browser)

- The style glyph endpoint is `https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf`.
- Requesting `Noto Sans Regular/1536-1791.pbf` (Arabic Unicode block U+0600–U+06FF) returned 96,133 bytes. Decoding the PBF showed the fontstack is actually a fallback list beginning **"Noto Sans Regular, Noto Naskh Arabic Regular, …"** (23 scripts) and contains **253 Arabic glyph ids** in that range. So Arabic glyphs are available to any style using the default `Noto Sans *` font stacks.
- **MapLibre RTL shaping:** the installed `maplibre-gl@5.24.2` type definitions still document `setRTLTextPlugin(pluginURL, lazy)` — *"Necessary for supporting the Arabic and Hebrew languages, which are written right-to-left"* — with the example URL `https://unpkg.com/@mapbox/mapbox-gl-rtl-text@0.3.0/dist/mapbox-gl-rtl-text.js`. The bundle contains `applyArabicShaping` internals but the supported integration path remains the RTL plugin (`processBidirectionalText` is injected by the plugin). `@mapbox/mapbox-gl-rtl-text` is **not** installed in `node_modules` this cycle.
- **W2 action (not W3):** call `setRTLTextPlugin(...)` once at map bootstrap (pin a versioned, preferably self-hosted copy; `lazy: true` is acceptable), then use an Arabic-first `text-field`. Actual browser shaping/visual result is **UNVERIFIED** by W3 (no browser run in this task).

### 4.4 Label expressions shipped by the catalog

```ts
import { LABEL_FIELD_EN_FIRST, LABEL_FIELD_AR_FIRST } from './styles/basemapCatalog';
// EN: coalesce(name:en, name:latin, name)
// AR: coalesce(name:ar, name:en, name:latin, name)
```

`MINIMAL_SCIENCE_STYLE` uses the English-first expression. For an Arabic-first Atlas, clone the style and replace `text-field` with `LABEL_FIELD_AR_FIRST` (the constants are plain JSON arrays and can be referenced by W2/W7 style builders).

### 4.5 Raster basemaps

- **OSM Standard:** labels are baked server-side from OSM `name` tags; Arabic visually verified in Cairo (§3.2). No language switching.
- **OpenTopoMap:** local names, Arabic fragments observed; systematic support **UNVERIFIED**.
- **Esri imagery:** no labels. **Esri Canvas Reference** label localization (including Arabic) **UNVERIFIED**.

---

## 5. Color & data-visualization standards

Implementation: `pern-frontend/src/components/atlas2/styles/colorRamps.ts` (no maplibre import). Tests enforce ascending stops, hex colors, no-data colors, unique ids and ramp/catalog cross-references.

### 5.1 Unit alignment with the existing app — VERIFIED against source

`src/lib/units.ts` states the canonical contract: PM in µg/m³; gases (`no2`, `o3`, …) in **ppb**; temperature °C; humidity %. `src/lib/epa-standards.ts` contains the EPA breakpoint tables and WHO 2021 values. The ramps mirror those tables rather than inventing new thresholds:

- PM2.5 EPA 2024 rule **89 FR 16202** breakpoints 0/9.1/35.5/55.5/125.5/225.5/325.4 µg/m³.
- PM10 0/55/155/255/355/425/604 µg/m³.
- NO₂ EPA 1-h table in **ppb** (0/54/101/361/650/1250/2049).
- O₃ EPA 8-h table in **ppb** (0/55/71/86/106/200).
- WHO 2021 reference values carried in `domainHint` (PM2.5 annual 5 / 24-h 15; PM10 15/45; NO₂ annual 10 / 24-h 25 µg/m³; O₃ 8-h 100 µg/m³). Gas µg/m³↔ppb conversion must go through `ppbToMicrograms`/`microgramsToPpb` (25 °C molar-volume convention); do not hard-code a second factor.

### 5.2 Ramp catalogue (default set)

| Ramp id | Variable | Unit | Domain | Interpolation | CVD-safe default? | Basis |
|---|---|---|---|---|---|---|
| `aq-pm25-epa2024` | pm25 | µg/m³ | 0–325.4 | step | no (EPA semantic colors) | EPA AQI 2024 + app table |
| `aq-pm10-epa` | pm10 | µg/m³ | 0–604 | step | no | EPA AQI |
| `aq-no2-epa-ppb` | no2 | ppb | 0–2049 | step | no | EPA 1-h; app canonical unit |
| `aq-o3-epa-ppb` | o3 | ppb | 0–200 | step | no | EPA 8-h |
| `met-temp-c` | temp | °C | −10–45 | linear diverging | no (RdYlBu) | ColorBrewer RdYlBu |
| `met-humidity-pct` | humidity | % | 0–100 | linear sequential | yes (Blues) | ColorBrewer Blues |
| `met-radiation-wm2` | radiation | W/m² | 0–1000 | linear sequential | yes (YlOrRd) | standard shortwave ceiling |
| `veg-ndvi` | ndvi | index −1–1 | −1–1 | linear | no (brown-yellow-green) | matches registered Atlas legend |
| `soil-moisture-vwc` | soil | m³/m³ | 0–0.6 | linear sequential | yes (YlGnBu) | **PROPOSED**; no layer registered yet |
| `soil-texture-pct` | soil_texture | % mass | 0–100 | linear sequential | yes (browns) | matches SoilGrids registry legend |

Every default ramp has a generated **colorblind-safe** twin (`<id>-cb`) using viridis (or CVD-safe RdBu for temperature), same domain/unit, linked via `cbAlternativeId`/`baseRampId`. The EPA category ramps intentionally keep the regulatory palette by default because users and reports already learn those colors; the viridis twin is for scientific surfaces and CVD-sensitive views. **Do not** silently replace EPA colors in AQI widgets — category semantics matter there.

### 5.3 No-data handling

1. `null`, `undefined`, `NaN`, masked/cloud pixels and out-of-coverage cells are **no-data**, never zero.
2. Prefer true alpha transparency for raster tiles so the basemap shows through; when a solid color is required use `NO_DATA_COLOR` (`#c7cbd4`) on light basemaps or `NO_DATA_COLOR_DARK` (`#3a3f4b`) on dark basemaps.
3. `sampleRampColor(ramp, value)` implements this contract and is unit-tested (missing → noData; out-of-domain → clamped end colors; step bands; linear interpolation).
4. Raster products must publish a nodata value and the W4 pipeline should preserve it; the frontend must not infer nodata from an arbitrary extreme color.

### 5.4 Cartographic rules for overlays

- **Classification vs continuous:** AQI maps use classed/step colors at EPA breakpoints; scientific fields (temp, humidity, radiation, NDVI, moisture) use continuous interpolation unless a product specification says otherwise.
- **Opacity:** raster overlays 0.6–0.85 over the minimal base (the existing Atlas NDVI tile layer uses 0.7 — consistent); fill surfaces 0.55–0.75 so boundaries/labels remain usable.
- **Contrast:** data colors must meet 3:1 non-text contrast against the chosen basemap; labels/legends 4.5:1 text contrast. Dark basemaps require brighter ramp stops and the dark no-data swatch.
- **Never color-only:** add numeric labels, legend values, patterns or icons for critical distinctions (AQI category text already exists in the app).
- **Legends must show:** title, unit, domain/breakpoints, no-data swatch + label, data source, and (where relevant) the CB toggle state.
- **NDVI scaling:** Sentinel Hub/registry uses −1–1; products scaled −1000–1000 must be divided by 1000 before lookup. Cloud/shadow masks are no-data, not low NDVI.
- **Radiation vs UV:** `met-radiation-wm2` is shortwave irradiance (W/m²); UV index is unitless and needs a separate scale — do not reuse this ramp.
- **Column gases:** the ppb ramps are for **point/monitor** concentrations. Sentinel-5P-style column NO₂/O₃ (mol/m²) needs a separate product-specific ramp — **UNVERIFIED/BLOCKED** until such a layer is registered.

---

## 6. Licensing, attribution & acceptable use

This section summarizes provider terms for engineering decisions; it is not legal advice. When in doubt, choose the keyless OSM-derived providers or ask the orchestrator.

### 6.1 OpenStreetMap data + OSMF standard tiles

- **Data:** © OpenStreetMap contributors, available under the **Open Database License (ODbL)**. Attribution is required; derivative databases carry share-alike obligations. Using rendered tiles as a map layer with visible attribution is the normal intended use.
- **Standard tile service policy** (`https://operations.osmfoundation.org/policies/tiles/`, fetched 2026-12-31, VERIFIED):
  - Use exactly `https://tile.openstreetmap.org/{z}/{x}/{y}.png` over HTTPS.
  - Visible attribution (typically `© OpenStreetMap contributors`), not hidden behind UI.
  - Send an identifiable `User-Agent` (native apps) and accurate `Referer` (web); do not strip referrers or masquerade as a browser/library default.
  - Cache per headers (or ≥7 days); never send no-cache by default.
  - **No bulk download/scraping, no pre-seeding, no offline tile archives, no automated panning bots.** Offline use must use self-hosted tiles or a provider that permits it.
  - Best-effort service, **no SLA**; heavy commercial traffic may be blocked without notice — Atlas should not make OSMF tiles its only production dependency.
- The app's current attribution string `&copy; OpenStreetMap` (multiple pages) should be upgraded to the full `© OpenStreetMap contributors` wording during the W2 migration (W3 did not edit those pages).

### 6.2 OpenFreeMap (public instance)

- Site/TOS fetched 2026-12-31 (TOS last updated **2026-12-19**), VERIFIED:
  - Completely free public instance, **no registration, no API keys, no request/view limits**, commercial use allowed; provided **as-is with no warranties/SLA**; service may be discontinued.
  - Attribution required (OSM/OpenMapTiles parts are license-required; OpenFreeMap credit is requested but optional). MapLibre adds it automatically when source attribution is retained.
  - **Offline downloads:** per download ≤ **3,000 tiles** and ≤ **50 MB**, ≤ **4 parallel requests** (or MapLibre Native defaults), unique app `User-Agent` (web Referer suffices); larger areas as multiple user-initiated downloads.
  - No automated data collection beyond those offline limits; Hungarian law; Cloudflare CDN.
- The OpenFreeMap project code is MIT; map data remains OSM ODbL; the schema is OpenMapTiles.

### 6.3 OpenMapTiles

- The vector schema used by OFM is unmodified OpenMapTiles (`https://openmaptiles.org/`). OpenMapTiles schema/tooling has its own open-source license; the **data inside the tiles is OSM data under ODbL**. Attribution to both OpenMapTiles and OSM is shown in the standard string. Do not remove either credit.

### 6.4 OpenTopoMap

- About/usage page fetched 2026-12-31, VERIFIED: map representation under **CC-BY-SA-3.0**; OSM data ODbL; SRTM elevation data public domain.
- Required visible attribution (§3.5). Commercial use allowed with attribution and share-alike; embedding is welcomed but the volunteer-run server must not be mass-downloaded or overloaded; no availability guarantee. Treat as a reference/terrain layer with caching, not a guaranteed production tile CDN.

### 6.5 Esri (World Imagery, Canvas, Shaded Relief, Topo)

- Live ArcGIS item metadata and service metadata fetched 2026-12-31, VERIFIED: services are `access: public` and keyless tile GETs returned images during verification.
- The item `licenseInfo` states the work is licensed under the **Esri Master License Agreement** (`https://goto.arcgis.com/termsofuse/viewtermsofuse`; summary `…/viewsummary`). Attribution is mandatory and must follow the service's `copyrightText`.
- **World Imagery is not licensed for offline tile export**; the separate *World Imagery (for Export)* item exists for that. Do not cache Esri tiles into a redistributable tile archive beyond normal browser cache.
- **No scraping, bulk download, or re-hosting** of Esri tiles; do not point a tile scraper at `server.arcgisonline.com`.
- **API-key nuance — UNVERIFIED:** Esri's current platform guidance encourages API keys / ArcGIS accounts for production use of hosted services, and some basemap services now require the basemap-styles API. The legacy `server.arcgisonline.com` MapServer tile endpoints were reachable without a key on 2026-12-31, but the exact production/volume threshold and whether this project's deployment must use a key is a licensing/security decision for the orchestrator. **W3 policy for this repo: no keys in the client bundle** (see §6.7); if Esri keyed access is mandated, route through `pern-backend` or use the keyless OFM/OSM/OTM providers instead.
- Attribution strings must be kept verbatim where possible, including the current **Vantor** credit.

### 6.6 Maxar / Vantor

- Maxar is a commercial satellite imagery company; its imagery is **not available as a free, keyless XYZ tile service**. Maxar imagery appearing inside Esri World Imagery is sublicensed through Esri and may be used only as part of that Esri basemap under the Esri MLA — it must not be extracted, reprojected into a self-hosted tile set, redistributed, or used to train/build competing imagery products.
- The live Esri metadata (2026-12-31) credits **"Vantor"** and describes Vantor Vivid imagery products; older Esri credits named **Maxar**. The corporate relationship/rename history was **UNVERIFIED via primary source this cycle** (web search was rate-limited and `maxar.com` terms were not fetched). The engineering rule is unchanged regardless of naming: **no scraping and no standalone use of provider imagery outside the licensed basemap**.
- If Atlas later needs Maxar-quality imagery for offline/COG pipelines, that is a procurement + backend licensing task (W4/W6/orchestrator), not a frontend tile URL.

### 6.7 No keys in the client; attribution mechanics

- **Hard rule (W3):** do not put provider API keys, tokens or secrets in `basemapCatalog.ts`, any `VITE_*` variable, or any client code. Vite inlines `VITE_*` values into the shipped bundle — they are not secret.
- Keyless providers (OFM, OSM, OTM, legacy Esri tile endpoints) cover the W3 catalogue. If a future provider requires a secret: store it server-side and proxy tile/API requests through `pern-backend` (with caching, attribution preservation and rate limiting), or obtain explicit approval for a domain-restricted public client key.
- Attribution must be rendered by the map attribution control (MapLibre `attributionControl`, Leaflet `attributionControl`) and must not be collapsed/hidden on mobile in a way that violates provider policy. HTML strings in the catalog are already escaped-safe static constants; never concatenate user input into attribution HTML.
- Do not remove the `attribution` field from catalog entries: the test suite fails entries without it.

### 6.8 Offline / prefetch comparison

| Provider | Normal viewing | Bulk prefetch / archive | End-user offline download |
|---|---|---|---|
| OSMF standard tiles | yes, with policy compliance | **No** | **No** on `tile.openstreetmap.org` |
| OpenFreeMap public instance | yes, unlimited views | no automated collection | yes, user-initiated, ≤3,000 tiles / ≤50 MB / ≤4 connections |
| OpenTopoMap | yes, fair use | no mass download (project request) | not offered |
| Esri World Imagery | yes under MLA + attribution | **No** | **No** (use licensed Export layer) |

---

## 7. Performance & engineering guidance

1. **Prefer vector (OFM) for interactive maps:** one TileJSON + cached PBFs, client-side restyling and language switching. Raster basemaps are simpler but heavier at high zoom and cannot be relabelled.
2. **Zoom discipline:** set vector source `maxzoom: 14` and let MapLibre overzoom; do not request OSM above z19 (400s), OTM above z17 (placeholder tiles), or expect Esri imagery beyond locally available coverage. For raster sources set the source maxzoom to the catalog `maxZoom` so clients stretch the last good level instead of requesting placeholders.
3. **Tile caching:** honor provider cache headers; the app's existing service worker / HTTP cache should treat tile hosts as immutable-ish static content. Do not add `no-cache`.
4. **Layer budget:** keep analytical maps to one basemap source (+ at most one label reference raster) plus data layers. The Esri Base+Reference pattern doubles raster requests — acceptable on desktop, review on mobile.
5. **Raster overlay opacity:** 0.6–0.85; always keep boundary/reference layers below or selectively above overlays.
6. **Bundle isolation:** `basemapCatalog.ts` and `colorRamps.ts` import **no** `maplibre-gl` runtime code; the cartography test therefore runs in ~57 ms of test time and does not need a browser. W2 owns the actual MapLibre bootstrap/worker setup (the OFM Quick Start documents the Vite worker pattern).
7. **Current stack (VERIFIED):** the repo still ships Leaflet 1.9.4 + react-leaflet 5 + markercluster across existing pages; `package.json` now also declares `maplibre-gl ^5.24.2` and `node_modules/maplibre-gl` is **5.24.2** (W2/orchestrator install after the ledger baseline). W3 did not install anything and did not touch existing pages. During coexistence, note the **XYZ axis order difference**: OSM/OTM use `{z}/{x}/{y}`, Esri REST uses `{z}/{y}/{x}`.
8. **Persist catalog ids, not URLs:** user preferences/workspace state should store `basemapId` (stable catalog id); resolve URL/style through `getBasemap(id)` so endpoint changes do not invalidate saved workspaces.

### 7.1 MapLibre usage sketch (for W2 — documentation only)

```ts
import { Map } from 'maplibre-gl';
import { getBasemap, MINIMAL_SCIENCE_STYLE } from './components/atlas2/styles/basemapCatalog';

const base = getBasemap('minimal-science')!;
const map = new Map({
  container: 'atlas-map',
  // styleUrl entries: style: base.styleUrl
  // inline entries:
  style: base.styleObject ?? base.styleUrl!,
  attributionControl: { compact: true },
});

// Raster entry example (Esri order is already encoded in rasterTiles):
// sources: { basemap: { type: 'raster', tiles: base.rasterTiles, tileSize: 256, maxzoom: base.maxZoom } }
// Optional label overlay: base.rasterLabelTiles -> second raster source/layer.
// Arabic-first: map.setLayoutProperty('science-place-labels', 'text-field', LABEL_FIELD_AR_FIRST)
// RTL: await setRTLTextPlugin('/vendor/mapbox-gl-rtl-text.js', true) // W2 to vendor/pin
```

---

## 8. Test contract

`src/__tests__/atlas2-cartography.test.ts` (49 tests) asserts:

- every catalog entry has non-empty `attribution` and `license`, valid family/role/status/date, a renderable source, HTTPS URLs, and no secret-looking query parameters;
- all endpoint hosts are in the verified allow-list;
- the seven required catalogue roles exist;
- `MINIMAL_SCIENCE_STYLE` is v8-shaped with unique layer ids and embedded attribution; `ENV_ANALYSIS_STYLE` contains no symbol layers;
- ramp ids are unique across default + CB sets; the nine required variables exist;
- every ramp has ≥2 strictly ascending stops, valid hex colors, a valid `noData`, coherent domain and provenance;
- every default ramp resolves to a CB twin with matching variable/domain;
- every catalog `recommendedRampIds` entry resolves;
- `sampleRampColor` handles no-data, clamping, step bands and linear interpolation.

Run:

```bash
cd pern-frontend
npx vitest run src/__tests__/atlas2-cartography.test.ts
```

Result at W3 handoff: **Test Files 1 passed (1), Tests 49 passed (49)**.

---

## 9. UNVERIFIED / follow-up register

| # | Item | Status | Suggested owner |
|---|---|---|---|
| U1 | Whether production Esri tile usage requires an ArcGIS API key for this deployment/volume | UNVERIFIED (keyless GET worked 2026-12-31; current Esri terms encourage keys) | Orchestrator + W2 |
| U2 | Exact Maxar↔Vantor corporate/credit relationship and current maxar.com terms text | UNVERIFIED (web search rate-limited; Esri metadata uses Vantor) | Orchestrator |
| U3 | Global per-feature coverage of OSM `name:ar`/`name:en` in OFM tiles (percentages) | UNVERIFIED (schema fields verified; values not sampled globally) | W3/W6 future |
| U4 | Browser-rendered Arabic shaping with MapLibre + RTL plugin and OFM glyphs | UNVERIFIED (glyph PBF decoded; no browser run) | W2 |
| U5 | OpenTopoMap Arabic label typography completeness | UNVERIFIED (one Cairo tile inspected) | W3 future |
| U6 | Esri Dark Gray Reference label languages (Arabic?) | UNVERIFIED | W2/W3 future |
| U7 | Sentinel-5P column NO₂/O₃ ramp (mol/m²) | BLOCKED until layer/unit registered | W4/W6 + W3 |
| U8 | Soil-moisture layer/product registration (ramp is PROPOSED; only SoilGrids texture exists) | PROPOSED | W4/W6 |
| U9 | OFM production SLA / fallback strategy (public instance is best-effort) | VERIFIED no SLA; fallback design PROPOSED | W2/orchestrator |
| U10 | Self-hosting OFM planet tiles or pinning the dated tile snapshot (`/planet/20261227_…_pt/…`) for reproducibility | PROPOSED (TileJSON currently points at a dated snapshot path that rotates) | W2/W4 |
| U11 | `@mapbox/mapbox-gl-rtl-text` version pinning/self-hosting and CSP compatibility | UNVERIFIED | W2 |
| U12 | Visual QA of inline `MINIMAL_SCIENCE_STYLE` in MapLibre (schema-correct by construction against Positron patterns, but not rendered) | UNVERIFIED | W2/W8 |

---

## 10. Evidence log (2026-12-31)

| Check | Target | Result |
|---|---|---|
| Style JSON | `tiles.openfreemap.org/styles/{liberty,bright,positron,dark,fiord}` | 200 for all five; `/styles/3d` 404 |
| TileJSON | `tiles.openfreemap.org/planet` | 200; TileJSON 3.0.0; minzoom 0 / maxzoom 14; 9 layers with `name:ar`+`name:en` |
| Glyph PBF | `…/fonts/Noto Sans Regular/1536-1791.pbf` | 200, 96,133 B; decoded fontstack incl. Noto Naskh Arabic; 253 Arabic glyphs |
| OSM tile | `tile.openstreetmap.org/17/76914/54049.png` | 200, Arabic labels visible |
| OSM ceiling | z20 Cairo tile | HTTP 400 |
| OTM tile | `a.tile.opentopomap.org/17/76914/54049.png` | 200, real map |
| OTM ceiling | z18 `153828/108098` | 200 placeholder image "max zoom layer = 17" |
| Esri imagery | `World_Imagery/MapServer?f=json` | 200; 24 LODs (0–23); copyright Esri/Vantor/Earthstar/GIS community |
| Esri imagery tiles | Cairo z17–z19 | 200 real imagery; z20 "Map data not yet available" placeholder |
| Esri canvas | `Canvas/World_Dark_Gray_{Base,Reference}` metadata + z6 tiles | 200; 24 LODs; Base JPEG / Reference PNG |
| Esri relief | `World_Shaded_Relief/MapServer` | 200; 14 LODs (0–13) |
| Esri item | ArcGIS item `10df2279f9684e4a9f6a7f08febac2a9?f=json` | public; Esri MLA; no offline export clause |
| OSM policy | `operations.osmfoundation.org/policies/tiles/` | fetched; attribution/UA/cache/no-scrape terms recorded |
| OTM about | `opentopomap.org/about` | fetched; CC-BY-SA-3.0 + required attribution recorded |
| OFM TOS | `openfreemap.org/tos/` | fetched; updated 2026-12-19; offline limits recorded |
| MapLibre RTL | `node_modules/maplibre-gl/dist/maplibre-gl.d.ts` (5.24.2) | `setRTLTextPlugin` documented; plugin package absent |
| Repo units | `src/lib/units.ts`, `src/lib/epa-standards.ts` | canonical units + EPA/WHO tables read |
| Repo registry | `pern-backend/services/map-layer-registry.js` | NDVI −1–1 brown/yellow/green; SoilGrids sand % brown ramp |
| Existing tile use | `src/**/*.tsx` grep | OSM raster in 7 page files; Esri Dark Canvas in `Explorer.tsx` |
| Test run | `npx vitest run src/__tests__/atlas2-cartography.test.ts` | 49/49 passed |
