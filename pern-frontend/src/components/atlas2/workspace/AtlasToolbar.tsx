/**
 * Atlas 2.0 W7 — AtlasToolbar (presentational)
 * --------------------------------------------
 * The top workspace toolbar from Atlas prompt §6:
 *   global search · coordinate search · basemap · time · measure · draw ·
 *   select · share · live coordinates · scale/zoom · panel toggles.
 *
 * This component is controlled and side-effect free beyond its own popover
 * open state: the future Atlas2 page supplies data and callbacks and performs
 * routing, map control, clipboard and API calls. Every control is mapped to
 * an EXISTING or PROPOSED API in docs/atlas2/ATLAS_WORKSPACE_UX.md.
 *
 * No map engine is imported. The toolbar works in jsdom and Storybook.
 */
import { useEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react';
import {
  AlertTriangle,
  BoxSelect,
  Check,
  ChevronDown,
  Clock,
  Crosshair,
  Globe,
  Hexagon,
  LocateFixed,
  MapPin,
  MousePointer2,
  PanelLeft,
  PanelRight,
  PencilLine,
  Ruler,
  Search,
  Share2,
  Spline,
  Square,
  X,
} from 'lucide-react';
import { cn } from '../../ui/ds';
import type { AtlasToolId, BasemapDescriptor, ToolbarSearchResult } from './types';
import { formatCoordinate, parseCoordinateInput, type CoordParseResult } from './format';

export interface AtlasToolbarProps {
  /* global place/data search */
  query: string;
  onQueryChange: (q: string) => void;
  onSearchSubmit?: (q: string) => void;
  searchResults?: ToolbarSearchResult[];
  searchLoading?: boolean;
  onPickSearchResult?: (result: ToolbarSearchResult) => void;

  /* coordinate search (lat,lng display order) */
  coordText: string;
  onCoordTextChange: (v: string) => void;
  /** Called only after the typed text parses; parent may still return an error. */
  onCoordinateSubmit?: (parsed: Extract<CoordParseResult, { ok: true }>, raw: string) => void;
  /** Server/validation error to show under the coordinate input. */
  coordError?: string | null;

  /* basemap catalogue */
  basemaps: BasemapDescriptor[];
  activeBasemapId: string;
  onBasemapChange: (id: string) => void;

  /* temporal workspace */
  temporalAvailable?: boolean;
  temporalSummary?: string | null;
  timelineOpen?: boolean;
  onToggleTimeline?: () => void;

  /* tool mode (shared with AoiTools) */
  activeTool: AtlasToolId;
  onToolChange: (tool: AtlasToolId) => void;

  /* share */
  onShare?: () => void;
  shareState?: 'idle' | 'copied' | 'error';

  /* map readouts */
  coordinates?: { lat: number; lng: number } | null;
  zoom?: number | null;
  scaleLabel?: string | null;
  onLocate?: () => void;
  locating?: boolean;

  /* panel chrome */
  leftOpen?: boolean;
  onToggleLeft?: () => void;
  rightOpen?: boolean;
  onToggleRight?: () => void;

  className?: string;
}

/* ------------------------------- primitives ------------------------------ */

function ToolButton({
  icon,
  label,
  active = false,
  trailing,
  className,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  icon: ReactNode;
  label: string;
  active?: boolean;
  trailing?: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={cn(
        'inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-[7px] px-2.5 text-[13px] font-normal transition-colors',
        active ? 'bg-wash text-accent-text' : 'text-ink-2 hover:bg-hover hover:text-ink',
        className,
      )}
      {...rest}
    >
      {icon}
      <span className="hidden max-w-[160px] truncate lg:inline">{label}</span>
      {trailing}
    </button>
  );
}

function usePopover() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onPointer, true);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('pointerdown', onPointer, true);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [open]);
  return { open, setOpen, ref };
}

type MenuChildren = ReactNode | ((close: () => void) => ReactNode);

