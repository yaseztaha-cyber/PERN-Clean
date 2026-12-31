/**
 * Atlas 2.0 W3 — Cartography catalog & color ramp contract tests.
 *
 * These modules are intentionally maplibre-free, so this test runs under the
 * plain vitest jsdom environment without loading a map engine or network.
 * Endpoint liveness was verified out-of-band on 2026-12-31 and is documented
 * in docs/atlas2/CARTOGRAPHY_GUIDELINES.md.
 */
import { describe, it, expect } from 'vitest';
import {
  BASEMAP_CATALOG,
  MINIMAL_SCIENCE_STYLE,
  ENV_ANALYSIS_STYLE,
  LABEL_FIELD_AR_FIRST,
  LABEL_FIELD_EN_FIRST,
  getBasemap,
  listBasemapsByFamily,
} from '../components/atlas2/styles/basemapCatalog';
import {
  COLOR_RAMPS,
  COLOR_RAMPS_COLORBLIND_SAFE,
  ALL_COLOR_RAMPS,
  NO_DATA_COLOR,
  getColorRamp,
  sampleRampColor,
} from '../components/atlas2/styles/colorRamps';

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;
const SECRET_QUERY = /[?&](api[_-]?key|apikey|key|token|access_token|secret)=/i;

describe('Atlas2 basemap catalog — licensing & completeness', () => {
  it('has unique catalog ids', () => {
    const ids = BASEMAP_CATALOG.map((b) => b.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('exposes the seven catalogue roles required by W3', () => {
    const roles = new Set(BASEMAP_CATALOG.map((b) => b.role));
    for (const role of [
      'street',
      'light-science',
      'dark-science',
      'terrain',
      'satellite',
      'minimal-reference',
      'env-analysis',
    ] as const) {
      expect(roles.has(role), `missing role: ${role}`).toBe(true);
    }
  });

  it.each(BASEMAP_CATALOG)(
    '$id has non-empty attribution + license and a renderable source',
    (entry) => {
      expect(entry.attribution.trim().length, 'attribution').toBeGreaterThan(10);
      expect(entry.license.trim().length, 'license').toBeGreaterThan(10);
      expect(entry.provider.trim().length).toBeGreaterThan(0);
      expect(entry.label.trim().length).toBeGreaterThan(0);
      expect(Number.isInteger(entry.maxZoom)).toBe(true);
      expect(entry.maxZoom).toBeGreaterThan(0);
      expect(entry.maxZoom).toBeLessThanOrEqual(24);
      expect(['street-terrain', 'scientific-environmental']).toContain(entry.family);
      expect([true, false, 'partial']).toContain(entry.supportsArabic);
      expect(['verified', 'terms-restricted', 'proposed']).toContain(entry.status);
      expect(entry.verifiedAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);

      const hasStyleUrl = typeof entry.styleUrl === 'string' && entry.styleUrl.length > 0;
      const hasStyleObject = typeof entry.styleObject === 'object' && entry.styleObject !== null;
      const hasRaster = Array.isArray(entry.rasterTiles) && entry.rasterTiles.length > 0;
      expect(hasStyleUrl || hasStyleObject || hasRaster).toBe(true);

      // No credentials may be embedded in client-shipped endpoint URLs.
      const urls = [
        entry.styleUrl,
        ...(entry.rasterTiles ?? []),
        ...(entry.rasterLabelTiles ?? []),
      ].filter((u): u is string => typeof u === 'string');
      for (const url of urls) {
        expect(url.startsWith('https://'), `${entry.id} url must be https: ${url}`).toBe(true);
        expect(SECRET_QUERY.test(url), `${entry.id} url looks like it carries a secret: ${url}`).toBe(false);
      }
    },
  );

  it('uses only known free/attribution-based hosts for raster/style endpoints', () => {
    const allowedHosts = [
      'tiles.openfreemap.org',
      'tile.openstreetmap.org',
      'tile.opentopomap.org',
      'server.arcgisonline.com',
      'services.arcgisonline.com',
    ];
    for (const entry of BASEMAP_CATALOG) {
      const urls = [entry.styleUrl, ...(entry.rasterTiles ?? []), ...(entry.rasterLabelTiles ?? [])].filter(
        (u): u is string => typeof u === 'string',
      );
      for (const url of urls) {
        const host = new URL(url).host;
        expect(
          allowedHosts.some((h) => host === h || host.endsWith(`.${h}`)),
          `${entry.id} host not in verified allow-list: ${host}`,
        ).toBe(true);
      }
    }
  });

  it('keeps the two families queryable', () => {
    expect(listBasemapsByFamily('street-terrain').length).toBeGreaterThan(0);
    expect(listBasemapsByFamily('scientific-environmental').length).toBeGreaterThan(0);
    expect(getBasemap('ofm-positron')?.role).toBe('light-science');
  });
});

describe('Atlas2 inline MapLibre style specs', () => {
  it('MINIMAL_SCIENCE_STYLE is a valid v8-shaped spec with unique layer ids', () => {
    expect(MINIMAL_SCIENCE_STYLE.version).toBe(8);
    expect(MINIMAL_SCIENCE_STYLE.glyphs).toContain('tiles.openfreemap.org');
    expect(MINIMAL_SCIENCE_STYLE.sources.openmaptiles).toBeTruthy();
    const source = MINIMAL_SCIENCE_STYLE.sources.openmaptiles as { url?: string; attribution?: string };
    expect(source.url).toBe('https://tiles.openfreemap.org/planet');
    expect(source.attribution).toContain('OpenStreetMap');
    expect(MINIMAL_SCIENCE_STYLE.layers.length).toBeGreaterThanOrEqual(5);

    const ids = MINIMAL_SCIENCE_STYLE.layers.map((l) => String(l.id));
    expect(new Set(ids).size).toBe(ids.length);
    for (const layer of MINIMAL_SCIENCE_STYLE.layers) {
      expect(typeof layer.id).toBe('string');
      expect(typeof layer.type).toBe('string');
    }
  });

  it('ENV_ANALYSIS_STYLE removes symbol/label layers but keeps chrome', () => {
    expect(ENV_ANALYSIS_STYLE.version).toBe(8);
    expect(ENV_ANALYSIS_STYLE.layers.some((l) => l.type === 'symbol')).toBe(false);
    expect(ENV_ANALYSIS_STYLE.layers.some((l) => l.type === 'background')).toBe(true);
    expect(ENV_ANALYSIS_STYLE.layers.some((l) => l.type === 'line')).toBe(true);
  });

  it('exposes English-first and Arabic-first label expressions', () => {
    expect(LABEL_FIELD_EN_FIRST[0]).toBe('coalesce');
    expect(JSON.stringify(LABEL_FIELD_EN_FIRST)).toContain('name:en');
    expect(JSON.stringify(LABEL_FIELD_AR_FIRST)).toContain('name:ar');
  });

  it('every inline-style catalog entry references the exported spec', () => {
    const minimal = getBasemap('minimal-science');
    const analysis = getBasemap('env-analysis');
    expect(minimal?.styleObject).toBe(MINIMAL_SCIENCE_STYLE);
    expect(analysis?.styleObject).toBe(ENV_ANALYSIS_STYLE);
  });
});

describe('Atlas2 color ramps — structure & scientific contract', () => {
  it('has unique ramp ids across default and colorblind-safe sets', () => {
    const ids = ALL_COLOR_RAMPS.map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('covers the nine required variables in the default set', () => {
    const variables = new Set(COLOR_RAMPS.map((r) => r.variable));
    for (const variable of [
      'pm25',
      'pm10',
      'no2',
      'o3',
      'temp',
      'humidity',
      'radiation',
      'ndvi',
      'soil',
    ] as const) {
      expect(variables.has(variable), `missing ramp for ${variable}`).toBe(true);
    }
  });

  it.each(ALL_COLOR_RAMPS)(
    '$id: stops strictly ascending, colors/noData valid, domain coherent',
    (ramp) => {
      expect(ramp.stops.length).toBeGreaterThanOrEqual(2);
      expect(ramp.noData).toMatch(HEX_COLOR);
      expect(ramp.unit.trim().length).toBeGreaterThan(0);
      expect(ramp.domain[0]).toBeLessThan(ramp.domain[1]);
      expect(ramp.domainHint.trim().length).toBeGreaterThan(0);
      expect(ramp.basis.trim().length).toBeGreaterThan(20);

      for (const stop of ramp.stops) {
        expect(stop.color).toMatch(HEX_COLOR);
        expect(Number.isFinite(stop.value)).toBe(true);
      }
      for (let i = 1; i < ramp.stops.length; i += 1) {
        expect(ramp.stops[i].value).toBeGreaterThan(ramp.stops[i - 1].value);
      }
      // Stops should live inside (or exactly on) the declared domain.
      expect(ramp.stops[0].value).toBeGreaterThanOrEqual(ramp.domain[0]);
      expect(ramp.stops[ramp.stops.length - 1].value).toBeLessThanOrEqual(ramp.domain[1]);
    },
  );

  it('declares the shared no-data swatch as a valid hex color', () => {
    expect(NO_DATA_COLOR).toMatch(HEX_COLOR);
  });

  it('pairs every default ramp with an existing colorblind-safe alternative', () => {
    const cbIds = new Set(COLOR_RAMPS_COLORBLIND_SAFE.map((r) => r.id));
    for (const ramp of COLOR_RAMPS) {
      expect(ramp.cbAlternativeId, `${ramp.id} missing cbAlternativeId`).toBeTruthy();
      expect(cbIds.has(ramp.cbAlternativeId!)).toBe(true);
      const cb = getColorRamp(ramp.cbAlternativeId!);
      expect(cb?.colorblindSafe).toBe(true);
      expect(cb?.baseRampId).toBe(ramp.id);
      expect(cb?.variable).toBe(ramp.variable);
      expect(cb?.domain).toEqual(ramp.domain);
    }
  });

  it('resolves every recommended ramp id in the catalog', () => {
    for (const entry of BASEMAP_CATALOG) {
      for (const rampId of entry.recommendedRampIds ?? []) {
        expect(getColorRamp(rampId), `${entry.id} recommends unknown ramp ${rampId}`).toBeDefined();
      }
    }
  });
});

describe('sampleRampColor — no-data and interpolation behavior', () => {
  const pm = getColorRamp('aq-pm25-epa2024')!;
  const temp = getColorRamp('met-temp-c')!;

  it('maps missing / non-finite values to noData', () => {
    expect(sampleRampColor(pm, null)).toBe(pm.noData);
    expect(sampleRampColor(pm, undefined)).toBe(pm.noData);
    expect(sampleRampColor(pm, Number.NaN)).toBe(pm.noData);
  });

  it('clamps out-of-domain values to end colors', () => {
    expect(sampleRampColor(pm, -50)).toBe(pm.stops[0].color);
    expect(sampleRampColor(pm, 9999)).toBe(pm.stops[pm.stops.length - 1].color);
  });

  it('step ramps hold the band color until the next breakpoint', () => {
    // 12 µg/m³ sits in the Moderate band (9.1–35.4) → #ffff00.
    expect(sampleRampColor(pm, 12)).toBe('#ffff00');
    // 40 µg/m³ sits in USG band (35.5–55.4) → #ff7e00.
    expect(sampleRampColor(pm, 40)).toBe('#ff7e00');
  });

  it('linear ramps interpolate between surrounding colors', () => {
    const mid = sampleRampColor(temp, 24);
    expect(mid).toBe('#ffffbf'); // exact stop
    const between = sampleRampColor(temp, 27);
    expect(between).toMatch(HEX_COLOR);
    expect(between).not.toBe(temp.noData);
    expect(between).not.toBe(sampleRampColor(temp, 24));
  });
});
