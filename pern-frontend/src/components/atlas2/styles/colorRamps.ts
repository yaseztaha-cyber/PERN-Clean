/**
 * Atlas 2.0 W3 — Scientific color ramps for environmental map layers.
 *
 * Single source of truth for choropleth / raster / heat-surface coloring in
 * the Atlas 2.0 workspace. These are *cartographic* scales: they encode
 * measured variables with documented units, domains and provenance. They are
 * not UI theme tokens and must not be reused for generic interface styling.
 *
 * Unit contract (see src/lib/units.ts and src/lib/epa-standards.ts):
 *  - pm25 / pm10 are stored and displayed in µg/m³.
 *  - no2 / o3 are stored canonically in **ppb**; the regulatory breakpoint
 *    ramps below therefore use ppb. Convert to µg/m³ with the helpers in
 *    src/lib/units.ts before applying WHO µg/m³ guideline overlays.
 *  - temperature °C, relative humidity %, solar radiation W/m².
 *  - NDVI is a dimensionless index in [-1, 1] (some products scale -1000..1000).
 *  - `soil` here means volumetric soil moisture (m³/m³); the registered
 *    SoilGrids texture layer is a different variable and gets its own
 *    `soil_texture` ramp.
 *
 * Every ramp carries an explicit `noData` color. Renderers that support an
 * alpha channel should prefer transparent no-data; otherwise paint with
 * `noData`. Never map missing observations onto the lowest (or highest)
 * ramp color — that fabricates a measured extreme.
 *
 * Provenance tags used in comments: VERIFIED against this repo / live
 * endpoint on 2026-12-31 · PROPOSED cartographic default (no product lock).
 */

// ── Types ──────────────────────────────────────────────────────────────────

export type RampVariableId =
  | 'pm25'
  | 'pm10'
  | 'no2'
  | 'o3'
  | 'temp'
  | 'humidity'
  | 'radiation'
  | 'ndvi'
  | 'soil'
  | 'soil_texture';

export interface ColorStop {
  /** Ascending breakpoint value in the ramp's declared unit. */
  readonly value: number;
  /** Six-digit sRGB hex color, e.g. `#1f9e89`. */
  readonly color: string;
}

export type RampInterpolation = 'linear' | 'step';

export interface ColorRamp {
  /** Stable catalog id; referenced by basemapCatalog recommendedRampIds. */
  readonly id: string;
  /** Canonical variable token (matches layer/field naming where possible). */
  readonly variable: RampVariableId;
  /** Human-readable label (English; i18n layer may translate later). */
  readonly label: string;
  /** Unit the stop values are expressed in. */
  readonly unit: string;
  /** Recommended display domain [min, max]; values outside clamp to ends. */
  readonly domain: readonly [number, number];
  /** Plain-language domain / threshold guidance for the legend inspector. */
  readonly domainHint: string;
  /** Breakpoint colors, strictly ascending by value. */
  readonly stops: readonly ColorStop[];
  /** Color for null / undefined / NaN / masked cells. */
  readonly noData: string;
  /** True when the palette is safe for common color-vision deficiencies. */
  readonly colorblindSafe: boolean;
  /** How continuous surfaces should traverse the stops. */
  readonly interpolation: RampInterpolation;
  /** Scientific / regulatory justification and source. */
  readonly basis: string;
  /** Id of the colorblind-safe alternative ramp, when one exists. */
  readonly cbAlternativeId?: string;
  /** For CB ramps: id of the default ramp they restate. */
  readonly baseRampId?: string;
  /** Extra usage / conversion caveats. */
  readonly notes?: string;
}

/** Neutral no-data swatch shared by all ramps (light basemaps). */
export const NO_DATA_COLOR = '#c7cbd4';

/**
 * Dark-basemap no-data swatch. The default {@link NO_DATA_COLOR} is tuned for
 * light science basemaps; use this on `ofm-dark` / dark canvas surfaces so
 * masked cells stay distinguishable from the background.
 */
