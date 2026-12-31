/**
 * Atlas 2.0 W7 — AoiTools (presentational)
 * ----------------------------------------
 * The in-canvas draw / measure dock. It renders mode buttons, undo/redo/
 * clear actions, a live measurement readout and a contextual hint. It owns
 * no map geometry: the future Atlas2 map controller implements the actual
 * sketch interaction (Leaflet/MapLibre + W6 geo-math formulas) and reports
 * the active mode, vertex count and measurement back through props.
 *
 * All controls are native buttons, so the dock is keyboard operable. The
 * map-surface keys mentioned in hints (Enter / double-click / Esc) are
 * implemented by the map controller, not by this React dock.
 */
import {
  BoxSelect,
  Hexagon,
  MapPin,
  MousePointer2,
  Redo2,
  Ruler,
  Square,
  Spline,
  Trash2,
  Undo2,
} from 'lucide-react';
import { cn } from '../../ui/ds';
import type { AtlasToolId } from './types';

export interface AoiToolsProps {
  /** Currently active tool mode (shared with AtlasToolbar). */
  mode: AtlasToolId;
  onModeChange: (mode: AtlasToolId) => void;
  onUndo?: () => void;
  onRedo?: () => void;
  onClear?: () => void;
  canUndo?: boolean;
  canRedo?: boolean;
  /** Vertices in the in-progress sketch, when the controller reports one. */
  vertexCount?: number;
  /** Final/live measurement to display. */
  measurement?: { kind: 'distance' | 'area'; text: string } | null;
  /** Overrides the built-in contextual hint for the active mode. */
  hint?: string | null;
  orientation?: 'vertical' | 'horizontal';
  className?: string;
}

interface ModeDef {
  id: AtlasToolId;
  label: string;
  Icon: typeof Ruler;
  hint: string;
}

const MODES: ModeDef[] = [
  { id: 'select', label: 'Select features', Icon: MousePointer2, hint: 'Click a feature to inspect it. Drag to pan; scroll or pinch to zoom.' },
  { id: 'measure-distance', label: 'Measure distance', Icon: Ruler, hint: 'Click to add points along a path; double-click or press Enter to finish. Esc cancels.' },
  { id: 'measure-area', label: 'Measure area', Icon: BoxSelect, hint: 'Click to add boundary vertices; double-click or press Enter to close the area. Esc cancels.' },
  { id: 'draw-point', label: 'Draw point', Icon: MapPin, hint: 'Click the map to place a point, then save it as an AOI or bookmark.' },
  { id: 'draw-line', label: 'Draw line', Icon: Spline, hint: 'Click to add line vertices; double-click or press Enter to finish. Esc cancels.' },
  { id: 'draw-polygon', label: 'Draw polygon', Icon: Hexagon, hint: 'Click to add polygon vertices (at least 3); double-click or Enter closes it. Esc cancels.' },
  { id: 'draw-rectangle', label: 'Draw rectangle', Icon: Square, hint: 'Press and drag to define opposite corners; release to create the rectangle.' },
];

export function AoiTools({
  mode,
  onModeChange,
  onUndo,
  onRedo,
  onClear,
  canUndo = false,
  canRedo = false,
  vertexCount = 0,
  measurement = null,
  hint,
  orientation = 'vertical',
  className,
}: AoiToolsProps) {
  const active = MODES.find((m) => m.id === mode) ?? MODES[0];
  const hintText = hint ?? active.hint;
  const isSketching = mode !== 'select';

  return (
    <div
      data-testid="aoi-tools"
      role="toolbar"
      aria-label="Draw and measure tools"
      className={cn(
        'float flex gap-1 p-1.5',
        orientation === 'vertical' ? 'flex-col' : 'flex-row flex-wrap items-center',
        className,
      )}
    >
      <div className={cn('flex gap-0.5', orientation === 'vertical' ? 'flex-col' : 'flex-row flex-wrap')}>
        {MODES.map(({ id, label, Icon }) => {
          const on = mode === id;
          return (
            <button
              key={id}
              type="button"
              aria-label={label}
              aria-pressed={on}
              title={label}
              onClick={() => onModeChange(id)}
              className={cn(
                'grid size-9 place-items-center rounded-[7px] transition-colors',
                on ? 'bg-wash text-accent-text ring-1 ring-[var(--ds-line-2)]' : 'text-ink-2 hover:bg-hover hover:text-ink',
              )}
            >
              <Icon size={16} aria-hidden />
            </button>
          );
        })}
      </div>

      <div className={cn('flex gap-0.5', orientation === 'vertical' ? 'flex-col' : 'flex-row')}>
        {onUndo && (
          <button
            type="button"
            aria-label="Undo last vertex"
            title="Undo last vertex"
            disabled={!canUndo}
            onClick={onUndo}
            className="grid size-9 place-items-center rounded-[7px] text-ink-2 hover:bg-hover hover:text-ink disabled:pointer-events-none disabled:opacity-35"
          >
            <Undo2 size={15} aria-hidden />
          </button>
        )}
        {onRedo && (
          <button
            type="button"
            aria-label="Redo vertex"
            title="Redo vertex"
            disabled={!canRedo}
            onClick={onRedo}
            className="grid size-9 place-items-center rounded-[7px] text-ink-2 hover:bg-hover hover:text-ink disabled:pointer-events-none disabled:opacity-35"
          >
            <Redo2 size={15} aria-hidden />
          </button>
        )}
        {onClear && (
          <button
            type="button"
            aria-label="Clear sketch and measurement"
            title="Clear"
            onClick={onClear}
            className="grid size-9 place-items-center rounded-[7px] text-ink-2 hover:bg-alert-wash hover:text-alert"
          >
            <Trash2 size={15} aria-hidden />
          </button>
        )}
      </div>

      {/* Hint + measurement live region (kept inside the dock so it travels with it). */}
      <div
        data-testid="aoi-hint"
        aria-live="polite"
        className={cn(
          'min-w-0 rounded-[7px] bg-deep px-2.5 py-2 text-[11px] leading-relaxed text-ink-3',
          orientation === 'vertical' ? 'w-52' : 'w-full sm:w-72',
        )}
      >
        {measurement ? (
          <div data-testid="aoi-measurement" className="mb-0.5 flex items-center gap-1.5 text-[13px] font-medium text-accent-text">
            {measurement.kind === 'distance' ? <Ruler size={13} aria-hidden /> : <BoxSelect size={13} aria-hidden />}
            <span className="num">{measurement.text}</span>
          </div>
        ) : null}
        <p>{hintText}</p>
        {isSketching && vertexCount > 0 && (
          <p className="num mt-1 text-[10px] uppercase tracking-wider text-ink-3">{vertexCount} vertices</p>
        )}
      </div>
    </div>
  );
}

export default AoiTools;
