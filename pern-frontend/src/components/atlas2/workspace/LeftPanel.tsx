/**
 * Atlas 2.0 W7 — LeftPanel (presentational composition)
 * -----------------------------------------------------
 * The left overlay panel from Atlas prompt §6, composed from the delivered
 * primitives:
 *
 *   Catalogue tab : basemap catalogue + searchable/filterable data catalogue
 *   Layers tab    : LayerTree (groups, visibility, opacity, reorder)
 *   Saved tab     : saved maps, investigations and bookmarks
 *
 * The panel is a controlled composition: the future Atlas2 page owns all
 * server state and callbacks. This file adds no fetching and no map engine.
 * It reuses the page-kit TabBar and the design-system SearchInput/Tag/Empty.
 */
import { useMemo, useState, type ReactNode } from 'react';
import { Bookmark, FolderOpen, Map as MapIcon, Plus, Star, X } from 'lucide-react';
import { Empty, SearchInput, Tag } from '../../ui/ds';
import { TabBar } from '../../page-kit';
import { LayerTree } from './LayerTree';
import { formatDate } from './format';
import type {
  BasemapDescriptor,
  LayerGroupDescriptor,
  LayerItemDescriptor,
  SavedItemDescriptor,
} from './types';

export type LeftTab = 'catalogue' | 'layers' | 'saved';

export interface LeftPanelProps {
  /* chrome */
  title?: string;
  onClose?: () => void;
  initialTab?: LeftTab;
  onTabChange?: (tab: LeftTab) => void;
  className?: string;

  /* catalogue tab */
  catalogueQuery: string;
  onCatalogueQueryChange: (q: string) => void;
  categories: string[];
  activeCategory: string;
  onCategoryChange: (category: string) => void;
  basemaps: BasemapDescriptor[];
  activeBasemapId: string;
  onBasemapChange: (id: string) => void;
  catalogueLayers: LayerItemDescriptor[];
  onToggleLayer: (layerId: string, nextVisible: boolean) => void;
  onLayerInfo?: (layer: LayerItemDescriptor) => void;
  catalogueLoading?: boolean;
  catalogueError?: string | null;
  onRetryCatalogue?: () => void;

  /* layers tab */
  groups: LayerGroupDescriptor[];
  onOpacityChange: (layerId: string, opacity: number) => void;
  onReorderLayer: (groupId: string, layerId: string, direction: 'up' | 'down') => void;
  onMoveLayer?: (layerId: string, targetGroupId: string, targetIndex: number) => void;
  onRemoveLayer?: (layerId: string) => void;
  onToggleGroup?: (groupId: string, nextCollapsed: boolean) => void;
  onToggleGroupVisibility?: (groupId: string, nextVisible: boolean) => void;

  /* saved tab */
  savedMaps: SavedItemDescriptor[];
  investigations: SavedItemDescriptor[];
  bookmarks: SavedItemDescriptor[];
  watchlists?: SavedItemDescriptor[];
  savedLoading?: boolean;
  onOpenSaved?: (item: SavedItemDescriptor) => void;
  onNewMap?: () => void;
  onNewBookmark?: () => void;
  onNewInvestigation?: () => void;
}

/* ------------------------------ catalogue tab ---------------------------- */