export const NO_DATA_COLOR_DARK = '#3a3f4b';

// ── ColorBrewer-derived / viridis building blocks ──────────────────────────
// Viridis is perceptually uniform and robust to deuteranopia/protanopia; the
// six anchors below are sampled from the canonical viridis gradient.
const VIRIDIS_6 = ['#440154', '#3e4989', '#26828e', '#35b779', '#b5de2b', '#fde725'] as const;

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function viridisStops(domain: readonly [number, number]): ColorStop[] {
  const [lo, hi] = domain;
  const span = hi - lo;
  return VIRIDIS_6.map((color, i) => ({
    value: round3(lo + (i / (VIRIDIS_6.length - 1)) * span),
    color,
  }));
}

// ── Default ramps ───────────────────────────────────────────────────────────

const PM25_STOPS: ColorStop[] = [
  // EPA AQI 2024 category boundary concentrations (µg/m³), 89 FR 16202.
  { value: 0.0, color: '#00e400' }, // Good
  { value: 9.1, color: '#ffff00' }, // Moderate
  { value: 35.5, color: '#ff7e00' }, // Unhealthy for sensitive groups
  { value: 55.5, color: '#ff0000' }, // Unhealthy
  { value: 125.5, color: '#8f3f97' }, // Very unhealthy
  { value: 225.5, color: '#7e0023' }, // Hazardous
  { value: 325.4, color: '#7e0023' }, // Table ceiling; clamp above
];

const PM10_STOPS: ColorStop[] = [
  { value: 0, color: '#00e400' },
  { value: 55, color: '#ffff00' },
  { value: 155, color: '#ff7e00' },
  { value: 255, color: '#ff0000' },
  { value: 355, color: '#8f3f97' },
  { value: 425, color: '#7e0023' },
  { value: 604, color: '#7e0023' },
];

const NO2_STOPS: ColorStop[] = [
  // EPA 1-hour NO₂ AQI breakpoints in ppb (matches src/lib/epa-standards.ts).
  { value: 0, color: '#00e400' },
  { value: 54, color: '#ffff00' },
  { value: 101, color: '#ff7e00' },
  { value: 361, color: '#ff0000' },
  { value: 650, color: '#8f3f97' },
  { value: 1250, color: '#7e0023' },
  { value: 2049, color: '#7e0023' },
];

const O3_STOPS: ColorStop[] = [
  // EPA 8-hour O₃ AQI breakpoints in ppb (matches src/lib/epa-standards.ts).
  { value: 0, color: '#00e400' },
  { value: 55, color: '#ffff00' },
  { value: 71, color: '#ff7e00' },
  { value: 86, color: '#ff0000' },
  { value: 106, color: '#8f3f97' },
  { value: 200, color: '#7e0023' },
];

const TEMP_STOPS: ColorStop[] = [
  // ColorBrewer RdYlBu (cold blue → warm red), anchored to °C.
  { value: -10, color: '#313695' },
  { value: 0, color: '#4575b4' },
  { value: 10, color: '#74add1' },
  { value: 18, color: '#abd9e9' },
  { value: 24, color: '#ffffbf' },
  { value: 30, color: '#fdae61' },
  { value: 35, color: '#f46d43' },
  { value: 40, color: '#d73027' },
  { value: 45, color: '#a50026' },
];

const HUMIDITY_STOPS: ColorStop[] = [
  // ColorBrewer Blues sequential (dry → saturated).
  { value: 0, color: '#f7fbff' },
  { value: 20, color: '#deebf7' },
  { value: 40, color: '#c6dbef' },
  { value: 60, color: '#6baed6' },
  { value: 80, color: '#2171b5' },
  { value: 100, color: '#08306b' },
];

