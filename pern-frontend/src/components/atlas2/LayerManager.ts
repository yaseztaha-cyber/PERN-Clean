/**
 * Atlas 2.0 — declarative layer synchronisation over an existing MapLibre map.
 * ---------------------------------------------------------------------------
 * The React layer ({@link MapCanvas}) owns the map instance; this class owns
 * the *layer stack*. Given a new array of {@link LayerDescriptor} it performs a
 * minimal diff — add missing sources/layers, update paint/layout in place,
 * remove layers/sources that disappeared, and re-order — without rebuilding
 * the map or resetting the basemap.
 *
 * Design rules:
 *  - Source ids are stable (`atlas-src-<catalogue-id>`) and shared by the
 *    multiple layers one catalogue record can produce (fill + outline, ...).
 *  - Only ids this manager created are removed; basemap style layers are
 *    never touched.
 *  - Every MapLibre call is guarded: a single bad layer is reported in the
 *    sync report / onError callback and never throws into React.
 *  - A basemap `setStyle` wipes all added layers/sources; MapCanvas calls
 *    {@link LayerManager.reset} on the next `style.load` and re-syncs.
 */

import type { Map as MapLibreMap, LayerSpecification, SourceSpecification } from 'maplibre-gl';
import {
  effectiveOpacity,
  opacityPaintProperty,
  type LayerDescriptor,
} from './layerMapping';

export type LayerSyncPhase = 'source' | 'layer' | 'order' | 'opacity' | 'visibility';

export interface LayerSyncError {
  phase: LayerSyncPhase;
  message: string;
  layerId?: string;
  sourceId?: string;
}

export interface SyncReport {
  added: string[];
  updated: string[];
  removed: string[];
  reordered: string[];
  errors: LayerSyncError[];
}

export type LayerErrorContext = Omit<LayerSyncError, 'message'>;

export interface LayerManagerOptions {
  onError?: (message: string, context: LayerErrorContext) => void;
}

interface ManagedLayer {
  descriptor: LayerDescriptor;
  sourceId: string;
  ownsSource: boolean;
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (error && typeof error === 'object' && typeof (error as { message?: unknown }).message === 'string') {
    return (error as { message: string }).message;
  }
  return String(error);
}

function samePaintValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a === 'object' && typeof b === 'object' && a !== null && b !== null) {
    try {
      return JSON.stringify(a) === JSON.stringify(b);
    } catch {
      return false;
    }
  }
  return false;
}

export class LayerManager {
  private readonly map: MapLibreMap;
  private readonly onError?: LayerManagerOptions['onError'];

  /** layer id -> managed record (only layers this manager added). */
  private readonly managedLayers = new Map<string, ManagedLayer>();
  /** source id -> layer ids currently using it. */
  private readonly sourceUsers = new Map<string, Set<string>>();
  /** Last source spec applied, for cheap GeoJSON data diffing. */
  private readonly sourceSpecs = new Map<string, SourceSpecification>();

  constructor(map: MapLibreMap, options: LayerManagerOptions = {}) {
    this.map = map;
    this.onError = options.onError;
  }

  /**
   * Drop all bookkeeping. Call after the map's style is replaced (setStyle),
   * because MapLibre has already removed every custom layer/source itself.
   */
  reset(): void {
    this.managedLayers.clear();
    this.sourceUsers.clear();
    this.sourceSpecs.clear();
  }

  hasLayer(layerId: string): boolean {
    return this.managedLayers.has(layerId);
  }

  getManagedLayerIds(): string[] {
    return [...this.managedLayers.keys()];
  }

  getDescriptor(layerId: string): LayerDescriptor | undefined {
    return this.managedLayers.get(layerId)?.descriptor;
  }