function MenuPopover({
  label,
  icon,
  active,
  width = 264,
  children,
}: {
  label: string;
  icon: ReactNode;
  active?: boolean;
  width?: number;
  children: MenuChildren;
}) {
  const { open, setOpen, ref } = usePopover();
  const panelRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const t = window.setTimeout(
      () => panelRef.current?.querySelector<HTMLElement>('button,[href],input,select')?.focus(),
      30,
    );
    return () => window.clearTimeout(t);
  }, [open]);

  // Selection/Escape closes return focus to the trigger; an outside-pointer
  // close deliberately leaves focus where the user clicked.
  const closeAndReturnFocus = () => {
    setOpen(false);
    ref.current?.querySelector<HTMLButtonElement>('button')?.focus();
  };

  return (
    <div ref={ref} className="relative shrink-0">
      <ToolButton
        icon={icon}
        label={label}
        active={active || open}
        aria-haspopup="menu"
        aria-expanded={open}
        trailing={<ChevronDown size={13} className={cn('transition-transform', open && 'rotate-180')} aria-hidden />}
        onClick={() => setOpen((o) => !o)}
      />
      {open && (
        <div
          ref={panelRef}
          role="menu"
          aria-label={label}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.stopPropagation();
              closeAndReturnFocus();
            }
          }}
          className="float absolute start-0 top-full z-[1300] mt-1.5 max-h-[72vh] overflow-y-auto p-1.5"
          style={{ width: `min(${width}px, 88vw)` }}
        >
          {typeof children === 'function' ? children(closeAndReturnFocus) : children}
        </div>
      )}
    </div>
  );
}

function MenuOption({
  icon,
  title,
  desc,
  active,
  onClick,
}: {
  icon?: ReactNode;
  title: string;
  desc?: string;
  active?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      role="menuitemradio"
      aria-checked={!!active}
      onClick={onClick}
      className="flex w-full items-start gap-2.5 rounded-[6px] px-2 py-2 text-start transition-colors hover:bg-hover"
    >
      {icon && <span className={cn('mt-0.5 shrink-0', active ? 'text-accent-text' : 'text-ink-3')}>{icon}</span>}
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2 text-[13px] text-ink">
          <span className="truncate">{title}</span>
          {active && <Check size={14} className="ms-auto shrink-0 text-accent-text" aria-hidden />}
        </span>
        {desc && <span className="mt-0.5 block text-[11px] leading-snug text-ink-3">{desc}</span>}
      </span>
    </button>
  );
}

function Divider() {
  return <span aria-hidden className="mx-0.5 hidden h-6 w-px shrink-0 bg-line sm:block" />;
}

/* ------------------------------ search boxes ----------------------------- */

