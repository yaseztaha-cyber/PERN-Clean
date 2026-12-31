import { describe, it, expect } from 'vitest';
import { discoverW3Basemaps, normalizeW3Style } from '../components/atlas2/basemaps';

describe('Atlas2 W3 style discovery (import.meta.glob)', () => {
  it('discovers the W3 catalog including the inline minimal-science style', async () => {
    const styles = await discoverW3Basemaps();
    const ids = styles.map((s) => s.id);
    expect(ids).toContain('minimal-science');
    expect(ids).toContain('ofm-liberty');
    const minimal = styles.find((s) => s.id === 'minimal-science');
    expect(minimal?.style && typeof minimal.style === 'object').toBe(true);
  });

  it('normalizes a W3 catalog entry with styleObject', () => {
    const option = normalizeW3Style({
      id: 'x',
      label: 'X',
      styleObject: { version: 8, sources: {}, layers: [] },
    });
    expect(option?.id).toBe('x');
    expect(typeof option?.style).toBe('object');
  });
});