const RADIATION_STOPS: ColorStop[] = [
  // ColorBrewer YlOrRd sequential for shortwave irradiance.
  { value: 0, color: '#ffffcc' },
  { value: 200, color: '#ffeda0' },
  { value: 400, color: '#fed976' },
  { value: 600, color: '#feb24c' },
  { value: 800, color: '#fd8d3c' },
  { value: 900, color: '#f03b20' },
  { value: 1000, color: '#bd0026' },
];

const NDVI_STOPS: ColorStop[] = [
  // Brown → yellow → green product convention already used by the Atlas
  // layer registry legend (map-layer-registry.js ndvi-raster stops).
  { value: -1.0, color: '#8b4513' },
  { value: -0.1, color: '#c2a878' },
  { value: 0.0, color: '#ffff00' },
  { value: 0.2, color: '#cddc39' },
  { value: 0.4, color: '#7cb342' },
  { value: 0.6, color: '#2e7d32' },
  { value: 0.8, color: '#1b5e20' },
  { value: 1.0, color: '#006400' },
];

const SOIL_MOISTURE_STOPS: ColorStop[] = [
  // ColorBrewer YlGnBu: dry straw → wet blue, for volumetric water content.
  { value: 0.0, color: '#ffffd9' },
  { value: 0.1, color: '#edf8b1' },
  { value: 0.2, color: '#c7e9b4' },
  { value: 0.3, color: '#7fcdbb' },
  { value: 0.4, color: '#41b6c4' },
  { value: 0.5, color: '#1d91c0' },
  { value: 0.6, color: '#225ea8' },
];

const SOIL_TEXTURE_STOPS: ColorStop[] = [
  // Brown sequential matching the registered SoilGrids sand-% legend
  // (map-layer-registry.js soil-properties: #f5e6d3 → #8b5a2b).
  { value: 0, color: '#f5e6d3' },
  { value: 25, color: '#e0c097' },
  { value: 50, color: '#c69c6d' },
  { value: 75, color: '#a67c52' },
  { value: 100, color: '#8b5a2b' },
];

