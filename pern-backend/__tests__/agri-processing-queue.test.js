import { describe, it, expect, vi } from 'vitest';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);

const av = require('../services/assessment-version');
const queue = require('../services/agri-processing-queue');
const svc = require('../services/sentinel2-processing');
const runner = require('../services/agri-assessment-runner');
const scheduler = require('../services/agri-scheduler');
const waporIngest = require('../services/agri-wapor-ingestion');

describe('evidence fingerprint (assessment-version)', () => {
  const ev = { ndviIds: ['b', 'a'], weatherTime: '2026-12-18T10:00', soilAvailable: true, waporAvailable: false, sentinelAvailable: true };

  it('is deterministic for identical evidence', () => {
    expect(av.computeFingerprint('f1', ev)).toBe(av.computeFingerprint('f1', { ...ev }));
  });

  it('ignores ndviIds ordering', () => {
    expect(av.computeFingerprint('f1', ev)).toBe(
      av.computeFingerprint('f1', { ...ev, ndviIds: ['a', 'b'] }));
  });

  it('changes when actual evidence changes', () => {
    expect(av.computeFingerprint('f1', ev)).not.toBe(
      av.computeFingerprint('f1', { ...ev, weatherTime: '2026-12-18T11:00' }));
    expect(av.computeFingerprint('f1', ev)).not.toBe(
      av.computeFingerprint('f1', { ...ev, ndviIds: ['a', 'b', 'c'] }));
    expect(av.computeFingerprint('f1', ev)).not.toBe(
      av.computeFingerprint('f2', ev));
  });

  it('saveAssessmentVersion deduplicates identical evidence', async () => {
    const queries = [];
    const pool = {
      query: vi.fn(async (sql, params) => {
        queries.push(sql);
        if (sql.includes("input_evidence->>'fingerprint'")) {
          return { rows: [{ id: 'av-f1-1', version: 'v1-abcdef12', generated_at: '2026-12-18T10:00:00Z' }] };
        }
        return { rows: [] };
      }),
    };
    const fp = av.computeFingerprint('f1', ev);
    const saved = await av.saveAssessmentVersion('f1', { findings: [], recommendations: [] }, {}, fp, pool);
    expect(saved.deduplicated).toBe(true);
    expect(saved.version).toBe('v1-abcdef12');
    expect(queries.some(q => q.includes('INSERT INTO agri_assessment_versions'))).toBe(false);
  });
});

describe('sentinel2-processing pure helpers', () => {
  it('validates TIFF magic bytes', () => {
    const little = Buffer.alloc(100); little[0] = 0x49; little[1] = 0x49;
    const big = Buffer.alloc(100); big[0] = 0x4d; big[1] = 0x4d;
    expect(svc.isValidTiffHeader(little)).toBe(true);
    expect(svc.isValidTiffHeader(big)).toBe(true);
    expect(svc.isValidTiffHeader(Buffer.alloc(100))).toBe(false);
    expect(svc.isValidTiffHeader(Buffer.alloc(50))).toBe(false);
  });

  it('maps pern-ai stats including valid coverage', () => {
    const mapped = svc.mapRasterStats({
      stats: { mean: 0.42, median: 0.4, min: -0.1, max: 0.9, std: 0.11, valid_pixels: 750, total_pixels: 1000 },
      width: 32, height: 32, crs: 'EPSG:32636', bounds: [[30, 31], [31, 32]], nodata: -9999,
    });
    expect(mapped.mean).toBe(0.42);
    expect(mapped.validPixelPct).toBe(75);
    expect(mapped.validPixels).toBe(750);
  });

  it('returns null without usable stats (never fabricates)', () => {
    expect(svc.mapRasterStats({ stats: {} })).toBeNull();
    expect(svc.mapRasterStats(null)).toBeNull();
    expect(svc.mapRasterStats({})).toBeNull();
  });

  it('product ids are deterministic and length-capped', () => {
    expect(svc.productIdFor('field-001', 'S2A_X')).toBe('s2-field-001-S2A_X');
    const long = svc.productIdFor('f', 'x'.repeat(200));
    expect(long.length).toBeLessThanOrEqual(90);
  });
});

