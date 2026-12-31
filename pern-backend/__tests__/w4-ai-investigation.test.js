/**
 * W4 — AI environmental intelligence & investigation.
 *
 * Deterministic (no DB, no LLM): evidence-number guards in JS + Python parity
 * cases are in pern-ai/tests/test_w4_interpretation.py; alignment gating;
 * brief formatting; event intelligence (descriptive join, never causal);
 * grounded narration refusal; chatbot-context guard.
 */
const interpretation = require('../services/environmental-interpretation');
const investigation = require('../services/environmental-investigation');
const aiService = require('../services/ai-service');

describe('W4 evidence-number guard (strengthened)', () => {
  it('flags a comma-grouped invented quantity as one number', () => {
    expect(interpretation.unbackedNumbers('totalled 1,234 units', [12, 34])).toEqual(['1234']);
    expect(interpretation.unbackedNumbers('totalled 1,234 units', [1234])).toEqual([]);
  });

  it('allows rounding a real evidence value, rejects invented values', () => {
    expect(interpretation.unbackedNumbers('value 12.3', [12.345])).toEqual([]);
    expect(interpretation.unbackedNumbers('value 99', [12.345])).toEqual(['99']);
  });

  it('withholds an interpretation whose prose quotes numbers absent from evidence', () => {
    const out = interpretation.enforceEvidenceConsistency({
      finding: 'PM2.5 rose to 999 µg/m³.',
      evidence: [{ ref: 'external_readings:1', value: 12, unit: 'µg/m³', source: 'waqi', time: '2026-01-01T00:00:00.000Z' }],
      context: { geo: 'station', time: '2026-01-01' },
      method: 'window means',
      uncertainty: { level: 'low', note: 'ok' },
      limitations: ['Descriptive only.'],
      next_steps: ['Inspect records.'],
      confidence_state: 'verified',
      domain: 'air',
      kind: 'change',
    });
    expect(out.withheld).toBe(true);
    expect(out.violations).toContain('999');
    expect(out.result.confidence_state).toBe('insufficient_evidence');
    expect(out.result.finding).not.toContain('999');
  });

  it('keeps a fully backed interpretation', () => {
    const out = interpretation.enforceEvidenceConsistency({
      finding: 'PM2.5 mean is 12 µg/m³.',
      evidence: [{ ref: 'external_readings:1', value: 12, unit: 'µg/m³', source: 'waqi', time: '2026-01-01T00:00:00.000Z' }],
      context: { geo: 'station', time: '2026-01-01' },
      method: 'window mean',
      uncertainty: { level: 'low', note: 'ok' },
      limitations: [],
      next_steps: [],
      confidence_state: 'verified',
      domain: 'air',
      kind: 'change',
    });
    expect(out.withheld).toBe(false);
  });

  it('rejects LLM narration that invents numbers (injected callJSON)', async () => {
    const interpretationResult = {
      finding: 'Air: pm25 mean 12 µg/m³.',
      method: 'window mean',
      uncertainty: { level: 'low', note: 'ok' },
      limitations: [],
      confidence_state: 'verified',
      evidence: [{ ref: 'external_readings:1', value: 12, unit: 'µg/m³', source: 'waqi (physical observation (in-situ measurement))', time: '2026-01-01T00:00:00.000Z' }],
    };
    const out = await interpretation.narrateInterpretation(interpretationResult, {
      callJSON: async () => ({ data: { summary: 'It surged to 888 overnight.', next_steps: [] }, meta: { model: 'test' } }),
    });
    expect(out.accepted).toBe(false);
    expect(out.llm_rejected).toBe(true);
    expect(out.summary).toBeNull();
  });
});