export const COLOR_RAMPS: ColorRamp[] = [
  {
    id: 'aq-pm25-epa2024',
    variable: 'pm25',
    label: 'PM₂.₅ concentration (EPA AQI classes)',
    unit: 'µg/m³',
    domain: [0, 325.4],
    domainHint:
      '0–9 Good · 9.1–35.4 Moderate · 35.5–55.4 USG · 55.5–125.4 Unhealthy · 125.5–225.4 Very unhealthy · 225.5–325.4 Hazardous. WHO 2021 AQG: annual 5, 24-h 15 µg/m³.',
    stops: PM25_STOPS,
    noData: NO_DATA_COLOR,
    colorblindSafe: false,
    interpolation: 'step',
    basis:
      'US EPA AQI PM2.5 breakpoints, 2024 final rule 89 FR 16202 (effective 2024-05-06); same table as src/lib/epa-standards.ts PM25_BREAKPOINTS. Category colors are the EPA AQI palette, intentionally classed rather than smoothly interpolated.',
    cbAlternativeId: 'aq-pm25-epa2024-cb',
    notes:
      'Regulatory class-break ramp: use step rendering for AQI maps. For smooth scientific surfaces use the -cb viridis ramp. Values > 325.4 clamp to Hazardous.',
  },
  {
    id: 'aq-pm10-epa',
    variable: 'pm10',
    label: 'PM₁₀ concentration (EPA AQI classes)',
    unit: 'µg/m³',
    domain: [0, 604],
    domainHint:
      '0–54 Good · 55–154 Moderate · 155–254 USG · 255–354 Unhealthy · 355–424 Very unhealthy · 425–604 Hazardous. WHO 2021 AQG: annual 15, 24-h 45 µg/m³.',
    stops: PM10_STOPS,
    noData: NO_DATA_COLOR,
    colorblindSafe: false,
    interpolation: 'step',
    basis:
      'US EPA AQI PM10 breakpoints (src/lib/epa-standards.ts PM10_BREAKPOINTS); EPA AQI category colors.',
    cbAlternativeId: 'aq-pm10-epa-cb',
  },
  {
    id: 'aq-no2-epa-ppb',
    variable: 'no2',
    label: 'NO₂ concentration (EPA 1-h AQI classes)',
    unit: 'ppb',
    domain: [0, 2049],
    domainHint:
      'EPA 1-h bands: 0–53 · 54–100 · 101–360 · 361–649 · 650–1249 · 1250–2049 ppb. WHO 2021 AQG: annual 10 and 24-h 25 µg/m³ (≈5.3 / 13.3 ppb at 25 °C, factor 1.8816).',
    stops: NO2_STOPS,
    noData: NO_DATA_COLOR,
    colorblindSafe: false,
    interpolation: 'step',
    basis:
      'US EPA 1-hour NO2 AQI breakpoints in ppb (src/lib/epa-standards.ts NO2_BREAKPOINTS). The platform stores gases in ppb per src/lib/units.ts.',
    cbAlternativeId: 'aq-no2-epa-ppb-cb',
    notes:
      'Do NOT apply this ramp to Sentinel-5P tropospheric column NO₂, which is reported in mol/m² (or µg/m² column density); that product needs its own column ramp and unit conversion (UNVERIFIED product configuration).',
  },
  {
    id: 'aq-o3-epa-ppb',
    variable: 'o3',
    label: 'O₃ concentration (EPA 8-h AQI classes)',
    unit: 'ppb',
    domain: [0, 200],
    domainHint:
      'EPA 8-h bands: 0–54 · 55–70 · 71–85 · 86–105 · 106–200 ppb. WHO 2021 AQG: 8-h 100 µg/m³ (≈51 ppb at 25 °C, O3 factor 1.963).',
    stops: O3_STOPS,
    noData: NO_DATA_COLOR,
    colorblindSafe: false,
    interpolation: 'step',
    basis:
      'US EPA 8-hour O3 AQI breakpoints in ppb (src/lib/epa-standards.ts O3_BREAKPOINTS_8HR).',
    cbAlternativeId: 'aq-o3-epa-ppb-cb',
  },
  {
    id: 'met-temp-c',
    variable: 'temp',
    label: 'Air temperature',
    unit: '°C',
    domain: [-10, 45],
    domainHint:
      'Recommended Atlas domain -10…45 °C covers Egyptian/North-African conditions with headroom; clamp outside. Use a wider [-30, 50] domain for global views.',
    stops: TEMP_STOPS,
    noData: NO_DATA_COLOR,
    colorblindSafe: false,
    interpolation: 'linear',
    basis:
      'ColorBrewer RdYlBu 9/11-class diverging scheme (ColorBrewer 2.0, Apache-2.0); cold blue → neutral pale yellow at comfort range → hot red. Diverging scale is appropriate because temperature has a perceptual midpoint.',
    cbAlternativeId: 'met-temp-c-cb',
    notes:
      'If the layer is temperature anomaly (°C relative to climatology), use a symmetric domain around 0 and the CB diverging ramp instead.',
  },
  {
    id: 'met-humidity-pct',
    variable: 'humidity',
    label: 'Relative humidity',
    unit: '%',
    domain: [0, 100],
    domainHint: '0 % dry … 100 % saturated. Values are already percentages; do not rescale 0–1 fractions.',
    stops: HUMIDITY_STOPS,
    noData: NO_DATA_COLOR,
    colorblindSafe: true,
    interpolation: 'linear',
    basis: 'ColorBrewer Blues sequential single-hue ramp; luminance monotonic, safe for most CVD and greyscale printing.',
    cbAlternativeId: 'met-humidity-pct-cb',
  },
  {
    id: 'met-radiation-wm2',
    variable: 'radiation',
    label: 'Solar shortwave radiation',
    unit: 'W/m²',
    domain: [0, 1000],
    domainHint:
      '0 W/m² night … ~1000 W/m² clear-sky peak at surface. This is irradiance, NOT UV index (UVI is unitless ~0–11+ and needs its own scale).',
    stops: RADIATION_STOPS,
    noData: NO_DATA_COLOR,
    colorblindSafe: true,
    interpolation: 'linear',
    basis:
      'ColorBrewer YlOrRd sequential ramp, intuitive for solar energy and monotonic in luminance. Domain follows the standard surface shortwave irradiance ceiling (~1 kW/m²).',
    cbAlternativeId: 'met-radiation-wm2-cb',
    notes: 'If the backend supplies UV index instead, add a dedicated UVI ramp rather than reusing this one.',
  },
  {
    id: 'veg-ndvi',
    variable: 'ndvi',
    label: 'NDVI (Sentinel-2 / field)',
    unit: 'index -1…1',
    domain: [-1, 1],
    domainHint:
      'Negative = water/snow/cloud, ~0 = bare soil, 0.2–0.4 sparse vegetation, >0.6 dense green biomass. Some providers scale NDVI to -1000…1000 — divide by 1000 first.',
    stops: NDVI_STOPS,
    noData: NO_DATA_COLOR,
    colorblindSafe: false,
    interpolation: 'linear',
    basis:
      'Brown→yellow→green product convention already shipped in the Atlas layer registry (pern-backend/services/map-layer-registry.js ndvi-raster legend #8b4513/#ffff00/#006400 and src/__tests__/atlas-deep-link.test.ts). Intermediate stops follow standard NDVI class breaks (bare/sparse/moderate/dense).',
    cbAlternativeId: 'veg-ndvi-cb',
    notes:
      'The brown low end treats water as bare/negative; a hydrology-first product may prefer a blue water stop at NDVI < 0. Cloud/shadow masks must be noData, not low NDVI.',
  },
  {
    id: 'soil-moisture-vwc',
    variable: 'soil',
    label: 'Soil moisture (volumetric water content)',
    unit: 'm³/m³',
    domain: [0, 0.6],
    domainHint:
      '0 = dry … ~0.6 = saturated porosity ceiling for mineral soils. In-field capacitive sensors often report % VWC (0–100): divide by 100 before lookup.',
    stops: SOIL_MOISTURE_STOPS,
    noData: NO_DATA_COLOR,
    colorblindSafe: true,
    interpolation: 'linear',
    basis:
      'ColorBrewer YlGnBu sequential ramp: dry straw → wet blue encodes increasing water intuitively. Domain follows typical volumetric water content / porosity range.',
    cbAlternativeId: 'soil-moisture-vwc-cb',
    notes:
      'PROPOSED for Atlas 2.0: no soil-moisture raster layer is currently registered in map-layer-registry.js (only static SoilGrids texture). Use for SMAP/SMOS/field VWC products when W4/W6 register one.',
  },
  {
    id: 'soil-texture-pct',
    variable: 'soil_texture',
    label: 'Soil texture fraction (sand / silt / clay)',
    unit: '% mass',
    domain: [0, 100],
    domainHint:
      'Mass fraction of the selected particle-size class (SoilGrids sand_0-5cm_mean etc.). One ramp per texture class; do not overlay sand/silt/clay with the same hue simultaneously.',
    stops: SOIL_TEXTURE_STOPS,
    noData: NO_DATA_COLOR,
    colorblindSafe: true,
    interpolation: 'linear',
    basis:
      'Brown sequential ramp matching the registered SoilGrids sand-% legend in pern-backend/services/map-layer-registry.js (#f5e6d3 → #8b5a2b).',
    cbAlternativeId: 'soil-texture-pct-cb',
  },
];

