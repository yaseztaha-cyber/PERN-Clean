/**
 * Atlas 2.0 W3 — Basemap catalog + inline scientific reference style.
 *
 * Framework-free by design: this module imports nothing from `maplibre-gl`
 * (the test suite loads it under plain Node/vitest). The inline
 * {@link MINIMAL_SCIENCE_STYLE} object follows the MapLibre/Mapbox Style
 * Specification v8 and can be passed directly as a map `style`, or cloned
 * and extended by the W2 MapLibre foundation.
 *
 * Every endpoint below was probed on 2026-12-31 from the maintainer's
 * machine (HTTP status, TileJSON metadata and/or decoded tiles/glyphs);
 * see docs/atlas2/CARTOGRAPHY_GUIDELINES.md for the evidence log and the
 * UNVERIFIED list. Nothing here requires an API key, and no key/token may
 * ever be hard-coded into this file or shipped in client bundles.
 */

// ── Types ───────────────────────────────────────────────────────────────────

export type BasemapFamily = 'street-terrain' | 'scientific-environmental';

export type BasemapRole =
  | 'street'
  | 'terrain'
  | 'satellite'
  | 'light-science'
  | 'dark-science'
  | 'minimal-reference'
  | 'env-analysis';

/**
 * - `true`  — Arabic labels are served/rendered out of the box.
 * - `partial` — Arabic data/glyphs exist but the default style does not
 *   prioritize Arabic, or raster label coverage is incomplete.
 * - `false` — no labels (e.g. raw imagery).
 */
export type ArabicSupport = boolean | 'partial';

/**
 * Structural subset of the MapLibre Style Specification v8. Kept as plain
 * records so this module has zero runtime dependencies. W2 may pass the
 * object straight to `new Map({ style })` or cast to `StyleSpecification`.
 */
export interface BasemapStyleSpecification {
  version: 8;
  name: string;
  id?: string;
  metadata?: Record<string, unknown>;
  sources: Record<string, unknown>;
  layers: Array<Record<string, unknown>>;
  glyphs?: string;
  sprite?: string;
}

export interface BasemapCatalogEntry {
  /** Stable kebab-case id; do not rename once persisted in user prefs. */
  id: string;
  family: BasemapFamily;
  role: BasemapRole;
  /** UI display name (English; i18n can map via id). */
  label: string;
  provider: string;
  /** Hosted MapLibre/Mapbox style JSON URL (vector styles). */
  styleUrl?: string;
  /** Inline v8 style object (self-contained presets). */
  styleObject?: BasemapStyleSpecification;
  /** XYZ raster tile URL templates. Note Esri services use {z}/{y}/{x}. */
  rasterTiles?: string[];
  /** Optional transparent label/reference overlay raster (e.g. Esri Canvas Reference). */
  rasterLabelTiles?: string[];
  rasterTileSize?: number;
  /** HTML attribution string (MapLibre/Leaflet attribution control). */
  attribution: string;
  /** Short license identifier / name; always present. */
  license: string;
  licenseUrl?: string;
  /**
   * Recommended maximum zoom for Atlas use. For vector styles this is the
   * native source maxzoom (MapLibre overzooms beyond it); for raster services
   * with sparse high-zoom coverage it is the highest zoom verified useful.
   */
  maxZoom: number;
  minZoom?: number;
  /** Provider-advertised tile/LOD ceiling when it differs from `maxZoom`. */
  providerMaxZoom?: number;
  supportsArabic: ArabicSupport;
  /** What the default labels actually show, language-wise. */
  labelReality: string;
  /** Recommended Atlas use cases. */
  suitability: string;
  /** Tile weight, layer count, caching and rendering notes. */
  performance: string;
  /** Date the endpoint facts were last live-verified (YYYY-MM-DD). */
  verifiedAt: string;
  /**
   * verified = endpoint/terms checked this cycle;
   * terms-restricted = reachable but production/legal conditions apply;
   * proposed = cartographic recommendation not tied to a live service.
   */
  status: 'verified' | 'terms-restricted' | 'proposed';
  /** True when the style is designed as a quiet base beneath data overlays. */
  overlayFirst?: boolean;
  /** Color ramp ids (colorRamps.ts) recommended with this basemap. */
  recommendedRampIds?: string[];
  notes?: string;
}