  /**
   * Reconcile the live map with `descriptors`. Descriptor array order defines
   * draw order (bottom → top). Returns a report useful for tests and telemetry.
   */
  sync(descriptors: readonly LayerDescriptor[] | null | undefined): SyncReport {
    const report: SyncReport = { added: [], updated: [], removed: [], reordered: [], errors: [] };
    const desired = new Map<string, LayerDescriptor>();

    for (const descriptor of descriptors ?? []) {
      if (!descriptor || typeof descriptor.id !== 'string' || descriptor.id.length === 0) {
        report.errors.push({ phase: 'layer', message: 'Descriptor missing a string id; skipped.' });
        continue;
      }
      if (desired.has(descriptor.id)) {
        report.errors.push({ phase: 'layer', layerId: descriptor.id, message: 'Duplicate descriptor id; first occurrence kept.' });
        continue;
      }
      desired.set(descriptor.id, descriptor);
    }

    // 1. Remove managed layers that are no longer desired.
    for (const layerId of [...this.managedLayers.keys()]) {
      if (!desired.has(layerId)) this.removeLayer(layerId, report);
    }

    // 2. Upsert desired layers in array order.
    for (const descriptor of desired.values()) {
      try {
        this.upsertLayer(descriptor, report);
      } catch (error) {
        this.pushError(report, {
          phase: 'layer',
          layerId: descriptor.id,
          message: `Upsert failed: ${errorMessage(error)}`,
        });
      }
    }

    // 3. Re-order so the live stack matches descriptor order.
    const orderedIds = (descriptors ?? [])
      .map((d) => d?.id)
      .filter((id): id is string => typeof id === 'string' && desired.has(id));
    this.reorder(orderedIds, report);

    return report;
  }

  // -------------------------------------------------------------------------
  // Sources
  // -------------------------------------------------------------------------

  private resolveSource(descriptor: LayerDescriptor): {
    sourceId: string;
    spec: SourceSpecification | null;
    owns: boolean;
  } {
    if (typeof descriptor.source === 'string') {
      return { sourceId: descriptor.source, spec: null, owns: false };
    }
    const sourceId = descriptor.sourceId ?? `${descriptor.id}__src`;
    return {
      sourceId,
      spec: descriptor.source as SourceSpecification,
      owns: true,
    };
  }

  private addSourceUser(sourceId: string, layerId: string): void {
    let users = this.sourceUsers.get(sourceId);
    if (!users) {
      users = new Set<string>();
      this.sourceUsers.set(sourceId, users);
    }
    users.add(layerId);
  }

  private ensureSource(
    sourceId: string,
    spec: SourceSpecification | null,
    layerId: string,
    report: SyncReport,
  ): void {
    let existing: { setData?: (data: unknown) => void } | undefined;
    try {
      existing = this.map.getSource(sourceId) as { setData?: (data: unknown) => void } | undefined;
    } catch {
      existing = undefined;
    }

    if (!existing) {
      if (!spec) {
        // Referenced source id is expected to pre-exist (basemap/composite).
        this.addSourceUser(sourceId, layerId);
        return;
      }
      try {
        this.map.addSource(sourceId, spec);
        this.sourceSpecs.set(sourceId, spec);
      } catch (error) {
        this.pushError(report, {
          phase: 'source',
          sourceId,
          layerId,
          message: `addSource failed: ${errorMessage(error)}`,
        });
      }
      this.addSourceUser(sourceId, layerId);
      return;
    }

    // Existing source: cheap GeoJSON data refresh when the payload changed.
    if (spec) {
      const previous = this.sourceSpecs.get(sourceId);
      const nextData = (spec as { data?: unknown }).data;
      const prevData = previous ? (previous as { data?: unknown }).data : undefined;
      if (
        (spec as { type?: string }).type === 'geojson' &&
        typeof existing.setData === 'function' &&
        !samePaintValue(prevData, nextData)
      ) {
        try {
          existing.setData(nextData);
        } catch (error) {
          this.pushError(report, {
            phase: 'source',
            sourceId,
            layerId,
            message: `setData failed: ${errorMessage(error)}`,
          });
        }
      }
      this.sourceSpecs.set(sourceId, spec);
    }
    this.addSourceUser(sourceId, layerId);
  }

