import { describe, it, expect } from 'vitest';
import { parseAreaParams, buildProfileQuery, buildSavePayload, buildWatchlistLocationItem } from '../pages/AreaIntelligence';

describe('W1 parseAreaParams (Explorer-compatible, Null-Island safe)', () => {
  it('parses ?lat=&lng=&r= degrees', () => {
    const sel = parseAreaParams(new URLSearchParams('lat=30.05&lng=31.25&r=0.5'));
    expect(sel).toEqual({ lat: 30.05, lng: 31.25, rDeg: 0.5, radiusKm: undefined });
  });
  it('parses ?area=lat,lon,radius_km', () => {
    const sel = parseAreaParams(new URLSearchParams('area=30.05,31.25,25'));
    expect(sel?.lat).toBe(30.05);
    expect(sel?.lng).toBe(31.25);
    expect(sel?.radiusKm).toBe(25);
  });
  it.each([
    '', 'lat=&lng=31.25', 'lat=30&lng=', 'lat=0&lng=0', 'lat=999&lng=31', 'lat=abc&lng=31', 'area=30',
  ])('rejects invalid params %j', (qs) => {
    expect(parseAreaParams(new URLSearchParams(qs))).toBeNull();
  });
});

describe('W1 payload builders match backend contracts', () => {
  const sel = { lat: 30.05, lng: 31.25, radiusKm: 25 };
  it('profile query uses radius_km', () => {
    expect(buildProfileQuery(sel)).toContain('radius_km=25');
    expect(buildProfileQuery({ lat: 30.05, lng: 31.25, rDeg: 0.5 })).toContain('r_deg=0.5');
  });
  it('save payload mirrors savedInvestigationPayload value shape', () => {
    const p = buildSavePayload(sel);
    expect(p.title).toBeTruthy();
    expect(p.status).toBe('open');
    expect(p.parameters).toMatchObject({ lat: 30.05, lon: 31.25, radius_km: 25 });
    expect(p.device_id).toBeNull();
  });
  it('watchlist item is a location item with lat,lon ref', () => {
    const w = buildWatchlistLocationItem(sel);
    expect(w.item_type).toBe('location');
    expect(w.item_ref).toBe('30.05,31.25');
    expect(w.metadata).toMatchObject({ lat: 30.05, lon: 31.25, radius_km: 25 });
  });
});