// ── Attribution / license constants ────────────────────────────────────────

const VERIFIED_DATE = '2026-12-31';

/** Exact attribution string from the OpenFreeMap planet TileJSON. */
export const OPENFREEMAP_ATTRIBUTION =
  '<a href="https://openfreemap.org" target="_blank" rel="noopener">OpenFreeMap</a> ' +
  '<a href="https://www.openmaptiles.org/" target="_blank" rel="noopener">&copy; OpenMapTiles</a> ' +
  'Data from <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>';

export const OSM_ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors';

/** Exact attribution requested by the OpenTopoMap about page. */
export const OPENTOPOMAP_ATTRIBUTION =
  'Map data: &copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors, SRTM | ' +
  'Map representation: &copy; <a href="https://opentopomap.org" target="_blank" rel="noopener">OpenTopoMap</a> ' +
  '(<a href="https://creativecommons.org/licenses/by-sa/3.0/" target="_blank" rel="noopener">CC-BY-SA</a>)';

/** Exact live `copyrightText` from the World_Imagery MapServer metadata. */
export const ESRI_IMAGERY_ATTRIBUTION =
  'Source: Esri, Vantor, Earthstar Geographics, and the GIS User Community';

/** Exact live `copyrightText` from the Canvas Dark Gray services. */
export const ESRI_CANVAS_ATTRIBUTION =
  'Esri, HERE, Garmin, &copy; OpenStreetMap contributors, and the GIS user community';

export const ESRI_SHADED_RELIEF_ATTRIBUTION = 'Copyright &copy; 2014 Esri';

const OFM_LICENSE =
  'OpenStreetMap data ODbL-1.0; OpenMapTiles schema; OpenFreeMap public-instance Terms (free, no key); OpenFreeMap style code MIT';
const OSM_LICENSE =
  'OpenStreetMap data ODbL-1.0; OSMF Standard Tile Usage Policy (fair-use only; no bulk download/offline prefetch)';
const OTM_LICENSE =
  'CC-BY-SA-3.0 rendered map style/tiles; OpenStreetMap data ODbL-1.0; SRTM elevation public domain';
const ESRI_LICENSE =
  'Esri Master License Agreement; public ArcGIS Online hosted service; attribution required; no scraping/bulk download; World Imagery not licensed for offline tile export';

// ── Label field expressions (OpenMapTiles / OFM schema) ────────────────────
// Verified fields on 2026-12-31 in the OFM planet TileJSON vector_layers:
// place, poi, road(transportation_name), water_name, waterway, park,
// mountain_peak, boundary, aerodrome_label all expose name:en and name:ar
// (plus legacy name_en / name:latin / name:nonlatin).

/** English-first label expression with local/Latin fallback. */
export const LABEL_FIELD_EN_FIRST = [
  'coalesce',
  ['get', 'name:en'],
  ['get', 'name:latin'],
  ['get', 'name'],
] as const;

/** Arabic-first label expression with English/local fallback. */
export const LABEL_FIELD_AR_FIRST = [
  'coalesce',
  ['get', 'name:ar'],
  ['get', 'name:en'],
  ['get', 'name:latin'],
  ['get', 'name'],
] as const;

// ── Inline scientific minimal style ─────────────────────────────────────────
// Light paper background, subtle water/boundaries, restrained labels.
// Sources/glyphs point at the free OpenFreeMap public instance; attribution
// is embedded on the vector source so MapLibre's attribution control shows it.

const OFM_PLANET_TILEJSON = 'https://tiles.openfreemap.org/planet';
const OFM_GLYPHS = 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf';

/**
 * Minimal, overlay-first scientific reference style (light).
 *
 * Cartographic intent: disappear behind data. Low-saturation land/water,
 * thin neutral boundaries, small grey labels with paper halos. Use for
 * choropleths, interpolated surfaces, raster overlays and dense sensor
 * point layers where Liberty/Bright would compete with the data.
 */