  // -------------------------------------------------------------------------
  // Layers
  // -------------------------------------------------------------------------

  private buildLayerSpecification(descriptor: LayerDescriptor, sourceId: string): LayerSpecification {
    return {
      id: descriptor.id,
      type: descriptor.type,
      source: sourceId,
      ...(descriptor.paint ? { paint: descriptor.paint } : {}),
      ...(descriptor.layout ? { layout: descriptor.layout } : {}),
      ...(descriptor.minzoom !== undefined ? { minzoom: descriptor.minzoom } : {}),
      ...(descriptor.maxzoom !== undefined ? { maxzoom: descriptor.maxzoom } : {}),
      ...(descriptor.metadata ? { metadata: descriptor.metadata } : {}),
    } as unknown as LayerSpecification;
  }

  private upsertLayer(descriptor: LayerDescriptor, report: SyncReport): void {
    const { sourceId, spec, owns } = this.resolveSource(descriptor);
    this.ensureSource(sourceId, spec, descriptor.id, report);

    let liveLayer: unknown;
    try {
      liveLayer = this.map.getLayer(descriptor.id);
    } catch {
      liveLayer = undefined;
    }

    if (!liveLayer) {
      const layerSpec = this.buildLayerSpecification(descriptor, sourceId);
      this.map.addLayer(layerSpec);
      this.managedLayers.set(descriptor.id, { descriptor, sourceId, ownsSource: owns });
      report.added.push(descriptor.id);
      return;
    }

    // Update paint/layout in place.
    const previous = this.managedLayers.get(descriptor.id)?.descriptor;
    this.diffAndApplyProperties(descriptor.id, 'paint', previous?.paint, descriptor.paint, report);
    this.diffAndApplyProperties(descriptor.id, 'layout', previous?.layout, descriptor.layout, report);
    this.managedLayers.set(descriptor.id, { descriptor, sourceId, ownsSource: owns });
    if (!report.updated.includes(descriptor.id)) report.updated.push(descriptor.id);
  }

  private diffAndApplyProperties(
    layerId: string,
    group: 'paint' | 'layout',
    previous: Record<string, unknown> | undefined,
    next: Record<string, unknown> | undefined,
    report: SyncReport,
  ): void {
    const prevKeys = new Set(Object.keys(previous ?? {}));
    const nextKeys = new Set(Object.keys(next ?? {}));

    for (const key of nextKeys) {
      const nextValue = next?.[key];
      if (samePaintValue(previous?.[key], nextValue)) continue;
      try {
        if (group === 'paint') this.map.setPaintProperty(layerId, key, nextValue as never);
        else this.map.setLayoutProperty(layerId, key, nextValue as never);
      } catch (error) {
        this.pushError(report, {
          phase: group === 'paint' ? 'layer' : 'layer',
          layerId,
          message: `set${group === 'paint' ? 'Paint' : 'Layout'}Property(${key}) failed: ${errorMessage(error)}`,
        });
      }
    }

    // Reset keys that disappeared from the descriptor.
    for (const key of prevKeys) {
      if (nextKeys.has(key)) continue;
      try {
        if (group === 'paint') this.map.setPaintProperty(layerId, key, undefined as never);
        else this.map.setLayoutProperty(layerId, key, undefined as never);
      } catch {
        // Resetting an unknown/unsupported property is best-effort.
      }
    }
  }

