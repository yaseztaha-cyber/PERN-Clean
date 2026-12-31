// Atlas 2.0 W5/W6 — services/geo-math.js unit tests.
//
// Pure: no network, no database, no npm dependencies beyond vitest itself.
//
// COORDINATE CONVENTION: every point is [longitude, latitude] (GeoJSON order).
// The sole exception is formatCoordinate(lat, lng), which is latitude-first.
//
// Run from pern-backend:
//   npm test -- __tests__/atlas2-geo-math.test.js

import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const geo = require('../services/geo-math');

const R = geo.EARTH_RADIUS_KM;
const CAIRO = [31.2357, 30.0444];
const ALEXANDRIA = [29.9187, 31.2001];

// Exact area of a lat/lng-bounded band on the sphere (edges follow parallels
// and meridians). The implementation instead builds great-circle polygon
// edges, so its answer differs by only a few parts per million for small
// cells; this closed form is an independent known-value anchor.
function bandAreaKm2(west, south, east, north) {
  const dLambda = ((east - west) * Math.PI) / 180;
  const sinSouth = Math.sin((south * Math.PI) / 180);
  const sinNorth = Math.sin((north * Math.PI) / 180);
  return R * R * dLambda * (sinNorth - sinSouth);
}

describe('atlas2 geo-math module contract', () => {
  it('exposes the required pure functions and the shared Earth radius', () => {
    expect(R).toBe(6371.0088); // same mean radius as services/station-alignment.js
    for (const name of [
      'haversineDistanceKm',
      'geodesicAreaKm2',
      'destinationPoint',
      'bufferBBox',
      'pointInPolygon',
      'bboxIntersects',
      'bboxContains',
      'simplifyDouglasPeucker',
      'clusterGrid',
      'formatCoordinate',
    ]) {
      expect(typeof geo[name]).toBe('function');
    }
  });
});

describe('haversineDistanceKm', () => {
  it('matches 1 degree of latitude ~= 111.19 km (Cairo meridian)', () => {
    const d = geo.haversineDistanceKm(CAIRO, [CAIRO[0], CAIRO[1] + 1]);
    expect(d).toBeGreaterThan(111.1);
    expect(d).toBeLessThan(111.3);
    expect(d).toBeCloseTo(111.19, 1);
    expect(d).toBeCloseTo(111.19508, 4);
  });

  it('matches 1 degree of longitude at the equator ~= 111.19 km', () => {
    expect(geo.haversineDistanceKm([0, 0], [1, 0])).toBeCloseTo(111.19508, 4);
  });

  it('shrinks longitude degrees with cos(lat): ~96.30 km at 30 N', () => {
    const d = geo.haversineDistanceKm([31, 30], [32, 30]);
    // Parallel (rhumb-line) length is R*cos(phi)*dLambda = 96.29776 km; the
    // great-circle arc is ~0.3 m shorter, so compare at 10 m precision.
    const parallelLength = R * Math.cos((30 * Math.PI) / 180) * (Math.PI / 180);
    expect(d).toBeCloseTo(parallelLength, 2);
    expect(Math.abs(d - parallelLength)).toBeLessThan(0.01);
    expect(d).toBeGreaterThan(96.2);
    expect(d).toBeLessThan(96.4);
  });

  it('returns 0 for identical points', () => {
    expect(geo.haversineDistanceKm(CAIRO, CAIRO)).toBe(0);
  });

  it('returns half the circumference for antipodal points (~20015 km)', () => {
    expect(geo.haversineDistanceKm([0, 0], [180, 0])).toBeCloseTo(Math.PI * R, 3);
  });

  it('gives the Cairo-Alexandria great-circle distance (~180 km)', () => {
    const d = geo.haversineDistanceKm(CAIRO, ALEXANDRIA);
    expect(d).toBeGreaterThan(178);
    expect(d).toBeLessThan(182);
    expect(d).toBeCloseTo(180, 0);
  });

  it('supports the flat (lng1, lat1, lng2, lat2) call form', () => {
    const viaArrays = geo.haversineDistanceKm(CAIRO, ALEXANDRIA);
    const viaFlat = geo.haversineDistanceKm(31.2357, 30.0444, 29.9187, 31.2001);
    expect(viaFlat).toBeCloseTo(viaArrays, 10);
  });

  it('accepts numeric strings (node-postgres numeric columns arrive as text)', () => {
    expect(geo.haversineDistanceKm(['31.2357', '30.0444'], ['31.2357', '31.0444']))
      .toBeCloseTo(111.19508, 3);
  });

  it('rejects out-of-range and non-numeric coordinates', () => {
    expect(() => geo.haversineDistanceKm([200, 30], CAIRO)).toThrow(RangeError);
    expect(() => geo.haversineDistanceKm([31, 91], CAIRO)).toThrow(RangeError);
    expect(() => geo.haversineDistanceKm([NaN, 30], CAIRO)).toThrow(TypeError);
    expect(() => geo.haversineDistanceKm(null, CAIRO)).toThrow(TypeError);
  });
});

