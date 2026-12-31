/**
 * Atlas 2.0 W7 — LayerTree (presentational)
 * -----------------------------------------
 * The "Layer manager" section of the left panel: grouped layers with
 * visibility, opacity, status/provenance hints and reordering.
 *
 * Interaction contract
 * - Every action is a native button/input, so the tree is fully keyboard
 *   operable without a map engine.
 * - Reordering has TWO paths: accessible up/down buttons (always rendered,
 *   disabled at group bounds) and optional HTML5 drag-and-drop via the grip
 *   handle when `onMoveLayer` is supplied. The grip is aria-hidden because
 *   drag-and-drop alone is not keyboard accessible.
 * - The component owns only collapse + drag visual state. Visibility,
 *   opacity and order are controlled by the parent through callbacks.
 */
import { useState, type CSSProperties, type DragEvent } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Eye,
  EyeOff,
  GripVertical,
  Info,
  Layers as LayersIcon,
  Trash2,
} from 'lucide-react';
import { cn, Tag } from '../../ui/ds';
import type { LayerGroupDescriptor, LayerItemDescriptor, LayerStatus } from './types';

export interface LayerTreeProps {
  groups: LayerGroupDescriptor[];
  /** Fired with the layer id and the NEXT visibility value. */
  onToggleLayer: (layerId: string, nextVisible: boolean) => void;
  /** Fired with a clamped 0..1 opacity. */
  onOpacityChange: (layerId: string, opacity: number) => void;
  /** Accessible button reorder. `direction` is relative to current order. */
  onReorderLayer: (groupId: string, layerId: string, direction: 'up' | 'down') => void;
  /** Optional drag-and-drop reorder; targetIndex is the insertion index. */
  onMoveLayer?: (layerId: string, targetGroupId: string, targetIndex: number) => void;
  onRemoveLayer?: (layerId: string) => void;
  onLayerInfo?: (layer: LayerItemDescriptor) => void;
  onToggleGroup?: (groupId: string, nextCollapsed: boolean) => void;
  onToggleGroupVisibility?: (groupId: string, nextVisible: boolean) => void;
  /** Rendered when there are no groups/layers. */
  emptyHint?: string;
  className?: string;
}

function StatusTag({ status }: { status?: LayerStatus }) {
  if (!status || status === 'operational') return null;
  if (status === 'credentials_required') return <Tag tone="amber">Needs credentials</Tag>;
  if (status === 'not_configured') return <Tag>Not configured</Tag>;
  if (status === 'error') return <Tag tone="alert">Unavailable</Tag>;
  if (status === 'loading') return <Tag tone="accent">Loading…</Tag>;
  return null;
}

