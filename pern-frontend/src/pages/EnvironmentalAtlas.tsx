/**
 * Environmental Atlas (/atlas)
 * ----------------------------
 * Structural migration to the approved reference composition
 * (PERN-UI-Reference/src/pages/Atlas.tsx):
 *   - the map is the page: a flush map workspace with the catalogue, zoom,
 *     legend and observation timeline floating over it instead of a header
 *     toolbar plus stacked inspector cards
 *   - Layers is one button until it is needed, then a panel with category
 *     chips, per-layer visibility/opacity, the field register, and basemap
 *   - a ruled Inspector panel holds location/field/raster/comparison/layer
 *     details as sections and disclosures
 *
 * Real PERN behaviour is unchanged: /atlas/layers, /atlas/fields,
 * /atlas/fields/:id/observations, /atlas/raster/:id/preview,
 * /atlas/raster/difference, WMS overlays, NDVI raster tiles, field polygons,
 * sensor markers, layer visibility/opacity, basemap switching, comparison,
 * and the #/atlas?field=<id> deep link contract (asserted by
 * src/__tests__/atlas-deep-link.test.tsx).
 */
import { useState, useEffect, useCallback, useId, useRef, useMemo } from 'react';
import { LoadingState, Pill } from '../components/ui';
import { PageBar, Facts, EmptyNote, Tag, Segmented } from '../components/page-kit';
import { apiClient } from '../lib/api-client';
import { MapContainer, TileLayer, Marker, Popup, GeoJSON, useMap, useMapEvents } from 'react-leaflet';
import 'leaflet/dist/leaflet.css';
import L from 'leaflet';
import { Layers, Eye, EyeOff, Info, Sliders, MapPin, X, ChevronDown, PanelLeft, Plus, Minus } from 'lucide-react';

interface Layer {
  id: string; name: string; category: string; provider: string; vizType: string;
  url?: string; wmsLayers?: string; endpoint?: string | null; status: string;
  coverage: string; resolution: string | null; updateFreq: string; units?: string;
  attribution: string; defaultVisible?: boolean; requiresCredentials?: string[];
  legend?: { type: string; min?: number; max?: number; stops?: string[]; label?: string; items?: { label: string; color: string }[] };
}

interface SensorLoc { id: string; name: string; type: string; status: string; lat: number | null; lng: number | null; latestReading: any; }

interface Field { id: string; name: string; geometry: any; crop_type: string; area_hectares: number; }

interface Obs { id: string; index_type: string; mean: number | null; observed_at: string; valid_pixel_pct: number | null; resolution: number | null; storage_path: string | null; }

interface RasterPreview { obs_id: string; field_id: string; observed_at: string; provider: string; width: number; height: number; bounds_wgs84: number[]; stats: any; png_base64: string; }