function CatalogueBrowser({
  query,
  onQueryChange,
  categories,
  activeCategory,
  onCategoryChange,
  basemaps,
  activeBasemapId,
  onBasemapChange,
  layers,
  onToggleLayer,
  onLayerInfo,
  loading,
  error,
  onRetry,
}: {
  query: string;
  onQueryChange: (q: string) => void;
  categories: string[];
  activeCategory: string;
  onCategoryChange: (category: string) => void;
  basemaps: BasemapDescriptor[];
  activeBasemapId: string;
  onBasemapChange: (id: string) => void;
  layers: LayerItemDescriptor[];
  onToggleLayer: (layerId: string, nextVisible: boolean) => void;
  onLayerInfo?: (layer: LayerItemDescriptor) => void;
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
}) {
  const counts = useMemo(() => {
    const m: Record<string, number> = {};
    for (const l of layers) if (l.category) m[l.category] = (m[l.category] ?? 0) + 1;
    return m;
  }, [layers]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return layers.filter((l) => {
      if (activeCategory && l.category !== activeCategory) return false;
      if (!q) return true;
      return `${l.id} ${l.name} ${l.provider ?? ''} ${l.category ?? ''}`.toLowerCase().includes(q);
    });
  }, [layers, activeCategory, query]);

  return (
    <div className="flex flex-col gap-4 p-3">
      <SearchInput
        label="Search data catalogue"
        placeholder="Search layers, providers, variables…"
        value={query}
        onChange={onQueryChange}
      />

      {/* Category chips narrow the catalogue only; active map layers stay rendered. */}
      <div className="flex flex-wrap gap-1" role="group" aria-label="Catalogue categories">
        <button
          type="button"
          onClick={() => onCategoryChange('')}
          aria-pressed={activeCategory === ''}
          className={`rounded-[5px] px-2 py-1 text-xs transition-colors ${activeCategory === '' ? 'bg-wash text-accent-text' : 'text-ink-3 hover:bg-hover'}`}
        >
          All ({layers.length})
        </button>
        {categories.map((c) => (
          <button
            key={c}
            type="button"
            onClick={() => onCategoryChange(c)}
            aria-pressed={activeCategory === c}
            className={`rounded-[5px] px-2 py-1 text-xs transition-colors ${activeCategory === c ? 'bg-wash text-accent-text' : 'text-ink-3 hover:bg-hover'}`}
          >
            {c} ({counts[c] ?? 0})
          </button>
        ))}
      </div>

      {/* Basemap catalogue */}
      <section aria-labelledby="catalogue-basemaps">
        <h3 id="catalogue-basemaps" className="mb-1.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-ink-3">
          Basemap
        </h3>
        <div role="radiogroup" aria-label="Basemap catalogue" className="grid grid-cols-2 gap-1.5">
          {basemaps.map((b) => {
            const on = b.id === activeBasemapId;
            return (
              <button
                key={b.id}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => onBasemapChange(b.id)}
                className={`flex items-center gap-2 rounded-[7px] border p-1.5 text-start transition-colors ${on ? 'border-accent-text bg-wash' : 'border-line hover:bg-hover'}`}
              >
                <span className="grid size-9 shrink-0 place-items-center overflow-hidden rounded-[5px] bg-deep ring-1 ring-line">
                  {b.thumbnail ? <img src={b.thumbnail} alt="" className="size-full object-cover" /> : <MapIcon size={15} className="text-ink-3" aria-hidden />}
                </span>
                <span className="min-w-0">
                  <span className="block truncate text-[12px] font-medium text-ink">{b.label}</span>
                  <span className="block truncate text-[10px] text-ink-3">{b.provider ?? 'Unknown'}</span>
                </span>
              </button>
            );
          })}
          {basemaps.length === 0 && <p className="col-span-2 text-[11px] text-ink-3">No basemaps registered.</p>}
        </div>
      </section>

      {/* Data catalogue */}
      <section aria-labelledby="catalogue-data">
        <div className="mb-1.5 flex items-center justify-between gap-2">
          <h3 id="catalogue-data" className="text-[11px] font-semibold uppercase tracking-[0.12em] text-ink-3">
            Data layers
          </h3>
          <span className="num text-[10px] text-ink-3">{filtered.length} shown</span>
        </div>

        {loading && <p className="py-4 text-center text-xs text-ink-3" role="status">Loading catalogue…</p>}

        {error && !loading && (
          <Empty
            title="Catalogue unavailable"
            action={onRetry ? <button type="button" className="btn btn-sm" onClick={onRetry}>Retry</button> : undefined}
          >
            {error}
          </Empty>
        )}

        {!loading && !error && filtered.length === 0 && (
          <p className="rounded-[7px] border border-dashed border-line-2 px-3 py-5 text-center text-xs text-ink-3">
            No catalogue layers match this search or category.
          </p>
        )}

        <ul className="flex flex-col gap-0.5">
          {!loading &&
            !error &&
            filtered.map((l) => (
              <li key={l.id}>
                <div className={`flex items-center gap-2 rounded-[7px] px-1.5 py-1.5 ${l.visible ? 'bg-wash' : ''}`}>
                  <button
                    type="button"
                    aria-label={`${l.visible ? 'Remove from map' : 'Add to map'}: ${l.name}`}
                    aria-pressed={l.visible}
                    onClick={() => onToggleLayer(l.id, !l.visible)}
                    className="grid size-7 shrink-0 place-items-center rounded-[6px] text-ink-3 hover:bg-hover hover:text-ink"
                  >
                    {l.visible ? <MapIcon size={15} className="text-accent-text" /> : <Plus size={15} />}
                  </button>
                  <button
                    type="button"
                    onClick={() => onLayerInfo?.(l)}
                    className="min-w-0 flex-1 text-start"
                    aria-label={`Details for ${l.name}`}
                  >
                    <span className="flex items-center gap-1.5">
                      <span className="truncate text-[12.5px] font-medium text-ink">{l.name}</span>
                      {l.status === 'credentials_required' && <Tag tone="amber">creds</Tag>}
                      {l.status === 'not_configured' && <Tag>off</Tag>}
                    </span>
                    <span className="block truncate text-[10.5px] text-ink-3">
                      {l.provider ?? '—'}{l.meta?.resolution ? ` · ${l.meta.resolution}` : ''}
                    </span>
                  </button>
                </div>
              </li>
            ))}
        </ul>
      </section>
    </div>
  );
}

