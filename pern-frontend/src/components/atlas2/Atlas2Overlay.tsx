/**
 * Atlas 2.0 — minimal map HUD.
 * ---------------------------------------------------------------------------
 * Presentational overlay: basemap switcher (W3 styles when supplied, else the
 * two built-ins), layer count, collapsible layer list with visibility and
 * opacity, explicit unsupported-type list, coordinate readout, zoom buttons,
 * and honest loading/error chips. All state and data come from Atlas2.tsx via
 * props; this component performs no fetching and no maplibre calls.
 */

import { useState, type CSSProperties } from 'react';
import { Layers, Eye, EyeOff, Plus, Minus, X } from 'lucide-react';
import type { AtlasLayerItem } from './useAtlasLayers';
import type { UnsupportedLayer } from './layerMapping';
import type { BasemapOption } from './basemaps';
import { formatCoordinates, type Coordinates, type MapCanvasError } from './mapLifecycle';

export interface Atlas2OverlayProps {
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  items: AtlasLayerItem[];
  unsupported: UnsupportedLayer[];
  totalCount: number;
  basemaps: BasemapOption[];
  basemapId: string;
  onBasemapChange: (id: string) => void;
  coordinates: Coordinates | null;
  onToggleLayer: (id: string) => void;
  onOpacityChange: (id: string, opacity: number) => void;
  onZoomIn?: () => void;
  onZoomOut?: () => void;
  zoomAvailable?: boolean;
  mapError?: MapCanvasError | null;
  onDismissMapError?: () => void;
}

const PANEL: CSSProperties = {
  background: 'rgba(9, 15, 30, 0.88)',
  color: '#e6edf7',
  border: '1px solid rgba(148, 163, 184, 0.22)',
  borderRadius: 12,
  boxShadow: '0 12px 32px rgba(2, 6, 23, 0.42)',
  backdropFilter: 'blur(10px)',
  WebkitBackdropFilter: 'blur(10px)',
  pointerEvents: 'auto',
};

const MUTED = '#9fb2cc';
const ACCENT = '#38bdf8';

const iconButton: CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  width: 30,
  height: 30,
  borderRadius: 8,
  border: '1px solid rgba(148,163,184,0.25)',
  background: 'rgba(148,163,184,0.08)',
  color: '#dbe7f5',
  cursor: 'pointer',
  flexShrink: 0,
};