describe('agri-processing-queue', () => {
  it('derives a single-day processing window from the acquisition timestamp', () => {
    expect(queue.deriveWindow('2026-12-03T06:33:21.025Z')).toEqual({ startDate: '2026-12-03', endDate: '2026-12-03' });
  });

  it('retry transitions: pending with backoff, then failed at max attempts', () => {
    const now = new Date('2026-12-18T00:00:00Z');
    const first = queue.afterFailure(1, 3, now);
    expect(first.status).toBe('pending');
    expect(first.nextAttemptAt.getTime()).toBeGreaterThan(now.getTime());
    expect(queue.afterFailure(3, 3, now)).toEqual({ status: 'failed', nextAttemptAt: null });
  });

  it('enqueueJob is idempotent when the job already exists', async () => {
    const existing = { id: 'job-1', status: 'succeeded' };
    const pool = {
      query: vi.fn(async (sql) => {
        if (sql.includes('INSERT INTO agri_processing_jobs')) return { rows: [] }; // ON CONFLICT DO NOTHING
        return { rows: [existing] };
      }),
    };
    const { job, created } = await queue.enqueueJob(pool, { fieldId: 'f1', acquisitionId: 'a1' });
    expect(created).toBe(false);
    expect(job).toBe(existing);
  });

  it('executeJob persists success and triggers reassessment', async () => {
    const updates = [];
    const pool = {
      query: vi.fn(async (sql, params) => {
        if (sql.includes('FROM agri_satellite_acquisitions')) {
          return { rows: [{ acquisition_date: '2026-12-03T06:33:21Z' }] };
        }
        updates.push({ sql, params });
        return { rows: [] };
      }),
    };
    const job = { id: 'job-9', field_id: 'f1', acquisition_id: 'acq-1', attempts: 1, max_attempts: 3, payload: {} };
    const process = vi.fn(async () => ({ observationId: 's2-f1-acq-1', stats: { mean: 0.5 }, statsError: null }));
    const onObservationPersisted = vi.fn(async () => ({ deduplicated: false, version: 'v2' }));

    await queue.executeJob(pool, job, { process, onObservationPersisted });

    expect(process).toHaveBeenCalledWith(expect.objectContaining({
      fieldId: 'f1', acquisitionId: 'acq-1', startDate: '2026-12-03', endDate: '2026-12-03',
    }));
    expect(updates.some(u => u.sql.includes("status = 'succeeded'") && u.params[1] === 's2-f1-acq-1')).toBe(true);
    expect(onObservationPersisted).toHaveBeenCalledWith('f1');
  });

  it('executeJob fails (for retry) when raster statistics are unavailable', async () => {
    const pool = { query: vi.fn(async () => ({ rows: [] })) };
    const job = { id: 'job-10', field_id: 'f1', acquisition_id: 'acq-1', attempts: 1, max_attempts: 3, payload: { startDate: '2026-12-03', endDate: '2026-12-03' } };
    const process = vi.fn(async () => ({ observationId: 's2-f1-acq-1', stats: null, statsError: new Error('pern-ai unavailable') }));
    await expect(queue.executeJob(pool, job, { process })).rejects.toThrow('pern-ai unavailable');
  });
});