describe('geodesicAreaKm2', () => {
  it('computes the 1-degree equator cell area (~12364 km2)', () => {
    const ring = [[0, 0], [1, 0], [1, 1], [0, 1]];
    const area = geo.geodesicAreaKm2(ring);
    expect(area).toBeGreaterThan(12363);
    expect(area).toBeLessThan(12365);
    // Independent spherical-band closed form, within 0.01%.
    expect(area).toBeGreaterThan(bandAreaKm2(0, 0, 1, 1) * 0.9999);
    expect(area).toBeLessThan(bandAreaKm2(0, 0, 1, 1) * 1.0001);
  });

  it('computes a Cairo-area 1x1 degree box (~10708 km2)', () => {
    const ring = [[31, 29.5], [32, 29.5], [32, 30.5], [31, 30.5]];
    const area = geo.geodesicAreaKm2(ring);
    expect(area).toBeGreaterThan(10700);
    expect(area).toBeLessThan(10716);
    const expected = bandAreaKm2(31, 29.5, 32, 30.5);
    expect(Math.abs(area - expected) / expected).toBeLessThan(1e-4);
  });

  it('computes a small 0.1-degree Cairo cell (~107 km2)', () => {
    const ring = [[31.2, 30.0], [31.3, 30.0], [31.3, 30.1], [31.2, 30.1]];
    const area = geo.geodesicAreaKm2(ring);
    expect(area).toBeGreaterThan(106);
    expect(area).toBeLessThan(109);
  });

  it('matches the stored Cairo field box area (agri_fields ~10,702.41 ha)', () => {
    // Real PERN anchor cross-checked by W6 (docs/atlas2/SPATIAL_SERVICES.md
    // Appendix A): the stored 0.1 x 0.1 degree box 31.0-31.1 E, 30.0-30.1 N
    // is 10,702.4077 ha under routes/agriculture.js:194-208 spherical ring
    // formula with R = 6,371,000 m, exactly matching agri_fields row
    // field-test-002. This module uses mean radius 6371.0088 km, so its
    // answer is ~3 ppm larger; lock both the absolute value and parity.
    const storedBox = [[31, 30], [31.1, 30], [31.1, 30.1], [31, 30.1]];
    const areaKm2 = geo.geodesicAreaKm2(storedBox);
    expect(areaKm2).toBeCloseTo(107.0244, 3);
    const hectares = areaKm2 * 100;
    expect(hectares).toBeCloseTo(10702.44, 1);
    const productionHectares = 10702.4077;
    expect(Math.abs(hectares - productionHectares) / productionHectares).toBeLessThan(1e-4);
  });

  it('treats a closed ring (repeated first point) identically', () => {
    const open = [[0, 0], [1, 0], [1, 1], [0, 1]];
    const closed = [...open, [0, 0]];
    expect(geo.geodesicAreaKm2(closed)).toBeCloseTo(geo.geodesicAreaKm2(open), 10);
  });

  it('scales ~4x when both dimensions double', () => {
    const one = geo.geodesicAreaKm2([[0, 0], [1, 0], [1, 1], [0, 1]]);
    const two = geo.geodesicAreaKm2([[0, 0], [2, 0], [2, 2], [0, 2]]);
    expect(two / one).toBeGreaterThan(3.99);
    expect(two / one).toBeLessThan(4.01);
  });

  it('accepts GeoJSON Polygon coordinates and uses the exterior ring only', () => {
    const exterior = [[31, 29.5], [32, 29.5], [32, 30.5], [31, 30.5]];
    const hole = [[31.4, 29.9], [31.6, 29.9], [31.6, 30.1], [31.4, 30.1]];
    const exteriorOnly = geo.geodesicAreaKm2(exterior);
    const withHole = geo.geodesicAreaKm2([exterior, hole]);
    expect(withHole).toBeCloseTo(exteriorOnly, 10); // holes intentionally ignored
  });

  it('rejects rings with fewer than 3 distinct positions', () => {
    expect(() => geo.geodesicAreaKm2([[0, 0], [1, 1]])).toThrow(TypeError);
    expect(() => geo.geodesicAreaKm2('not-a-ring')).toThrow(TypeError);
  });
});

