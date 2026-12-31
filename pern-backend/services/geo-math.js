/**
 * Atlas 2.0 W5/W6 — dependency-free geodesic & geometry math (pure CommonJS).
 *
 * WHY THIS FILE EXISTS
 * --------------------
 * The PERN database has NO PostGIS extension (verified against the Atlas 2.0
 * execution baseline 2026-12-31 and database/migrations/*.sql: coordinates
 * live in plain numeric latitude/longitude columns with range CHECKs only),
 * and the backend intentionally has no Turf dependency. This module covers
 * the small set of spatial operations the Atlas 2.0 API and benchmarks need
 * without adding npm packages. It is NOT a Turf/PostGIS replacement: no
 * polygon overlay (union/intersection/difference), no polygon buffering, no
 * projection engine, no spatial index and no MVT generation.
 *
 * COORDINATE ORDER — READ THIS
 * ----------------------------
 * Every point accepted or returned by this module is a two-element array in
 * GeoJSON / longitude-first order:
 *
 *     [longitude, latitude]   // e.g. Cairo: [31.2357, 30.0444]
 *
 * Longitude range [-180, 180], latitude range [-90, 90], WGS84 decimal
 * degrees. The ONLY exception is formatCoordinate(lat, lng, ...), whose
 * positional arguments are latitude-first to match the conventional
 * "lat, lng" DMS notation and the W5 task signature.
 *
 * Existing backend code is mixed (station-alignment.haversineKm takes
 * (lat1, lon1, lat2, lon2)); this module deliberately standardises on
 * [lng, lat] point arrays. It does not refactor those older copies.
 *
 * VALIDATION / PURITY
 * -------------------
 * - Numeric strings from node-postgres `numeric` columns are accepted and
 *   coerced (pg returns numeric as text); booleans, null/undefined, '' and
 *   non-finite values throw TypeError. Out-of-range values throw RangeError.
 * - Inputs are never mutated. Functions that return points return fresh
 *   arrays. Polygon rings are read, not modified.
 * - Null Island [0, 0] is a mathematically valid coordinate here; the
 *   application-level sensor validator (hasValidCoords) rejects it, but a
 *   geometry library must not.
 *
 * EARTH MODEL
 * -----------
 * Mean Earth radius R = 6371.0088 km (IUGG mean radius R1), the same constant
 * used by services/station-alignment.js. Distances are great-circle
 * (haversine); areas are exact spherical-polygon solid-angle areas on that
 * sphere. Results are spherical approximations, not WGS84 ellipsoid
 * geodesy — sufficient for city/country-scale Atlas analytics.
 *
 * ANTIMERIDIAN / POLES
 * --------------------
 * Bounding boxes are planar in longitude/latitude degrees and do NOT model
 * antimeridian wrapping. Callers working near +/-180 should unwrap
 * longitudes into a continuous frame before calling. bufferBBox() keeps
 * west/east ordered and may return values outside [-180, 180] (unwrapped).
 * Polygon edges are assumed shorter than 180 degrees (true for all PERN
 * administrative/field polygons).
 */

'use strict';

const EARTH_RADIUS_KM = 6371.0088;
const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

// ---------------------------------------------------------------------------
// Validation / normalisation
// ---------------------------------------------------------------------------

/**
 * Coerce one coordinate component to a finite number.
 * Accepts numbers and non-empty numeric strings; rejects booleans
 * (Number(true) === 1 would otherwise slip through), null, '', NaN/Infinity.
 * @param {*} value
 * @param {string} name
 * @returns {number}
 */
function toCoordinateNumber(value, name) {
  let n;
  if (typeof value === 'number') {
    n = value;
  } else if (typeof value === 'string' && value.trim() !== '') {
    n = Number(value);
  } else {
    throw new TypeError(`${name} must be a finite number or numeric string, got ${String(value)}`);
  }
  if (typeof value === 'boolean' || !Number.isFinite(n)) {
    throw new TypeError(`${name} must be a finite number, got ${String(value)}`);
  }
  return n;
}

/**
 * Validate longitude/latitude ranges.
 * @param {number} lng
 * @param {number} lat
 * @param {string} [label]
 * @returns {[number, number]} the same values as a fresh tuple
 */
