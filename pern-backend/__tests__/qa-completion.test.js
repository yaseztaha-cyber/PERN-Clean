// QA completion: security invariants + evidence-layer contract checks.
// Pure unit tests: no network, no database.
//
// Locks in behaviors verified manually during the QA pass:
//   - demo identity is loopback-only, labeled, and never granted in production
//   - request IP spoofing (req.ip via X-Forwarded-For) cannot unlock demo access
//   - bbox/limit/coordinate parsing rejects malformed input with 400s
//   - sentinel (-999/-9999) and temporal parameters are stripped from readings
import { describe, it, expect, vi, afterEach } from 'vitest';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);

const auth = require('../auth');
const evidence = require('../services/environmental-evidence');

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('demo identity gate', () => {
  it('grants a labeled demo identity only on loopback', () => {
    vi.stubEnv('DEMO_MODE', 'true');
    vi.stubEnv('NODE_ENV', 'test');
    const identity = auth.grantDemoIdentity({ socket: { remoteAddress: '127.0.0.1' } });
    expect(identity).toMatchObject({ sub: 'demo-user', demo: true });
    expect(auth.grantDemoIdentity({ socket: { remoteAddress: '203.0.113.10' } })).toBeNull();
  });

  it('ignores spoofable req.ip when the socket address is remote', () => {
    vi.stubEnv('DEMO_MODE', 'true');
    vi.stubEnv('NODE_ENV', 'test');
    const spoofed = { socket: { remoteAddress: '203.0.113.10' }, ip: '127.0.0.1' };
    expect(auth.grantDemoIdentity(spoofed)).toBeNull();
  });

  it('never grants demo access in production even when DEMO_MODE=true', () => {
    vi.stubEnv('DEMO_MODE', 'true');
    vi.stubEnv('NODE_ENV', 'production');
    expect(auth.isDemoMode()).toBe(false);
    expect(auth.grantDemoIdentity({ socket: { remoteAddress: '127.0.0.1' } })).toBeNull();
  });

  it('fails closed at startup when demo is requested in production', () => {
    expect(() => auth.assertDemoConfigValid({ DEMO_MODE: 'true', NODE_ENV: 'production' }))
      .toThrow(/DEMO_MODE/);
    expect(() => auth.assertDemoConfigValid({ DEMO_MODE: 'true', NODE_ENV: 'development' }))
      .not.toThrow();
    expect(() => auth.assertDemoConfigValid({})).not.toThrow();
  });

  it('classifies only loopback addresses as loopback', () => {
    for (const ip of ['127.0.0.1', '::1', '::ffff:127.0.0.1', 'localhost']) {
      expect(auth.isLoopbackIp(ip)).toBe(true);
    }
    for (const ip of ['10.0.0.1', '192.168.1.1', '203.0.113.10', '', null, undefined]) {
      expect(auth.isLoopbackIp(ip)).toBe(false);
    }
  });
});

describe('environmental evidence input guards', () => {
  it('parses a valid bbox into min/max corners', () => {
    expect(evidence.parseBbox('31.2,30.0,31.5,30.4')).toEqual({
      minLng: 31.2, minLat: 30.0, maxLng: 31.5, maxLat: 30.4,
    });
  });

  it('treats an absent bbox as null', () => {
    expect(evidence.parseBbox(undefined)).toBeNull();
    expect(evidence.parseBbox(null)).toBeNull();
    expect(evidence.parseBbox('')).toBeNull();
  });

  it('rejects malformed, inverted or out-of-range bbox with a 400-status error', () => {
    for (const bad of ['1,2,3', 'a,b,c,d', '31,30,20,10', '0,-95,1,1', '181,0,182,1']) {
      let err = null;
      try { evidence.parseBbox(bad); } catch (e) { err = e; }
      expect(err, `bbox ${bad} should throw`).not.toBeNull();
      expect(err.status).toBe(400);
    }
  });

  it('clamps limits to the configured bounds', () => {
    expect(evidence.clampLimit(undefined)).toBe(30);
    expect(evidence.clampLimit('10')).toBe(10);
    expect(evidence.clampLimit('9999')).toBe(200);
    expect(evidence.clampLimit('-5')).toBe(30);
    expect(evidence.clampLimit('abc')).toBe(30);
    expect(evidence.clampLimit(50, 100, 500)).toBe(50);
  });

  it('derives coordinate status without accepting null-island', () => {
    expect(evidence.deriveCoordStatus(30, 31)).toBe('valid');
    expect(evidence.deriveCoordStatus(0, 0)).toBe('invalid');
    expect(evidence.deriveCoordStatus(91, 31)).toBe('invalid');
    expect(evidence.deriveCoordStatus(30, 181)).toBe('invalid');
    expect(evidence.deriveCoordStatus(null, 31)).toBe('missing');
    expect(evidence.deriveCoordStatus('x', 31)).toBe('invalid');
  });

  it('strips sentinel values and temporal keys from parameters', () => {
    const cleaned = evidence.cleanParameters({
      pm25: { value: 12, unit: 'ug/m3' },
      co2: { value: -999, unit: 'ppm' },
      timestamp: '2026-01-01T00:00:00Z',
      noise: 5,
    });
    expect(cleaned.pm25).toEqual({ value: 12, unit: 'ug/m3' });
    expect(cleaned.co2).toBeUndefined();
    expect(cleaned.timestamp).toBeUndefined();
    expect(cleaned.noise).toEqual({ value: 5, unit: '' });
  });
});