  private removeLayer(layerId: string, report: SyncReport): void {
    const managed = this.managedLayers.get(layerId);
    try {
      if (this.map.getLayer(layerId)) this.map.removeLayer(layerId);
    } catch (error) {
      this.pushError(report, { phase: 'layer', layerId, message: `removeLayer failed: ${errorMessage(error)}` });
    }

    if (managed) {
      const users = this.sourceUsers.get(managed.sourceId);
      users?.delete(layerId);
      if (managed.ownsSource && (!users || users.size === 0)) {
        try {
          if (this.map.getSource(managed.sourceId)) this.map.removeSource(managed.sourceId);
        } catch (error) {
          this.pushError(report, {
            phase: 'source',
            sourceId: managed.sourceId,
            layerId,
            message: `removeSource failed: ${errorMessage(error)}`,
          });
        }
        this.sourceUsers.delete(managed.sourceId);
        this.sourceSpecs.delete(managed.sourceId);
      }
    }
    this.managedLayers.delete(layerId);
    report.removed.push(layerId);
  }

  /**
   * Re-order managed layers to `orderedIds` (bottom → top).
   *
   * Algorithm: walk the desired order from top to bottom, moving each layer
   * immediately before the layer that should sit above it (already placed).
   * Moving top-most to `undefined` first anchors the stack at the top.
   */
  reorder(orderedIds: readonly string[], report?: SyncReport): string[] {
    const moved: string[] = [];
    for (let i = orderedIds.length - 1; i >= 0; i -= 1) {
      const id = orderedIds[i];
      const aboveId = orderedIds[i + 1];
      if (!this.managedLayers.has(id)) continue;
      if (aboveId && !this.managedLayers.has(aboveId)) continue;
      try {
        this.map.moveLayer(id, aboveId);
        moved.push(id);
        report?.reordered.push(id);
      } catch (error) {
        if (report) {
          this.pushError(report, { phase: 'order', layerId: id, message: `moveLayer failed: ${errorMessage(error)}` });
        }
      }
    }
    return moved;
  }

  /** Imperative visibility helper (updates the live layer + cached descriptor). */
  setVisibility(layerId: string, visible: boolean): boolean {
    try {
      this.map.setLayoutProperty(layerId, 'visibility', visible ? 'visible' : 'none');
      const managed = this.managedLayers.get(layerId);
      if (managed) {
        managed.descriptor = {
          ...managed.descriptor,
          layout: { ...managed.descriptor.layout, visibility: visible ? 'visible' : 'none' },
        };
      }
      return true;
    } catch (error) {
      this.onError?.(`setVisibility failed: ${errorMessage(error)}`, { phase: 'visibility', layerId });
      return false;
    }
  }

  /**
   * Imperative opacity helper. Sets the type-correct opacity paint property
   * to the exact clamped value (no cartographic multiplier). Pass
   * `property` to target a specific paint key for symbol layers.
   */
  setOpacity(layerId: string, opacity: number, property?: string): boolean {
    const managed = this.managedLayers.get(layerId);
    let layerType = managed?.descriptor.type;
    if (!layerType) {
      try {
        layerType = (this.map.getLayer(layerId) as { type?: string } | undefined)?.type as
          | LayerDescriptor['type']
          | undefined;
      } catch {
        layerType = undefined;
      }
    }
    const paintProperty = property ?? opacityPaintProperty(layerType);
    if (!paintProperty) return false;
    const value = Math.min(1, Math.max(0, Number(opacity) || 0));
    try {
      this.map.setPaintProperty(layerId, paintProperty, value as never);
      if (managed) {
        managed.descriptor = {
          ...managed.descriptor,
          paint: { ...managed.descriptor.paint, [paintProperty]: value },
        };
      }
      return true;
    } catch (error) {
      this.onError?.(`setOpacity failed: ${errorMessage(error)}`, { phase: 'opacity', layerId });
      return false;
    }
  }

  /** Remove every managed layer/source. The map itself stays alive. */
  destroy(): void {
    const report: SyncReport = { added: [], updated: [], removed: [], reordered: [], errors: [] };
    for (const layerId of [...this.managedLayers.keys()]) {
      this.removeLayer(layerId, report);
    }
    this.reset();
  }

  private pushError(report: SyncReport, error: LayerSyncError): void {
    report.errors.push(error);
    this.onError?.(error.message, error);
  }
}

/** Re-exported for consumers that want the same opacity math as the manager. */
export { effectiveOpacity };