// ── Colorblind-safe alternatives ───────────────────────────────────────────

const TEMP_CB_STOPS: ColorStop[] = [
  // ColorBrewer RdBu (CVD-safe diverging): cold blue → neutral → hot red.
  { value: -10, color: '#053061' },
  { value: 0, color: '#2166ac' },
  { value: 10, color: '#4393c3' },
  { value: 18, color: '#92c5de' },
  { value: 24, color: '#f7f7f7' },
  { value: 30, color: '#f4a582' },
  { value: 35, color: '#d6604d' },
  { value: 40, color: '#b2182b' },
  { value: 45, color: '#67001f' },
];

function buildCbRamp(base: ColorRamp): ColorRamp {
  const stops = base.variable === 'temp' ? TEMP_CB_STOPS : viridisStops(base.domain);
  return {
    ...base,
    id: `${base.id}-cb`,
    baseRampId: base.id,
    cbAlternativeId: undefined,
    colorblindSafe: true,
    interpolation: 'linear',
    stops,
    basis:
      base.variable === 'temp'
        ? 'ColorBrewer RdBu diverging palette, colorblind-safe alternative to RdYlBu; blue/red endpoints remain separable for deuteranopia/protanopia.'
        : `Viridis perceptually-uniform sequential scale sampled over the same domain as ${base.id}; viridis is robust to common color-vision deficiencies and prints in greyscale. The regulatory category semantics of the default ramp are lost — always pair with numeric legend labels.`,
    notes: base.notes,
  };
}