const markerIcon = L.icon({ iconUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.7.1/images/marker-icon.png', iconRetinaUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.7.1/images/marker-icon-2x.png', shadowUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.7.1/images/marker-shadow.png', iconSize: [25, 41], iconAnchor: [12, 41] });

function Legend({ layer }: { layer: Layer }) {
  const lg = layer.legend;
  if (!lg || lg.type === 'none') return null;
  if (lg.type === 'gradient' && lg.stops && lg.min !== undefined && lg.max !== undefined) {
    const grad = `linear-gradient(to right, ${lg.stops.join(', ')})`;
    return (
      <div>
        <div className="mb-1 text-[10px] text-ink-3">{lg.label}</div>
        <div className="h-2 rounded" style={{ background: grad }} />
        <div className="mt-0.5 flex justify-between text-[9px] text-ink-3"><span>{lg.min}</span><span>{lg.max}</span></div>
      </div>
    );
  }
  if (lg.type === 'categorical' && lg.items) {
    return (
      <div className="flex flex-wrap gap-2">
        {lg.items.map((it, i) => (
          <div key={i} className="flex items-center gap-1 text-[9px] text-ink-3">
            <span className="h-3 w-3 rounded-sm" style={{ background: it.color }} />{it.label}
          </div>
        ))}
      </div>
    );
  }
  return null;
}

function ClickInspector({ onPick }: { onPick: (lat: number, lng: number) => void }) {
  useMapEvents({ click: (e) => onPick(e.latlng.lat, e.latlng.lng) });
  return null;
}

// WMS needs Leaflet's WMS tile layer: a plain TileLayer never sends
// BBOX/WIDTH/HEIGHT/SRS, so every tile would request the same fixed image.
function WmsOverlay({ url, layers, opacity, attribution }: { url: string; layers: string; opacity: number; attribution?: string }) {
  const map = useMap();
  useEffect(() => {
    const layer = L.tileLayer.wms(url, { layers, format: 'image/png', transparent: true, version: '1.1.1', opacity, attribution });
    layer.addTo(map);
    return () => { layer.remove(); };
  }, [map, url, layers, opacity, attribution]);
  return null;
}

/** Small disclosure used by the inspector (reference `Disclosure` grammar). */
function Disclosure({ title, children, defaultOpen = false, aside }: { title: React.ReactNode; children: React.ReactNode; defaultOpen?: boolean; aside?: React.ReactNode }) {
  const [open, setOpen] = useState(defaultOpen);
  const id = useId();
  return (
    <div className="border-b border-line">
      <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)} className="flex w-full items-center justify-between gap-4 py-3 text-start text-base text-ink hover:text-accent-text">
        <span className="min-w-0">{title}</span>
        <span className="flex shrink-0 items-center gap-3 text-sm text-ink-3">
          {aside}
          <ChevronDown size={14} className={`transition-transform duration-200 ${open ? 'rotate-180' : ''}`} />
        </span>
      </button>
      <div id={id} className="grid transition-[grid-template-rows] duration-250 ease-out" style={{ gridTemplateRows: open ? '1fr' : '0fr' }}>
        <div className="min-h-0 overflow-hidden" inert={!open}>
          <div className="pb-4 text-sm text-ink-2">{children}</div>
        </div>
      </div>
    </div>
  );
}

/** Custom zoom controls (reference keeps Leaflet's default control off). */
function MapZoom({ map }: { map: L.Map | null }) {
  return (
    <div className="float absolute end-3 top-3 z-[900] flex flex-col p-0.5" role="toolbar" aria-label="Zoom">
      <button type="button" className="icon-btn" aria-label="Zoom in" onClick={() => map?.zoomIn(1)}><Plus size={15} /></button>
      <button type="button" className="icon-btn" aria-label="Zoom out" onClick={() => map?.zoomOut(1)}><Minus size={15} /></button>
    </div>
  );
}

const fmtDate = (iso: string) => new Date(iso).toLocaleDateString();
const fmtNum = (v: number | null | undefined, d = 2) => (v === null || v === undefined || Number.isNaN(v) ? 'n/a' : v.toFixed(d));

/** Stored observations on their true dates, as a compact scrubber. */
function ObservationTimeline({ observations, current, onPick }: { observations: Obs[]; current: string | null; onPick: (o: Obs) => void }) {
  const sorted = useMemo(
    () => [...observations].sort((a, b) => new Date(a.observed_at).getTime() - new Date(b.observed_at).getTime()),
    [observations],
  );
  if (sorted.length === 0) return null;
  const cur = sorted.find(o => o.id === current) ?? null;
  const t0 = new Date(sorted[0].observed_at).getTime();
  const t1 = new Date(sorted[sorted.length - 1].observed_at).getTime();
  const pct = (t: number) => (t1 === t0 ? 50 : ((t - t0) / (t1 - t0)) * 100);
  return (
    <div className="min-w-0">
      <div className="mb-1 flex items-center justify-between gap-3 text-sm">
        <span className="min-w-0 truncate">
          <span className="text-ink-3">Observation</span>{' '}
          <span className="num text-ink">{cur ? fmtDate(cur.observed_at) : 'pick a date'}</span>
        </span>
        <span className="num shrink-0 text-xs text-ink-3">{sorted.length} stored</span>
      </div>
      <div className="relative h-5" role="group" aria-label="Stored NDVI observations">
        <div className="absolute inset-x-1 top-1/2 h-0.5 -translate-y-1/2 rounded-full bg-line-2" />
        {sorted.map(o => {
          const on = o.id === current;
          return (
            <button
              key={o.id}
              type="button"
              onClick={() => onPick(o)}
              aria-label={`${fmtDate(o.observed_at)}${o.mean != null ? `, mean ${o.mean.toFixed(3)}` : ''}`}
              aria-pressed={on}
              className={`absolute top-1/2 h-3 w-[3px] -translate-x-1/2 -translate-y-1/2 rounded-full transition-colors ${on ? 'bg-aqua' : 'bg-ink-3 hover:bg-ink'}`}
              style={{ left: `${pct(new Date(o.observed_at).getTime())}%` }}
            />
          );
        })}
      </div>
      <div className="mt-0.5 flex justify-between text-[10px] text-ink-3">
        <span className="num">{fmtDate(sorted[0].observed_at)}</span>
        <span className="num">{fmtDate(sorted[sorted.length - 1].observed_at)}</span>
      </div>
    </div>
  );
}