export const MINIMAL_SCIENCE_STYLE: BasemapStyleSpecification = {
  version: 8,
  name: 'Atlas 2.0 Minimal Science (light)',
  id: 'atlas2-minimal-science',
  metadata: {
    'atlas2:family': 'scientific-environmental',
    'atlas2:overlayFirst': true,
    'atlas2:labelField': 'name:en → name:latin → name',
    'atlas2:verifiedAt': VERIFIED_DATE,
  },
  glyphs: OFM_GLYPHS,
  sources: {
    openmaptiles: {
      type: 'vector',
      url: OFM_PLANET_TILEJSON,
      attribution: OPENFREEMAP_ATTRIBUTION,
    },
  },
  layers: [
    {
      id: 'science-background',
      type: 'background',
      paint: { 'background-color': '#f6f8fa' },
    },
    {
      id: 'science-water',
      type: 'fill',
      source: 'openmaptiles',
      'source-layer': 'water',
      filter: ['!=', ['get', 'brunnel'], 'tunnel'],
      paint: { 'fill-color': '#d9e4ec' },
    },
    {
      id: 'science-waterway',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'waterway',
      paint: {
        'line-color': '#c2d1dc',
        'line-width': ['interpolate', ['linear'], ['zoom'], 0, 0.5, 12, 1.6],
      },
    },
    {
      id: 'science-boundary-country',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'boundary',
      filter: [
        'all',
        ['==', ['get', 'admin_level'], 2],
        ['!=', ['get', 'maritime'], 1],
        ['!=', ['get', 'disputed'], 1],
      ],
      paint: {
        'line-color': '#8794a3',
        'line-width': ['interpolate', ['linear'], ['zoom'], 0, 0.8, 6, 1.2, 12, 2],
      },
    },
    {
      id: 'science-boundary-region',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'boundary',
      filter: [
        'all',
        ['>=', ['get', 'admin_level'], 3],
        ['<=', ['get', 'admin_level'], 6],
        ['!=', ['get', 'maritime'], 1],
      ],
      paint: {
        'line-color': '#b6c0ca',
        'line-width': 0.8,
        'line-dasharray': [2, 2],
      },
    },
    {
      id: 'science-boundary-disputed',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'boundary',
      filter: ['all', ['==', ['get', 'disputed'], 1], ['!=', ['get', 'maritime'], 1]],
      paint: {
        'line-color': '#b08989',
        'line-width': 1,
        'line-dasharray': [3, 2],
      },
    },
    {
      id: 'science-country-labels',
      type: 'symbol',
      source: 'openmaptiles',
      'source-layer': 'place',
      filter: ['==', ['get', 'class'], 'country'],
      layout: {
        'text-field': LABEL_FIELD_EN_FIRST,
        'text-font': ['Noto Sans Bold'],
        'text-size': ['interpolate', ['linear'], ['zoom'], 0, 10, 6, 15],
        'text-transform': 'uppercase',
        'text-letter-spacing': 0.08,
        'text-max-width': 6,
      },
      paint: {
        'text-color': '#46545f',
        'text-halo-color': '#f6f8fa',
        'text-halo-width': 1.4,
      },
    },
    {
      id: 'science-state-labels',
      type: 'symbol',
      source: 'openmaptiles',
      'source-layer': 'place',
      minzoom: 4,
      filter: ['==', ['get', 'class'], 'state'],
      layout: {
        'text-field': LABEL_FIELD_EN_FIRST,
        'text-font': ['Noto Sans Regular'],
        'text-size': ['interpolate', ['linear'], ['zoom'], 4, 10, 10, 13],
        'text-max-width': 8,
      },
      paint: {
        'text-color': '#5d6b78',
        'text-halo-color': '#f6f8fa',
        'text-halo-width': 1.2,
      },
    },
    {
      id: 'science-place-labels',
      type: 'symbol',
      source: 'openmaptiles',
      'source-layer': 'place',
      minzoom: 6,
      filter: [
        'match',
        ['get', 'class'],
        ['city', 'town', 'village'],
        true,
        false,
      ],
      layout: {
        'text-field': LABEL_FIELD_EN_FIRST,
        'text-font': ['Noto Sans Regular'],
        'text-size': ['interpolate', ['linear'], ['zoom'], 6, 10, 12, 13],
        'text-max-width': 8,
      },
      paint: {
        'text-color': '#52606d',
        'text-halo-color': '#f6f8fa',
        'text-halo-width': 1.2,
      },
    },
  ],
};

/**
 * Label-free analysis base: same quiet chrome as
 * {@link MINIMAL_SCIENCE_STYLE} with every symbol layer removed so raster
 * and fill overlays carry the visual hierarchy. Intended for the
 * "Env analysis" preset and dense raster work.
 */
