import { describe, it, expect } from 'vitest';
import { gateOkSeries, buildBriefQuery } from '../pages/Analytics';

const availability = {
  sources: [
    {
      source_type: 'cams', simulated: 0,
      variables: [
        { variable: 'pm25', n: 96, unit: 'ug/m3', gate: 'ok' },
        { variable: 'bad', n: 5, unit: 'x', gate: 'incompatible' },
      ],
    },
    {
      source_type: 'sensor_community', simulated: 2,
      variables: [{ variable: 'pm25', n: 300, unit: 'ug/m3', gate: 'ok' }],
    },
    { source_type: 'empty', simulated: 0, variables: [] },
  ],
};

describe('P10 W5 gateOkSeries', () => {
  it('keeps only gate-ok variables, largest n first, with simulated counts', () => {
    const out = gateOkSeries(availability);
    expect(out.map((s) => `${s.source}::${s.variable}`)).toEqual(['sensor_community::pm25', 'cams::pm25']);
    expect(out[0]).toMatchObject({ unit: 'ug/m3', n: 300, simulated: 2 });
  });
  it('returns [] for missing/malformed availability (honest empty, no invented series)', () => {
    expect(gateOkSeries(null)).toEqual([]);
    expect(gateOkSeries({})).toEqual([]);
    expect(gateOkSeries({ sources: 'nope' })).toEqual([]);
  });
});

describe('P10 W5 buildBriefQuery', () => {
  it('builds source/variable/resolution query for /brief', () => {
    const q = buildBriefQuery('sensor_community', 'pm25', 'day');
    expect(q).toContain('source=sensor_community');
    expect(q).toContain('variable=pm25');
    expect(q).toContain('resolution=day');
  });
});