describe('destinationPoint', () => {
  it('travels due north: latitude increases ~1 degree per 111.195 km, longitude fixed', () => {
    const [lng, lat] = geo.destinationPoint(CAIRO, 0, 111.195);
    expect(lng).toBeCloseTo(31.2357, 9);
    expect(lat).toBeCloseTo(31.0444, 5);
  });

  it('travels due east along the equator', () => {
    const [lng, lat] = geo.destinationPoint([0, 0], 90, 111.195);
    expect(lng).toBeCloseTo(1, 5);
    expect(Math.abs(lat)).toBeLessThan(1e-9);
  });

  it('supports the flat (lng, lat, bearing, distance) form', () => {
    const a = geo.destinationPoint(CAIRO, 45, 50);
    const b = geo.destinationPoint(31.2357, 30.0444, 45, 50);
    expect(a[0]).toBeCloseTo(b[0], 10);
    expect(a[1]).toBeCloseTo(b[1], 10);
  });

  it('round-trips: destination then haversine returns the travel distance', () => {
    const dest = geo.destinationPoint(CAIRO, 47, 123.4);
    expect(geo.haversineDistanceKm(CAIRO, dest)).toBeCloseTo(123.4, 6);
  });

  it('wraps longitude into [-180, 180)', () => {
    const [lng] = geo.destinationPoint([179.9, 0], 90, 200);
    expect(lng).toBeGreaterThanOrEqual(-180);
    expect(lng).toBeLessThan(180);
  });

  it('rejects negative or non-finite distance', () => {
    expect(() => geo.destinationPoint(CAIRO, 0, -5)).toThrow(RangeError);
    expect(() => geo.destinationPoint(CAIRO, 0, Infinity)).toThrow(RangeError);
  });
});

describe('bufferBBox', () => {
  it('builds a ~50 km Cairo box with the expected degree spans', () => {
    const b = geo.bufferBBox(31.2357, 30.0444, 50);
    expect(b.center).toEqual(CAIRO);
    expect(b.radiusKm).toBe(50);
    // 50 km / 111.195 km per degree latitude ~= 0.4497 degrees half-span.
    expect(b.north - b.south).toBeCloseTo(2 * 0.44966, 2);
    // Longitude degree at Cairo ~= 96.25 km -> half-span ~= 0.5195 degrees.
    expect(b.east - b.west).toBeCloseTo(2 * 0.5195, 2);
    expect(b.south).toBeLessThan(30.0444);
    expect(b.north).toBeGreaterThan(30.0444);
  });

  it('contains the centre and points within the radius, excludes points beyond it', () => {
    const b = geo.bufferBBox(CAIRO[0], CAIRO[1], 50);
    expect(geo.bboxContains(b, CAIRO)).toBe(true);
    const inside = geo.destinationPoint(CAIRO, 10, 40);
    const outside = geo.destinationPoint(CAIRO, 10, 60);
    expect(geo.bboxContains(b, inside)).toBe(true);
    expect(geo.bboxContains(b, outside)).toBe(false);
  });

  it('supports the [lng, lat] array call form and zero radius', () => {
    const degenerate = geo.bufferBBox(CAIRO, 0);
    expect(degenerate.west).toBeCloseTo(degenerate.east, 10);
    expect(degenerate.south).toBeCloseTo(degenerate.north, 10);
  });

  it('handles polar buffers without Infinity and clamps latitude', () => {
    const b = geo.bufferBBox(10, 89.9, 1000);
    expect(Number.isFinite(b.west)).toBe(true);
    expect(Number.isFinite(b.east)).toBe(true);
    expect(b.north).toBe(90);
    expect(b.east - b.west).toBe(360); // all longitudes covered
  });

  it('rejects negative radius', () => {
    expect(() => geo.bufferBBox(31, 30, -1)).toThrow(RangeError);
  });
});