function GlobalSearch({
  query,
  onQueryChange,
  onSearchSubmit,
  results,
  loading,
  onPick,
}: {
  query: string;
  onQueryChange: (q: string) => void;
  onSearchSubmit?: (q: string) => void;
  results?: ToolbarSearchResult[];
  loading?: boolean;
  onPick?: (result: ToolbarSearchResult) => void;
}) {
  const { open, setOpen, ref } = usePopover();
  const showList = open && ((results && results.length > 0) || !!loading);
  return (
    <div ref={ref} className="relative min-w-[150px] flex-1 sm:min-w-[220px] sm:flex-none sm:w-64 lg:w-72">
      <Search size={15} className="pointer-events-none absolute start-2.5 top-1/2 -translate-y-1/2 text-ink-3" aria-hidden />
      <input
        type="search"
        role="combobox"
        aria-expanded={!!showList}
        aria-controls="atlas-search-results"
        aria-autocomplete="list"
        aria-label="Search places, layers, fields, stations and investigations"
        placeholder="Search Atlas…"
        className="input h-9 w-full ps-8 pe-8"
        value={query}
        onChange={(e) => {
          onQueryChange(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            setOpen(false);
            onSearchSubmit?.(query);
          }
          if (e.key === 'Escape') setOpen(false);
        }}
      />
      {query && (
        <button
          type="button"
          aria-label="Clear search"
          onClick={() => {
            onQueryChange('');
            setOpen(false);
          }}
          className="absolute end-1.5 top-1/2 grid size-6 -translate-y-1/2 place-items-center rounded text-ink-3 hover:text-ink"
        >
          <X size={13} />
        </button>
      )}
      {showList && (
        <div
          id="atlas-search-results"
          role="listbox"
          aria-label="Search results"
          className="float absolute start-0 top-full z-[1300] mt-1.5 max-h-[60vh] w-[min(92vw,360px)] overflow-y-auto p-1.5"
        >
          {loading && <div className="px-2.5 py-3 text-xs text-ink-3">Searching catalogue and records…</div>}
          {!loading &&
            results?.map((r) => (
              <div key={`${r.kind}-${r.id}`} role="option" aria-selected={false}>
                <button
                  type="button"
                  className="flex w-full items-center gap-2.5 rounded-[6px] px-2 py-2 text-start hover:bg-hover"
                  onClick={() => {
                    onPick?.(r);
                    setOpen(false);
                  }}
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] text-ink">{r.label}</span>
                    {r.detail && <span className="block truncate text-[11px] text-ink-3">{r.detail}</span>}
                  </span>
                  <span className="shrink-0 rounded-[4px] bg-deep px-1.5 py-0.5 text-[9.5px] uppercase tracking-wider text-ink-3 ring-1 ring-line">
                    {r.kind}
                  </span>
                </button>
              </div>
            ))}
        </div>
      )}
    </div>
  );
}

function CoordinateSearch({
  value,
  onChange,
  onSubmit,
  serverError,
}: {
  value: string;
  onChange: (v: string) => void;
  onSubmit?: AtlasToolbarProps['onCoordinateSubmit'];
  serverError?: string | null;
}) {
  const { open, setOpen, ref } = usePopover();
  const [localError, setLocalError] = useState<string | null>(null);
  const [warning, setWarning] = useState<string | null>(null);
  const error = localError || serverError;

  const submit = () => {
    const parsed = parseCoordinateInput(value);
    if (parsed.ok === false) {
      setLocalError(parsed.error);
      setWarning(null);
      return;
    }
    setLocalError(null);
    setWarning(parsed.warning ?? null);
    onSubmit?.(parsed, value);
  };

  return (
    <div ref={ref} className="relative shrink-0">
      <ToolButton
        icon={<Crosshair size={16} />}
        label="Go to coordinates"
        aria-haspopup="dialog"
        aria-expanded={open}
        active={open}
        onClick={() => setOpen((o) => !o)}
      />
      {open && (
        <div
          role="dialog"
          aria-label="Coordinate search"
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.stopPropagation();
              setOpen(false);
              ref.current?.querySelector<HTMLButtonElement>('button')?.focus();
            }
          }}
          className="float absolute start-0 top-full z-[1300] mt-1.5 w-[min(88vw,300px)] p-3"
        >
          <label htmlFor="atlas-coord-input" className="text-xs font-medium text-ink-2">
            Latitude, longitude
          </label>
          <input
            id="atlas-coord-input"
            type="text"
            inputMode="decimal"
            className="input mt-1.5 h-9 w-full font-mono text-[12px]"
            placeholder="30.0444, 31.2357"
            value={value}
            onChange={(e) => {
              onChange(e.target.value);
              setLocalError(null);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') submit();
            }}
          />
          <p className="mt-1 text-[10.5px] leading-relaxed text-ink-3">
            Decimal degrees, latitude first. Also accepts <span className="font-mono">30.04 N, 31.23 E</span>.
          </p>
          {error && (
            <p role="alert" className="mt-1.5 flex items-start gap-1.5 text-[11px] text-alert">
              <AlertTriangle size={12} className="mt-0.5 shrink-0" aria-hidden /> {error}
            </p>
          )}
          {warning && !error && <p className="mt-1.5 text-[11px] text-[var(--ds-amber)]">{warning}</p>}
          <div className="mt-2.5 flex justify-end gap-2">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setOpen(false)}>
              Cancel
            </button>
            <button type="button" className="btn btn-primary btn-sm" onClick={submit}>
              Go to point
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/* -------------------------------- toolbar -------------------------------- */

