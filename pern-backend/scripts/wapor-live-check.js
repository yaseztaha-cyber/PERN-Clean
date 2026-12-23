/**
 * LIVE WaPOR AETI integration check (not mocked).
 * Requires: backend on :3100, pern-ai on :8000, PostgreSQL with a registered field.
 * Verifies the full pipeline: PostgreSQL field -> FAO raster -> Python -> stats.
 *
 * Run: node scripts/wapor-live-check.js [fieldId] [rasterCode]
 */
const BASE = process.env.PERN_BASE_URL || 'http://localhost:3100';

async function main() {
  const fieldId = process.argv[2] || 'field-001';
  let rasterCode = process.argv[3] || 'WAPOR-3.L2-AETI-D.2025-04-D2';

  // 1. Discover periods (live catalog)
  const perRes = await fetch(`${BASE}/api/wapor/mapsets/L2-AETI-D/periods`);
  if (!perRes.ok) throw new Error(`periods HTTP ${perRes.status}`);
  const per = await perRes.json();
  const hasRaster = (per.periods || []).some(p => p.code === rasterCode);
  if (!hasRaster) {
    // fall back to first available
    rasterCode = (per.periods || [])[0]?.code;
    if (!rasterCode) throw new Error('no AETI periods available');
  }
  console.log(`[1] periods OK (${per.periods.length}); using ${rasterCode}`);

  // 2. Field stats (live raster processing)
  const statsRes = await fetch(`${BASE}/api/wapor/fields/${fieldId}/stats`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mapsetCode: 'L2-AETI-D', rasterCode }),
  });
  const stats = await statsRes.json();
  if (!statsRes.ok) throw new Error(`stats HTTP ${statsRes.status}: ${JSON.stringify(stats)}`);
  console.log(`[2] stats HTTP ${statsRes.status}; unit=${stats.measureUnit} period=${stats.period?.startDate}->${stats.period?.endDate} res=${stats.resolution}m`);

  const s = stats.statistics || {};
  const cov = stats.coverage || {};
  console.log(`[3] valid=${cov.validPixels}/${cov.totalPixels} (${cov.coveragePct}%) mean=${s.mean} median=${s.median} min=${s.min} max=${s.max} std=${s.std}`);

  // 3. Assertions
  const ok = cov.validPixels > 0 && typeof s.mean === 'number' && s.mean > 0 && cov.coveragePct > 0;
  if (!ok) throw new Error('FAILED: no valid pixels or empty statistics');
  console.log('\nPASS: real WaPOR AETI zonal statistics extracted for field', fieldId);
}

main().catch(e => { console.error('\nFAIL:', e.message); process.exit(1); });