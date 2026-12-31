/**
 * Atlas 2.0 W7 — TimelineBar (presentational)
 * -------------------------------------------
 * The bottom temporal workspace. Its one non-negotiable rule:
 *
 *   It renders ONLY the extents and periods it is given.
 *
 * `extents` are real reported coverage windows (stored NDVI observations,
 * event-timeline rows, STAC acquisition results, investigation windows).
 * `periods` are discrete selectable dates/buckets. There is deliberately NO
 * fabricated continuous time axis: the rail is a scale, and only actual
 * coverage is drawn on it. Gaps stay empty and are labelled as gaps, never
 * interpolated into "data". With no dated input the component renders an
 * honest empty state instead of defaulting to an arbitrary range.
 *
 * The future Atlas2 page derives these props from:
 *   GET /api/atlas/fields/:id/observations  (stored observed_at list)
 *   GET /api/atlas/event-timeline          (entries[].observed_at)
 *   GET /api/agriculture/satellite/search  (acquisitions, field-scoped)
 */
import type { KeyboardEvent as ReactKeyboardEvent } from 'react';
import { Calendar, Pause, Play } from 'lucide-react';
import { cn, Empty } from '../../ui/ds';
import type { AvailablePeriod, TemporalExtent } from './types';
import { computeTimeDomain, formatDate, timePercent } from './format';

export interface TimelineBarProps {
  /** Real coverage windows. One lane + segment per extent is rendered. */
  extents: TemporalExtent[];
  /** Discrete selectable dates/buckets rendered as markers on the axis. */
  periods?: AvailablePeriod[];
  /** Currently selected ISO time (drives the cursor + pressed marker). */
  selectedAt?: string | null;
  /** Fired when a period marker is activated. */
  onSelectTime?: (iso: string) => void;
  onPeriodSelect?: (period: AvailablePeriod) => void;
  /** Playback controls are rendered only when a handler is supplied. */
  playing?: boolean;
  onPlayToggle?: () => void;
  playbackSpeed?: number;
  onSpeedChange?: (speed: number) => void;
  speedOptions?: number[];
  loading?: boolean;
  className?: string;
}

const EXTENT_STYLE: Record<TemporalExtent['kind'], { bar: string; dot: string; label: string }> = {
  observations: { bar: 'bg-accent', dot: 'bg-accent', label: 'Stored observations' },
  acquisitions: { bar: 'bg-mineral', dot: 'bg-mineral', label: 'Satellite acquisitions' },
  events: { bar: 'bg-[var(--ds-amber)]', dot: 'bg-[var(--ds-amber)]', label: 'Events / detections' },
  forecast: { bar: 'bg-aqua', dot: 'bg-aqua', label: 'Forecast window' },
  coverage: { bar: 'bg-line-2', dot: 'bg-line-2', label: 'Reported coverage' },
  investigation: { bar: 'bg-purple', dot: 'bg-purple', label: 'Investigation window' },
};

const PERIOD_DOT: Record<NonNullable<AvailablePeriod['status']>, string> = {
  stored: 'bg-accent',
  available: 'bg-mineral',
  forecast: 'bg-aqua',
  gap: 'bg-line-2',
  candidate: 'bg-[var(--ds-amber)]',
};

function ExtentLane({ extent, t0, t1 }: { extent: TemporalExtent; t0: number; t1: number }) {
  const s = Date.parse(extent.start);
  const e = Date.parse(extent.end);
  const style = EXTENT_STYLE[extent.kind] ?? EXTENT_STYLE.coverage;
  const instant = !Number.isFinite(s) || !Number.isFinite(e) || s === e;
  const left = Number.isFinite(s) ? timePercent(s, t0, t1) : 0;
  const width = Number.isFinite(s) && Number.isFinite(e) ? Math.max(0, timePercent(e, t0, t1) - left) : 0;
  const title = `${extent.label}: ${formatDate(extent.start)} → ${formatDate(extent.end)}${extent.count != null ? ` (${extent.count})` : ''}`;

  return (
    <div className="flex items-center gap-3">
      <div className="flex w-40 shrink-0 items-center gap-1.5 sm:w-52">
        <span className={cn('size-2 shrink-0 rounded-full', style.dot)} aria-hidden />
        <span className="truncate text-[11px] text-ink-2" title={extent.label}>{extent.label}</span>
        {extent.count != null && <span className="num shrink-0 text-[10px] text-ink-3">{extent.count}</span>}
      </div>
      <div className="relative h-5 min-w-0 flex-1" aria-hidden={false}>
        <div className="absolute inset-x-0 top-1/2 h-px -translate-y-1/2 bg-line" />
        {instant ? (
          <span
            data-testid="timeline-extent"
            title={title}
            className={cn('absolute top-1/2 size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-surface', style.dot)}
            style={{ left: `${left}%` }}
          />
        ) : (
          <span
            data-testid="timeline-extent"
            title={title}
            role="img"
            aria-label={title}
            className={cn('absolute top-1/2 h-2.5 min-w-[3px] -translate-y-1/2 rounded-full', style.bar)}
            style={{ left: `${left}%`, width: `${Math.max(width, 0.6)}%` }}
          />
        )}
      </div>
    </div>
  );
}