function validateLngLat(lng, lat, label = 'coordinate') {
  const lo = toCoordinateNumber(lng, `${label} longitude`);
  const la = toCoordinateNumber(lat, `${label} latitude`);
  if (lo < -180 || lo > 180) {
    throw new RangeError(`${label} longitude must be within [-180, 180], got ${lo}`);
  }
  if (la < -90 || la > 90) {
    throw new RangeError(`${label} latitude must be within [-90, 90], got ${la}`);
  }
  return [lo, la];
}

/**
 * Read a [lng, lat] point array (also accepts numeric strings).
 * @param {[*, *]} point
 * @param {string} [label]
 * @returns {[number, number]} fresh [lng, lat]
 */
function readPoint(point, label = 'point') {
  if (!Array.isArray(point) || point.length < 2) {
    throw new TypeError(`${label} must be a [longitude, latitude] array, got ${Array.isArray(point) ? `array of length ${point.length}` : typeof point}`);
  }
  return validateLngLat(point[0], point[1], label);
}

/** True when two [lng, lat] points are effectively identical. */
function samePoint(a, b, epsilonDeg = 1e-12) {
  return Math.abs(a[0] - b[0]) <= epsilonDeg && Math.abs(a[1] - b[1]) <= epsilonDeg;
}

/** Wrap a longitude in radians/degrees to [-180, 180). */
function wrapLongitudeDeg(lng) {
  let x = lng;
  while (x < -180) x += 360;
  while (x >= 180) x -= 360;
  return x;
}

// ---------------------------------------------------------------------------
// Great-circle distance
// ---------------------------------------------------------------------------

/**
 * Great-circle (haversine) distance between two [lng, lat] points.
 *
 * @param {[number, number]} a [lng, lat]
 * @param {[number, number]} b [lng, lat]
 * @returns {number} distance in kilometres (>= 0)
 *
 * @example
 * haversineDistanceKm([31.2357, 30.0444], [31.2357, 31.0444]); // ~111.195
 */