export default function EnvironmentalAtlas() {
  const [layers, setLayers] = useState<Layer[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [visible, setVisible] = useState<Record<string, boolean>>({});
  const [opacity, setOpacity] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedCat, setSelectedCat] = useState<string>('');
  const [infoLayer, setInfoLayer] = useState<Layer | null>(null);
  const [basemap, setBasemap] = useState<'street' | 'satellite'>('street');
  const [sensors, setSensors] = useState<SensorLoc[]>([]);
  const [picked, setPicked] = useState<{ lat: number; lng: number } | null>(null);
  const [map, setMap] = useState<L.Map | null>(null);

  // agriculture
  const [fields, setFields] = useState<Field[]>([]);
  const [fieldsLoading, setFieldsLoading] = useState(false);
  const [selectedField, setSelectedField] = useState<string | null>(null);
  const [observations, setObservations] = useState<Obs[]>([]);
  const [selectedObs, setSelectedObs] = useState<string | null>(null);
  const [raster, setRaster] = useState<RasterPreview | null>(null);
  const [rasterLoading, setRasterLoading] = useState(false);
  const [compareA, setCompareA] = useState<string | null>(null);
  const [compareB, setCompareB] = useState<string | null>(null);
  const [diff, setDiff] = useState<any>(null);
  const [diffLoading, setDiffLoading] = useState(false);

  // Panel state (reference Atlas keeps the catalogue collapsed until needed).
  const [catOpen, setCatOpen] = useState(false);
  const [inspOpen, setInspOpen] = useState(true);

  // Deep link context: #/atlas?field=<id> (emitted by Agriculture / Explorer).
  const [deepLinkField] = useState(() => new URLSearchParams(window.location.hash.split('?')[1] || '').get('field'));
  const deepLinkApplied = useRef(false);

  const load = useCallback(async () => {
    setLoading(true); setError(null);
    try {
      const data = await apiClient.get<{ layers: Layer[]; categories: string[] }>('/atlas/layers');
      setLayers(data.layers || []);
      setCategories(data.categories || []);
      const v: Record<string, boolean> = {}; const o: Record<string, number> = {};
      (data.layers || []).forEach(l => { v[l.id] = !!l.defaultVisible; o[l.id] = 1; });
      // A field deep link must reveal the field selector it points into.
      if (deepLinkField && (data.layers || []).some(l => l.id === 'agriculture-fields')) v['agriculture-fields'] = true;
      setVisible(v); setOpacity(o);
    } catch (e: any) { setError(e?.message || 'Atlas service unavailable'); }
    finally { setLoading(false); }
  }, [deepLinkField]);
  useEffect(() => { load(); }, [load]);

  const loadSensors = useCallback(async () => {
    try {
      const data = await apiClient.get<SensorLoc[]>('/devices/locations/all');
      setSensors(Array.isArray(data) ? data.filter(s => s.lat != null && s.lng != null) : []);
    } catch { setSensors([]); }
  }, []);
  useEffect(() => { loadSensors(); }, [loadSensors]);

  const loadFields = useCallback(async () => {
    setFieldsLoading(true);
    try {
      const data = await apiClient.get<{ fields: Field[] }>('/atlas/fields');
      setFields(data.fields || []);
    } catch { setFields([]); }
    finally { setFieldsLoading(false); }
  }, []);

  useEffect(() => {
    if (visible['agriculture-fields']) loadFields();
  }, [visible['agriculture-fields'], loadFields]);

  const loadObservations = useCallback(async (fieldId: string) => {
    try {
      const data = await apiClient.get<{ observations: Obs[] }>(`/atlas/fields/${fieldId}/observations`);
      setObservations(data.observations || []);
      setSelectedObs(null); setRaster(null);
    } catch { setObservations([]); }
  }, []);

  // Deep link context: select the linked field once the field list arrives.
  useEffect(() => {
    if (!deepLinkField || deepLinkApplied.current || fields.length === 0) return;
    const match = fields.find(f => f.id === deepLinkField);
    if (!match) return;
    deepLinkApplied.current = true;
    setSelectedField(match.id);
    setCatOpen(true);
    setInspOpen(true);
    loadObservations(match.id);
  }, [deepLinkField, fields, loadObservations]);

  const loadRaster = useCallback(async (obsId: string) => {
    setRasterLoading(true); setRaster(null);
    try {
      const data = await apiClient.get<RasterPreview>(`/atlas/raster/${obsId}/preview?max_size=512`);
      setRaster(data);
    } catch { setRaster(null); }
    finally { setRasterLoading(false); }
  }, []);

  const loadDiff = useCallback(async () => {
    if (!compareA || !compareB) return;
    setDiffLoading(true); setDiff(null);
    try {
      const data = await apiClient.get<any>(`/atlas/raster/difference?obs_1=${compareA}&obs_2=${compareB}`);
      setDiff(data);
    } catch { setDiff(null); }
    finally { setDiffLoading(false); }
  }, [compareA, compareB]);

  const toggle = (id: string) => setVisible(prev => ({ ...prev, [id]: !prev[id] }));
  const pickLocation = (lat: number, lng: number) => { setPicked({ lat, lng }); setInspOpen(true); };

  const filtered = selectedCat ? layers.filter(l => l.category === selectedCat) : layers;
  const baseLayers = layers.filter(l => l.vizType === 'xyz');
  const activeBase = basemap === 'satellite' ? baseLayers.find(l => l.id === 'base-satellite') : baseLayers.find(l => l.id === 'base-street');

  // Category filter narrows the catalogue list only; active WMS layers must
  // stay rendered on the map regardless of the selected catalogue category.
  const wmsLayers = layers.filter(l => l.vizType === 'wms' && visible[l.id]);
  const showSensors = !!layers.find(l => l.id === 'sensors-live') && visible['sensors-live'];
  const showFields = visible['agriculture-fields'];
  const showRaster = visible['ndvi-raster'] && !!raster;
  const activeCount = Object.values(visible).filter(Boolean).length;
  const legendLayers = layers.filter(l => visible[l.id] && l.legend && l.legend.type !== 'none');
  const selectedFieldObj = useMemo(() => fields.find(f => f.id === selectedField) ?? null, [fields, selectedField]);
  const fieldStyle = { color: '#f59e0b', weight: 2, fillOpacity: 0.1 };

  const panelTitle = selectedFieldObj ? selectedFieldObj.name : infoLayer ? infoLayer.name : picked ? 'Picked location' : 'Atlas details';
  const panelSub = selectedFieldObj
    ? `${selectedFieldObj.id} · ${selectedFieldObj.crop_type || 'unknown crop'}`
    : infoLayer ? `${infoLayer.provider} · ${infoLayer.category}`
      : picked ? 'Point recorded from the map'
        : 'Choose a field or layer';

  return (
    <div className="mx-auto max-w-[1600px]">
      <PageBar
        eyebrow="Monitoring"
        title="Environmental Atlas"
        context={
          <>
            <span>{layers.length} catalogue layers</span>
            <span aria-hidden>·</span>
            <span>{activeCount} shown</span>
            {selectedFieldObj && (<><span aria-hidden>·</span><span className="text-ink">{selectedFieldObj.name}</span></>)}
          </>
        }
        actions={
          <button
            type="button"
            onClick={() => setInspOpen(v => !v)}
            aria-pressed={inspOpen}
            className={`btn btn-sm ${inspOpen ? 'btn-primary' : 'btn-ghost'}`}
          >
            <PanelLeft size={13} /> Inspector
          </button>
        }
      />

      {loading && <div className="mt-5"><LoadingState label="Loading layer catalogue..." /></div>}
      {error && (
        <div className="mt-5">
          <EmptyNote title="Atlas service unavailable" action={<button className="btn btn-sm" onClick={load}>Retry</button>}>
            {error}
          </EmptyNote>
        </div>
      )}

      {!loading && !error && (
        <div className="mt-4 flex flex-col gap-4 xl:flex-row xl:items-stretch">
          {/* Map surface: the page itself */}
          <div className="relative h-[calc(100dvh-200px)] min-h-[540px] min-w-0 flex-1 overflow-hidden rounded-[8px] border border-line">
            <MapContainer
              ref={setMap}
              center={[30.05, 31.05]}
              zoom={11}
              zoomControl={false}
              style={{ height: '100%', width: '100%' }}
              attributionControl
            >
              {activeBase && <TileLayer url={activeBase.url!} attribution={activeBase.attribution} />}
              {wmsLayers.map(l => (
                <WmsOverlay key={l.id} url={l.url!} layers={l.wmsLayers!} opacity={opacity[l.id] ?? 1} attribution={l.attribution} />
              ))}
              {showSensors && sensors.map(s => (
                <Marker key={s.id} position={[s.lat!, s.lng!]} icon={markerIcon}>
                  <Popup>
                    <div className="space-y-0.5 text-xs">
                      <div className="font-semibold">{s.name} ({s.id})</div>
                      <div>Status: {s.status} · Type: {s.type}</div>
                      {s.latestReading && Object.entries(s.latestReading).map(([k, v]) => (<div key={k}>{k}: {String(v)}</div>))}
                    </div>
                  </Popup>
                </Marker>
              ))}
              {showFields && fields.map(f => (
                <GeoJSON key={f.id} data={f.geometry} style={fieldStyle as any} onEachFeature={(feat, layer) => {
                  const esc = (s: unknown) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
                  layer.bindPopup(`<div class="text-xs"><b>${esc(f.name)}</b> (${esc(f.id)})<br/>Crop: ${esc(f.crop_type || 'unknown')}<br/>Area: ${f.area_hectares?.toFixed(1)} ha</div>`);
                }} />
              ))}
              {showRaster && selectedObs && (
                <TileLayer url={`/api/atlas/raster/${selectedObs}/tile/{z}/{x}/{y}`} opacity={opacity['ndvi-raster'] ?? 0.7} attribution="PERN / Copernicus Sentinel-2" />
              )}
              <ClickInspector onPick={pickLocation} />
            </MapContainer>

            {/* Layers: one button until it is needed. */}
            <div className="absolute start-3 top-3 z-[900]">
              {!catOpen ? (
                <button type="button" aria-expanded={false} className="float flex h-10 items-center gap-2 px-3 text-sm text-ink" onClick={() => setCatOpen(true)}>
                  <Layers size={15} />
                  Layers
                  {activeCount > 0 && <span className="num rounded-full bg-wash px-1.5 text-xs text-accent-text">{activeCount}</span>}
                  <ChevronDown size={13} className="text-ink-3" />
                </button>
              ) : (
                <div className="float anim-rise max-h-[calc(100dvh-260px)] w-[300px] overflow-y-auto p-2" role="dialog" aria-label="Layer catalogue">
                  <div className="flex items-center justify-between ps-2">
                    <h2 className="text-md">Layers</h2>
                    <button type="button" className="icon-btn !size-8" aria-label="Close layers" onClick={() => setCatOpen(false)}>
                      <X size={15} />
                    </button>
                  </div>

                  <div className="flex flex-wrap gap-1 px-1 pb-2 pt-1.5">
                    <button onClick={() => setSelectedCat('')} className={`rounded-[5px] px-2 py-1 text-xs ${selectedCat === '' ? 'bg-wash text-accent-text' : 'text-ink-3 hover:bg-hover'}`}>All ({layers.length})</button>
                    {categories.map(c => (
                      <button key={c} onClick={() => setSelectedCat(c)} className={`rounded-[5px] px-2 py-1 text-xs ${selectedCat === c ? 'bg-wash text-accent-text' : 'text-ink-3 hover:bg-hover'}`}>{c} ({layers.filter(l => l.category === c).length})</button>
                    ))}
                    <div className="w-full px-0.5 pt-0.5 text-[9px] text-ink-3">Category narrows this catalogue only — active layers stay on the map. Showing {filtered.length} of {layers.length}.</div>
                  </div>

                  <div className="space-y-0.5">
                    {filtered.map(l => (
                      <div key={l.id} className={`rounded-[6px] px-2 py-1.5 ${visible[l.id] ? 'bg-wash' : ''}`}>
                        <div className="flex items-center gap-2">
                          <button onClick={() => toggle(l.id)} className="shrink-0 text-ink-3 hover:text-ink" disabled={l.status !== 'operational'} aria-label={`${visible[l.id] ? 'Hide' : 'Show'} ${l.name}`}>
                            {visible[l.id] ? <Eye size={14} className="text-accent-text" /> : <EyeOff size={14} />}
                          </button>
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-xs font-medium text-ink">{l.name}</div>
                            <div className="truncate text-[10px] text-ink-3">{l.provider} · {l.status}{l.requiresCredentials ? ' · needs creds' : ''}</div>
                          </div>
                          <button onClick={() => { setInfoLayer(l); setInspOpen(true); }} className="shrink-0 text-ink-3 hover:text-ink" aria-label={`About ${l.name}`}><Info size={12} /></button>
                        </div>
                        {visible[l.id] && l.vizType !== 'xyz' && (
                          <div className="mt-1 flex items-center gap-2">
                            <Sliders size={10} className="text-ink-3" />
                            <input
                              type="range"
                              min={0}
                              max={1}
                              step={0.05}
                              value={opacity[l.id] ?? 1}
                              onChange={e => setOpacity(prev => ({ ...prev, [l.id]: Number(e.target.value) }))}
                              aria-label={`${l.name} opacity`}
                              className="range h-4 flex-1"
                              style={{ '--p': `${Math.round((opacity[l.id] ?? 1) * 100)}%` } as React.CSSProperties}
                            />
                            <span className="w-8 text-right text-[9px] text-ink-3">{Math.round((opacity[l.id] ?? 1) * 100)}%</span>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>

                  {showFields && (
                    <div className="mt-2 border-t border-line px-1 pt-2">
                      <div className="mb-1.5 text-xs font-semibold text-ink">Agricultural fields</div>
                      {fieldsLoading && <div className="text-[10px] text-ink-3">Loading fields…</div>}
                      {!fieldsLoading && fields.length === 0 && <div className="text-[10px] text-ink-3">No fields available.</div>}
                      <div className="space-y-0.5">
                        {fields.map(f => (
                          <button key={f.id} onClick={() => { setSelectedField(f.id); setInspOpen(true); loadObservations(f.id); }}
                            className={`w-full rounded-[5px] border px-2 py-1 text-left text-xs ${selectedField === f.id ? 'border-[var(--emerald)] bg-[var(--emerald-dim)]' : 'border-transparent hover:bg-[var(--surface-hover)]'}`}>
                            <div className="truncate font-medium">{f.name} ({f.id})</div>
                            <div className="truncate text-[9px] text-ink-3">{f.crop_type || 'unknown crop'} · {f.area_hectares?.toFixed(1)} ha</div>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="mt-2 flex items-center justify-between gap-2 border-t border-line px-1 pt-3">
                    <span className="text-sm text-ink-2">Basemap</span>
                    <Segmented<'street' | 'satellite'>
                      label="Basemap"
                      size="sm"
                      value={basemap}
                      onChange={setBasemap}
                      options={[{ value: 'street', label: 'Street' }, { value: 'satellite', label: 'Satellite' }]}
                    />
                  </div>
                </div>
              )}
            </div>

            <MapZoom map={map} />

            {/* Legend + stored-observation scrubber, the way the reference anchors the map. */}
            <div className="pointer-events-none absolute inset-x-3 bottom-3 z-[900] flex flex-wrap items-end gap-2">
              <div className="pointer-events-auto float max-h-[240px] w-[240px] overflow-y-auto px-3 py-2.5 text-xs">
                <div className="flex items-center gap-2 text-ink-2">
                  <span className="h-1.5 w-1.5 rounded-full bg-accent-text" />
                  {basemap === 'satellite' ? 'Satellite' : 'Street'} basemap
                </div>
                {picked && <div className="num mt-1 text-ink-3">{picked.lat.toFixed(5)}, {picked.lng.toFixed(5)}</div>}
                {legendLayers.map(l => (
                  <div key={l.id} className="mt-2 border-t border-line pt-2">
                    <div className="mb-1 truncate text-[10px] uppercase tracking-wider text-ink-3">{l.name}</div>
                    <Legend layer={l} />
                  </div>
                ))}
              </div>
              {selectedField && observations.length > 0 && (
                <div className="pointer-events-auto float min-w-[240px] max-w-[420px] flex-1 px-3 py-2">
                  <ObservationTimeline observations={observations} current={selectedObs} onPick={o => { setSelectedObs(o.id); loadRaster(o.id); }} />
                </div>
              )}
            </div>
          </div>

          {/* Inspector */}
          {inspOpen && (
            <aside
              aria-label="Atlas details"
              className="min-w-0 overflow-hidden rounded-[8px] border border-line bg-surface xl:h-[calc(100dvh-200px)] xl:min-h-[540px] xl:w-[360px] xl:shrink-0 xl:overflow-y-auto"
            >
              <div className="sticky top-0 z-10 flex items-start justify-between gap-3 border-b border-line bg-surface px-5 py-3.5">
                <div className="min-w-0">
                  <h2 className="truncate text-md text-ink">{panelTitle}</h2>
                  <div className="mt-0.5 truncate text-sm text-ink-3">{panelSub}</div>
                </div>
                <button type="button" className="icon-btn -me-2 -mt-1" aria-label="Close panel" onClick={() => setInspOpen(false)}><X size={16} /></button>
              </div>

              <div className="px-5 py-4">
                {picked && (
                  <section aria-labelledby="loc" className="mb-5">
                    <div className="mb-1.5 flex items-center justify-between">
                      <h3 id="loc" className="flex items-center gap-1.5 text-sm font-semibold text-ink"><MapPin size={13} /> Location</h3>
                      <button onClick={() => setPicked(null)} className="text-xs text-ink-3 hover:text-ink">Clear</button>
                    </div>
                    <Facts items={[['Latitude', picked.lat.toFixed(5)], ['Longitude', picked.lng.toFixed(5)]]} />
                    <p className="mt-2 text-xs text-ink-3">Point recorded. Use layer controls to inspect available environmental data for this area.</p>
                  </section>
                )}

                {selectedFieldObj && (
                  <section aria-labelledby="field" className="mb-5">
                    <h3 id="field" className="mb-1.5 text-sm font-semibold text-ink">Field</h3>
                    <Facts items={[['ID', selectedFieldObj.id], ['Crop', selectedFieldObj.crop_type || 'unknown'], ['Area', `${selectedFieldObj.area_hectares?.toFixed(1)} ha`]]} />
                  </section>
                )}

                {selectedField && (
                  <section aria-labelledby="obs" className="mb-5">
                    <h3 id="obs" className="mb-1.5 text-sm font-semibold text-ink">NDVI observations</h3>
                    {observations.length === 0 && <p className="text-xs text-ink-3">No stored observations for this field.</p>}
                    <div className="space-y-1">
                      {observations.map(o => (
                        <button key={o.id} onClick={() => { setSelectedObs(o.id); loadRaster(o.id); }}
                          className={`flex w-full items-center justify-between gap-2 rounded-[5px] border px-2 py-1.5 text-left text-[11px] ${selectedObs === o.id ? 'border-[var(--emerald)] bg-[var(--emerald-dim)]' : 'border-line hover:bg-hover'}`}>
                          <span>{fmtDate(o.observed_at)}</span>
                          <span className="num text-ink-3">mean {fmtNum(o.mean, 3)} · cov {fmtNum(o.valid_pixel_pct, 1)}%</span>
                        </button>
                      ))}
                    </div>
                    {rasterLoading && <div className="mt-2 text-[10px] text-ink-3">Rendering raster…</div>}
                    {raster && (
                      <>
                        <Facts className="mt-2" items={[
                          ['Raster', `${raster.width}×${raster.height}`],
                          ['Coverage', `${raster.stats?.coverage_pct ?? 'n/a'}%`],
                          ['Mean', String(raster.stats?.mean ?? 'n/a')],
                          ['Observed (acquisition)', fmtDate(raster.observed_at)],
                          ['Provider', raster.provider],
                        ]} />
                        <p className="mt-1.5 text-[9px] leading-relaxed text-ink-3">
                          Sentinel-2 NDVI from a stored GeoTIFF for this registered field only (field extent; tiles outside it are empty by design).
                          “Observed” is the satellite acquisition date stored with the observation — the preview tiles are rendered from that stored file on request, not a live arbitrary-area query.
                        </p>
                      </>
                    )}
                  </section>
                )}

                {selectedField && observations.length >= 2 && (
                  <Disclosure title="Temporal comparison (NDVI change)" aside={diff ? <Tag tone="accent">compared</Tag> : undefined}>
                    <div className="grid grid-cols-2 gap-2">
                      <label className="text-[10px] text-ink-3">Obs A
                        <select value={compareA || ''} onChange={e => setCompareA(e.target.value || null)} className="input mt-1 !h-8 !text-xs">
                          <option value="">Select…</option>
                          {observations.map(o => <option key={o.id} value={o.id}>{fmtDate(o.observed_at)}</option>)}
                        </select>
                      </label>
                      <label className="text-[10px] text-ink-3">Obs B
                        <select value={compareB || ''} onChange={e => setCompareB(e.target.value || null)} className="input mt-1 !h-8 !text-xs">
                          <option value="">Select…</option>
                          {observations.map(o => <option key={o.id} value={o.id}>{fmtDate(o.observed_at)}</option>)}
                        </select>
                      </label>
                    </div>
                    <button onClick={loadDiff} disabled={!compareA || !compareB || diffLoading} className="btn btn-primary btn-sm mt-2 w-full disabled:opacity-50">
                      {diffLoading ? 'Comparing…' : 'Compare'}
                    </button>
                    {diff && (
                      <div className="mt-2 space-y-1">
                        <div className="text-[10px] text-ink-3">
                          {fmtDate(diff.obs_1.observed_at)} → {fmtDate(diff.obs_2.observed_at)}
                        </div>
                        <Facts items={[
                          ['Common pixels', String(diff.common_valid_pixels)],
                          ['Mean Δ', String(diff.stats?.mean ?? 'n/a')],
                          ['Positive', String(diff.stats?.positive_pixels)],
                          ['Negative', String(diff.stats?.negative_pixels)],
                          ['Stable', String(diff.stats?.stable_pixels)],
                        ]} />
                        {diff.png_base64 && (
                          <img src={`data:image/png;base64,${diff.png_base64}`} alt="NDVI difference" className="mt-1 w-full rounded border border-line" />
                        )}
                        <p className="text-[9px] text-ink-3">{diff.disclaimer}</p>
                        <p className="text-[9px] text-ink-3">{diff.method}</p>
                      </div>
                    )}
                  </Disclosure>
                )}

                {infoLayer && (
                  <section aria-labelledby="layerinfo" className="mb-5 border-b border-line pb-4">
                    <div className="mb-1.5 flex items-center justify-between">
                      <h3 id="layerinfo" className="text-sm font-semibold text-ink">Layer</h3>
                      <button onClick={() => setInfoLayer(null)} className="text-xs text-ink-3 hover:text-ink">Close</button>
                    </div>
                    <Facts items={[
                      ['ID', infoLayer.id],
                      ['Category', infoLayer.category],
                      ['Provider', infoLayer.provider],
                      ['Visualisation', infoLayer.vizType],
                      ['Status', <Pill key="s" tone={infoLayer.status === 'operational' ? 'emerald' : 'amber'}>{infoLayer.status}</Pill>],
                      ['Coverage', infoLayer.coverage],
                      ['Resolution', infoLayer.resolution || 'n/a'],
                      ['Update', infoLayer.updateFreq],
                      ['Units', infoLayer.units || 'n/a'],
                      ['Attribution', infoLayer.attribution],
                    ]} />
                    {infoLayer.requiresCredentials && <p className="mt-2 text-xs text-[var(--ds-amber)]">Requires credentials: {infoLayer.requiresCredentials.join(', ')}</p>}
                  </section>
                )}

                <Disclosure title="What this view is">
                  <p className="leading-relaxed">
                    Functional: sensor markers (real locations + readings), SoilGrids/WorldCover WMS, basemaps, agricultural field polygons (from shared DB), NDVI raster image overlay (from stored GeoTIFF via pern-ai). Catalogue-only (needs creds): Sentinel-2 NDVI process, FIRMS. Agriculture services are reused via shared PostgreSQL, not duplicated.
                  </p>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    <Tag>real backend data</Tag>
                    <Tag tone="amber">honest availability</Tag>
                  </div>
                </Disclosure>

                {!picked && !selectedFieldObj && !infoLayer && !selectedField && (
                  <p className="text-sm text-ink-3">Pick a point on the map, open a layer from the catalogue, or select a field to see its stored observations here.</p>
                )}
              </div>
            </aside>
          )}
        </div>
      )}
    </div>
  );
}