export const ENV_ANALYSIS_STYLE: BasemapStyleSpecification = {
  ...MINIMAL_SCIENCE_STYLE,
  name: 'Atlas 2.0 Env Analysis Base (labels off)',
  id: 'atlas2-env-analysis-base',
  metadata: {
    ...MINIMAL_SCIENCE_STYLE.metadata,
    'atlas2:role': 'env-analysis',
    'atlas2:labels': false,
  },
  layers: MINIMAL_SCIENCE_STYLE.layers.filter((layer) => layer.type !== 'symbol'),
};

// ── Catalog ─────────────────────────────────────────────────────────────────

export const BASEMAP_CATALOG: BasemapCatalogEntry[] = [
  // ── Street / terrain family ──────────────────────────────────────────────
  {
    id: 'ofm-liberty',
    family: 'street-terrain',
    role: 'street',
    label: 'OpenFreeMap Liberty (vector street)',
    provider: 'OpenFreeMap · OpenMapTiles · OpenStreetMap',
    styleUrl: 'https://tiles.openfreemap.org/styles/liberty',
    attribution: OPENFREEMAP_ATTRIBUTION,
    license: OFM_LICENSE,
    licenseUrl: 'https://openfreemap.org/tos/',
    minZoom: 0,
    maxZoom: 14,
    providerMaxZoom: 14,
    supportsArabic: 'partial',
    labelReality:
      'Default Liberty style binds name:latin + name:nonlatin (concatenated) and coalesce(name_en, name); it does NOT request name:ar/name:en directly. Arabic therefore appears as the non-Latin local name where OSM carries one, alongside Latin. The tiles themselves contain name:ar/name:en on 9 label layers and the glyph stack includes Noto Naskh Arabic (253 glyphs in U+0600–06FF verified).',
    suitability:
      'Full-featured street atlas with roads, POIs, land use and low-zoom Natural Earth shaded relief (the only OFM default style rendering the ne2_shaded source). Candidate default for general Atlas/Explorer street context.',
    performance:
      'Vector PBF tiles (TileJSON maxzoom 14) rendered client-side; 111 style layers — the heaviest OFM preset. Efficient at city zoom; overzoom beyond 14 is rendered by MapLibre from z14 tiles.',
    verifiedAt: VERIFIED_DATE,
    status: 'verified',
    notes:
      'Style JSON HTTP 200 on 2026-12-31 (43 KB). Public instance: unlimited map views, no key, no registration; attribution is added automatically by MapLibre when the style source attribution is kept.',
  },
  {
    id: 'ofm-bright',
    family: 'street-terrain',
    role: 'street',
    label: 'OpenFreeMap Bright (light vector street)',
    provider: 'OpenFreeMap · OpenMapTiles · OpenStreetMap',
    styleUrl: 'https://tiles.openfreemap.org/styles/bright',
    attribution: OPENFREEMAP_ATTRIBUTION,
    license: OFM_LICENSE,
    licenseUrl: 'https://openfreemap.org/tos/',
    minZoom: 0,
    maxZoom: 14,
    providerMaxZoom: 14,
    supportsArabic: 'partial',
    labelReality:
      'Same OpenMapTiles schema and labeling approach as Liberty (name:latin/name:nonlatin + name_en/name coalesce); name:ar available in tiles but not bound by default.',
    suitability:
      'Lighter, airier street style than Liberty; good when street context is needed but panels/charts dominate the layout.',
    performance: '119 style layers (more fill detail than Liberty); same vector tile source and caching.',
    verifiedAt: VERIFIED_DATE,
    status: 'verified',
    notes: 'Style JSON HTTP 200 on 2026-12-31 (49 KB).',
  },
  {
    id: 'osm-standard-raster',
    family: 'street-terrain',
    role: 'street',
    label: 'OpenStreetMap Standard raster',
    provider: 'OpenStreetMap Foundation (tile.openstreetmap.org)',
    rasterTiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
    rasterTileSize: 256,
    attribution: OSM_ATTRIBUTION,
    license: OSM_LICENSE,
    licenseUrl: 'https://operations.osmfoundation.org/policies/tiles/',
    minZoom: 0,
    maxZoom: 19,
    providerMaxZoom: 19,
    supportsArabic: true,
    labelReality:
      'Server-rendered from OSM name tags. Arabic street labels were visually verified on a Cairo z17 tile (e.g. شارع أحمد حلمي). Labels are local-name only — no English/Arabic toggle and no client restyling.',
    suitability:
      'Zero-migration fallback matching the current Leaflet pages (GlobalSensorMap, Map, PlumeMap, Agriculture, GlobalSensorsV3, RealSensorMap all use OSM raster today). Use for parity, not as the long-term high-traffic default.',
    performance:
      '256 px PNG raster; many tile requests at high zoom, no client styling, labels baked into tiles. OSMF service is donation-funded with no SLA and blocks generic User-Agents / referrer stripping.',
    verifiedAt: VERIFIED_DATE,
    status: 'verified',
    notes:
      'z19 Cairo tile HTTP 200 with map content; z20 returns HTTP 400 (standard layer ceiling z19). Policy: exact canonical URL only, valid Referer/UA, cache ≥7 days where headers allow, never bulk-download or prefetch, no offline use. Existing app attribution "&copy; OpenStreetMap" should be expanded to "© OpenStreetMap contributors".',
  },
  {
    id: 'opentopomap-raster',
    family: 'street-terrain',
    role: 'terrain',
    label: 'OpenTopoMap (topographic raster)',
    provider: 'OpenTopoMap · OSM · SRTM',
    rasterTiles: [
      'https://a.tile.opentopomap.org/{z}/{x}/{y}.png',
      'https://b.tile.opentopomap.org/{z}/{x}/{y}.png',
      'https://c.tile.opentopomap.org/{z}/{x}/{y}.png',
    ],
    rasterTileSize: 256,
    attribution: OPENTOPOMAP_ATTRIBUTION,
    license: OTM_LICENSE,
    licenseUrl: 'https://opentopomap.org/about',
    minZoom: 0,
    maxZoom: 17,
    providerMaxZoom: 17,
    supportsArabic: 'partial',
    labelReality:
      'Renders OSM name tags with OpenTopoMap cartography; Arabic glyphs were observed on a Cairo z17 tile but label density is low at complex interchanges. Systematic Arabic typography/shaping on their renderer is UNVERIFIED.',
    suitability:
      'Contours, hillshade, tracks and landforms for field/agriculture and terrain-context views. Use as a reference basemap, not beneath dense analytical rasters (high-contrast style competes with overlays).',
    performance:
      'Raster PNG with dense topographic detail; community server, no availability guarantee. Project announced a smaller render server (2026-01-05) and a backup host; expect latency and cache aggressively.',
    verifiedAt: VERIFIED_DATE,
    status: 'verified',
    notes:
      'z17 Cairo tile HTTP 200 (23 KB, real map); z18 returns a rendered placeholder tile reading "max zoom layer = 17" — ceiling visually verified. CC-BY-SA share-alike applies to the map style/tiles; embedding as a basemap is explicitly welcomed by the project provided the server is not overloaded and attribution is shown.',
  },
  {
    id: 'esri-world-imagery',
    family: 'street-terrain',
    role: 'satellite',
    label: 'Esri World Imagery (satellite/aerial)',
    provider: 'Esri · Vantor · Earthstar Geographics · GIS community',
    // Esri REST tile order is level/row/column = {z}/{y}/{x} (NOT z/x/y).
    rasterTiles: [
      'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    ],
    rasterTileSize: 256,
    attribution: ESRI_IMAGERY_ATTRIBUTION,
    license: ESRI_LICENSE,
    licenseUrl: 'https://www.arcgis.com/home/item.html?id=10df2279f9684e4a9f6a7f08febac2a9',
    minZoom: 0,
    maxZoom: 19,
    providerMaxZoom: 23,
    supportsArabic: false,
    labelReality:
      'Raw imagery, no labels. Pair with a reference/place overlay (e.g. Esri Boundaries+Places or the minimal science labels) when orientation is needed.',
    suitability:
      'Visual ground-truth for fields, plumes, urban heat and land-cover validation; inspector evidence views. Not an analytical layer and not a substitute for classified raster products.',
    performance:
      '256 px JPEG tiles from Esri CDN; fast and cached. Service tiling scheme defines LODs 0–23 but imagery depth is coverage-dependent: Cairo z17/z18/z19 returned real imagery while the sampled Cairo z20 tile returned the grey "Map data not yet available" placeholder (2026-12-31).',
    verifiedAt: VERIFIED_DATE,
    status: 'terms-restricted',
    notes:
      'Endpoint and service metadata (copyrightText, 24 LODs) fetched 2026-12-31; keyless tile GET returned 200. The ArcGIS item licenseInfo states the layer is under the Esri Master License Agreement, attribution is required, and it is NOT intended for offline tile export (use World Imagery for Export under license). Production/high-volume use should be reviewed against current Esri terms; an ArcGIS API key may be required for some production deployments — exact keyless production threshold UNVERIFIED this cycle. Imagery providers (Vantor, formerly Maxar per older Esri credits — corporate naming history UNVERIFIED via primary source this cycle) retain all rights; no scraping, re-hosting or bulk download.',
  },
  {
    id: 'esri-world-shaded-relief',
    family: 'street-terrain',
    role: 'terrain',
    label: 'Esri World Shaded Relief',
    provider: 'Esri',
    rasterTiles: [
      'https://server.arcgisonline.com/ArcGIS/rest/services/World_Shaded_Relief/MapServer/tile/{z}/{y}/{x}',
    ],
    rasterTileSize: 256,
    attribution: ESRI_SHADED_RELIEF_ATTRIBUTION,
    license: ESRI_LICENSE,
    licenseUrl: 'https://www.esri.com/en-us/legal/terms/full-master-agreement',
    minZoom: 0,
    maxZoom: 13,
    providerMaxZoom: 13,
    supportsArabic: false,
    labelReality: 'Relief shading only; no labels.',
    suitability:
      'Low-zoom terrain/hypsometric backdrop or a subtle relief overlay beneath a semi-transparent environmental layer.',
    performance: 'JPEG raster; service metadata lists 14 LODs (0–13) — low-zoom product only.',
    verifiedAt: VERIFIED_DATE,
    status: 'terms-restricted',
    notes: 'Service metadata fetched 2026-12-31 (copyright "Copyright:(c) 2014 Esri"). Same Esri MLA conditions as imagery.',
  },

  // ── Scientific / environmental family ───────────────────────────────────
  {
    id: 'ofm-positron',
    family: 'scientific-environmental',
    role: 'light-science',
    label: 'OpenFreeMap Positron (light science vector)',
    provider: 'OpenFreeMap · OpenMapTiles · OpenStreetMap',
    styleUrl: 'https://tiles.openfreemap.org/styles/positron',
    attribution: OPENFREEMAP_ATTRIBUTION,
    license: OFM_LICENSE,
    licenseUrl: 'https://openfreemap.org/tos/',
    minZoom: 0,
    maxZoom: 14,
    providerMaxZoom: 14,
    supportsArabic: 'partial',
    labelReality:
      'Same name:latin/name:nonlatin + name_en/name labeling as other OFM presets; greyscale typography. name:ar available in tiles and Arabic glyphs in the font stack, but not Arabic-first by default.',
    suitability:
      'Recommended hosted light basemap for choropleths, sensor networks and environmental rasters when a maintained vector style with roads/places is wanted. Lower visual noise than Liberty (55 layers).',
    performance: 'Vector PBF + 55 style layers; light paint operations; same z14 source overzoom behavior.',
    verifiedAt: VERIFIED_DATE,
    status: 'verified',
    overlayFirst: true,
    recommendedRampIds: [
      'aq-pm25-epa2024',
      'aq-pm10-epa',
      'aq-no2-epa-ppb',
      'aq-o3-epa-ppb',
      'met-temp-c',
      'met-humidity-pct',
      'met-radiation-wm2',
      'veg-ndvi',
      'soil-moisture-vwc',
      'soil-texture-pct',
    ],
    notes: 'Style JSON HTTP 200 on 2026-12-31 (25 KB); background rgb(242,243,240).',
  },
  {
    id: 'ofm-dark',
    family: 'scientific-environmental',
    role: 'dark-science',
    label: 'OpenFreeMap Dark (dark science vector)',
    provider: 'OpenFreeMap · OpenMapTiles · OpenStreetMap',
    styleUrl: 'https://tiles.openfreemap.org/styles/dark',
    attribution: OPENFREEMAP_ATTRIBUTION,
    license: OFM_LICENSE,
    licenseUrl: 'https://openfreemap.org/tos/',
    minZoom: 0,
    maxZoom: 14,
    providerMaxZoom: 14,
    supportsArabic: 'partial',
    labelReality: 'Same OFM schema/label expressions; light labels on near-black background. Arabic-first customization identical to light styles.',
    suitability:
      'Dark dashboards, night operations, glowing heatmaps and high-luminance raster overlays. Verify ramp contrast (use NO_DATA_COLOR_DARK and brighter ramp variants).',
    performance: '47 style layers; vector rendering; background rgb(12,12,12).',
    verifiedAt: VERIFIED_DATE,
    status: 'verified',
    overlayFirst: true,
    recommendedRampIds: [
      'aq-pm25-epa2024',
      'aq-pm10-epa',
      'aq-no2-epa-ppb',
      'aq-o3-epa-ppb',
      'met-temp-c',
      'met-humidity-pct',
      'met-radiation-wm2',
      'veg-ndvi',
      'soil-moisture-vwc',
    ],
    notes: 'Style JSON HTTP 200 on 2026-12-31 (21 KB).',
  },
  {
    id: 'ofm-fiord',
    family: 'street-terrain',
    role: 'street',
    label: 'OpenFreeMap Fiord (dark blue-grey vector)',
    provider: 'OpenFreeMap · OpenMapTiles · OpenStreetMap',
    styleUrl: 'https://tiles.openfreemap.org/styles/fiord',
    attribution: OPENFREEMAP_ATTRIBUTION,
    license: OFM_LICENSE,
    licenseUrl: 'https://openfreemap.org/tos/',
    minZoom: 0,
    maxZoom: 14,
    providerMaxZoom: 14,
    supportsArabic: 'partial',
    labelReality: 'Same OFM labeling stack; dark blue-grey palette (#45516E background).',
    suitability:
      'Stylized dark reference map for maritime/coastal or branded views. Despite the name it contains no hillshade/contours (verified: 0 hillshade layers) — do not classify it as a terrain map.',
    performance: '48 style layers; vector.',
    verifiedAt: VERIFIED_DATE,
    status: 'verified',
    notes: 'Style JSON HTTP 200 on 2026-12-31 (22 KB).',
  },
  {
    id: 'esri-dark-gray-canvas',
    family: 'scientific-environmental',
    role: 'dark-science',
    label: 'Esri Dark Gray Canvas (base + reference labels)',
    provider: 'Esri · HERE · Garmin · OpenStreetMap',
    rasterTiles: [
      'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}',
    ],
    rasterLabelTiles: [
      'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}',
    ],
    rasterTileSize: 256,
    attribution: ESRI_CANVAS_ATTRIBUTION,
    license: ESRI_LICENSE,
    licenseUrl: 'https://www.esri.com/en-us/legal/terms/full-master-agreement',
    minZoom: 0,
    maxZoom: 19,
    providerMaxZoom: 23,
    supportsArabic: 'partial',
    labelReality:
      'Base service has no labels; the separate Reference service carries boundaries/places. Language localization of the reference labels (including Arabic) is UNVERIFIED this cycle.',
    suitability:
      'Dark neutral backdrop for bright environmental overlays. Already used by src/pages/Explorer.tsx (read-only observation) as Base + Reference TileLayers — the catalog entry documents the existing pattern for parity.',
    performance:
      'Two raster services (base JPEG + transparent reference PNG), doubling tile requests; both advertise 24 LODs (0–23).',
    verifiedAt: VERIFIED_DATE,
    status: 'terms-restricted',
    overlayFirst: true,
    notes:
      'Both endpoints HTTP 200 and metadata fetched 2026-12-31. In MapLibre, add rasterLabelTiles as a second raster source/layer above the base and below data overlays (or above overlays if labels must stay readable).',
  },
  {
    id: 'minimal-science',
    family: 'scientific-environmental',
    role: 'minimal-reference',
    label: 'Minimal Science reference (inline vector style)',
    provider: 'PERN Atlas 2.0 · OpenFreeMap tiles · OSM',
    styleObject: MINIMAL_SCIENCE_STYLE,
    attribution: OPENFREEMAP_ATTRIBUTION,
    license:
      'Atlas style definition project-owned; rendered map data: OSM ODbL-1.0 via OpenFreeMap public instance (OFM ToS); OpenMapTiles schema',
    licenseUrl: 'https://openfreemap.org/tos/',
    minZoom: 0,
    maxZoom: 14,
    providerMaxZoom: 14,
    supportsArabic: 'partial',
    labelReality:
      'Inline style uses LABEL_FIELD_EN_FIRST (name:en → name:latin → name). Switch any text-field to LABEL_FIELD_AR_FIRST for Arabic-first labels; tiles and glyphs already support Arabic. MapLibre must additionally load the RTL text plugin for correct Arabic shaping/BiDi (setRTLTextPlugin; not installed in node_modules this cycle — W2 integration item).',
    suitability:
      'Default Atlas 2.0 reference style: light paper background, subtle water/boundaries, restrained labels. Sits beneath choropleth, heat, raster and marker layers without visual competition.',
    performance:
      '9 layers, one vector source, remote glyphs/sprite not required for the defined layers (no icons). Same z0–14 PBF source; overzoom client-side.',
    verifiedAt: VERIFIED_DATE,
    status: 'verified',
    overlayFirst: true,
    recommendedRampIds: [
      'aq-pm25-epa2024',
      'aq-pm10-epa',
      'aq-no2-epa-ppb',
      'aq-o3-epa-ppb',
      'met-temp-c',
      'met-humidity-pct',
      'met-radiation-wm2',
      'veg-ndvi',
      'soil-moisture-vwc',
      'soil-texture-pct',
    ],
    notes:
      'Style object is plain JSON-serializable data (no maplibre import). Boundary filters follow the verified OpenMapTiles boundary schema (admin_level 2 countries, 3–6 subnational, disputed/maritime flags).',
  },
  {
    id: 'env-analysis',
    family: 'scientific-environmental',
    role: 'env-analysis',
    label: 'Environmental analysis base (labels off, overlay-first)',
    provider: 'PERN Atlas 2.0 · OpenFreeMap tiles · OSM',
    styleObject: ENV_ANALYSIS_STYLE,
    attribution: OPENFREEMAP_ATTRIBUTION,
    license:
      'Atlas style definition project-owned; rendered map data: OSM ODbL-1.0 via OpenFreeMap public instance (OFM ToS); OpenMapTiles schema',
    licenseUrl: 'https://openfreemap.org/tos/',
    minZoom: 0,
    maxZoom: 14,
    providerMaxZoom: 14,
    supportsArabic: false,
    labelReality:
      'No label layers by design — quantitative legends, tooltips and the inspector carry identification. Add MINIMAL_SCIENCE_STYLE label layers back if place context is required.',
    suitability:
      'Raster/COG/heatmap/choropleth analysis workspaces, difference rasters and multi-layer environmental comparison where labels would collide with data.',
    performance: '6 chrome layers (background, water, waterway, 3 boundary); cheapest vector preset in this catalog.',
    verifiedAt: VERIFIED_DATE,
    status: 'verified',
    overlayFirst: true,
    recommendedRampIds: [
      'aq-pm25-epa2024',
      'aq-pm10-epa',
      'aq-no2-epa-ppb',
      'aq-o3-epa-ppb',
      'met-temp-c',
      'met-humidity-pct',
      'met-radiation-wm2',
      'veg-ndvi',
      'soil-moisture-vwc',
      'soil-texture-pct',
    ],
    notes:
      'Composition preset rather than a separate tile service: ENV_ANALYSIS_STYLE is derived from MINIMAL_SCIENCE_STYLE by removing symbol layers. Pair with colorRamps.ts scales and explicit no-data handling.',
  },
];

// ── Helpers ─────────────────────────────────────────────────────────────────

export function getBasemap(id: string): BasemapCatalogEntry | undefined {
  return BASEMAP_CATALOG.find((b) => b.id === id);
}

export function listBasemapsByFamily(family: BasemapFamily): BasemapCatalogEntry[] {
  return BASEMAP_CATALOG.filter((b) => b.family === family);
}

export function listBasemapsByRole(role: BasemapRole): BasemapCatalogEntry[] {
  return BASEMAP_CATALOG.filter((b) => b.role === role);
}
