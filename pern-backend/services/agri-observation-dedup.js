// Same-date observation dedup for field index observations.
//
// Sentinel-2 multi-tile processing can persist several products for the
// same field, index type, and observation date (e.g. same acquisition
// date rendered from different tile footprints). These are redundant
// evidence: only one observation per (field_id, index_type, local date of
// observed_at) is kept - the best by quality rank (usable > partial >
// insufficient), then valid coverage, then id for determinism.
//
// Kept observation ids and removed ids are returned so callers (routes,
// tests) can react (e.g. trigger a fingerprinted reassessment).

const QUALITY_RANK = { usable: 3, partial: 2, insufficient: 1, null: 0 };

function localDate(iso) {
  if (!iso) return null;
  // pg returns TIMESTAMP columns as Date objects; use local components
  // (String(Date).slice(0,10) would yield e.g. "Wed Sep 30").
  if (iso instanceof Date) {
    const y = iso.getFullYear();
    const m = String(iso.getMonth() + 1).padStart(2, '0');
    const d = String(iso.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  return String(iso).slice(0, 10);
}

function rankOf(r) {
  const rank = QUALITY_RANK[r.quality_status] !== undefined ? QUALITY_RANK[r.quality_status] : 0;
  const cov = r.valid_pixel_pct === null || r.valid_pixel_pct === undefined ? -1 : Number(r.valid_pixel_pct);
  return { rank, cov: Number.isFinite(cov) ? cov : -1 };
}

// true if a should replace b as the kept observation for a group.
function isBetter(a, b) {
  const ra = rankOf(a);
  const rb = rankOf(b);
  if (ra.rank !== rb.rank) return ra.rank > rb.rank;
  if (ra.cov !== rb.cov) return ra.cov > rb.cov;
  return String(a.id) < String(b.id);
}

async function dedupeFieldIndexObservations(fieldId, pool) {
  const { rows } = await pool.query(
    'SELECT id, index_type, observed_at, valid_pixel_pct, quality_status FROM agri_field_index_observations WHERE field_id = $1 ORDER BY observed_at ASC, id ASC',
    [fieldId]
  );

  const groups = new Map();
  for (const r of rows) {
    const key = r.index_type + '|' + localDate(r.observed_at);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(r);
  }

  const keep = [];
  const remove = [];
  for (const list of groups.values()) {
    let best = list[0];
    for (let i = 1; i < list.length; i++) {
      if (isBetter(list[i], best)) best = list[i];
    }
    keep.push(best);
    for (const r of list) {
      if (r.id !== best.id) remove.push(r);
    }
  }

  let removedCount = 0;
  if (remove.length > 0) {
    await pool.query('DELETE FROM agri_field_index_observations WHERE id = ANY($1)', [remove.map((r) => r.id)]);
    removedCount = remove.length;
  }

  return {
    kept: keep.map((r) => r.id),
    removed: remove.map((r) => r.id),
    removedCount,
  };
}

module.exports = { dedupeFieldIndexObservations, localDate, isBetter };