describe('assessment runner fingerprint evidence', () => {
  it('fingerprints only actual evidence identity (ids, times, periods, rules)', () => {
    const evidence = {
      products: [{ id: 'p2' }, { id: 'p1' }],
      weather: { current: { time: '2026-12-18T10:00' } },
      soil: { textureClass: 'Clay loam' },
      wapor: { aeti: { mean: 3.1, period: '2026-12-01?2026-12-10' } },
    };
    const a = runner.fingerprintEvidence(evidence);
    const b = runner.fingerprintEvidence({ ...evidence, soil: null });
    expect(a.rulesVersion).toBe(av.RULES_VERSION);
    expect(av.computeFingerprint('f1', a)).not.toBe(av.computeFingerprint('f1', b));
    expect(av.computeFingerprint('f1', a)).toBe(av.computeFingerprint('f1', a));
  });

  it('buckets weather time to the hour (15-min model steps do not republish)', () => {
    const base = { products: [], weather: { current: { time: '2026-12-18T00:30' } }, soil: null, wapor: null };
    const step = { ...base, weather: { current: { time: '2026-12-18T00:45' } } };
    const nextHour = { ...base, weather: { current: { time: '2026-12-18T01:00' } } };
    expect(av.computeFingerprint('f1', runner.fingerprintEvidence(base)))
      .toBe(av.computeFingerprint('f1', runner.fingerprintEvidence(step)));
    expect(av.computeFingerprint('f1', runner.fingerprintEvidence(base)))
      .not.toBe(av.computeFingerprint('f1', runner.fingerprintEvidence(nextHour)));
  });

  it('fingerprint captures material values, not just availability', () => {
    const base = {
      products: [{ id: 'p1' }], prodRows: [{ id: 'p1', _quality: 'usable' }],
      productStats: { p1: { stats: { mean: 0.42 } } },
      weather: { current: { time: '2026-12-18T10:00', temperature_2m: 20.4, relative_humidity_2m: 50 } },
      soil: { sand: 42.35, silt: 29.08, clay: 28.57, ph: 7.97, textureClass: 'Clay loam' },
      wapor: { aeti: { mean: 3.1, period: '2025-04-11?2025-04-20' } },
      field: { crop_type: 'wheat', planting_date: null },
    };
    const fp = (e) => av.computeFingerprint('f1', runner.fingerprintEvidence(e));
    expect(fp(base)).toBe(fp(base));
    // Changed soil value (same availability) must change the fingerprint.
    expect(fp({ ...base, soil: { ...base.soil, ph: 8.4 } })).not.toBe(fp(base));
    // Changed NDVI mean (same id) must change the fingerprint.
    expect(fp({ ...base, productStats: { p1: { stats: { mean: 0.43 } } } })).not.toBe(fp(base));
    // Quality downgrade must change the fingerprint.
    expect(fp({ ...base, prodRows: [{ id: 'p1', _quality: 'partial' }] })).not.toBe(fp(base));
    // Planting date supplied by farmer must change the fingerprint.
    expect(fp({ ...base, field: { ...base.field, planting_date: '2026-11-01' } })).not.toBe(fp(base));
  });
});

describe('observation quality policy', () => {
  it('classifies coverage: usable >=80, partial >=50, insufficient below', () => {
    expect(svc.classifyQuality(96.81)).toBe('usable');
    expect(svc.classifyQuality(62.39)).toBe('partial'); // the observed Dec-2026 product
    expect(svc.classifyQuality(80)).toBe('usable');
    expect(svc.classifyQuality(50)).toBe('partial');
    expect(svc.classifyQuality(30)).toBe('insufficient');
    expect(svc.classifyQuality(null)).toBeNull();
  });
});

describe('field isolation', () => {
  it('processing a job for field A triggers reassessment only for field A', async () => {
    const calls = [];
    const pool = { query: vi.fn(async () => ({ rows: [] })) };
    const process = vi.fn(async () => ({ observationId: 'o1', stats: { mean: 0.5 }, statsError: null }));
    const onObservationPersisted = vi.fn(async (fid) => { calls.push(fid); return {}; });
    await queue.executeJob(pool, { id: 'j1', field_id: 'field-A', acquisition_id: 'a1', attempts: 1, max_attempts: 3, payload: { startDate: '2026-12-03', endDate: '2026-12-03' } }, { process, onObservationPersisted });
    expect(calls).toEqual(['field-A']);
    expect(process).toHaveBeenCalledWith(expect.objectContaining({ fieldId: 'field-A' }));
  });
});