describe('W4 chatbot context guard (ai-service)', () => {
  const ctx = {
    pm25: 12, ph: 7.1, ehi: 80,
    live: {
      externalEvidence: [{ parameters: [{ name: 'no2', value: 9, unit: 'µg/m³' }] }],
      stats: [{ avg: 11, min: 5, max: 20, latest: 12 }],
    },
  };
  it('flags numbers absent from context, allows context numbers (with rounding)', () => {
    expect(aiService.unbackedNumbersInAnswer('PM2.5 is 999', ctx)).toEqual(['999']);
    expect(aiService.unbackedNumbersInAnswer('PM2.5 is 12 µg/m³', ctx)).toEqual([]);
    expect(aiService.unbackedNumbersInAnswer('NO2 was 9 from the external network', ctx)).toEqual([]);
  });
});

describe('W4 alignment gate', () => {
  it('refuses cross-scale comparison unless explicitly exploratory', () => {
    const refused = investigation.alignmentGate({
      aScopes: ['station'], bScopes: ['regional'],
      aRange: { start: '2026-01-01T00:00:00Z', end: '2026-01-08T00:00:00Z' },
      bRange: { start: '2026-01-01T00:00:00Z', end: '2026-01-08T00:00:00Z' },
      aUnit: 'µg/m³', bUnit: 'µg/m³',
    });
    expect(refused.aligned).toBe(false);
    expect(refused.checks.geo.reason).toBe('cross_scale_support_mismatch');

    const exploratory = investigation.alignmentGate({
      aScopes: ['station'], bScopes: ['regional'],
      aRange: { start: '2026-01-01T00:00:00Z', end: '2026-01-08T00:00:00Z' },
      bRange: { start: '2026-01-01T00:00:00Z', end: '2026-01-08T00:00:00Z' },
      aUnit: 'µg/m³', bUnit: 'µg/m³',
      allowCrossScale: true,
    });
    expect(exploratory.aligned).toBe(true);
    expect(exploratory.checks.geo.exploratory).toBe(true);
  });

  it('refuses unknown scope and missing units', () => {
    const g = investigation.alignmentGate({ aScopes: ['unknown'], bScopes: ['station'], aUnit: null, bUnit: 'x' });
    expect(g.aligned).toBe(false);
    expect(g.checks.geo.reason).toBe('scope_unknown');
    expect(g.checks.unit.reason).toBe('unit_missing');
  });
});

function fixtureInvestigation() {
  return {
    kind: 'environmental_investigation',
    generated_at: '2026-01-08T00:00:00.000Z',
    request: {
      center: { lat: 30, lon: 31 }, radius_km: 25,
      bbox: { minLat: 29.8, maxLat: 30.2, minLng: 30.7, maxLng: 31.3 },
      from: '2026-01-01T00:00:00.000Z', to: '2026-01-08T00:00:00.000Z',
      domains: ['air', 'weather'], allow_cross_scale: false,
    },
    context: {
      present_domains: ['air'],
      absent_domains: ['weather'],
      counts: { records: 10, sources: 1, bbox_only: 0, without_coordinates: 2, without_parameters: 0, simulated_excluded: 1 },
      domains: [
        {
          domain: 'air', available: true, records: 10,
          sources: [{ source_type: 'waqi', class: 'physical_observation', records: 10, variables: ['pm25'], scopes: ['station'] }],
          variables: ['pm25'], scopes: ['station'], supports: ['local'], class_mix: { physical: 10 },
          time: { first_at: '2026-01-01T00:00:00', last_at: '2026-01-08T00:00:00' },
        },
        {
          domain: 'weather', available: false, records: 0, sources: [], variables: [], scopes: [], supports: [],
          class_mix: {}, time: { first_at: null, last_at: null },
          reason: 'no persisted weather-domain records in the requested area and window',
        },
      ],
    },
    series: [{
      domain: 'air', source: 'waqi', variable: 'pm25', unit: 'µg/m³', n: 10,
      resolution: 'day', first_at: '2026-01-01T00:00:00', last_at: '2026-01-08T00:00:00',
      scopes: ['station'], provenance: ['observed'],
      missing_data: { completeness: 0.9, gap_count: 1 },
      distribution: { status: 'ok', mean: 12, median: 11, min: 5, max: 20, sd: 4 },
      change: { status: 'ok', before_mean: 10, after_mean: 14, delta: 4, p: 0.3, unit: 'µg/m³' },
      evidence: [{ ref: 'external_readings?source_type=waqi&parameter=pm25', value: 12, unit: 'µg/m³' }],
    }],
    cross_domain: [{ a: 'air', b: 'weather', status: 'refused', reason_text: 'geo:cross_scale_support_mismatch' }],
    features: { source: 'nasa_firms', events: [{ id: 1, observed_at: '2026-01-03T00:00:00.000Z' }] },
    findings: [{
      kind: 'domain_presence', domain: 'air', finding: 'Air-domain evidence is present: 10 records from 1 source(s).',
      confidence_state: 'verified', uncertainty: { level: 'low', note: 'counts describe stored evidence' },
      evidence: [{ ref: 'external_readings/sensor_readings (domain count)', value: 10, unit: 'records' }],
      withheld: false, method: 'count_of_persisted_evidence_grouped_by_domain', next_steps: [],
    }],
    summary: { by_confidence: { verified: 1 } },
    limitations: ['Presence is not agreement.'],
    provenance_legend: {},
  };
}