export const COLOR_RAMPS_COLORBLIND_SAFE: ColorRamp[] = COLOR_RAMPS.map(buildCbRamp);

/** Default + colorblind-safe ramps, flattened. */
export const ALL_COLOR_RAMPS: ColorRamp[] = [...COLOR_RAMPS, ...COLOR_RAMPS_COLORBLIND_SAFE];

// ── Lookup helpers (pure; no maplibre dependency) ───────────────────────────

export function getColorRamp(id: string): ColorRamp | undefined {
  return ALL_COLOR_RAMPS.find((r) => r.id === id);
}

function clamp01(t: number): number {
  return Math.min(1, Math.max(0, t));
}

function hexToRgb(hex: string): [number, number, number] {
  const m = /^#([0-9a-fA-F]{6})$/.exec(hex);
  if (!m) throw new Error(`Unsupported color (expected #rrggbb): ${hex}`);
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function rgbToHex(r: number, g: number, b: number): string {
  const h = (v: number) => Math.round(v).toString(16).padStart(2, '0');
  return `#${h(r)}${h(g)}${h(b)}`;
}

function mixHex(a: string, b: string, t: number): string {
  const [r1, g1, b1] = hexToRgb(a);
  const [r2, g2, b2] = hexToRgb(b);
  return rgbToHex(r1 + (r2 - r1) * t, g1 + (g2 - g1) * t, b1 + (b2 - b1) * t);
}

/**
 * Resolve a measured value to a ramp color.
 *
 * - `null` / `undefined` / non-finite → `ramp.noData`.
 * - Values outside the stop range clamp to the end colors.
 * - `step` ramps use the last stop whose value is ≤ the input; `linear`
 *   ramps interpolate between the two surrounding stops.
 */
export function sampleRampColor(
  ramp: ColorRamp,
  value: number | null | undefined,
): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return ramp.noData;
  }
  const stops = ramp.stops;
  if (stops.length === 0) return ramp.noData;
  if (value <= stops[0].value) return stops[0].color;
  const last = stops[stops.length - 1];
  if (value >= last.value) return last.color;

  let hi = 1;
  while (hi < stops.length && stops[hi].value < value) hi += 1;
  const lo = hi - 1;
  const a = stops[lo];
  const b = stops[hi];

  if (ramp.interpolation === 'step') return a.color;
  if (b.value === a.value) return a.color;
  const t = clamp01((value - a.value) / (b.value - a.value));
  return mixHex(a.color, b.color, t);
}