describe('scheduled STAC discovery (runSentinelDiscovery, production code path)', () => {
  function fakePool(state) {
    return {
      query: vi.fn(async (sql, params) => {
        if (sql.includes('SELECT id, boundary_geojson FROM agri_fields')) {
          return { rows: [{ id: 'field-001', boundary_geojson: { type: 'Polygon', coordinates: [[[31, 30], [31.1, 30], [31.1, 30.1], [31, 30]]] } }] };
        }
        if (sql.includes('INSERT INTO agri_satellite_acquisitions')) { state.acqInserts.push(params); return { rows: [] }; }
        if (sql.includes('INSERT INTO agri_processing_jobs')) {
          state.jobInserts.push(params);
          return state.jobExists ? { rows: [] } : { rows: [{ id: 'job-new' }] };
        }
        if (sql.includes('FROM agri_processing_jobs WHERE field_id')) return { rows: [{ id: 'job-existing' }] };
        return { rows: [] };
      }),
    };
  }
  const fakeFetch = vi.fn(async () => ({
    ok: true,
    json: async () => ({
      features: [{
        id: 'S2C_MSIL2A_20261217T083211_N0513_R021_T36RUU_20261217T120932',
        bbox: [31, 30, 31.1, 30.1],
        properties: { datetime: '2026-12-17T06:32:11Z', 'eo:cloud_cover': 4.2, platform: 'sentinel-2c' },
        assets: {},
      }],
    }),
  }));

  it('registers the acquisition and enqueues exactly one processing job', async () => {
    const state = { acqInserts: [], jobInserts: [], jobExists: false };
    const summary = await scheduler.runSentinelDiscovery(fakePool(state), { fetchImpl: fakeFetch });
    expect(summary.fields).toBe(1);
    expect(summary.scenes).toBe(1);
    expect(summary.enqueued).toBe(1);
    expect(summary.results[0].acquisitions[0]).toMatchObject({ id: 'S2C_MSIL2A_20261217T083211_N0513_R021_T36RUU_20261217T120932', jobCreated: true });
    expect(state.acqInserts[0][0]).toBe('S2C_MSIL2A_20261217T083211_N0513_R021_T36RUU_20261217T120932');
    const payload = JSON.parse(state.jobInserts[0][6]);
    expect(payload.source).toBe('stac-discovery');
    expect(payload.startDate).toBe('2026-12-17');
  });

  it('does not duplicate the job when the acquisition was already discovered', async () => {
    const state = { acqInserts: [], jobInserts: [], jobExists: true };
    const summary = await scheduler.runSentinelDiscovery(fakePool(state), { fetchImpl: fakeFetch });
    expect(summary.enqueued).toBe(0);
    expect(summary.results[0].acquisitions[0].jobCreated).toBe(false);
  });
});

describe('WaPOR ingestion', () => {
  const periodsResp = { periods: [
    { code: 'L2-AETI-D.2025-04-01', startDate: '2025-04-01', endDate: '2025-04-10' },
    { code: 'L2-AETI-D.2025-04-11', startDate: '2025-04-11', endDate: '2025-04-20' },
  ] };
  const statsResp = { statistics: { mean: 1.87, median: 1.8, min: 0.1, max: 4.2, std: 0.9 }, coverage: { validPixels: 900, totalPixels: 1000, coveragePct: 90 }, measureUnit: 'mm/day', period: { startDate: '2025-04-11', endDate: '2025-04-20' } };

  it('selects the latest period by date, not array order', () => {
    expect(waporIngest.latestPeriod(periodsResp.periods).code).toBe('L2-AETI-D.2025-04-11');
  });

  it('ingests a new period once, then reports exists without re-fetching stats', async () => {
    let statsCalls = 0;
    const fetchJson = vi.fn(async (url, opts) => {
      if (url.includes('/periods')) return periodsResp;
      if (url.includes('/stats')) { statsCalls++; return statsResp; }
      throw new Error('unexpected url ' + url);
    });
    let stored = null;
    const pool = {
      query: vi.fn(async (sql, params) => {
        if (sql.includes('SELECT id FROM agri_wapor_observations')) return { rows: stored ? [stored] : [] };
        if (sql.includes('INSERT INTO agri_wapor_observations')) { stored = { id: params[0] }; return { rows: [stored] }; }
        return { rows: [] };
      }),
    };
    const r1 = await waporIngest.ingestFieldProduct(pool, 'field-001', 'L2-AETI-D', { fetchJson, base: 'http://x' });
    expect(r1.status).toBe('ingested');
    expect(r1.periodCode).toBe('L2-AETI-D.2025-04-11');
    const r2 = await waporIngest.ingestFieldProduct(pool, 'field-001', 'L2-AETI-D', { fetchJson, base: 'http://x' });
    expect(r2.status).toBe('exists');
    expect(statsCalls).toBe(1);
  });

  it('persists nothing when the field has no valid intersection (earlier data preserved)', async () => {
    const inserts = [];
    const fetchJson = vi.fn(async (url) => url.includes('/periods')
      ? periodsResp
      : { statistics: null, coverage: { validPixels: 0, totalPixels: 0, coveragePct: 0 }, warnings: ['No valid pixels'] });
    const pool = {
      query: vi.fn(async (sql, params) => {
        if (sql.includes('INSERT INTO agri_wapor_observations')) inserts.push(params);
        return { rows: [] };
      }),
    };
    const r = await waporIngest.ingestFieldProduct(pool, 'field-001', 'L2-AETI-D', { fetchJson, base: 'http://x' });
    // All candidate periods yielded no usable statistics: nothing persisted.
    expect(r.status).toBe('unavailable');
    expect(inserts.length).toBe(0);
  });
});
