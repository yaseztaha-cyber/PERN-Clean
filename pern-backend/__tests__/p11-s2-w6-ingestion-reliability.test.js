/**
 * Stage-2 W6 — ingestion reliability.
 *
 * Hermetic: adapters are replaced at the engine seam (`_fetchAdapter`, the
 * same seam environmental-ingestion-completion uses), the DB pool and
 * saveExternalReading are fakes, and trust scoring is stubbed. No network,
 * no PostgreSQL.
 */
const db = require('../db');
const trustEngine = require('../services/trust-engine');
const gi = require('../services/global-ingestion');
const ledger = require('../services/ingestion-runs');
const { IngestionRunLedger } = require('../services/ingestion-runs');

function row(overrides = {}) {
  return {
    source_id: 'wqi-1',
    observed_at: '2026-12-05T10:00:00Z',
    timestamp: '2026-12-05T10:00:00Z',
    latitude: 30.04, longitude: 31.23,
    pm25: 12,
    ...overrides,
  };
}

function mockDb(saveImpl) {
  vi.spyOn(db, 'upsertGlobalDataSource').mockResolvedValue({});
  vi.spyOn(db, 'setSourceLastFetch').mockResolvedValue({});
  vi.spyOn(db, 'createVirtualSensor').mockResolvedValue({ id: 1 });
  vi.spyOn(trustEngine, 'computeConfidenceWithAI').mockResolvedValue(0.8);
  return vi.spyOn(db, 'saveExternalReading').mockImplementation(saveImpl || (async () => ({ id: 1 })));
}

function waqiSource() {
  return gi.registerSource({ id: 'waqi', name: 'WAQI', priority: 1, frequency: 60 });
}

beforeEach(() => {
  vi.restoreAllMocks();
  ledger.clear();
  gi._seenDedupeKeys.clear();
  gi.setDedupePool(null);
  gi.normalizedReadings.splice(0, gi.normalizedReadings.length);
  gi.setMqttClient(null);
});

afterEach(() => {
  delete process.env.PERN_INGESTION_TIMEOUT_MS;
  delete process.env.WAQI_API_KEY;
  gi.setDedupePool(null);
});

