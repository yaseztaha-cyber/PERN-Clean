/**
 * Atlas 2.0 — catalogue data hook.
 * ---------------------------------------------------------------------------
 * Fetches the existing `GET /api/atlas/layers` contract via the shared
 * `apiClient` and maps records to declarative MapLibre descriptors through
 * the pure layer mapper. React state (visibility / opacity) is applied to the
 * descriptors, so toggling a layer produces a new descriptor array that
 * MapCanvas syncs without rebuilding the map.
 *
 * The hook never throws for catalogue/network failures: `error` is exposed for
 * the page's honest error state and `descriptors` simply stays empty.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { apiClient } from '../../lib/api-client';
import {
  applyLayerState,
  clamp01,
  mapAtlasLayer,
  type AtlasLayerRecord,
  type LayerDescriptor,
  type UnsupportedLayer,
} from './layerMapping';
import { catalogueBasemapToOption, type BasemapOption } from './basemaps';

export interface AtlasLayerItem {
  id: string;
  name: string;
  category?: string;
  provider?: string;
  /** False when the catalogue record cannot be rendered by this foundation. */
  supported: boolean;
  visible: boolean;
  /** User opacity multiplier 0..1. */
  opacity: number;
  /** MapLibre layer ids produced for this catalogue layer. */
  descriptorIds: string[];
}

export interface UseAtlasLayersResult {
  /** Raw catalogue records (all of them, including basemaps/unsupported). */
  layers: AtlasLayerRecord[];
  categories: string[];
  /** Supported overlay descriptors with visibility/opacity applied. */
  descriptors: LayerDescriptor[];
  /** Renderable overlay catalogue items (basemap records excluded). */
  items: AtlasLayerItem[];
  /** Catalogue records the foundation cannot render, with reasons. */
  unsupported: UnsupportedLayer[];
  /** Legacy xyz basemap records converted to switcher options. */
  catalogueBasemaps: BasemapOption[];
  loading: boolean;
  error: string | null;
  visibility: Record<string, boolean>;
  opacity: Record<string, number>;
  toggleLayer: (id: string) => void;
  setLayerVisible: (id: string, visible: boolean) => void;
  setLayerOpacity: (id: string, opacity: number) => void;
  isVisible: (id: string) => boolean;
  refetch: () => void;
}

export interface UseAtlasLayersOptions {
  /** Set false to skip the initial fetch (tests/embedders). Defaults to true. */
  autoload?: boolean;
}

interface LayersResponse {
  layers?: unknown;
  categories?: unknown;
}

export function useAtlasLayers(options: UseAtlasLayersOptions = {}): UseAtlasLayersResult {
  const autoload = options.autoload !== false;

  const [layers, setLayers] = useState<AtlasLayerRecord[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [loading, setLoading] = useState<boolean>(autoload);
  const [error, setError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [visibility, setVisibility] = useState<Record<string, boolean>>({});
  const [opacity, setOpacity] = useState<Record<string, number>>({});

  // Guard against setState after unmount for the initial fetch.
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  useEffect(() => {
    if (!autoload) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);

    apiClient
      .get<LayersResponse>('/atlas/layers')
      .then((data) => {
        if (cancelled || !alive.current) return;
        const list = Array.isArray(data?.layers) ? (data.layers as AtlasLayerRecord[]) : [];
        setLayers(list);
        setCategories(
          Array.isArray(data?.categories)
            ? (data.categories as unknown[]).filter((c): c is string => typeof c === 'string')
            : [],
        );
        // Seed per-layer state from catalogue defaults without clobbering
        // user toggles on refetch.
        setVisibility((previous) => {
          const next = { ...previous };
          for (const layer of list) {
            if (layer && typeof layer.id === 'string' && !(layer.id in next)) {
              next[layer.id] = layer.defaultVisible === true;
            }
          }
          return next;
        });
        setOpacity((previous) => {
          const next = { ...previous };
          for (const layer of list) {
            if (layer && typeof layer.id === 'string' && !(layer.id in next)) {
              next[layer.id] = 1;
            }
          }
          return next;
        });
      })
      .catch((fetchError: unknown) => {
        if (cancelled || !alive.current) return;
        setError(fetchError instanceof Error ? fetchError.message : 'Unable to load the atlas layer catalogue.');
      })
      .finally(() => {
        if (!cancelled && alive.current) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [autoload, reloadNonce]);

  const mapped = useMemo(() => layers.map((layer) => mapAtlasLayer(layer)), [layers]);

  const unsupported = useMemo<UnsupportedLayer[]>(
    () =>
      mapped
        .filter((result): result is Extract<typeof result, { ok: false }> => !result.ok)
        .map((result) => result.unsupported),
    [mapped],
  );

  const catalogueBasemaps = useMemo<BasemapOption[]>(() => {
    const options: BasemapOption[] = [];
    for (const layer of layers) {
      if (layer && (layer.category === 'basemap' || /^base[-_]/i.test(String(layer.id)))) {
        const option = catalogueBasemapToOption(layer);
        if (option) options.push(option);
      }
    }
    return options;
  }, [layers]);

  const descriptors = useMemo<LayerDescriptor[]>(() => {
    const output: LayerDescriptor[] = [];
    for (const result of mapped) {
      if (!result.ok || result.role === 'basemap') continue;
      for (const descriptor of result.descriptors) {
        const atlasId = descriptor.atlasLayerId ?? descriptor.id;
        const visible = visibility[atlasId] ?? false;
        const userOpacity = opacity[atlasId] ?? 1;
        output.push(applyLayerState(descriptor, { visible, opacity: userOpacity }));
      }
    }
    return output;
  }, [mapped, visibility, opacity]);

  const items = useMemo<AtlasLayerItem[]>(() => {
    const output: AtlasLayerItem[] = [];
    mapped.forEach((result, index) => {
      const record = layers[index];
      if (!result.ok) return; // unsupported records are exposed separately
      if (result.role === 'basemap') return; // basemaps live in the switcher
      const id = result.layer.id;
      output.push({
        id,
        name: record?.name || id,
        category: record?.category,
        provider: record?.provider,
        supported: true,
        visible: visibility[id] ?? false,
        opacity: opacity[id] ?? 1,
        descriptorIds: result.descriptors.map((d) => d.id),
      });
    });
    return output;
  }, [mapped, layers, visibility, opacity]);

  const toggleLayer = useCallback((id: string) => {
    setVisibility((previous) => ({ ...previous, [id]: !(previous[id] ?? false) }));
  }, []);

  const setLayerVisible = useCallback((id: string, visible: boolean) => {
    setVisibility((previous) => ({ ...previous, [id]: visible }));
  }, []);

  const setLayerOpacity = useCallback((id: string, value: number) => {
    setOpacity((previous) => ({ ...previous, [id]: clamp01(value, 1) }));
  }, []);

  const isVisible = useCallback((id: string) => visibility[id] ?? false, [visibility]);

  const refetch = useCallback(() => setReloadNonce((nonce) => nonce + 1), []);

  return {
    layers,
    categories,
    descriptors,
    items,
    unsupported,
    catalogueBasemaps,
    loading,
    error,
    visibility,
    opacity,
    toggleLayer,
    setLayerVisible,
    setLayerOpacity,
    isVisible,
    refetch,
  };
}
