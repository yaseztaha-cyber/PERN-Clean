const { canTransition, evaluatePromotionCriteria, DEPLOYMENT_STATUSES } = require('../services/model-registry-service');
const { estimateResult, validateEstimateResult } = require('../services/estimate-result');

describe('P11-W4 model registry lifecycle', () => {
  it('allows valid transitions', () => {
    expect(canTransition('research', 'experimental')).toBe(true);
    expect(canTransition('experimental', 'validated_pending_deployment')).toBe(true);
    expect(canTransition('validated_pending_deployment', 'deployed')).toBe(true);
    expect(canTransition('deployed', 'degraded')).toBe(true);
  });

  it('rejects invalid transitions', () => {
    expect(canTransition('research', 'deployed')).toBe(false);
    expect(canTransition('deployed', 'research')).toBe(false);
    expect(canTransition('rejected', 'deployed')).toBe(false);
  });

  it('all statuses are in DEPLOYMENT_STATUSES', () => {
    for (const s of Object.keys({ research: 1, experimental: 1, validated_pending_deployment: 1, deployed: 1, degraded: 1, rejected: 1, unknown: 1 })) {
      expect(DEPLOYMENT_STATUSES).toContain(s);
    }
  });

  it('evaluatePromotionCriteria rejects incomplete records', () => {
    const r = evaluatePromotionCriteria({ status: 'experimental' });
    expect(r.eligible).toBe(false);
    expect(r.reasons.length).toBeGreaterThan(0);
  });

  it('evaluatePromotionCriteria accepts complete validated records', () => {
    const r = evaluatePromotionCriteria({
      target_variable: 'pm25',
      version: 1,
      artifact_path: '/models/pm25.pkl',
      training_dataset_hash: 'abc123',
      metrics: { mae: 5.0 },
      status: 'validated_pending_deployment',
      champion: false,
    });
    expect(r.eligible).toBe(true);
    expect(r.reasons).toHaveLength(0);
  });

  it('evaluatePromotionCriteria rejects already-champion records', () => {
    const r = evaluatePromotionCriteria({
      target_variable: 'pm25',
      version: 1,
      artifact_path: '/models/pm25.pkl',
      training_dataset_hash: 'abc123',
      metrics: { mae: 5.0 },
      status: 'validated_pending_deployment',
      champion: true,
    });
    expect(r.eligible).toBe(false);
    expect(r.reasons).toContain('record is already champion');
  });
});

describe('P11-W4 EstimateResult contract', () => {
  it('creates a valid ok estimate', () => {
    const r = estimateResult({ status: 'ok', value: 42, unit: 'ug/m3', target: 'pm25' });
    expect(r.status).toBe('ok');
    expect(r.value).toBe(42);
    expect(r.unit).toBe('ug/m3');
  });

  it('nulls value for non-ok status', () => {
    const r = estimateResult({ status: 'insufficient_inputs', value: 42 });
    expect(r.value).toBeNull();
  });

  it('throws on unknown status', () => {
    expect(() => estimateResult({ status: 'bogus' })).toThrow();
  });

  it('validates estimate result', () => {
    const r = estimateResult({ status: 'ok', value: 10, unit: 'ug/m3' });
    const v = validateEstimateResult(r);
    expect(v.valid).toBe(true);
  });

  it('validateEstimateResult rejects nowcast with horizon', () => {
    const r = estimateResult({ status: 'ok', value: 1, mode: 'nowcast', horizon: 5 });
    const v = validateEstimateResult(r);
    expect(v.valid).toBe(false);
  });
});
