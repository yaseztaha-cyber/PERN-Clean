// Shared evidence-presentation components for the Atlas and Agriculture.
//
// Every component renders only what its props contain: no invented values,
// no causal claims beyond what the underlying observation supports.

export function qualityOf(pct: number | null | undefined): 'usable' | 'partial' | 'insufficient' | 'unknown' {
  if (pct == null || !Number.isFinite(pct)) return 'unknown';
  if (pct >= 80) return 'usable';
  if (pct >= 50) return 'partial';
  return 'insufficient';
}

export function QualityBadge({ pct }: { pct: number | null | undefined }) {
  const q = qualityOf(pct);
  const cls = q === 'usable' ? 'q-usable' : q === 'partial' ? 'q-partial' : q === 'insufficient' ? 'q-insufficient' : 'q-none';
  const tone = q === 'usable' ? 'accent' : q === 'insufficient' ? 'bad' : q === 'partial' ? 'warn' : '';
  const label = q === 'unknown' ? 'coverage unknown' : `${q} · ${Number(pct).toFixed(1)}% valid`;
  const explanation =
    q === 'usable' ? 'Usable observation: at least 80% of field pixels have valid data.'
    : q === 'partial' ? 'Partial observation: 50–80% of field pixels have valid data; the mean describes only part of the field.'
    : q === 'insufficient' ? 'Insufficient observation: below 50% valid pixels; not comparable as a whole-field mean.'
    : 'Coverage unknown: no valid-pixel percentage was reported for this observation.';
  return (
    <span
      className={`atlas-badge ${tone}`}
      tabIndex={0}
      role="status"
      aria-label={`Observation quality: ${label}. ${explanation}`}
      title={explanation}
    >
      <span className={`atlas-dot ${cls}`} aria-hidden="true" />{label}
    </span>
  );
}

// Plain-language explanation of NDVI with progressive disclosure of the
// analytical details. NDVI here is always Sentinel-2 L2A, SCL-masked.
export function NdviExplainer() {
  return (
    <div className="atlas-note" style={{ marginTop: 8 }}>
      <strong>What NDVI tells you:</strong> NDVI compares how vegetation reflects red and near-infrared
      light. Higher values usually mean denser, greener canopy on that date; lower values mean sparser
      canopy or exposed soil. It monitors change over time — it does not by itself diagnose disease,
      nutrient deficiency, drought, or yield.
      <details style={{ marginTop: 4 }}>
        <summary className="atlas-mono" style={{ cursor: 'pointer' }}>Analytical details</summary>
        <div style={{ marginTop: 4 }}>
          <strong>Measurement:</strong> mean of Sentinel-2 L2A NDVI over the field's valid pixels
          (dimensionless, −1 to +1). <strong>Quality:</strong> usable ≥80% valid pixels, partial 50–80%,
          insufficient &lt;50% — per PERN quality policy. Cloud/shadow pixels are excluded via the
          scene classification, so partial coverage means the mean describes only part of the field.
          <strong> Limitations:</strong> one observation cannot establish a trend; comparisons need
          compatible products; values vary with crop stage, soil background and viewing geometry.
        </div>
      </details>
    </div>
  );
}

export interface TrendPoint { t: number; v: number; pct?: number | null }

