/**
 * Atlas 2.0 W7 — FeatureInspector (presentational)
 * ------------------------------------------------
 * Right-hand inspector for the four Atlas selection types:
 *   station · raster · AOI · event.
 *
 * It renders a typed selection model (./types) and nothing else: no fetching,
 * no map instance. The future Atlas2 page maps /api/atlas/*,
 * /api/environmental/* and /api/reports/investigations payloads into this
 * model. Every field is shown only when known; missing provenance is labelled
 * "Not reported" rather than filled with a plausible default.
 *
 * Test contract (src/__tests__/atlas2-workspace.test.tsx):
 *   - empty selection renders data-testid="inspector-empty"
 *   - a feature renders data-testid="inspector-feature" and the provenance
 *     section data-testid="inspector-provenance"
 */
import type { ReactNode } from 'react';
import {
  Activity,
  AlertTriangle,
  BookmarkPlus,
  Copy,
  ExternalLink,
  Hexagon,
  LocateFixed,
  Radio,
  Satellite,
  X,
} from 'lucide-react';
import { Button, Empty, Facts, Tag, cn } from '../../ui/ds';
import type {
  AoiFeature,
  Classification,
  EventFeature,
  FeatureKind,
  RasterFeature,
  SelectedFeature,
  StationFeature,
} from './types';
import { formatCoordinate, formatDateTime, formatHectares, formatNumber } from './format';

export interface FeatureInspectorProps {
  feature: SelectedFeature | null;
  loading?: boolean;
  onClose?: () => void;
  onZoomTo?: (feature: SelectedFeature) => void;
  onCopyCoordinates?: (coords: { lat: number; lng: number }, feature: SelectedFeature) => void;
  onAddToInvestigation?: (feature: SelectedFeature) => void;
  onViewRaw?: (feature: SelectedFeature) => void;
  className?: string;
}

const KIND_META: Record<SelectedFeature['kind'], { label: string; Icon: typeof Radio }> = {
  station: { label: 'Monitoring station', Icon: Radio },
  raster: { label: 'Raster / acquisition', Icon: Satellite },
  aoi: { label: 'Area of interest', Icon: Hexagon },
  event: { label: 'Event / detection', Icon: Activity },
};

const CLASS_LABEL: Record<Classification, string> = {
  verifiable: 'Verifiable record',
  candidate: 'Candidate · not verified',
  satellite_observation: 'Satellite observation',
  user_drawn: 'User-drawn AOI',
  derived: 'Derived geometry',
  unknown: 'Classification unknown',
};

/** JSX-safe kind glyph (a bracket-indexed member expression is not a valid tag). */
function KindGlyph({ kind, size = 17 }: { kind: FeatureKind; size?: number }) {
  const Icon = KIND_META[kind].Icon;
  return <Icon size={size} aria-hidden />;
}

function classTone(c?: Classification): 'accent' | 'amber' | 'mineral' | undefined {
  if (c === 'verifiable') return 'accent';
  if (c === 'candidate') return 'amber';
  if (c === 'satellite_observation') return 'mineral';
  return undefined;
}

function Section({ id, title, testId, children }: { id: string; title: string; testId?: string; children: ReactNode }) {
  return (
    <section id={id} data-testid={testId} aria-labelledby={`${id}-h`} className="border-b border-line py-4 first:pt-0 last:border-0">
      <h3 id={`${id}-h`} className="mb-2 text-[12px] font-semibold uppercase tracking-[0.1em] text-ink-3">
        {title}
      </h3>
      {children}
    </section>
  );
}

function TimeValue({ iso }: { iso?: string | null }) {
  if (!iso) return <span className="text-ink-3">Not reported</span>;
  return (
    <time dateTime={iso} className="num">
      {formatDateTime(iso)}
    </time>
  );
}

function ProvRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-5 py-1.5">
      <dt className="shrink-0 text-xs text-ink-3">{label}</dt>
      <dd className="min-w-0 break-words text-end text-xs text-ink">{children}</dd>
    </div>
  );
}