describe('W4 event intelligence (descriptive join only)', () => {
  it('joins detections with same-window series without any causal claim', () => {
    const ei = investigation.eventIntelligence(fixtureInvestigation());
    expect(ei.status).toBe('detections_present');
    expect(ei.event_count).toBe(1);
    expect(ei.causal_claim).toBe(false);
    expect(ei.joined_series).toHaveLength(1);
    expect(ei.joined_series[0].variable).toBe('pm25');
    expect(ei.limitations.join(' ')).toMatch(/does not establish/);
  });

  it('reports no detections honestly (not proof of no event)', () => {
    const inv = fixtureInvestigation();
    inv.features = { source: 'nasa_firms', events: [] };
    const ei = investigation.eventIntelligence(inv);
    expect(ei.status).toBe('no_detections_in_window');
    expect(ei.detail).toMatch(/not proof/);
  });

  it('reports unavailable event source explicitly', () => {
    const inv = fixtureInvestigation();
    inv.features = { source: 'nasa_firms', events: [], error: 'provider down' };
    expect(investigation.eventIntelligence(inv).status).toBe('unavailable');
  });
});

describe('W4 environmental brief contract', () => {
  it('exposes findings, coverage, sources, uncertainty and missing information', () => {
    const brief = investigation.formatEnvironmentalBrief(fixtureInvestigation());
    expect(brief.kind).toBe('environmental_brief');
    expect(brief.main_findings[0].evidence_refs.length).toBeGreaterThan(0);
    expect(brief.supporting_observations[0].variable).toBe('pm25');
    expect(brief.geo_time_coverage.center).toEqual({ lat: 30, lon: 31 });
    expect(brief.sources.map((s) => s.source_type)).toContain('waqi');
    expect(brief.uncertainty.overall).toBeDefined();
    expect(brief.missing_information.map((m) => m.kind)).toEqual(
      expect.arrayContaining(['absent_domain', 'alignment_refused', 'missing_coordinates', 'simulated_excluded']),
    );
    expect(brief.event_intelligence.causal_claim).toBe(false);
    expect(brief.status).toBe('grounded');
  });

  it('marks an empty brief insufficient_evidence', () => {
    const brief = investigation.formatEnvironmentalBrief({ context: { domains: [] }, findings: [], series: [] });
    expect(brief.status).toBe('insufficient_evidence');
    expect(brief.main_findings).toEqual([]);
  });
});

describe('W4 conversational investigation refusals', () => {
  it('rejects a missing/short question with 400', async () => {
    await expect(investigation.answerInvestigationQuestion({ question: 'x', lat: 30, lon: 31 }))
      .rejects.toMatchObject({ status: 400 });
  });
});