export function AtlasToolbar({
  query,
  onQueryChange,
  onSearchSubmit,
  searchResults,
  searchLoading,
  onPickSearchResult,
  coordText,
  onCoordTextChange,
  onCoordinateSubmit,
  coordError,
  basemaps,
  activeBasemapId,
  onBasemapChange,
  temporalAvailable = true,
  temporalSummary,
  timelineOpen = false,
  onToggleTimeline,
  activeTool,
  onToolChange,
  onShare,
  shareState = 'idle',
  coordinates,
  zoom,
  scaleLabel,
  onLocate,
  locating = false,
  leftOpen = true,
  onToggleLeft,
  rightOpen = true,
  onToggleRight,
  className,
}: AtlasToolbarProps) {
  const activeBasemap = basemaps.find((b) => b.id === activeBasemapId) ?? null;

  return (
    <div
      data-testid="atlas-toolbar"
      role="group"
      aria-label="Atlas workspace toolbar"
      className={cn('float flex w-full flex-wrap items-center gap-1 p-1.5', className)}
    >
      {onToggleLeft && (
        <ToolButton
          icon={<PanelLeft size={16} />}
          label="Layers and catalogue"
          active={leftOpen}
          aria-pressed={leftOpen}
          onClick={onToggleLeft}
        />
      )}

      <Divider />

      <GlobalSearch
        query={query}
        onQueryChange={onQueryChange}
        onSearchSubmit={onSearchSubmit}
        results={searchResults}
        loading={searchLoading}
        onPick={onPickSearchResult}
      />
      <CoordinateSearch
        value={coordText}
        onChange={onCoordTextChange}
        onSubmit={onCoordinateSubmit}
        serverError={coordError}
      />

      <Divider />

      <ToolButton
        icon={<MousePointer2 size={16} />}
        label="Select"
        active={activeTool === 'select'}
        aria-pressed={activeTool === 'select'}
        onClick={() => onToolChange('select')}
      />

      <MenuPopover
        label="Measure"
        icon={<Ruler size={16} />}
        active={activeTool.startsWith('measure')}
        width={288}
      >
        {(close) => (
          <>
            <MenuOption
              icon={<Ruler size={15} />}
              title="Measure distance"
              desc="Geodesic path length in km / m (W6 geo-math haversine)."
              active={activeTool === 'measure-distance'}
              onClick={() => {
                onToolChange('measure-distance');
                close();
              }}
            />
            <MenuOption
              icon={<BoxSelect size={15} />}
              title="Measure area"
              desc="Geodesic polygon area in km² and hectares."
              active={activeTool === 'measure-area'}
              onClick={() => {
                onToolChange('measure-area');
                close();
              }}
            />
          </>
        )}
      </MenuPopover>

      <MenuPopover label="Draw" icon={<PencilLine size={16} />} active={activeTool.startsWith('draw')} width={288}>
        {(close) => (
          <>
            <MenuOption icon={<MapPin size={15} />} title="Draw point" active={activeTool === 'draw-point'} onClick={() => { onToolChange('draw-point'); close(); }} />
            <MenuOption icon={<Spline size={15} />} title="Draw line" desc="Open path; length reported live." active={activeTool === 'draw-line'} onClick={() => { onToolChange('draw-line'); close(); }} />
            <MenuOption icon={<Hexagon size={15} />} title="Draw polygon" desc="Closed area; at least 3 vertices." active={activeTool === 'draw-polygon'} onClick={() => { onToolChange('draw-polygon'); close(); }} />
            <MenuOption icon={<Square size={15} />} title="Draw rectangle" desc="Drag two corners; area reported." active={activeTool === 'draw-rectangle'} onClick={() => { onToolChange('draw-rectangle'); close(); }} />
          </>
        )}
      </MenuPopover>

      <Divider />

      <MenuPopover
        label={activeBasemap ? `Basemap: ${activeBasemap.label}` : 'Basemap'}
        icon={<Globe size={16} />}
        width={288}
      >
        {(close) => (
          <div role="radiogroup" aria-label="Basemap">
            {basemaps.length === 0 && <p className="px-2 py-3 text-xs text-ink-3">No basemaps registered.</p>}
            {basemaps.map((b) => (
              <button
                key={b.id}
                type="button"
                role="radio"
                aria-checked={b.id === activeBasemapId}
                onClick={() => {
                  onBasemapChange(b.id);
                  close();
                }}
                className="flex w-full items-center gap-2.5 rounded-[6px] px-2 py-2 text-start hover:bg-hover"
              >
                <span className="grid size-10 shrink-0 place-items-center overflow-hidden rounded-[5px] bg-deep ring-1 ring-line">
                  {b.thumbnail ? (
                    <img src={b.thumbnail} alt="" className="size-full object-cover" />
                  ) : (
                    <Globe size={16} className="text-ink-3" aria-hidden />
                  )}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] text-ink">{b.label}</span>
                  <span className="block truncate text-[11px] text-ink-3">
                    {b.provider || 'Unknown provider'}
                    {b.status === 'credentials_required' ? ' · credentials required' : ''}
                  </span>
                </span>
                {b.id === activeBasemapId && <Check size={15} className="shrink-0 text-accent-text" aria-hidden />}
              </button>
            ))}
          </div>
        )}
      </MenuPopover>

      {onToggleTimeline && (
        <ToolButton
          icon={<Clock size={16} />}
          label="Time"
          active={timelineOpen}
          aria-pressed={timelineOpen}
          disabled={!temporalAvailable && !timelineOpen}
          title={!temporalAvailable ? 'No temporal coverage for the current selection' : temporalSummary ?? 'Toggle temporal workspace'}
          onClick={onToggleTimeline}
          trailing={
            temporalSummary ? (
              <span className="num hidden max-w-[170px] truncate text-[11px] font-normal text-ink-3 2xl:inline">
                {temporalSummary}
              </span>
            ) : undefined
          }
        />
      )}

      {onShare && (
        <ToolButton
          icon={shareState === 'copied' ? <Check size={16} className="text-accent-text" /> : <Share2 size={16} />}
          label={shareState === 'copied' ? 'Link copied' : 'Share view'}
          onClick={onShare}
        />
      )}

      {onLocate && (
        <ToolButton
          icon={<LocateFixed size={16} className={locating ? 'animate-spin' : undefined} />}
          label="Use my location"
          onClick={onLocate}
          disabled={locating}
        />
      )}

      <div className="ms-auto flex items-center gap-1">
        <div
          role="group"
          aria-label="Map coordinates and scale"
          className="hidden items-center gap-2 rounded-[7px] px-2 py-1 text-[11px] text-ink-3 md:flex"
        >
          <span className="num" data-testid="toolbar-coordinates">
            {coordinates ? formatCoordinate(coordinates.lat, coordinates.lng) : '— , —'}
          </span>
          {zoom !== null && zoom !== undefined && (
            <span className="num hidden lg:inline" data-testid="toolbar-zoom">
              Z {zoom.toFixed(1)}
            </span>
          )}
          {scaleLabel && (
            <span className="num hidden xl:inline" data-testid="toolbar-scale">
              {scaleLabel}
            </span>
          )}
        </div>
        {onToggleRight && (
          <ToolButton
            icon={<PanelRight size={16} />}
            label="Inspector panel"
            active={rightOpen}
            aria-pressed={rightOpen}
            onClick={onToggleRight}
          />
        )}
      </div>

      {/* Share feedback for screen readers (no visual layout shift). */}
      <span className="sr-only" role="status" aria-live="polite">
        {shareState === 'copied' ? 'Share link copied to clipboard.' : shareState === 'error' ? 'Could not create share link.' : ''}
      </span>
    </div>
  );
}

export default AtlasToolbar;
