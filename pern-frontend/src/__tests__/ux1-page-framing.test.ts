import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';

const pagesDir = path.resolve(__dirname, '../pages');

function readPage(name: string) {
  return fs.readFileSync(path.join(pagesDir, name), 'utf8');
}

describe('UX1 page framing', () => {
  const framedPages = [
    'Observatory.tsx',
    'Explorer.tsx',
    'Agriculture.tsx',
    'Alerts.tsx',
    'Analytics.tsx',
    'Predictions.tsx',
    'Devices.tsx',
    'Reports.tsx',
    'Settings.tsx',
    'MapsWeatherHub.tsx',
    'DataSources.tsx',
    'Weather.tsx',
    'NotificationsCenter.tsx',
  ];

  for (const name of framedPages) {
    it(`${name} includes a PageIntro`, () => {
      const src = readPage(name);
      expect(src).toContain("from '../components/ux1/PageIntro'");
      expect(src).toContain('<PageIntro');
    });
  }

  it('Observatory explains evidence and next actions', () => {
    const src = readPage('Observatory.tsx');
    expect(src).toMatch(/What evidence does PERN have/i);
    expect(src).toContain('/explorer');
  });

  it('Agriculture frames the field workflow', () => {
    const src = readPage('Agriculture.tsx');
    expect(src).toMatch(/Which field needs attention/i);
    expect(src).toContain('/atlas?field=');
  });

  it('Alerts frames response workflow', () => {
    const src = readPage('Alerts.tsx');
    expect(src).toMatch(/What needs attention now/i);
    expect(src).toContain('/automation');
  });
});