export function TimelineBar({
  extents,
  periods = [],
  selectedAt,
  onSelectTime,
  onPeriodSelect,
  playing = false,
  onPlayToggle,
  playbackSpeed = 1,
  onSpeedChange,
  speedOptions = [0.5, 1, 2, 4],
  loading = false,
  className,
}: TimelineBarProps) {
  const domain = computeTimeDomain(extents, periods);
  const selectedT = selectedAt ? Date.parse(selectedAt) : NaN;
  const cursorPct = domain && Number.isFinite(selectedT) ? timePercent(selectedT, domain.t0, domain.t1) : null;
  const hasData = extents.length > 0 || periods.length > 0;

  const movePeriod = (e: ReactKeyboardEvent<HTMLButtonElement>, index: number) => {
    if (!['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
    const track = e.currentTarget.parentElement;
    const buttons = track?.querySelectorAll<HTMLButtonElement>('[data-period-button]');
    if (!buttons || buttons.length === 0) return;
    e.preventDefault();
    let next = index;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = (index + 1) % buttons.length;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') next = (index - 1 + buttons.length) % buttons.length;
    if (e.key === 'Home') next = 0;
    if (e.key === 'End') next = buttons.length - 1;
    buttons[next]?.focus();
    buttons[next]?.click();
  };

  return (
    <section
      aria-label="Temporal workspace"
      data-testid="timeline-bar"
      className={cn('flex min-h-0 flex-col rounded-[8px] border border-line bg-surface', className)}
    >
      <header className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-line px-4 py-2.5">
        <Calendar size={15} className="shrink-0 text-accent-text" aria-hidden />
        <h2 className="text-[13px] font-medium text-ink">Time &amp; coverage</h2>
        <span className="num text-[11px] text-ink-3" aria-live="polite">
          {extents.length} extent{extents.length === 1 ? '' : 's'} · {periods.length} period{periods.length === 1 ? '' : 's'}
        </span>
        <span className="hidden text-[10.5px] text-ink-3 md:inline">
          Bars are reported coverage windows — gaps are not interpolated.
        </span>

        <div className="ms-auto flex items-center gap-2">
          {onSpeedChange && periods.length > 1 && (
            <label className="flex items-center gap-1 text-[11px] text-ink-3">
              <span className="sr-only">Playback speed</span>
              <select
                className="input h-7 !py-0 text-[11px]"
                aria-label="Playback speed"
                value={playbackSpeed}
                onChange={(e) => onSpeedChange(Number(e.target.value))}
              >
                {speedOptions.map((s) => (
                  <option key={s} value={s}>{s}×</option>
                ))}
              </select>
            </label>
          )}
          {onPlayToggle && periods.length > 1 && (
            <button
              type="button"
              className="icon-btn size-8"
              aria-label={playing ? 'Pause temporal playback' : 'Play temporal sequence'}
              aria-pressed={playing}
              onClick={onPlayToggle}
            >
              {playing ? <Pause size={15} /> : <Play size={15} />}
            </button>
          )}
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
        {loading && (
          <div className="flex items-center gap-2 py-6 text-sm text-ink-3" role="status" aria-live="polite">
            <span className="size-4 animate-spin rounded-full border-2 border-line-2 border-t-accent-text" aria-hidden />
            Loading temporal coverage…
          </div>
        )}

        {!loading && !hasData && (
          <div data-testid="timeline-empty" role="status">
            <Empty
              className="border-0 px-2 py-4"
              icon={<Calendar size={20} aria-hidden />}
              title="No temporal coverage for the current selection"
            >
              This workspace only draws dates that exist in stored observations, event records or
              acquisition results. Select a field, layer or event source with data — an empty timeline
              is the honest result when none is reported.
            </Empty>
          </div>
        )}

        {!loading && hasData && !domain && (
          <p className="rounded-[7px] border border-line bg-deep px-3 py-3 text-xs text-ink-3" role="status">
            Temporal records are present but their dates could not be parsed, so no time scale is
            drawn. Inspect the raw records or the API response.
          </p>
        )}

        {!loading && domain && (
          <div className="flex flex-col gap-3">
            {/* Extent lanes — one per provided extent, nothing invented. */}
            {extents.length > 0 && (
              <div className="flex flex-col gap-1.5" data-testid="timeline-extents">
                {extents.map((extent) => (
                  <ExtentLane key={extent.id} extent={extent} t0={domain.t0} t1={domain.t1} />
                ))}
              </div>
            )}

            {/* Discrete periods on the shared axis. */}
            {periods.length > 0 && (
              <div className="mt-1">
                <div className="mb-1 flex items-center justify-between gap-2">
                  <span className="text-[10.5px] font-semibold uppercase tracking-[0.12em] text-ink-3">
                    Available periods
                  </span>
                  <span className="text-[10px] text-ink-3">Use ← → to step through</span>
                </div>
                <div
                  className="relative h-9 rounded-[6px] bg-deep ring-1 ring-line"
                  role="group"
                  aria-label="Available time periods"
                >
                  {/* domain rail */}
                  <div className="absolute inset-x-2 top-1/2 h-px -translate-y-1/2 bg-line-2" aria-hidden />
                  {cursorPct !== null && (
                    <span
                      data-testid="timeline-cursor"
                      className="absolute top-1 bottom-1 w-px bg-accent-text"
                      style={{ left: `calc(${cursorPct}% )` }}
                      aria-hidden
                    />
                  )}
                  {periods.map((p, i) => {
                    const t = Date.parse(p.start);
                    const left = Number.isFinite(t) ? timePercent(t, domain.t0, domain.t1) : 0;
                    const endT = p.end ? Date.parse(p.end) : NaN;
                    const isRange = Number.isFinite(endT) && endT !== t;
                    const width = isRange ? Math.max(0.8, timePercent(endT, domain.t0, domain.t1) - left) : 0;
                    const selected = selectedAt === p.start;
                    const dot = PERIOD_DOT[p.status ?? 'stored'];
                    const label = p.label || formatDate(p.start);
                    return isRange ? (
                      <button
                        key={p.id}
                        type="button"
                        data-period-button
                        data-testid="timeline-period"
                        aria-label={`${label}${p.status ? `, ${p.status}` : ''}`}
                        aria-pressed={selected}
                        title={`${label} · ${formatDate(p.start)} → ${formatDate(p.end)}`}
                        onClick={() => { onPeriodSelect?.(p); onSelectTime?.(p.start); }}
                        onKeyDown={(e) => movePeriod(e, i)}
                        className={cn(
                          'absolute top-1/2 h-3.5 min-w-[4px] -translate-y-1/2 rounded-full ring-1 ring-line-2 transition-transform hover:scale-y-125',
                          dot,
                          selected && 'ring-2 ring-accent-text',
                        )}
                        style={{ left: `${left}%`, width: `${width}%` }}
                      />
                    ) : (
                      <button
                        key={p.id}
                        type="button"
                        data-period-button
                        data-testid="timeline-period"
                        aria-label={`${label}${p.status ? `, ${p.status}` : ''}`}
                        aria-pressed={selected}
                        title={`${label} · ${formatDate(p.start)}`}
                        onClick={() => { onPeriodSelect?.(p); onSelectTime?.(p.start); }}
                        onKeyDown={(e) => movePeriod(e, i)}
                        className={cn(
                          'absolute top-1/2 grid size-3.5 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full ring-2 ring-surface transition-transform hover:scale-125',
                          dot,
                          selected && 'ring-[3px] ring-accent-text',
                        )}
                        style={{ left: `${left}%` }}
                      />
                    );
                  })}
                </div>
                <div className="mt-1 flex items-center justify-between text-[10px] text-ink-3">
                  <span className="num">{formatDate(new Date(domain.t0).toISOString())}</span>
                  <span className="num">{formatDate(new Date(domain.t1).toISOString())}</span>
                </div>
              </div>
            )}

            {/* Legend for whatever kinds are actually present. */}
            {extents.length > 0 && (
              <ul className="flex flex-wrap gap-x-3 gap-y-1" aria-label="Coverage legend">
                {[...new Set(extents.map((e) => e.kind))].map((k) => (
                  <li key={k} className="flex items-center gap-1.5 text-[10px] text-ink-3">
                    <span className={cn('size-2 rounded-full', EXTENT_STYLE[k].dot)} aria-hidden />
                    {EXTENT_STYLE[k].label}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
    </section>
  );
}

export default TimelineBar;