/* -------------------------------- saved tab ------------------------------ */

function SavedGroup({
  icon,
  title,
  items,
  empty,
  action,
  onOpen,
}: {
  icon: ReactNode;
  title: string;
  items: SavedItemDescriptor[];
  empty: string;
  action?: ReactNode;
  onOpen?: (item: SavedItemDescriptor) => void;
}) {
  return (
    <section aria-labelledby={`saved-${title.replace(/\s+/g, '-').toLowerCase()}`}>
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-ink-3">
          <span className="text-ink-3" aria-hidden>{icon}</span>
          {title}
          <span className="num">{items.length}</span>
        </h3>
        {action}
      </div>
      {items.length === 0 ? (
        <p className="mb-3 rounded-[7px] border border-dashed border-line-2 px-3 py-3 text-[11px] leading-relaxed text-ink-3">{empty}</p>
      ) : (
        <ul className="mb-3 flex flex-col gap-0.5">
          {items.map((item) => (
            <li key={`${item.kind}-${item.id}`}>
              <button
                type="button"
                onClick={() => onOpen?.(item)}
                className="flex w-full items-center gap-2 rounded-[7px] px-2 py-1.5 text-start hover:bg-hover"
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[12.5px] text-ink">{item.label}</span>
                  <span className="block truncate text-[10px] text-ink-3">
                    {item.status ? `${item.status} · ` : ''}
                    {item.updatedAt ? formatDate(item.updatedAt) : 'Not saved yet'}
                    {item.meta ? ` · ${item.meta}` : ''}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function SavedPanel({
  maps,
  investigations,
  bookmarks,
  watchlists,
  loading,
  onOpen,
  onNewMap,
  onNewBookmark,
  onNewInvestigation,
}: {
  maps: SavedItemDescriptor[];
  investigations: SavedItemDescriptor[];
  bookmarks: SavedItemDescriptor[];
  watchlists?: SavedItemDescriptor[];
  loading?: boolean;
  onOpen?: (item: SavedItemDescriptor) => void;
  onNewMap?: () => void;
  onNewBookmark?: () => void;
  onNewInvestigation?: () => void;
}) {
  return (
    <div className="flex flex-col gap-1 p-3">
      {loading && <p className="py-3 text-center text-xs text-ink-3" role="status">Loading saved workspace…</p>}
      <SavedGroup
        icon={<MapIcon size={13} />}
        title="Saved maps"
        items={maps}
        empty="No saved maps yet. Save the current view (basemap, layers, extent and time) to return to it later. Saved-map storage is a proposed Atlas API."
        onOpen={onOpen}
        action={onNewMap ? <button type="button" className="btn btn-ghost btn-sm !h-7 !px-2 text-[11px]" onClick={onNewMap}><Plus size={12} /> Save view</button> : undefined}
      />
      <SavedGroup
        icon={<FolderOpen size={13} />}
        title="Investigations"
        items={investigations}
        empty="No investigations. Create one to capture a location, window, variable and the features you inspect. Stored via /api/reports/investigations."
        onOpen={onOpen}
        action={onNewInvestigation ? <button type="button" className="btn btn-ghost btn-sm !h-7 !px-2 text-[11px]" onClick={onNewInvestigation}><Plus size={12} /> New</button> : undefined}
      />
      <SavedGroup
        icon={<Bookmark size={13} />}
        title="Bookmarks"
        items={bookmarks}
        empty="No bookmarks. Bookmark a place, field, station or event selection. Bookmark storage is a proposed Atlas API (localStorage interim possible)."
        onOpen={onOpen}
        action={onNewBookmark ? <button type="button" className="btn btn-ghost btn-sm !h-7 !px-2 text-[11px]" onClick={onNewBookmark}><Plus size={12} /> Bookmark</button> : undefined}
      />
      {watchlists && (
        <SavedGroup
          icon={<Star size={13} />}
          title="Watchlists"
          items={watchlists}
          empty="No watchlists."
          onOpen={onOpen}
        />
      )}
    </div>
  );
}

/* --------------------------------- panel --------------------------------- */

export function LeftPanel(props: LeftPanelProps) {
  const {
    title = 'Atlas workspace',
    onClose,
    initialTab = 'catalogue',
    onTabChange,
    className,
    groups,
    savedMaps,
    investigations,
    bookmarks,
    watchlists,
  } = props;

  const [tab, setTab] = useState<LeftTab>(initialTab);
  const active = tab;
  const select = (t: LeftTab) => {
    setTab(t);
    onTabChange?.(t);
  };

  const layerCount = groups.reduce((n, g) => n + g.layers.length, 0);
  const savedCount = savedMaps.length + investigations.length + bookmarks.length + (watchlists?.length ?? 0);

  return (
    <div data-testid="atlas-left-panel" className={`flex min-h-0 flex-col ${className ?? ''}`}>
      <div className="flex items-center justify-between gap-2 px-3 pt-2.5">
        <h2 className="truncate text-[15px] font-medium text-ink">{title}</h2>
        {onClose && (
          <button type="button" className="icon-btn size-8" aria-label="Close left panel" onClick={onClose}>
            <X size={16} />
          </button>
        )}
      </div>
      <div className="px-1">
        <TabBar
          label="Workspace panel sections"
          current={active}
          onSelect={(id) => select(id as LeftTab)}
          items={[
            { id: 'catalogue', label: 'Catalogue' },
            { id: 'layers', label: 'Layers', count: layerCount },
            { id: 'saved', label: 'Saved', count: savedCount },
          ]}
        />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        {active === 'catalogue' && (
          <CatalogueBrowser
            query={props.catalogueQuery}
            onQueryChange={props.onCatalogueQueryChange}
            categories={props.categories}
            activeCategory={props.activeCategory}
            onCategoryChange={props.onCategoryChange}
            basemaps={props.basemaps}
            activeBasemapId={props.activeBasemapId}
            onBasemapChange={props.onBasemapChange}
            layers={props.catalogueLayers}
            onToggleLayer={props.onToggleLayer}
            onLayerInfo={props.onLayerInfo}
            loading={props.catalogueLoading}
            error={props.catalogueError}
            onRetry={props.onRetryCatalogue}
          />
        )}
        {active === 'layers' && (
          <LayerTree
            className="p-3"
            groups={groups}
            onToggleLayer={props.onToggleLayer}
            onOpacityChange={props.onOpacityChange}
            onReorderLayer={props.onReorderLayer}
            onMoveLayer={props.onMoveLayer}
            onRemoveLayer={props.onRemoveLayer}
            onLayerInfo={props.onLayerInfo}
            onToggleGroup={props.onToggleGroup}
            onToggleGroupVisibility={props.onToggleGroupVisibility}
          />
        )}
        {active === 'saved' && (
          <SavedPanel
            maps={savedMaps}
            investigations={investigations}
            bookmarks={bookmarks}
            watchlists={watchlists}
            loading={props.savedLoading}
            onOpen={props.onOpenSaved}
            onNewMap={props.onNewMap}
            onNewBookmark={props.onNewBookmark}
            onNewInvestigation={props.onNewInvestigation}
          />
        )}
      </div>
    </div>
  );
}

export default LeftPanel;