// Time-scaled NDVI trend with quality-colored points. Line segments break
// across gaps longer than 45 days so missing history is not interpolated.
export function TrendChart({ points, width = 640, height = 120, onSelect }: { points: TrendPoint[]; width?: number; height?: number; onSelect?: (t: number) => void }) {
  if (points.length < 2) return null;
  const sorted = [...points].sort((a, b) => a.t - b.t);
  const minX = sorted[0].t;
  const maxX = sorted[sorted.length - 1].t;
  const vs = sorted.map(p => p.v);
  const minV = Math.min(...vs);
  const maxV = Math.max(...vs);
  const pad = (maxV - minV) * 0.15 || 0.05;
  const lo = Math.max(-1, minV - pad);
  const hi = Math.min(1, maxV + pad);
  const spanV = hi - lo || 0.01;
  const plotW = width - 44;
  const plotH = height - 26;
  const x = (t: number) => 34 + ((t - minX) / (maxX - minX || 1)) * plotW;
  const y = (v: number) => 6 + (1 - (v - lo) / spanV) * plotH;

  const segments: string[] = [];
  let current = '';
  for (let i = 0; i < sorted.length; i++) {
    const cmd = i === 0 ? 'M' : ((sorted[i].t - sorted[i - 1].t) / 86400000 > 45 ? 'M' : 'L');
    current += `${cmd}${x(sorted[i].t).toFixed(1)},${y(sorted[i].v).toFixed(1)}`;
    if (i === sorted.length - 1 || (sorted[i + 1].t - sorted[i].t) / 86400000 > 45) {
      segments.push(current);
      current = '';
    }
  }
  const dotColor = (pct?: number | null) => {
    const q = qualityOf(pct ?? null);
    return q === 'usable' ? 'var(--strata-chlorophyll)' : q === 'partial' ? 'var(--strata-sediment)' : q === 'insufficient' ? 'var(--strata-cinnabar)' : 'var(--strata-ash)';
  };

  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="atlas-spark" preserveAspectRatio="none" role="img"
      aria-label={`NDVI trend, ${sorted.length} observations from ${new Date(minX).toLocaleDateString()} to ${new Date(maxX).toLocaleDateString()}`}>
      {[0.25, 0.5, 0.75].map(f => {
        const gy = 6 + f * plotH;
        return <line key={f} x1={34} x2={34 + plotW} y1={gy} y2={gy} stroke="var(--strata-border-soft)" strokeWidth="1" />;
      })}
      <text x={30} y={y(hi) + 3} textAnchor="end" fill="var(--strata-text-3)" fontSize="8" fontFamily="var(--strata-font-mono)">{hi.toFixed(2)}</text>
      <text x={30} y={y(lo) + 3} textAnchor="end" fill="var(--strata-text-3)" fontSize="8" fontFamily="var(--strata-font-mono)">{lo.toFixed(2)}</text>
      {segments.map((d, i) => (
        <path key={i} d={d} fill="none" stroke="var(--strata-chlorophyll)" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
      ))}
      {sorted.map((p, i) => (
        <circle key={i} cx={x(p.t)} cy={y(p.v)} r="2.4" fill={dotColor(p.pct)}
          style={onSelect ? { cursor: 'pointer' } : undefined}
          onClick={onSelect ? () => onSelect(p.t) : undefined}>
          <title>{`${new Date(p.t).toLocaleDateString()} · NDVI ${p.v.toFixed(3)}`}</title>
        </circle>
      ))}
      <text x={34} y={height - 2} fill="var(--strata-text-3)" fontSize="8" fontFamily="var(--strata-font-mono)">{new Date(minX).toLocaleDateString()}</text>
      <text x={34 + plotW} y={height - 2} textAnchor="end" fill="var(--strata-text-3)" fontSize="8" fontFamily="var(--strata-font-mono)">{new Date(maxX).toLocaleDateString()}</text>
    </svg>
  );
}

// Pixel-value distribution from the stored GeoTIFF (backend histogram).
export function HistogramChart({ histogram, width = 640, height = 84 }: { histogram: { edges: number[]; counts: number[] }; width?: number; height?: number }) {
  const counts = histogram.counts || [];
  if (counts.length === 0) return null;
  const maxC = Math.max(...counts, 1);
  const plotW = width - 8;
  const plotH = height - 18;
  const bw = plotW / counts.length;
  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="atlas-spark" preserveAspectRatio="none" role="img" aria-label="NDVI pixel-value distribution">
      {counts.map((c, i) => {
        const h = (c / maxC) * plotH;
        return <rect key={i} x={4 + i * bw} y={4 + (plotH - h)} width={Math.max(1, bw - 1)} height={h} fill="var(--strata-chlorophyll)" fillOpacity={0.75} />;
      })}
      <text x={4} y={height - 2} fill="var(--strata-text-3)" fontSize="8" fontFamily="var(--strata-font-mono)">−1</text>
      <text x={width / 2} y={height - 2} textAnchor="middle" fill="var(--strata-text-3)" fontSize="8" fontFamily="var(--strata-font-mono)">0</text>
      <text x={width - 4} y={height - 2} textAnchor="end" fill="var(--strata-text-3)" fontSize="8" fontFamily="var(--strata-font-mono)">1</text>
    </svg>
  );
}