function LayerRow({
  layer,
  groupId,
  index,
  total,
  dragOver,
  onToggle,
  onOpacity,
  onReorder,
  onRemove,
  onInfo,
  onMove,
  onDragOverRow,
  onDropRow,
  onDragEndHandle,
  onDragStartHandle,
}: {
  layer: LayerItemDescriptor;
  groupId: string;
  index: number;
  total: number;
  dragOver: boolean;
  onToggle: (id: string, next: boolean) => void;
  onOpacity: (id: string, v: number) => void;
  onReorder: (groupId: string, id: string, dir: 'up' | 'down') => void;
  onRemove?: (id: string) => void;
  onInfo?: (layer: LayerItemDescriptor) => void;
  onMove?: LayerTreeProps['onMoveLayer'];
  onDragOverRow: (e: DragEvent<HTMLDivElement>, groupId: string, index: number) => void;
  onDropRow: (e: DragEvent<HTMLDivElement>, groupId: string, index: number) => void;
  onDragStartHandle: (e: DragEvent<HTMLSpanElement>, id: string) => void;
  onDragEndHandle: () => void;
}) {
  const isBasemap = layer.kind === 'basemap' || layer.kind === 'xyz';
  const opacityPct = Math.round((layer.opacity ?? 1) * 100);
  const reorderable = layer.reorderable !== false;

  return (
    <div
      data-testid="layer-row"
      data-layer-id={layer.id}
      onDragOver={(e) => onDragOverRow(e, groupId, index)}
      onDrop={(e) => onDropRow(e, groupId, index)}
      className={cn(
        'rounded-[7px] border border-transparent px-1.5 py-1.5 transition-colors',
        layer.visible && 'bg-wash',
        dragOver && 'border-accent-text bg-wash',
      )}
    >
      <div className="flex items-center gap-1.5">
        {onMove && reorderable && (
          <span
            aria-hidden
            draggable
            onDragStart={(e) => onDragStartHandle(e, layer.id)}
            onDragEnd={onDragEndHandle}
            className="hidden cursor-grab touch-none text-ink-3 hover:text-ink active:cursor-grabbing sm:grid"
            title="Drag to reorder (or use the arrow buttons)"
          >
            <GripVertical size={13} />
          </span>
        )}

        <button
          type="button"
          onClick={() => onToggle(layer.id, !layer.visible)}
          aria-label={`${layer.visible ? 'Hide' : 'Show'} ${layer.name}`}
          aria-pressed={layer.visible}
          className="grid size-7 shrink-0 place-items-center rounded-[6px] text-ink-3 hover:bg-hover hover:text-ink"
        >
          {layer.visible ? <Eye size={15} className="text-accent-text" /> : <EyeOff size={15} />}
        </button>

        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="truncate text-[13px] font-medium leading-5 text-ink">{layer.name}</span>
            <StatusTag status={layer.status} />
          </div>
          <div className="mt-0.5 flex min-w-0 items-center gap-1.5 text-[10.5px] leading-4 text-ink-3">
            {layer.provider && <span className="truncate">{layer.provider}</span>}
            {layer.meta?.count !== undefined && layer.meta?.count !== null && (
              <span className="num shrink-0">· {layer.meta.count}</span>
            )}
            {layer.meta?.resolution && <span className="shrink-0">· {layer.meta.resolution}</span>}
          </div>
        </div>

        <div className="flex shrink-0 items-center">
          {reorderable && (
            <div className="flex flex-col" role="group" aria-label={`Reorder ${layer.name}`}>
              <button
                type="button"
                aria-label={`Move ${layer.name} up`}
                disabled={index === 0}
                onClick={() => onReorder(groupId, layer.id, 'up')}
                className="grid size-[18px] place-items-center rounded text-ink-3 hover:bg-hover hover:text-ink disabled:pointer-events-none disabled:opacity-25"
              >
                <ArrowUp size={11} />
              </button>
              <button
                type="button"
                aria-label={`Move ${layer.name} down`}
                disabled={index === total - 1}
                onClick={() => onReorder(groupId, layer.id, 'down')}
                className="grid size-[18px] place-items-center rounded text-ink-3 hover:bg-hover hover:text-ink disabled:pointer-events-none disabled:opacity-25"
              >
                <ArrowDown size={11} />
              </button>
            </div>
          )}
          {onInfo && (
            <button
              type="button"
              aria-label={`About ${layer.name}`}
              onClick={() => onInfo(layer)}
              className="grid size-7 place-items-center rounded-[6px] text-ink-3 hover:bg-hover hover:text-ink"
            >
              <Info size={13} />
            </button>
          )}
          {onRemove && layer.removable && (
            <button
              type="button"
              aria-label={`Remove ${layer.name}`}
              onClick={() => onRemove(layer.id)}
              className="grid size-7 place-items-center rounded-[6px] text-ink-3 hover:bg-alert-wash hover:text-alert"
            >
              <Trash2 size={13} />
            </button>
          )}
        </div>
      </div>

      {layer.visible && !isBasemap && (
        <div className="mt-1 flex items-center gap-2 ps-8 pe-1">
          <label htmlFor={`opacity-${layer.id}`} className="sr-only">
            {layer.name} opacity
          </label>
          <input
            id={`opacity-${layer.id}`}
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={layer.opacity}
            onChange={(e) => onOpacity(layer.id, Number(e.target.value))}
            aria-label={`${layer.name} opacity`}
            aria-valuetext={`${opacityPct} percent`}
            className="range h-4 min-w-0 flex-1"
            style={{ '--p': `${opacityPct}%` } as CSSProperties}
          />
          <span className="num w-9 shrink-0 text-end text-[10px] text-ink-3">{opacityPct}%</span>
        </div>
      )}

      {layer.status === 'credentials_required' && layer.meta?.requiresCredentials?.length ? (
        <p className="ms-8 mt-1 text-[10px] leading-relaxed text-[var(--ds-amber)]">
          Requires {layer.meta.requiresCredentials.join(', ')} — disabled until configured.
        </p>
      ) : null}
    </div>
  );
}