function StationBody({ feature }: { feature: StationFeature }) {
  return (
    <>
      <Facts
        items={[
          ['Station / device ID', <span className="num" key="id">{feature.id}</span>],
          ['Type', feature.stationType || 'Not reported'],
          ['Status', feature.status ? <Tag key="st" tone={/online|active|operational/i.test(feature.status) ? 'accent' : 'amber'}>{feature.status}</Tag> : 'Not reported'],
          ['Spatial scope', feature.geoScope || 'Not reported'],
        ]}
      />
      {feature.readings && feature.readings.length > 0 && (
        <div className="mt-3">
          <div className="mb-1 text-xs font-medium text-ink-2">Latest readings</div>
          <ul className="divide-y divide-line overflow-hidden rounded-[7px] border border-line">
            {feature.readings.map((r, i) => (
              <li key={`${r.variable}-${i}`} className="flex items-baseline justify-between gap-3 bg-surface px-2.5 py-1.5">
                <span className="min-w-0 truncate text-xs text-ink-2">{r.variable}</span>
                <span className="num shrink-0 text-xs text-ink">
                  {r.value === null || r.value === undefined ? 'n/a' : r.value}
                  {r.unit ? <span className="ms-1 text-ink-3">{r.unit}</span> : null}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}

function RasterBody({ feature }: { feature: RasterFeature }) {
  const stats = feature.stats ? Object.entries(feature.stats) : [];
  return (
    <>
      <Facts
        items={[
          ['Raster / obs ID', <span className="num" key="id">{feature.id}</span>],
          ['Product', feature.product || 'Not reported'],
          ['Variable', feature.variable || feature.provenance.units || 'Not reported'],
          ['Resolution', feature.resolution || 'Not reported'],
          ['Valid pixels', feature.validPixelPct === null || feature.validPixelPct === undefined ? 'Not reported' : `${formatNumber(feature.validPixelPct, 1)}%`],
          ['Bands', feature.bands && feature.bands.length ? feature.bands.join(', ') : 'Not reported'],
          feature.extent
            ? ['Extent (W S E N)', <span className="num" key="ext">{`${formatNumber(feature.extent.west, 3)}, ${formatNumber(feature.extent.south, 3)}, ${formatNumber(feature.extent.east, 3)}, ${formatNumber(feature.extent.north, 3)}`}</span>]
            : null,
        ]}
      />
      {stats.length > 0 && (
        <div className="mt-3">
          <div className="mb-1 text-xs font-medium text-ink-2">Stored statistics</div>
          <Facts items={stats.map(([k, v]) => [k, v === null || v === undefined ? 'n/a' : String(v)] as [ReactNode, ReactNode])} />
        </div>
      )}
    </>
  );
}

function AoiBody({ feature }: { feature: AoiFeature }) {
  return (
    <Facts
      items={[
        ['AOI ID', <span className="num" key="id">{feature.id}</span>],
        ['Geometry', feature.geometryType],
        ['Origin', feature.origin === 'registered_field' ? 'Registered field' : feature.origin === 'drawn' ? 'Drawn in workspace' : feature.origin === 'imported' ? 'Imported' : 'Measurement geometry'],
        ['Field ID', feature.fieldId || '—'],
        ['Crop', feature.cropType || '—'],
        ['Vertices', feature.vertexCount ?? '—'],
        ['Area', feature.areaHectares !== null && feature.areaHectares !== undefined ? formatHectares(feature.areaHectares) : feature.areaKm2 !== null && feature.areaKm2 !== undefined ? `${formatNumber(feature.areaKm2, 3)} km²` : 'Not computed'],
        ['Perimeter', feature.perimeterKm !== null && feature.perimeterKm !== undefined ? `${formatNumber(feature.perimeterKm, 2)} km` : '—'],
        ['Length', feature.lengthKm !== null && feature.lengthKm !== undefined ? `${formatNumber(feature.lengthKm, 2)} km` : '—'],
        ['Created', feature.createdAt ? <TimeValue key="created" iso={feature.createdAt} /> : '—'],
      ]}
    />
  );
}

function EventBody({ feature }: { feature: EventFeature }) {
  return (
    <Facts
      items={[
        ['Event ID', <span className="num" key="id">{feature.id}</span>],
        ['Type', feature.eventType || 'Not reported'],
        ['Variable', feature.variable || '—'],
        ['Value', feature.value === null || feature.value === undefined ? '—' : String(feature.value)],
        ['Z-score', feature.zScore === null || feature.zScore === undefined ? '—' : formatNumber(feature.zScore, 2)],
        ['Confidence', feature.confidence === null || feature.confidence === undefined ? '—' : String(feature.confidence)],
      ]}
    />
  );
}

export function FeatureInspector({
  feature,
  loading = false,
  onClose,
  onZoomTo,
  onCopyCoordinates,
  onAddToInvestigation,
  onViewRaw,
  className,
}: FeatureInspectorProps) {
  return (
    <aside
      aria-label="Feature inspector"
      data-testid="feature-inspector"
      className={cn('flex min-h-0 flex-col overflow-hidden rounded-[8px] border border-line bg-surface', className)}
    >
      {loading && (
        <div className="flex items-center gap-2 px-5 py-6 text-sm text-ink-3" role="status" aria-live="polite">
          <span className="size-4 animate-spin rounded-full border-2 border-line-2 border-t-accent-text" aria-hidden />
          Loading feature details…
        </div>
      )}

      {!loading && !feature && (
        <div data-testid="inspector-empty" className="flex flex-1 items-center p-4">
          <Empty
            className="w-full"
            icon={<Radio size={22} aria-hidden />}
            title="No feature selected"
          >
            Select a station, raster, area of interest or event on the map — or pick one from the
            catalogue, layer tree or timeline. Its provenance, time, units, quality and limitations
            will appear here. Nothing is pre-filled or inferred.
          </Empty>
        </div>
      )}

      {!loading && feature && (
        <>
          <div className="flex items-start gap-3 border-b border-line px-4 py-3.5">
            <span className="mt-0.5 grid size-9 shrink-0 place-items-center rounded-[8px] bg-wash text-accent-text" aria-hidden>
              <KindGlyph kind={feature.kind} size={17} />
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[10px] font-semibold uppercase tracking-[0.14em] text-ink-3">
                  {KIND_META[feature.kind].label}
                </span>
                {feature.provenance.classification && (
                  <Tag tone={classTone(feature.provenance.classification)}>
                    {CLASS_LABEL[feature.provenance.classification]}
                  </Tag>
                )}
              </div>
              <h2 data-testid="inspector-title" className="mt-0.5 truncate text-[15px] font-medium leading-6 text-ink" title={feature.title}>
                {feature.title}
              </h2>
              {feature.subtitle && <p className="truncate text-xs text-ink-3">{feature.subtitle}</p>}
            </div>
            {onClose && (
              <button type="button" className="icon-btn -me-1.5 -mt-1 size-8" aria-label="Close inspector" onClick={onClose}>
                <X size={16} />
              </button>
            )}
          </div>

          <div data-testid="inspector-feature" className="min-h-0 flex-1 overflow-y-auto px-4">
            {/* Type-specific facts */}
            <Section id="inspector-overview" title="Details">
              {feature.kind === 'station' && <StationBody feature={feature} />}
              {feature.kind === 'raster' && <RasterBody feature={feature} />}
              {feature.kind === 'aoi' && <AoiBody feature={feature} />}
              {feature.kind === 'event' && <EventBody feature={feature} />}
            </Section>

            {/* Location */}
            {feature.coordinates && (
              <Section id="inspector-location" title="Location">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="num text-sm text-ink">{formatCoordinate(feature.coordinates.lat, feature.coordinates.lng)}</p>
                  <div className="flex items-center gap-1.5">
                    {onCopyCoordinates && (
                      <Button size="sm" variant="ghost" onClick={() => onCopyCoordinates(feature.coordinates!, feature)}>
                        <Copy size={13} /> Copy
                      </Button>
                    )}
                    {onZoomTo && (
                      <Button size="sm" variant="secondary" onClick={() => onZoomTo(feature)}>
                        <LocateFixed size={13} /> Zoom to
                      </Button>
                    )}
                  </div>
                </div>
                <p className="mt-1 text-[10.5px] text-ink-3">Decimal degrees, WGS84 display order (latitude, longitude).</p>
              </Section>
            )}

            {/* Provenance / time / quality / units */}
            <Section id="inspector-provenance" title="Provenance & quality" testId="inspector-provenance">
              <dl data-testid="inspector-provenance-list" className="min-w-0">
                <ProvRow label="Source">{feature.provenance.source || <span className="text-ink-3">Not reported</span>}</ProvRow>
                <ProvRow label="Provider">{feature.provenance.provider || <span className="text-ink-3">Not reported</span>}</ProvRow>
                <ProvRow label="Source record">
                  {feature.provenance.sourceId ? <span className="num">{feature.provenance.sourceId}</span> : <span className="text-ink-3">Not reported</span>}
                </ProvRow>
                <ProvRow label="Observed / acquired">
                  <TimeValue iso={feature.provenance.observedAt} />
                </ProvRow>
                <ProvRow label="Retrieved / ingested">
                  <TimeValue iso={feature.provenance.retrievedAt} />
                </ProvRow>
                <ProvRow label="Time precision">{feature.provenance.timePrecision || <span className="text-ink-3">Not reported</span>}</ProvRow>
                <ProvRow label="Quality">
                  {feature.provenance.qualityLabel
                    || (feature.provenance.quality !== null && feature.provenance.quality !== undefined && feature.provenance.quality !== ''
                      ? String(feature.provenance.quality)
                      : <span className="text-ink-3">Not reported</span>)}
                </ProvRow>
                <ProvRow label="Units">{feature.provenance.units || <span className="text-ink-3">Not reported</span>}</ProvRow>
                <ProvRow label="CRS">{feature.provenance.crs || <span className="text-ink-3">Not reported</span>}</ProvRow>
                <ProvRow label="Licence / attribution">
                  {feature.provenance.attribution || feature.provenance.licence || <span className="text-ink-3">Not reported</span>}
                </ProvRow>
                {feature.provenance.method && (
                  <ProvRow label="Method">{feature.provenance.method}</ProvRow>
                )}
              </dl>

              <div className="mt-2 rounded-[7px] border border-line bg-deep p-2.5">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold text-ink-2">
                  <AlertTriangle size={12} className="text-[var(--ds-amber)]" aria-hidden />
                  Limitations
                </div>
                {feature.provenance.limitations && feature.provenance.limitations.length > 0 ? (
                  <ul data-testid="inspector-limitations" className="mt-1 list-disc space-y-1 ps-4 text-[11px] leading-relaxed text-ink-3">
                    {feature.provenance.limitations.map((l, i) => (
                      <li key={i}>{l}</li>
                    ))}
                  </ul>
                ) : (
                  <p className="mt-1 text-[11px] leading-relaxed text-ink-3">
                    No source-specific limitations were supplied for this record. Absence of a caveat is not a guarantee of accuracy.
                  </p>
                )}
              </div>
            </Section>
          </div>

          {(onAddToInvestigation || onViewRaw) && (
            <div className="flex flex-wrap items-center gap-2 border-t border-line px-4 py-3">
              {onAddToInvestigation && (
                <Button size="sm" variant="primary" onClick={() => onAddToInvestigation(feature)}>
                  <BookmarkPlus size={13} /> Add to investigation
                </Button>
              )}
              {onViewRaw && (
                <Button size="sm" variant="ghost" onClick={() => onViewRaw(feature)}>
                  <ExternalLink size={13} /> View raw record
                </Button>
              )}
            </div>
          )}
        </>
      )}
    </aside>
  );
}

export default FeatureInspector;