function haversineDistanceKm(a, b, c, d) {
  // Also accepts the flat form haversineDistanceKm(lng1, lat1, lng2, lat2),
  // still longitude-first (unlike the older station-alignment helper).
  let pointA = a;
  let pointB = b;
  if (typeof a === 'number' && typeof b === 'number') {
    pointA = [a, b];
    pointB = [c, d];
  }
  const [lng1, lat1] = readPoint(pointA, 'point a');
  const [lng2, lat2] = readPoint(pointB, 'point b');
  const phi1 = lat1 * DEG2RAD;
  const phi2 = lat2 * DEG2RAD;
  const dPhi = (lat2 - lat1) * DEG2RAD;
  const dLambda = (lng2 - lng1) * DEG2RAD;
  const h = Math.sin(dPhi / 2) ** 2
    + Math.cos(phi1) * Math.cos(phi2) * Math.sin(dLambda / 2) ** 2;
  // Clamp guards against floating-point drift slightly above 1 for
  // near-antipodal points.
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

// ---------------------------------------------------------------------------
// Spherical polygon area
// ---------------------------------------------------------------------------

function toUnitVector(lngDeg, latDeg) {
  const phi = latDeg * DEG2RAD;
  const lambda = lngDeg * DEG2RAD;
  const cosPhi = Math.cos(phi);
  return [cosPhi * Math.cos(lambda), cosPhi * Math.sin(lambda), Math.sin(phi)];
}

function dot3(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function cross3(a, b) {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

/**
 * Signed solid angle of the spherical triangle (a, b, c) on the unit sphere.
 *
 * Uses the van Oosterom-Strackee stable formula:
 *   tan(omega/2) = det(a,b,c) / (1 + a.b + b.c + c.a)
 * so omega = 2 * atan2(det, denominator). The determinant is signed, which
 * makes fan triangulation correct for simple concave rings as well:
 * overlapping pieces cancel with opposite signs.
 */
function triangleSolidAngle(a, b, c) {
  const det = dot3(a, cross3(b, c));
  const denominator = 1 + dot3(a, b) + dot3(b, c) + dot3(c, a);
  return 2 * Math.atan2(det, denominator);
}

/**
 * Area of an exterior ring on the spherical Earth.
 *
 * Accepts either:
 *   - an exterior ring: [[lng, lat], ...] (minimum 3 distinct positions), or
 *   - GeoJSON Polygon coordinates: [exteriorRing, ...holes] — only the
 *     exterior ring (first) is used; holes are ignored by design.
 *
 * The ring may be closed (first point repeated as last) or open.
 *
 * @param {Array} polygonLngLat ring, or array of rings
 * @returns {number} area in square kilometres (>= 0)
 * @throws {TypeError|RangeError} on malformed or out-of-range coordinates
 *
 * @example
 * // 1 degree x 1 degree cell on the equator ~= 12364 km^2
 * // (great-circle edges; the parallel-band closed form gives 12363.8).
 * geodesicAreaKm2([[0, 0], [1, 0], [1, 1], [0, 1]]);
 */
function geodesicAreaKm2(polygonLngLat) {
  if (!Array.isArray(polygonLngLat)) {
    throw new TypeError('geodesicAreaKm2 expects an exterior ring [[lng,lat],...] or Polygon coordinates');
  }

  let ring = polygonLngLat;
  // GeoJSON Polygon coordinates = array of rings; a ring's first element is
  // a point whose own first element is a number, whereas a rings array's
  // first ring's first point is an array.
  if (
    polygonLngLat.length > 0
    && Array.isArray(polygonLngLat[0])
    && Array.isArray(polygonLngLat[0][0])
  ) {
    ring = polygonLngLat[0];
  }

  let points = ring.map((p, i) => readPoint(p, `ring vertex ${i}`));
  if (points.length > 1 && samePoint(points[0], points[points.length - 1])) {
    points = points.slice(0, -1); // do not mutate caller; drop closing duplicate
  }
  if (points.length < 3) {
    throw new TypeError(`polygon exterior ring needs at least 3 distinct positions, got ${points.length}`);
  }

  const vectors = points.map(([lng, lat]) => toUnitVector(lng, lat));
  const origin = vectors[0];
  let solidAngle = 0;
  for (let i = 1; i < vectors.length - 1; i += 1) {
    solidAngle += triangleSolidAngle(origin, vectors[i], vectors[i + 1]);
  }
  return Math.abs(solidAngle) * EARTH_RADIUS_KM * EARTH_RADIUS_KM;
}

// ---------------------------------------------------------------------------
// Destination point & bounding box buffer
// ---------------------------------------------------------------------------

/**
 * Destination point given a start, initial bearing and travel distance.
 *
 * Uses the standard great-circle (spherical) destination formula.
 *
 * Call styles:
 *   destinationPoint([lng, lat], bearingDeg, distanceKm)
 *   destinationPoint(lng, lat, bearingDeg, distanceKm)
 *
 * @param {[number, number]|number} lngLat start [lng, lat], or start longitude
 * @param {number} bearingDegOrLat bearing degrees, or start latitude in flat form
 * @param {number} [distanceKmOrBearing] distance km, or bearing in flat form
 * @param {number} [maybeDistanceKm] distance km in flat form
 * @returns {[number, number]} destination [lng, lat], longitude wrapped
 *          to [-180, 180)
 */
function destinationPoint(lngLat, bearingDegOrLat, distanceKmOrBearing, maybeDistanceKm) {
  let startPoint = lngLat;
  let bearingDeg = bearingDegOrLat;
  let distanceKm = distanceKmOrBearing;
  if (!Array.isArray(lngLat)) {
    // Flat (lng, lat, bearing, distance) form.
    startPoint = [lngLat, bearingDegOrLat];
    bearingDeg = distanceKmOrBearing;
    distanceKm = maybeDistanceKm;
  }
  const [lng1, lat1] = readPoint(startPoint, 'start point');
  if (!Number.isFinite(bearingDeg)) {
    throw new TypeError(`bearingDeg must be a finite number, got ${String(bearingDeg)}`);
  }
  if (typeof distanceKm !== 'number' || !Number.isFinite(distanceKm) || distanceKm < 0) {
    throw new RangeError(`distanceKm must be a finite number >= 0, got ${String(distanceKm)}`);
  }

  const delta = distanceKm / EARTH_RADIUS_KM;
  const theta = bearingDeg * DEG2RAD;
  const phi1 = lat1 * DEG2RAD;
  const lambda1 = lng1 * DEG2RAD;

  const sinPhi2 = Math.sin(phi1) * Math.cos(delta)
    + Math.cos(phi1) * Math.sin(delta) * Math.cos(theta);
  const phi2 = Math.asin(Math.max(-1, Math.min(1, sinPhi2)));
  const lambda2 = lambda1 + Math.atan2(
    Math.sin(theta) * Math.sin(delta) * Math.cos(phi1),
    Math.cos(delta) - Math.sin(phi1) * Math.sin(phi2),
  );

  return [wrapLongitudeDeg(lambda2 * RAD2DEG), phi2 * RAD2DEG];
}

/**
 * Axis-aligned degree bounding box around a point for a radius in km.
 *
 * Latitude half-span is exact for the sphere; longitude half-span scales by
 * 1/cos(lat). Near a pole (or when the radius covers all longitudes) the
 * longitude span is set to 180 degrees. Latitude edges are clamped to
 * [-90, 90]. West/east are NOT antimeridian-wrapped and may fall outside
 * [-180, 180] (they stay ordered, so planar bbox tests keep working in an
 * unwrapped longitude frame).
 *
 * @param {number} lng centre longitude
 * @param {number} lat centre latitude
 * @param {number} radiusKm buffer radius (>= 0)
 * @returns {{west:number,south:number,east:number,north:number,
 *            center:[number,number], radiusKm:number, units:'degrees'}}
 */
function bufferBBox(lng, lat, radiusKm) {
  // Also accept bufferBBox([lng, lat], radiusKm).
  if (Array.isArray(lng) && lat !== undefined && radiusKm === undefined) {
    radiusKm = lat;
    [lng, lat] = lng;
  }
  const [centerLng, centerLat] = validateLngLat(lng, lat, 'buffer centre');
  if (typeof radiusKm !== 'number' || !Number.isFinite(radiusKm) || radiusKm < 0) {
    throw new RangeError(`radiusKm must be a finite number >= 0, got ${String(radiusKm)}`);
  }

  const deltaRad = radiusKm / EARTH_RADIUS_KM;
  const latDeltaDeg = deltaRad * RAD2DEG;

  let lngDeltaDeg;
  const cosLat = Math.cos(centerLat * DEG2RAD);
  if (cosLat < 1e-12 || deltaRad / cosLat >= Math.PI) {
    // Buffer reaches the pole / covers every longitude.
    lngDeltaDeg = 180;
  } else {
    lngDeltaDeg = (deltaRad / cosLat) * RAD2DEG;
  }

  return {
    west: centerLng - lngDeltaDeg,
    south: Math.max(-90, centerLat - latDeltaDeg),
    east: centerLng + lngDeltaDeg,
    north: Math.min(90, centerLat + latDeltaDeg),
    center: [centerLng, centerLat],
    radiusKm,
    units: 'degrees',
  };
}

// ---------------------------------------------------------------------------
// Point in polygon (exterior ring, ray casting)
// ---------------------------------------------------------------------------

const PIP_EPS = 1e-12; // degrees (also used for cross-product tolerance)

/**
 * True if (lng, lat) lies on the segment a-b (inclusive), within PIP_EPS.
 */
function onSegment(lng, lat, a, b) {
  const cross = (b[0] - a[0]) * (lat - a[1]) - (b[1] - a[1]) * (lng - a[0]);
  if (Math.abs(cross) > PIP_EPS) return false;
  return lng >= Math.min(a[0], b[0]) - PIP_EPS
    && lng <= Math.max(a[0], b[0]) + PIP_EPS
    && lat >= Math.min(a[1], b[1]) - PIP_EPS
    && lat <= Math.max(a[1], b[1]) + PIP_EPS;
}

/**
 * Point-in-polygon for an EXTERIOR RING ONLY (no holes), ray-casting.
 *
 * Boundary points (edge or vertex) are considered inside. The ring need not
 * be explicitly closed; the last vertex connects back to the first.
 *
 * Call styles:
 *   pointInPolygon(lng, lat, ring)
 *   pointInPolygon([lng, lat], ring)
 *
 * @param {number|number[]} lng longitude, or a [lng, lat] point
 * @param {number|Array} lat latitude, or the ring when using point-array form
 * @param {Array<[number,number]>} [ring] exterior ring in [lng, lat] order
 * @returns {boolean}
 */
function pointInPolygon(lng, lat, ring) {
  // pointInPolygon([lng, lat], ring)
  if (Array.isArray(lng) && Array.isArray(lat) && ring === undefined) {
    ring = lat;
    const point = readPoint(lng, 'point');
    lng = point[0];
    lat = point[1];
  } else {
    const point = validateLngLat(lng, lat, 'point');
    lng = point[0];
    lat = point[1];
  }

  if (!Array.isArray(ring) || ring.length < 3) {
    throw new TypeError(`pointInPolygon ring must be an array of at least 3 points, got ${Array.isArray(ring) ? ring.length : typeof ring}`);
  }
  const vertices = ring.map((p, i) => readPoint(p, `ring vertex ${i}`));

  // Boundary check first: ray casting alone is inconsistent for points
  // exactly on an edge/vertex.
  for (let i = 0; i < vertices.length; i += 1) {
    const a = vertices[i];
    const b = vertices[(i + 1) % vertices.length];
    if (onSegment(lng, lat, a, b)) return true;
  }

  let inside = false;
  for (let i = 0, j = vertices.length - 1; i < vertices.length; j = i, i += 1) {
    const xi = vertices[i][0];
    const yi = vertices[i][1];
    const xj = vertices[j][0];
    const yj = vertices[j][1];

    // Standard half-open crossing rule; horizontal edges never cross.
    if ((yi > lat) !== (yj > lat)) {
      const xIntersect = xi + ((xj - xi) * (lat - yi)) / (yj - yi);
      if (xIntersect > lng) inside = !inside;
    }
  }
  return inside;
}

// ---------------------------------------------------------------------------
// Bounding boxes
// ---------------------------------------------------------------------------

/**
 * Normalise a bbox to {west, south, east, north}.
 * Accepts [west, south, east, north] arrays or
 * {west,south,east,north} objects (also accepts lng/lat aliases).
 *
 * Does NOT enforce [-180,180] on west/east so unwrapped antimeridian frames
 * keep working; enforces finiteness and ordering.
 *
 * @param {number[]|object} bbox
 * @returns {{west:number,south:number,east:number,north:number}}
 */
function normalizeBBox(bbox) {
  let west;
  let south;
  let east;
  let north;

  if (Array.isArray(bbox)) {
    if (bbox.length < 4) {
      throw new TypeError(`bbox array must have 4 elements [west,south,east,north], got ${bbox.length}`);
    }
    [west, south, east, north] = bbox;
  } else if (bbox && typeof bbox === 'object') {
    // Accept this module's names plus the codebase canonical
    // {minLng,minLat,maxLng,maxLat} (see environmental-evidence.parseBbox)
    // and common x/y aliases.
    west = bbox.west !== undefined ? bbox.west
      : (bbox.minLng !== undefined ? bbox.minLng : bbox.minX);
    south = bbox.south !== undefined ? bbox.south
      : (bbox.minLat !== undefined ? bbox.minLat : bbox.minY);
    east = bbox.east !== undefined ? bbox.east
      : (bbox.maxLng !== undefined ? bbox.maxLng : bbox.maxX);
    north = bbox.north !== undefined ? bbox.north
      : (bbox.maxLat !== undefined ? bbox.maxLat : bbox.maxY);
  } else {
    throw new TypeError(`bbox must be a [w,s,e,n] array or {west,south,east,north} object, got ${typeof bbox}`);
  }

  west = toCoordinateNumber(west, 'bbox west');
  south = toCoordinateNumber(south, 'bbox south');
  east = toCoordinateNumber(east, 'bbox east');
  north = toCoordinateNumber(north, 'bbox north');

  if (south < -90 || south > 90 || north < -90 || north > 90) {
    throw new RangeError(`bbox south/north must be within [-90,90], got ${south},${north}`);
  }
  if (south > north) {
    throw new RangeError(`bbox south (${south}) must be <= north (${north})`);
  }
  if (west > east) {
    throw new RangeError(`bbox west (${west}) must be <= east (${east}); antimeridian-crossing bboxes must be unwrapped first`);
  }
  return { west, south, east, north };
}

/**
 * True if two bboxes share at least one point (edge touching counts).
 * @param {number[]|object} a [w,s,e,n] or bbox object
 * @param {number[]|object} b
 * @returns {boolean}
 */
function bboxIntersects(a, b) {
  const A = normalizeBBox(a);
  const B = normalizeBBox(b);
  return !(A.east < B.west
    || B.east < A.west
    || A.north < B.south
    || B.north < A.south);
}

/**
 * True if `target` is contained by `outer`.
 *
 * target may be:
 *   - a point [lng, lat] or {lng, lat} / {longitude, latitude}, or
 *   - a bbox [w,s,e,n] / {west,south,east,north}, in which case full
 *     bbox containment is tested.
 *
 * Boundaries are inclusive.
 *
 * @param {number[]|object} outer
 * @param {number[]|object} target
 * @returns {boolean}
 */
function bboxContains(outer, target) {
  const O = normalizeBBox(outer);

  // Point as {lng, lat} / {longitude, latitude}.
  if (!Array.isArray(target) && target && typeof target === 'object'
    && (target.lng !== undefined || target.longitude !== undefined)) {
    const lng = toCoordinateNumber(target.lng !== undefined ? target.lng : target.longitude, 'target lng');
    const lat = toCoordinateNumber(target.lat !== undefined ? target.lat : target.latitude, 'target lat');
    validateLngLat(lng, lat, 'target point');
    return lng >= O.west && lng <= O.east && lat >= O.south && lat <= O.north;
  }

  if (Array.isArray(target) && target.length === 2) {
    const [lng, lat] = readPoint(target, 'target point');
    return lng >= O.west && lng <= O.east && lat >= O.south && lat <= O.north;
  }

  // Everything else is treated as a bbox.
  const T = normalizeBBox(target);
  return T.west >= O.west && T.east <= O.east && T.south >= O.south && T.north <= O.north;
}

// ---------------------------------------------------------------------------
// Douglas-Peucker simplification (equirectangular degree space)
// ---------------------------------------------------------------------------

/**
 * Perpendicular distance from point p to the infinite line through a,b,
 * measured in coordinate degrees. Degenerate a===b falls back to point
 * distance from a.
 */
function perpendicularDistanceDeg(p, a, b) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  if (dx === 0 && dy === 0) {
    return Math.hypot(p[0] - a[0], p[1] - a[1]);
  }
  // |cross(a->b, a->p)| / |a->b|
  const cross = dx * (a[1] - p[1]) - (a[0] - p[0]) * dy;
  return Math.abs(cross) / Math.hypot(dx, dy);
}

/**
 * Simplify a [lng, lat] path with the Douglas-Peucker algorithm.
 *
 * Distance is planar perpendicular distance in DEGREES (equirectangular
 * approximation). At high latitudes one degree of longitude is shorter than
 * one degree of latitude; callers needing a metric tolerance should scale
 * longitude differences by cos(lat) beforehand (or pick a smaller degree
 * tolerance). The first and last points are always retained.
 *
 * Iterative (stack-based) implementation so very long paths do not recurse
 * into a stack overflow. Input is not mutated; returned points are fresh
 * arrays.
 *
 * @param {Array<[number,number]>} points
 * @param {number} toleranceDeg perpendicular distance threshold in degrees
 *        (>= 0); points farther than this from a kept segment are retained.
 * @returns {Array<[number,number]>} simplified path
 */
function simplifyDouglasPeucker(points, toleranceDeg) {
  if (!Array.isArray(points)) {
    throw new TypeError(`points must be an array of [lng,lat], got ${typeof points}`);
  }
  const tolerance = toCoordinateNumber(toleranceDeg, 'toleranceDeg');
  if (tolerance < 0) {
    throw new RangeError(`toleranceDeg must be >= 0, got ${toleranceDeg}`);
  }
  const input = points.map((p, i) => readPoint(p, `path point ${i}`));
  if (input.length <= 2) {
    return input.map((p) => [p[0], p[1]]);
  }

  const keep = new Uint8Array(input.length);
  keep[0] = 1;
  keep[input.length - 1] = 1;

  const stack = [[0, input.length - 1]];
  while (stack.length) {
    const [first, last] = stack.pop();
    let maxDistance = -1;
    let maxIndex = -1;
    for (let i = first + 1; i < last; i += 1) {
      const d = perpendicularDistanceDeg(input[i], input[first], input[last]);
      if (d > maxDistance) {
        maxDistance = d;
        maxIndex = i;
      }
    }
    // Strictly greater than tolerance: points exactly on the tolerance line
    // are dropped, matching the common DP convention.
    if (maxIndex !== -1 && maxDistance > tolerance) {
      keep[maxIndex] = 1;
      stack.push([first, maxIndex]);
      stack.push([maxIndex, last]);
    }
  }

  const result = [];
  for (let i = 0; i < input.length; i += 1) {
    if (keep[i]) result.push([input[i][0], input[i][1]]);
  }
  return result;
}

// ---------------------------------------------------------------------------
// Grid aggregation
// ---------------------------------------------------------------------------

/**
 * Aggregate [lng, lat] points into equal-degree grid cells.
 *
 * Cell (col, row) is:
 *   col = floor(lng / cellSizeDeg), row = floor(lat / cellSizeDeg)
 * so a cell spans [col*s, (col+1)*s) x [row*s, (row+1)*s). Negative
 * coordinates floor correctly (e.g. lng -0.1 with s=1 -> col -1).
 *
 * Cells are returned in first-seen (insertion) order. Each cluster carries
 * the literal `cell` key "col:row" plus structured col/row/bounds fields so
 * callers can use either.
 *
 * @param {Array<[number,number]>} points
 * @param {number} cellSizeDeg positive cell size in degrees
 * @returns {Array<{cell:string, cellKey:string, col:number, row:number,
 *   bounds:{west:number,south:number,east:number,north:number},
 *   count:number, avgLat:number, avgLng:number, center:[number,number]}>}
 */
function clusterGrid(points, cellSizeDeg) {
  if (!Array.isArray(points)) {
    throw new TypeError(`points must be an array of [lng,lat], got ${typeof points}`);
  }
  const size = toCoordinateNumber(cellSizeDeg, 'cellSizeDeg');
  if (!(size > 0)) {
    throw new RangeError(`cellSizeDeg must be a finite number > 0, got ${cellSizeDeg}`);
  }

  const cells = new Map();
  points.forEach((raw, index) => {
    const [lng, lat] = readPoint(raw, `cluster point ${index}`);
    const col = Math.floor(lng / size);
    const row = Math.floor(lat / size);
    const key = `${col}:${row}`;
    let acc = cells.get(key);
    if (!acc) {
      acc = { col, row, count: 0, sumLat: 0, sumLng: 0 };
      cells.set(key, acc);
    }
    acc.count += 1;
    acc.sumLat += lat;
    acc.sumLng += lng;
  });

  return Array.from(cells.entries()).map(([key, acc]) => ({
    cell: key,
    cellKey: key,
    col: acc.col,
    row: acc.row,
    bounds: {
      west: acc.col * size,
      south: acc.row * size,
      east: (acc.col + 1) * size,
      north: (acc.row + 1) * size,
    },
    count: acc.count,
    avgLat: acc.sumLat / acc.count,
    avgLng: acc.sumLng / acc.count,
    center: [acc.sumLng / acc.count, acc.sumLat / acc.count],
  }));
}

// ---------------------------------------------------------------------------
// Coordinate formatting (DMS)
// ---------------------------------------------------------------------------

/**
 * Convert one decimal degree value to DMS components.
 * @returns {{degrees:number, minutes:number, seconds:number, hemisphere:string}}
 */
function toDMSComponents(value, positiveHemisphere, negativeHemisphere, secondsDecimals) {
  const hemisphere = value >= 0 ? positiveHemisphere : negativeHemisphere;
  const absolute = Math.abs(value);
  let degrees = Math.floor(absolute);
  let minutesFloat = (absolute - degrees) * 60;
  let minutes = Math.floor(minutesFloat);
  let seconds = (minutesFloat - minutes) * 60;

  // Round seconds first; carry 60s -> 1m and 60m -> 1deg.
  const factor = 10 ** secondsDecimals;
  let roundedSeconds = Math.round(seconds * factor) / factor;
  if (roundedSeconds >= 60) {
    roundedSeconds = 0;
    minutes += 1;
  }
  if (minutes >= 60) {
    minutes = 0;
    degrees += 1;
  }
  return { degrees, minutes, seconds: roundedSeconds, hemisphere };
}

function formatDMSComponent(value, posHemi, negHemi, secondsDecimals) {
  const c = toDMSComponents(value, posHemi, negHemi, secondsDecimals);
  const secondsWidth = secondsDecimals > 0 ? 3 + secondsDecimals : 2; // "ss.s" / "ss"
  const secondsText = c.seconds.toFixed(secondsDecimals).padStart(secondsWidth, '0');
  const minutesText = String(c.minutes).padStart(2, '0');
  return `${c.degrees}\u00B0${minutesText}'${secondsText}"${c.hemisphere}`;
}

/**
 * Format coordinates as DMS (default) or decimal degrees.
 *
 * NOTE ARGUMENT ORDER: formatCoordinate(lat, lng) is latitude-first, unlike
 * the [lng, lat] point arrays used everywhere else in this module.
 * A single [lng, lat] array may also be passed: formatCoordinate([lng, lat]).
 *
 * @param {number|number[]} lat latitude, or a [lng, lat] point array
 * @param {number} [lng] longitude (omit when passing an array as first arg)
 * @param {object} [options]
 * @param {'dms'|'dd'} [options.format='dms']
 * @param {number} [options.secondsDecimals=1] DMS second decimals (0..6)
 * @param {number} [options.decimals=4] decimal-degree places for format 'dd'
 * @returns {string} e.g. `30°02'39.8"N, 31°14'08.5"E`
 */
function formatCoordinate(lat, lng, options = {}) {
  // formatCoordinate([lng, lat], options?)
  if (Array.isArray(lat) && lng !== undefined && typeof lng === 'object' && !Array.isArray(lng)) {
    options = lng;
    const point = readPoint(lat, 'coordinate');
    lng = point[0];
    lat = point[1];
  } else if (Array.isArray(lat) && lng === undefined) {
    const point = readPoint(lat, 'coordinate');
    lng = point[0];
    lat = point[1];
  }
  const [validLng, validLat] = validateLngLat(lng, lat, 'coordinate');

  const format = options.format || 'dms';
  if (format !== 'dms' && format !== 'dd') {
    throw new RangeError(`options.format must be 'dms' or 'dd', got ${format}`);
  }
  const secondsDecimals = options.secondsDecimals === undefined ? 1 : options.secondsDecimals;
  if (!Number.isInteger(secondsDecimals) || secondsDecimals < 0 || secondsDecimals > 6) {
    throw new RangeError(`secondsDecimals must be an integer 0..6, got ${secondsDecimals}`);
  }
  const decimals = options.decimals === undefined ? 4 : options.decimals;
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 12) {
    throw new RangeError(`decimals must be an integer 0..12, got ${decimals}`);
  }

  if (format === 'dd') {
    return `${validLat.toFixed(decimals)}, ${validLng.toFixed(decimals)}`;
  }
  const latText = formatDMSComponent(validLat, 'N', 'S', secondsDecimals);
  const lngText = formatDMSComponent(validLng, 'E', 'W', secondsDecimals);
  return `${latText}, ${lngText}`;
}

module.exports = {
  EARTH_RADIUS_KM,
  DEG2RAD,
  RAD2DEG,
  // validation helpers (exported for route reuse/testing)
  validateLngLat,
  readPoint,
  normalizeBBox,
  wrapLongitudeDeg,
  // required W5/W6 API
  haversineDistanceKm,
  geodesicAreaKm2,
  destinationPoint,
  bufferBBox,
  pointInPolygon,
  bboxIntersects,
  bboxContains,
  simplifyDouglasPeucker,
  clusterGrid,
  formatCoordinate,
};
