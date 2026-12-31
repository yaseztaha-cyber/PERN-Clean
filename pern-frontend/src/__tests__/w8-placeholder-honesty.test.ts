import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import { AREA_INTELLIGENCE_HANDOFF, ALL_NAV_ITEMS } from '../layouts/nav';

const pagesDir = path.resolve(__dirname, '../pages');
const readPage = (name: string) => fs.readFileSync(path.join(pagesDir, name), 'utf8');

describe('W8 placeholder honesty', () => {
  it('Support no longer claims fabricated SLAs', () => {
    const src = readPage('Support.tsx');
    expect(src).not.toContain("'99.9%'");
    expect(src).not.toContain("'< 4h'");
    expect(src).not.toContain("'< 24h'");
    expect(src).toContain('support.sla.notMeasured');
    expect(src).toContain("'—'");
  });

  it('Support ticket failure is not reported as success', () => {
    const src = readPage('Support.tsx');
    expect(src).not.toContain('submittedDemo');
    expect(src).toContain('support.toast.submitFailedHonest');
    // the failure branch must use an error toast and keep the form (no reset after it)
    const failIdx = src.indexOf('submitFailedHonest');
    const slice = src.slice(failIdx, failIdx + 220);
    expect(slice).toContain("'error'");
    expect(slice).not.toContain('setContactForm');
  });

  it('Support does not present unverified certifications as verified', () => {
    const src = readPage('Support.tsx');
    expect(src).toContain('support.certStatus.notVerifiedHonest');
    expect(src).toContain('support.certNoteHonest');
    expect(src).not.toContain("t('support.certStatus.verified', 'Verified')");
  });

  it('Support plan buttons are disabled with an illustrative-only note', () => {
    const src = readPage('Support.tsx');
    expect(src).toContain('support.plansNoteHonest');
    expect(src).toContain('disabled');
  });

  it('Sensors frames live vs simulated and continues onward', () => {
    const src = readPage('Sensors.tsx');
    expect(src).toContain('<PageIntro');
    expect(src).toContain('<ContinueTo');
    expect(src).toContain("from '../components/ux1/PageIntro'");
    expect(src).toContain('/observatory');
  });

  it('History distinguishes load failure from empty data', () => {
    const src = readPage('History.tsx');
    expect(src).toContain('loadFailed');
    expect(src).toContain('history.loadFailed');
    expect(src).not.toContain('.catch(() => setRows([]))');
  });

  it('DigitalTwin states scenarios are simulation-only and session-local', () => {
    const src = readPage('DigitalTwin.tsx');
    expect(src).toContain('<PageIntro');
    expect(src).toContain('<ContinueTo');
    expect(src).toMatch(/browser tab/i);
  });

  it('Firmware subtitle no longer promises OTA push in this build', () => {
    const src = readPage('Firmware.tsx');
    expect(src).not.toContain('OTA updates • Version tracking');
    expect(src).toContain('firmware.subtitleHonest');
  });
});

describe('W8 nav handoff for W1 Area Intelligence', () => {
  it('descriptor is exported and now linked (Phase 9 W1 page mounted)', () => {
    expect(AREA_INTELLIGENCE_HANDOFF.path).toBe('/area-intelligence');
    expect(AREA_INTELLIGENCE_HANDOFF.groupId).toBe('overview');
    expect(ALL_NAV_ITEMS.some((i) => i.path === '/area-intelligence')).toBe(true);
  });

  it('every mounted nav item has a unique path', () => {
    const paths = ALL_NAV_ITEMS.map((i) => i.path);
    expect(new Set(paths).size).toBe(paths.length);
    expect(paths.length).toBe(40);
  });
});