describe('pointInPolygon', () => {
  const square = [[31, 29], [32, 29], [32, 31], [31, 31]];

  it('classifies interior, exterior, edge and vertex points', () => {
    expect(geo.pointInPolygon(31.2357, 30.0444, square)).toBe(true); // Cairo
    expect(geo.pointInPolygon(30.5, 30, square)).toBe(false);
    expect(geo.pointInPolygon(31, 30, square)).toBe(true);  // left edge
    expect(geo.pointInPolygon(32, 31, square)).toBe(true);  // corner
  });

  it('handles concave rings (L-shape notch is outside)', () => {
    // Bottom bar [0,10]x[0,5] + right bar [5,10]x[5,10]; notch = [0,5]x[5,10].
    const lShape = [[0, 0], [10, 0], [10, 10], [5, 10], [5, 5], [0, 5]];
    expect(geo.pointInPolygon(2, 2, lShape)).toBe(true);   // bottom bar
    expect(geo.pointInPolygon(7, 7, lShape)).toBe(true);   // right bar
    expect(geo.pointInPolygon(2, 7, lShape)).toBe(false);  // notch
  });

  it('supports the point-array call form', () => {
    expect(geo.pointInPolygon([31.5, 30.5], square)).toBe(true);
    expect(geo.pointInPolygon([33, 30.5], square)).toBe(false);
  });

  it('accepts numeric-string vertices', () => {
    const stringRing = [['31', '29'], ['32', '29'], ['32', '31'], ['31', '31']];
    expect(geo.pointInPolygon(31.5, 30.5, stringRing)).toBe(true);
  });

  it('throws for malformed rings or coordinates', () => {
    expect(() => geo.pointInPolygon(31, 30, [[0, 0], [1, 1]])).toThrow(TypeError);
    expect(() => geo.pointInPolygon(300, 30, square)).toThrow(RangeError);
  });
});

describe('bboxIntersects / bboxContains / normalizeBBox', () => {
  it('normalises array, west/south objects and codebase min/max objects', () => {
    expect(geo.normalizeBBox([30.7, 29.5, 31.8, 30.6]))
      .toEqual({ west: 30.7, south: 29.5, east: 31.8, north: 30.6 });
    expect(geo.normalizeBBox({ west: 1, south: 2, east: 3, north: 4 }))
      .toEqual({ west: 1, south: 2, east: 3, north: 4 });
    // Canonical shape from services/environmental-evidence.js parseBbox.
    expect(geo.normalizeBBox({ minLng: 30.7, minLat: 29.5, maxLng: 31.8, maxLat: 30.6 }))
      .toEqual({ west: 30.7, south: 29.5, east: 31.8, north: 30.6 });
  });

  it('detects intersection including edge touching', () => {
    expect(geo.bboxIntersects([0, 0, 1, 1], [0.5, 0.5, 2, 2])).toBe(true);
    expect(geo.bboxIntersects([0, 0, 1, 1], [1, 1, 2, 2])).toBe(true);
    expect(geo.bboxIntersects([0, 0, 1, 1], [2, 2, 3, 3])).toBe(false);
  });

  it('contains points in array and object forms', () => {
    const outer = [30, 29, 32, 31];
    expect(geo.bboxContains(outer, [31, 30])).toBe(true);
    expect(geo.bboxContains(outer, [33, 30])).toBe(false);
    expect(geo.bboxContains(outer, { lng: 31, lat: 30 })).toBe(true);
    expect(geo.bboxContains(outer, { longitude: 31, latitude: 30 })).toBe(true);
  });

  it('contains whole bboxes only when fully inside', () => {
    const outer = { minLng: 30, minLat: 29, maxLng: 32, maxLat: 31 };
    expect(geo.bboxContains(outer, [30.5, 29.5, 31.5, 30.5])).toBe(true);
    expect(geo.bboxContains(outer, [31, 30, 33, 31])).toBe(false); // extends east
  });

  it('rejects inverted or malformed bboxes', () => {
    expect(() => geo.normalizeBBox([2, 0, 1, 1])).toThrow(RangeError);
    expect(() => geo.normalizeBBox([0, 2, 1, 1])).toThrow(RangeError);
    expect(() => geo.normalizeBBox('nope')).toThrow(TypeError);
  });
});