export function Atlas2Overlay(props: Atlas2OverlayProps) {
  const {
    loading,
    error,
    onRetry,
    items,
    unsupported,
    totalCount,
    basemaps,
    basemapId,
    onBasemapChange,
    coordinates,
    onToggleLayer,
    onOpacityChange,
    onZoomIn,
    onZoomOut,
    zoomAvailable = false,
    mapError,
    onDismissMapError,
  } = props;

  const [layersOpen, setLayersOpen] = useState<boolean>(
    () => typeof window !== 'undefined' && window.innerWidth >= 768,
  );

  const visibleCount = items.filter((item) => item.visible).length;
  const supportedCount = items.length;
  const nonContextError = mapError && mapError.kind !== 'webgl-context-lost' ? mapError : null;

  return (
    <div
      style={{ position: 'absolute', inset: 0, pointerEvents: 'none', zIndex: 10 }}
      data-testid="atlas2-overlay"
    >
      {/* Top-left: identity, counts, basemap switcher, layer catalogue */}
      <div
        style={{
          position: 'absolute',
          top: 12,
          insetInlineStart: 12,
          width: 'min(340px, calc(100% - 88px))',
          display: 'flex',
          flexDirection: 'column',
          gap: 8,
        }}
      >
        <section style={{ ...PANEL, padding: '10px 12px' }} aria-label="Atlas 2 map controls">
          <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8 }}>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 13.5, fontWeight: 600, letterSpacing: 0.2, lineHeight: 1.25 }}>
                Atlas 2.0
                <span
                  style={{
                    marginInlineStart: 6,
                    fontSize: 9,
                    fontWeight: 600,
                    letterSpacing: 0.6,
                    textTransform: 'uppercase',
                    color: ACCENT,
                    border: `1px solid rgba(56,189,248,0.4)`,
                    borderRadius: 999,
                    padding: '1px 6px',
                    verticalAlign: 'middle',
                  }}
                >
                  MapLibre
                </span>
              </div>
              <div data-testid="atlas2-layer-count" style={{ fontSize: 11, color: MUTED, marginTop: 3 }}>
                {visibleCount}/{supportedCount} layers on map · {unsupported.length} unsupported ·{' '}
                {totalCount} catalogue
              </div>
            </div>
            <button
              type="button"
              onClick={() => setLayersOpen((open) => !open)}
              aria-expanded={layersOpen}
              aria-controls="atlas2-layer-panel"
              style={{
                ...iconButton,
                width: 'auto',
                gap: 6,
                paddingInline: 10,
                fontSize: 12,
                fontWeight: 600,
              }}
            >
              <Layers size={14} aria-hidden />
              Layers
            </button>
          </div>

          {basemaps.length <= 3 ? (
            <div
              role="group"
              aria-label="Basemap style"
              style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 10 }}
            >
              {basemaps.map((basemap) => {
                const active = basemap.id === basemapId;
                return (
                  <button
                    key={basemap.id}
                    type="button"
                    aria-pressed={active}
                    title={`${basemap.label} · source: ${basemap.source}`}
                    onClick={() => onBasemapChange(basemap.id)}
                    style={{
                      appearance: 'none',
                      cursor: 'pointer',
                      fontSize: 11.5,
                      fontWeight: active ? 600 : 500,
                      color: active ? '#06222e' : '#c7d5e8',
                      background: active ? ACCENT : 'rgba(148,163,184,0.12)',
                      border: `1px solid ${active ? ACCENT : 'rgba(148,163,184,0.28)'}`,
                      borderRadius: 999,
                      padding: '5px 12px',
                      transition: 'background 120ms ease, color 120ms ease',
                    }}
                  >
                    {basemap.label}
                  </button>
                );
              })}
            </div>
          ) : (
            <label
              style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 10, fontSize: 11, color: MUTED }}
            >
              <span style={{ flexShrink: 0 }}>Basemap</span>
              <select
                aria-label="Basemap style"
                value={basemapId}
                onChange={(event) => onBasemapChange(event.target.value)}
                style={{
                  flex: 1,
                  minWidth: 0,
                  appearance: 'none',
                  background: 'rgba(148,163,184,0.12)',
                  color: '#e6edf7',
                  border: '1px solid rgba(148,163,184,0.28)',
                  borderRadius: 8,
                  padding: '6px 8px',
                  fontSize: 11.5,
                  cursor: 'pointer',
                }}
              >
                {basemaps.map((basemap) => (
                  <option key={basemap.id} value={basemap.id} style={{ color: '#0f172a' }}>
                    {basemap.label}
                  </option>
                ))}
              </select>
            </label>
          )}

          {nonContextError && (
            <div
              role="status"
              data-testid="atlas2-map-error"
              style={{
                marginTop: 10,
                display: 'flex',
                alignItems: 'flex-start',
                gap: 8,
                fontSize: 11,
                lineHeight: 1.5,
                color: '#fecaca',
                background: 'rgba(127,29,29,0.35)',
                border: '1px solid rgba(248,113,113,0.35)',
                borderRadius: 8,
                padding: '6px 8px',
              }}
            >
              <span style={{ flex: 1 }}>{nonContextError.message}</span>
              {onDismissMapError && (
                <button
                  type="button"
                  aria-label="Dismiss map error"
                  onClick={onDismissMapError}
                  style={{ ...iconButton, width: 20, height: 20, border: 'none', background: 'transparent' }}
                >
                  <X size={12} aria-hidden />
                </button>
              )}
            </div>
          )}
        </section>

        {layersOpen && (
          <section
            id="atlas2-layer-panel"
            aria-label="Atlas layers"
            data-testid="atlas2-layer-panel"
            style={{
              ...PANEL,
              padding: '6px 12px 10px',
              maxHeight: 'min(48dvh, 440px)',
              overflowY: 'auto',
              scrollbarWidth: 'thin',
            }}
            className="atlas2-hud-scroll"
          >
            {loading && items.length === 0 && (
              <div data-testid="atlas2-loading" role="status" style={statusRow}>
                <span className="atlas2-spinner" aria-hidden style={spinnerStyle} />
                Loading atlas layers…
              </div>
            )}

            {error && (
              <div data-testid="atlas2-error" role="alert" style={{ ...statusRow, color: '#fecaca' }}>
                <span style={{ flex: 1 }}>{error}</span>
                <button type="button" onClick={onRetry} style={retryButton}>
                  Retry
                </button>
              </div>
            )}

            {!loading && !error && items.length === 0 && unsupported.length === 0 && (
              <div style={{ ...statusRow, color: MUTED }}>No layers returned by the atlas service.</div>
            )}

            <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
              {items.map((item) => (
                <li
                  key={item.id}
                  style={{ padding: '8px 0', borderTop: '1px solid rgba(148,163,184,0.14)' }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <button
                      type="button"
                      aria-pressed={item.visible}
                      aria-label={`${item.visible ? 'Hide' : 'Show'} ${item.name}`}
                      onClick={() => onToggleLayer(item.id)}
                      style={{ ...iconButton, width: 28, height: 28 }}
                    >
                      {item.visible ? <Eye size={14} aria-hidden /> : <EyeOff size={14} aria-hidden />}
                    </button>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div
                        style={{
                          fontSize: 12,
                          fontWeight: 500,
                          whiteSpace: 'nowrap',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                        }}
                      >
                        {item.name}
                      </div>
                      <div style={{ fontSize: 10, color: MUTED, marginTop: 1 }}>
                        {[item.category, item.provider, `${item.descriptorIds.length} map layer(s)`]
                          .filter(Boolean)
                          .join(' · ')}
                      </div>
                    </div>
                  </div>
                  {item.visible && (
                    <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 6 }}>
                      <span style={{ fontSize: 10, color: MUTED, width: 44 }}>Opacity</span>
                      <input
                        type="range"
                        min={0}
                        max={1}
                        step={0.05}
                        value={item.opacity}
                        aria-label={`${item.name} opacity`}
                        onChange={(event) => onOpacityChange(item.id, Number(event.target.value))}
                        style={{ flex: 1, accentColor: ACCENT, height: 18 }}
                      />
                      <span
                        className="num"
                        style={{ fontSize: 10, color: MUTED, width: 34, textAlign: 'right' }}
                      >
                        {Math.round(item.opacity * 100)}%
                      </span>
                    </label>
                  )}
                </li>
              ))}
            </ul>

            {unsupported.length > 0 && (
              <details style={{ marginTop: 8, borderTop: '1px solid rgba(148,163,184,0.14)', paddingTop: 8 }}>
                <summary
                  style={{ cursor: 'pointer', fontSize: 11, color: MUTED, userSelect: 'none' }}
                  data-testid="atlas2-unsupported-summary"
                >
                  Unsupported / not rendered ({unsupported.length})
                </summary>
                <ul style={{ listStyle: 'none', margin: '8px 0 0', padding: 0, display: 'grid', gap: 6 }}>
                  {unsupported.map((layer) => (
                    <li
                      key={layer.atlasLayerId}
                      data-testid="atlas2-unsupported-item"
                      style={{
                        fontSize: 10.5,
                        lineHeight: 1.5,
                        color: '#c3cfdf',
                        background: 'rgba(148,163,184,0.08)',
                        border: '1px solid rgba(148,163,184,0.16)',
                        borderRadius: 8,
                        padding: '6px 8px',
                      }}
                    >
                      <div style={{ fontWeight: 600, color: '#e2e8f0' }}>
                        {layer.name}{' '}
                        <span style={{ color: MUTED, fontWeight: 400 }}>
                          ({layer.vizType} · {layer.reason})
                        </span>
                      </div>
                      <div style={{ marginTop: 2, color: '#a9b9cf' }}>{layer.detail}</div>
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </section>
        )}
      </div>

      {/* Top-right: zoom controls */}
      <div
        style={{
          position: 'absolute',
          top: 12,
          insetInlineEnd: 12,
          display: 'flex',
          flexDirection: 'column',
          gap: 6,
          pointerEvents: 'auto',
        }}
        role="group"
        aria-label="Map zoom"
      >
        <button
          type="button"
          aria-label="Zoom in"
          onClick={onZoomIn}
          disabled={!zoomAvailable}
          style={{ ...iconButton, opacity: zoomAvailable ? 1 : 0.5, cursor: zoomAvailable ? 'pointer' : 'not-allowed' }}
        >
          <Plus size={15} aria-hidden />
        </button>
        <button
          type="button"
          aria-label="Zoom out"
          onClick={onZoomOut}
          disabled={!zoomAvailable}
          style={{ ...iconButton, opacity: zoomAvailable ? 1 : 0.5, cursor: zoomAvailable ? 'pointer' : 'not-allowed' }}
        >
          <Minus size={15} aria-hidden />
        </button>
      </div>

      {/* Bottom-left: coordinate readout */}
      <div style={{ position: 'absolute', bottom: 14, insetInlineStart: 12, pointerEvents: 'auto' }}>
        <div
          data-testid="atlas2-coordinates"
          aria-live="off"
          style={{
            ...PANEL,
            padding: '6px 12px',
            fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
            fontSize: 11.5,
            letterSpacing: 0.2,
          }}
        >
          {formatCoordinates(coordinates)}
        </div>
      </div>
    </div>
  );
}

const statusRow: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 8,
  fontSize: 12,
  color: '#dbe7f5',
  padding: '8px 0',
};

const spinnerStyle: CSSProperties = {
  width: 13,
  height: 13,
  borderRadius: '50%',
  border: '2px solid rgba(148,163,184,0.35)',
  borderTopColor: ACCENT,
  display: 'inline-block',
  flexShrink: 0,
};

const retryButton: CSSProperties = {
  appearance: 'none',
  border: '1px solid rgba(56,189,248,0.5)',
  background: 'rgba(14,165,233,0.16)',
  color: '#e0f2fe',
  borderRadius: 7,
  padding: '4px 12px',
  fontSize: 11.5,
  fontWeight: 600,
  cursor: 'pointer',
};

export default Atlas2Overlay;