describe('idempotency guard (dedupe before insert)', () => {
  it('re-running the same provider row does not persist twice', async () => {
    const save = mockDb();
    vi.spyOn(gi, '_fetchAdapter').mockResolvedValue(row());

    const first = await gi.fetchFromSource(waqiSource(), 30, 31);
    const second = await gi.fetchFromSource(waqiSource(), 30, 31);

    expect(first).not.toBeNull();
    expect(first.duplicate).toBeUndefined();
    expect(second).not.toBeNull();
    expect(second.duplicate).toBe(true);
    expect(save).toHaveBeenCalledTimes(1);
    expect(gi.getStoredReadings('waqi')).toHaveLength(1);

    const run = ledger.latest();
    expect(run.providers[0]).toMatchObject({ provider: 'waqi', retrieved: 1, accepted: 0, duplicates: 1, failures: 0 });
    // A duplicate is honest evidence-usage, not an outage.
    expect(gi.getStats().sources.waqi.status).toBe('ok');
  });

  it('a different observed_at or parameter set is a new observation', async () => {
    const save = mockDb();
    const fetchSpy = vi.spyOn(gi, '_fetchAdapter')
      .mockResolvedValueOnce(row())
      .mockResolvedValueOnce(row({ observed_at: '2026-12-05T11:00:00Z', timestamp: '2026-12-05T11:00:00Z' }))
      .mockResolvedValueOnce(row({ pm10: 20 }));

    await gi.fetchFromSource(waqiSource(), 30, 31);
    await gi.fetchFromSource(waqiSource(), 30, 31);
    await gi.fetchFromSource(waqiSource(), 30, 31);

    expect(fetchSpy).toHaveBeenCalledTimes(3);
    expect(save).toHaveBeenCalledTimes(3);
    expect(ledger.latest().totals).toMatchObject({ accepted: 1, duplicates: 0 });
  });

  it('rows without provider identity are never deduped on a guessed key', async () => {
    const save = mockDb();
    vi.spyOn(gi, '_fetchAdapter').mockResolvedValue({ pm25: 42, latitude: 30, longitude: 31 });
    const source = waqiSource();

    expect(gi.dedupeKeyFor(gi.normalizeReading('waqi', { pm25: 1 }, 30, 31), { pm25: 1 })).toBeNull();

    await gi.fetchFromSource(source, 30, 31);
    await gi.fetchFromSource(source, 30, 31);
    expect(save).toHaveBeenCalledTimes(2);
  });

  it('checks the DB (source_type + source_id + observed_at) before insert when a pool is configured', async () => {
    const save = mockDb();
    vi.spyOn(gi, '_fetchAdapter').mockResolvedValue(row());
    const query = vi.fn().mockResolvedValue({ rows: [{ '?column?': 1 }] });
    gi.setDedupePool({ query });

    const out = await gi.fetchFromSource(waqiSource(), 30, 31);

    expect(out.duplicate).toBe(true);
    expect(save).not.toHaveBeenCalled();
    expect(query).toHaveBeenCalledWith(expect.stringContaining('source_type = $1'), ['waqi', 'wqi-1', '2026-12-05T10:00:00.000Z']);
  });

  it('fails open (persists) when the dedupe DB probe itself errors', async () => {
    const save = mockDb();
    vi.spyOn(gi, '_fetchAdapter').mockResolvedValue(row());
    gi.setDedupePool({ query: vi.fn().mockRejectedValue(new Error('pool down')) });

    const out = await gi.fetchFromSource(waqiSource(), 30, 31);

    expect(out).not.toBeNull();
    expect(out.duplicate).toBeUndefined();
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('does not remember a key whose persist failed, so a re-run can retry', async () => {
    const save = mockDb()
      .mockResolvedValueOnce(null) // models/data.js returns null on DB failure
      .mockResolvedValue({ id: 2 });
    vi.spyOn(gi, '_fetchAdapter').mockResolvedValue(row());
    const source = waqiSource();

    const failed = await gi.fetchFromSource(source, 30, 31);
    expect(failed).toBeNull();
    expect(source.last_error_kind).toBe('persist_failed');
    expect(ledger.latest().providers[0]).toMatchObject({ accepted: 0, rejected: 1 });

    const retried = await gi.fetchFromSource(source, 30, 31);
    expect(retried).not.toBeNull();
    expect(retried.duplicate).toBeUndefined();
    expect(save).toHaveBeenCalledTimes(2);
  });
});

describe('per-run structured summary + checkpoints', () => {
  it('records retrieved/accepted/rejected counts over an adapter array (no [0] truncation)', async () => {
    mockDb();
    vi.spyOn(gi, '_fetchAdapter').mockResolvedValue([
      row({ source_id: 'a' }),
      { simulated: true, pm25: 99 },
      row({ source_id: 'b' }),
      { temperature: -999 },
    ]);

    const out = await gi.fetchFromSource(waqiSource(), 30, 31);

    expect(out).not.toBeNull();
    expect(gi.getStoredReadings('waqi')).toHaveLength(2);
    const p = ledger.latest().providers[0];
    expect(p).toMatchObject({ retrieved: 4, accepted: 2, rejected: 2, duplicates: 0, failures: 0 });
    expect(typeof p.configured).toBe('boolean');
  });

  it('advances the provider checkpoint to the newest observed_at and never rewinds it', async () => {
    mockDb();
    const fetchSpy = vi.spyOn(gi, '_fetchAdapter')
      .mockResolvedValueOnce(row())
      .mockResolvedValueOnce(row({ source_id: 'older', observed_at: '2026-12-05T09:00:00Z', timestamp: '2026-12-05T09:00:00Z' }));

    await gi.fetchFromSource(waqiSource(), 30, 31);
    const cp1 = gi.getCheckpoints().find((c) => c.provider === 'waqi');
    expect(cp1.last_observed_at).toBe('2026-12-05T10:00:00.000Z');
    expect(cp1.last_run_id).toBe(ledger.latest().run_id);
    expect(cp1.in_memory_only).toBe(true);

    await gi.fetchFromSource(waqiSource(), 30, 31);
    const cp2 = gi.getCheckpoints().find((c) => c.provider === 'waqi');
    expect(cp2.last_observed_at).toBe('2026-12-05T10:00:00.000Z'); // not rewound
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it('exposes run + checkpoint reflection in getStats without credential values', async () => {
    mockDb();
    vi.spyOn(gi, '_fetchAdapter').mockResolvedValue(row());
    await gi.fetchFromSource(waqiSource(), 30, 31);

    const stats = gi.getStats();
    expect(stats.last_run_summary.run_id).toBe(ledger.latest().run_id);
    expect(stats.recent_runs).toHaveLength(1);
    expect(stats.checkpoints).toHaveLength(1);
    expect(JSON.stringify(stats.last_run_summary)).not.toMatch(/api[_-]?key/i);
  });

  it('ledger: sink failures never throw and older checkpoints do not rewind', async () => {
    const fresh = new IngestionRunLedger({ maxRuns: 2 });
    fresh.setSink(async () => { throw new Error('no table yet'); });
    const mk = (observed, accepted) => ({
      trigger: 'single', providers: [{
        provider: 'waqi', configured: true, retrieved: 1, accepted, rejected: 0,
        duplicates: 0, failures: 0, checkpoint: { last_observed_at: observed },
      }],
      totals: { providers: 1, retrieved: 1, accepted, rejected: 0, duplicates: 0, failures: 0 },
    });

    expect(() => fresh.record(mk('2026-12-05T10:00:00Z', 1))).not.toThrow();
    fresh.record(mk('2026-12-05T09:00:00Z', 1));
    expect(fresh.getCheckpoint('waqi').last_observed_at).toBe('2026-12-05T10:00:00Z');
    expect(fresh.list({ provider: 'waqi' })).toHaveLength(2);
    expect(fresh.list({ provider: 'power' })).toHaveLength(0);
    await new Promise((r) => setImmediate(r)); // let the rejecting sink settle
  });
});

describe('failure isolation + timeouts', () => {
  it('bounds a hanging adapter with the engine timeout and classifies it', async () => {
    process.env.WAQI_API_KEY = 'test-key'; // configured, so timeout (not missing_config) is the cause
    process.env.PERN_INGESTION_TIMEOUT_MS = '20';
    mockDb();
    vi.spyOn(gi, '_fetchAdapter').mockReturnValue(new Promise(() => {})); // never settles
    const source = waqiSource();

    const out = await gi.fetchFromSource(source, 30, 31);

    expect(out).toBeNull();
    expect(source.status).toBe('unavailable');
    expect(source.last_error_kind).toBe('timeout');
    expect(ledger.latest().providers[0].failure_kinds.timeout).toBe(1);
  });

  it('trust-scoring failure does not un-store an accepted reading', async () => {
    const save = mockDb();
    vi.spyOn(trustEngine, 'computeConfidenceWithAI').mockRejectedValue(new Error('AI down'));
    vi.spyOn(gi, '_fetchAdapter').mockResolvedValue(row());
    const source = waqiSource();

    const out = await gi.fetchFromSource(source, 30, 31);

    expect(out).not.toBeNull();
    expect(save).toHaveBeenCalledTimes(1);
    expect(source.status).toBe('ok');
    expect(ledger.latest().providers[0].accepted).toBe(1);
  });

  it('MQTT publish failure does not un-store an accepted reading', async () => {
    const save = mockDb();
    gi.setMqttClient({ publish: vi.fn(() => { throw new Error('broker down'); }) });
    vi.spyOn(gi, '_fetchAdapter').mockResolvedValue(row());
    const source = waqiSource();

    const out = await gi.fetchFromSource(source, 30, 31);

    expect(out).not.toBeNull();
    expect(save).toHaveBeenCalledTimes(1);
    expect(source.status).toBe('ok');
  });

  it('one provider throwing in a global scan does not abort the others', async () => {
    process.env.WAQI_API_KEY = 'test-key'; // configured, so HTTP 500 classifies as service_unavailable
    mockDb();
    vi.spyOn(gi, '_fetchAdapter').mockImplementation(async (sourceId) => {
      if (sourceId === 'waqi') throw new Error('WAQI HTTP 500');
      if (sourceId === 'open_meteo') return { temperature: 21, latitude: 30, longitude: 31, timestamp: '2026-12-05T10:00:00Z' };
      return null;
    });

    const result = await gi.runGlobalScan(30, 31);

    expect(result.sources_queried).toBeGreaterThanOrEqual(5);
    expect(result.readings.some((r) => r.source_type === 'open_meteo')).toBe(true);
    expect(result.unavailable_sources).toContainEqual({ id: 'waqi', kind: 'service_unavailable' });
    expect(result.run).not.toBeNull();
    expect(result.run.trigger).toBe('scan');
    expect(result.run.window).toEqual({ latitude: 30, longitude: 31 });
    const waqi = result.run.providers.find((p) => p.provider === 'waqi');
    expect(waqi).toMatchObject({ failures: 1 });
    expect(waqi.failure_kinds.service_unavailable).toBe(1);
    expect(waqi.reasons[0]).toMatch(/500/);
    expect(typeof waqi.configured).toBe('boolean');
    expect(result.counts.failures).toBeGreaterThanOrEqual(1);
    expect(ledger.latest().run_id).toBe(result.run.run_id);
    // Backward-compatible shape preserved.
    expect(result.sources_responded).toBe(result.readings.length);
    expect(result.timestamp).toBe(gi.lastRunAt);
  });

  it('registration persistence failure does not abort a scan', async () => {
    mockDb();
    vi.spyOn(db, 'upsertGlobalDataSource').mockRejectedValue(new Error('registry table down'));
    vi.spyOn(gi, '_fetchAdapter').mockResolvedValue(null);

    const result = await gi.runGlobalScan(30, 31);

    expect(result.sources_queried).toBeGreaterThanOrEqual(5);
    expect(result.run.providers).toHaveLength(result.sources_queried);
    await new Promise((r) => setImmediate(r)); // no unhandled rejection surfaces
  });
});