export function LayerTree({
  groups,
  onToggleLayer,
  onOpacityChange,
  onReorderLayer,
  onMoveLayer,
  onRemoveLayer,
  onLayerInfo,
  onToggleGroup,
  onToggleGroupVisibility,
  emptyHint = 'No layers are available. The catalogue may still be loading or the service is unavailable.',
  className,
}: LayerTreeProps) {
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(groups.map((g) => [g.id, !!g.collapsed])),
  );
  const [dragId, setDragId] = useState<string | null>(null);
  const [overIndex, setOverIndex] = useState<{ groupId: string; index: number } | null>(null);

  const toggleGroup = (groupId: string, currentlyCollapsed: boolean) => {
    const next = !currentlyCollapsed;
    setCollapsed((prev) => ({ ...prev, [groupId]: next }));
    onToggleGroup?.(groupId, next);
  };

  const handleDragOver = (e: DragEvent<HTMLDivElement>, groupId: string, index: number) => {
    if (!onMoveLayer) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    if (overIndex?.groupId !== groupId || overIndex.index !== index) setOverIndex({ groupId, index });
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>, groupId: string, index: number) => {
    if (!onMoveLayer) return;
    e.preventDefault();
    const id = e.dataTransfer.getData('text/plain') || dragId;
    if (id) onMoveLayer(id, groupId, index);
    setOverIndex(null);
    setDragId(null);
  };

  const totalLayers = groups.reduce((n, g) => n + g.layers.length, 0);

  return (
    <div data-testid="layer-tree" className={cn('flex flex-col gap-1', className)}>
      {totalLayers === 0 && (
        <div className="flex flex-col items-center gap-2 rounded-[8px] border border-dashed border-line-2 px-4 py-8 text-center">
          <LayersIcon size={18} className="text-ink-3" aria-hidden />
          <p className="max-w-[34ch] text-xs leading-relaxed text-ink-3">{emptyHint}</p>
        </div>
      )}

      {groups.map((group) => {
        const isCollapsed = collapsed[group.id] ?? !!group.collapsed;
        const groupVisible = group.visible;
        return (
          <section key={group.id} aria-labelledby={`layer-group-${group.id}`} className="min-w-0">
            <div className="flex items-center gap-1 rounded-[7px] px-1 py-1">
              <button
                type="button"
                onClick={() => toggleGroup(group.id, isCollapsed)}
                aria-expanded={!isCollapsed}
                aria-controls={`layer-group-body-${group.id}`}
                className="flex min-w-0 flex-1 items-center gap-1.5 rounded-[6px] py-0.5 text-start hover:text-ink"
              >
                <ArrowDown
                  size={13}
                  className={cn('shrink-0 text-ink-3 transition-transform duration-200', isCollapsed && '-rotate-90')}
                  aria-hidden
                />
                <h3 id={`layer-group-${group.id}`} className="truncate text-[11px] font-semibold uppercase tracking-[0.12em] text-ink-3">
                  {group.label}
                </h3>
                <span className="num shrink-0 text-[10px] text-ink-3">{group.layers.length}</span>
              </button>
              {onToggleGroupVisibility && groupVisible !== undefined && (
                <button
                  type="button"
                  aria-label={`${groupVisible ? 'Hide' : 'Show'} all layers in ${group.label}`}
                  aria-pressed={groupVisible}
                  onClick={() => onToggleGroupVisibility(group.id, !groupVisible)}
                  className="grid size-6 shrink-0 place-items-center rounded text-ink-3 hover:bg-hover hover:text-ink"
                >
                  {groupVisible ? <Eye size={13} className="text-accent-text" /> : <EyeOff size={13} />}
                </button>
              )}
            </div>

            {!isCollapsed && (
              <div id={`layer-group-body-${group.id}`} role="group" aria-label={`${group.label} layers`} className="flex flex-col gap-0.5 pb-1">
                {group.layers.map((layer, index) => (
                  <LayerRow
                    key={layer.id}
                    layer={layer}
                    groupId={group.id}
                    index={index}
                    total={group.layers.length}
                    dragOver={overIndex?.groupId === group.id && overIndex.index === index}
                    onToggle={onToggleLayer}
                    onOpacity={onOpacityChange}
                    onReorder={onReorderLayer}
                    onRemove={onRemoveLayer}
                    onInfo={onLayerInfo}
                    onMove={onMoveLayer}
                    onDragOverRow={handleDragOver}
                    onDropRow={handleDrop}
                    onDragStartHandle={(e, id) => {
                      e.dataTransfer.setData('text/plain', id);
                      e.dataTransfer.effectAllowed = 'move';
                      setDragId(id);
                    }}
                    onDragEndHandle={() => {
                      setDragId(null);
                      setOverIndex(null);
                    }}
                  />
                ))}
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}

export default LayerTree;