describe('simplifyDouglasPeucker', () => {
  it('removes collinear intermediate points', () => {
    const line = [[0, 0], [1, 1], [2, 2], [3, 3]];
    const out = geo.simplifyDouglasPeucker(line, 0.0001);
    expect(out).toEqual([[0, 0], [3, 3]]);
  });

  it('keeps a deviation above tolerance and drops one below it', () => {
    const zigzag = [[0, 0], [1, 0], [2, 1], [3, 0], [4, 0]];
    const detailed = geo.simplifyDouglasPeucker(zigzag, 0.5);
    expect(detailed).toEqual([[0, 0], [2, 1], [4, 0]]);
    const coarse = geo.simplifyDouglasPeucker(zigzag, 2);
    expect(coarse).toEqual([[0, 0], [4, 0]]);
  });

  it('always retains first and last points', () => {
    const pts = [[0, 0], [5, 9], [10, 0]];
    const out = geo.simplifyDouglasPeucker(pts, 100);
    expect(out[0]).toEqual([0, 0]);
    expect(out[out.length - 1]).toEqual([10, 0]);
  });

  it('does not mutate the input and returns fresh point arrays', () => {
    const pts = [[0, 0], [1, 1], [2, 0]];
    const snapshot = JSON.stringify(pts);
    const out = geo.simplifyDouglasPeucker(pts, 0.5);
    expect(JSON.stringify(pts)).toBe(snapshot);
    expect(out[0]).not.toBe(pts[0]);
    expect(out[0]).toEqual(pts[0]);
  });

  it('rejects negative tolerance and non-array input', () => {
    expect(() => geo.simplifyDouglasPeucker([[0, 0]], -0.1)).toThrow(RangeError);
    expect(() => geo.simplifyDouglasPeucker(null, 0.1)).toThrow(TypeError);
  });
});

describe('clusterGrid', () => {
  it('aggregates points in one cell with count and averages', () => {
    const points = [[31.1, 30.1], [31.2, 30.2], [31.3, 30.3]];
    const clusters = geo.clusterGrid(points, 1);
    expect(clusters).toHaveLength(1);
    const c = clusters[0];
    expect(c.cell).toBe('31:30');
    expect(c.cellKey).toBe('31:30');
    expect(c.col).toBe(31);
    expect(c.row).toBe(30);
    expect(c.count).toBe(3);
    expect(c.avgLat).toBeCloseTo(30.2, 10);
    expect(c.avgLng).toBeCloseTo(31.2, 10);
    expect(c.center[0]).toBeCloseTo(31.2, 10);
    expect(c.center[1]).toBeCloseTo(30.2, 10);
    expect(c.bounds).toEqual({ west: 31, south: 30, east: 32, north: 31 });
  });

  it('separates points across cell boundaries and preserves counts', () => {
    const points = [[31.1, 30.1], [31.2, 30.2], [31.3, 30.3], [32.1, 31.1]];
    const clusters = geo.clusterGrid(points, 1);
    expect(clusters).toHaveLength(2);
    const total = clusters.reduce((s, c) => s + c.count, 0);
    expect(total).toBe(4);
    const other = clusters.find((c) => c.cell === '32:31');
    expect(other.count).toBe(1);
    expect(other.avgLng).toBeCloseTo(32.1, 10);
  });

  it('floors negative coordinates into negative cell indices', () => {
    const [c] = geo.clusterGrid([[-0.1, -0.1]], 1);
    expect(c.cell).toBe('-1:-1');
    expect(c.bounds).toEqual({ west: -1, south: -1, east: 0, north: 0 });
  });

  it('returns an empty array for no points and does not mutate input', () => {
    expect(geo.clusterGrid([], 1)).toEqual([]);
    const points = [[31.1, 30.1], [31.2, 30.2]];
    const snapshot = JSON.stringify(points);
    geo.clusterGrid(points, 1);
    expect(JSON.stringify(points)).toBe(snapshot);
  });

  it('rejects non-positive cell sizes', () => {
    expect(() => geo.clusterGrid([[0, 0]], 0)).toThrow(RangeError);
    expect(() => geo.clusterGrid([[0, 0]], -1)).toThrow(RangeError);
  });
});

describe('formatCoordinate', () => {
  it('formats Cairo in DMS with latitude first', () => {
    expect(geo.formatCoordinate(30.0444, 31.2357))
      .toBe(`30°02'39.8"N, 31°14'08.5"E`);
  });

  it('uses S/W hemispheres for negative coordinates (Sydney)', () => {
    expect(geo.formatCoordinate(-33.8688, 151.2093))
      .toBe(`33°52'07.7"S, 151°12'33.5"E`);
  });

  it('supports decimal-degree output and the [lng, lat] array form', () => {
    expect(geo.formatCoordinate(30.0444, 31.2357, { format: 'dd', decimals: 4 }))
      .toBe('30.0444, 31.2357');
    expect(geo.formatCoordinate([31.2357, 30.0444]))
      .toBe(`30°02'39.8"N, 31°14'08.5"E`);
  });

  it('rejects unknown formats and out-of-range coordinates', () => {
    expect(() => geo.formatCoordinate(30, 31, { format: 'utm' })).toThrow(RangeError);
    expect(() => geo.formatCoordinate(95, 31)).toThrow(RangeError);
  });
});
