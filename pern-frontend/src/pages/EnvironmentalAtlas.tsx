import { useState, useEffect, useCallback, useRef } from 'react';
import { PageHeader, Card, LoadingState, Pill } from '../components/ui';
import { apiClient } from '../lib/api-client';
import { MapContainer, TileLayer, Marker, Popup, ImageOverlay, GeoJSON, useMap, useMapEvents } from 'react-leaflet';
import 'leaflet/dist/leaflet.css';
import L from 'leaflet';
import { Layers, Eye, EyeOff, Info, Sliders, MapPin } from 'lucide-react';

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

const markerIcon = L.icon({ iconUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.7.1/images/marker-icon.png', iconRetinaUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.7.1/images/marker-icon-2x.png', shadowUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.7.1/images/marker-shadow.png', iconSize: [25,41], iconAnchor: [12,41] });

function Legend({ layer }: { layer: Layer }) {
  const lg = layer.legend;
  if (!lg || lg.type === 'none') return null;
  if (lg.type === 'gradient' && lg.stops && lg.min !== undefined && lg.max !== undefined) {
    const grad = `linear-gradient(to right, ${lg.stops.join(', ')})`;
    return (<div className="mt-2"><div className="text-[10px] text-[var(--text-tertiary)] mb-1">{lg.label}</div><div className="h-2 rounded" style={{ background: grad }} /><div className="flex justify-between text-[9px] text-[var(--text-disabled)] mt-0.5"><span>{lg.min}</span><span>{lg.max}</span></div></div>);
  }
  if (lg.type === 'categorical' && lg.items) {
    return (<div className="mt-2 flex flex-wrap gap-2">{lg.items.map((it, i) => (<div key={i} className="flex items-center gap-1 text-[9px] text-[var(--text-tertiary)]"><span className="w-3 h-3 rounded-sm" style={{ background: it.color }} />{it.label}</div>))}</div>);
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

  const pickLocation = (lat: number, lng: number) => setPicked({ lat, lng });

  const filtered = selectedCat ? layers.filter(l => l.category === selectedCat) : layers;
  const baseLayers = layers.filter(l => l.vizType === 'xyz');
  const activeBase = basemap === 'satellite' ? baseLayers.find(l => l.id === 'base-satellite') : baseLayers.find(l => l.id === 'base-street');

  const wmsLayers = filtered.filter(l => l.vizType === 'wms' && visible[l.id]);
  const showSensors = !!layers.find(l => l.id === 'sensors-live') && visible['sensors-live'];
  const showFields = visible['agriculture-fields'];
  const showRaster = visible['ndvi-raster'] && !!raster;

  const fieldStyle = { color: '#f59e0b', weight: 2, fillOpacity: 0.1 };

  return (
    <div className="max-w-[1400px] mx-auto">
      <PageHeader title="Unified Environmental Atlas" subtitle="Functional multi-layer GIS â€” real backend data, honest availability" />
      {loading && <LoadingState label="Loading layer catalogue..." />}
      {error && <Card hover={false}><div className="text-[var(--rose)] text-sm">{error}</div></Card>}

      {!loading && !error && (
        <div className="grid grid-cols-1 lg:grid-cols-[360px_1fr] gap-4">
          <Card hover={false} className="max-h-[820px] overflow-auto">
            <div className="text-sm font-semibold mb-2 flex items-center gap-1"><Layers size={14} /> Layer explorer</div>
            <div className="flex gap-1 flex-wrap mb-3">
              <button onClick={() => setSelectedCat('')} className={`px-2 py-1 text-xs rounded border ${selectedCat === '' ? 'bg-[var(--emerald-dim)] text-[var(--emerald)] border-[var(--emerald)]' : 'border-[var(--border)]'}`}>All</button>
              {categories.map(c => (
                <button key={c} onClick={() => setSelectedCat(c)} className={`px-2 py-1 text-xs rounded border ${selectedCat === c ? 'bg-[var(--emerald-dim)] text-[var(--emerald)] border-[var(--emerald)]' : 'border-[var(--border)]'}`}>{c}</button>
              ))}
            </div>
            <div className="mb-3">
              <div className="text-xs text-[var(--text-tertiary)] mb-1">Basemap</div>
              <div className="flex gap-1">
                <button onClick={() => setBasemap('street')} className={`px-2 py-1 text-xs rounded border ${basemap === 'street' ? 'bg-[var(--emerald-dim)] text-[var(--emerald)] border-[var(--emerald)]' : 'border-[var(--border)]'}`}>Street</button>
                <button onClick={() => setBasemap('satellite')} className={`px-2 py-1 text-xs rounded border ${basemap === 'satellite' ? 'bg-[var(--emerald-dim)] text-[var(--emerald)] border-[var(--emerald)]' : 'border-[var(--border)]'}`}>Satellite</button>
              </div>
            </div>
            <div className="space-y-1">
              {filtered.map(l => (
                <div key={l.id} className="px-2 py-1.5 rounded border border-[var(--border)] hover:bg-[var(--surface-hover)]">
                  <div className="flex items-center gap-2">
                    <button onClick={() => toggle(l.id)} className="shrink-0" disabled={l.status !== 'operational'}>
                      {visible[l.id] ? <Eye size={14} className="text-[var(--emerald)]" /> : <EyeOff size={14} className="text-[var(--text-disabled)]" />}
                    </button>
                    <div className="flex-1 min-w-0">
                      <div className="text-xs font-medium truncate">{l.name}</div>
                      <div className="text-[10px] text-[var(--text-tertiary)] truncate">{l.provider} Â· {l.status}{l.requiresCredentials ? ' Â· needs creds' : ''}</div>
                    </div>
                    <button onClick={() => setInfoLayer(l)} className="shrink-0 text-[var(--text-tertiary)] hover:text-[var(--text-primary)]"><Info size={12} /></button>
                  </div>
                  {visible[l.id] && l.vizType !== 'xyz' && (
                    <div className="mt-1 flex items-center gap-2">
                      <Sliders size={10} className="text-[var(--text-disabled)]" />
                      <input type="range" min={0} max={1} step={0.05} value={opacity[l.id] ?? 1}
                        onChange={e => setOpacity(prev => ({ ...prev, [l.id]: Number(e.target.value) }))}
                        className="flex-1 h-1" />
                      <span className="text-[9px] text-[var(--text-disabled)] w-8 text-right">{Math.round((opacity[l.id] ?? 1) * 100)}%</span>
                    </div>
                  )}
                  {visible[l.id] && <Legend layer={l} />}
                </div>
              ))}
            </div>

            {/* Agriculture field selector */}
            {showFields && (
              <div className="mt-4 border-t border-[var(--border)] pt-3">
                <div className="text-xs font-semibold mb-2">Agricultural fields</div>
                {fieldsLoading && <LoadingState label="Loading fields..." />}
                {!fieldsLoading && fields.length === 0 && <div className="text-[10px] text-[var(--text-tertiary)]">No fields available.</div>}
                <div className="space-y-1">
                  {fields.map(f => (
                    <button key={f.id} onClick={() => { setSelectedField(f.id); loadObservations(f.id); }}
                      className={`w-full text-left px-2 py-1 rounded text-xs border ${selectedField === f.id ? 'border-[var(--emerald)] bg-[var(--emerald-dim)]' : 'border-[var(--border)] hover:bg-[var(--surface-hover)]'}`}>
                      <div className="font-medium">{f.name} ({f.id})</div>
                      <div className="text-[9px] text-[var(--text-tertiary)]">{f.crop_type || 'unknown crop'} Â· {f.area_hectares?.toFixed(1)} ha</div>
                    </button>
                  ))}
                </div>
                {selectedField && observations.length > 0 && (
                  <div className="mt-3 space-y-1">
                    <div className="text-xs font-semibold">NDVI observations</div>
                    {observations.map(o => (
                      <button key={o.id} onClick={() => { setSelectedObs(o.id); loadRaster(o.id); }}
                        className={`w-full text-left px-2 py-1 rounded text-[9px] border ${selectedObs === o.id ? 'border-[var(--emerald)] bg-[var(--emerald-dim)]' : 'border-[var(--border)] hover:bg-[var(--surface-hover)]'}`}>
                        {new Date(o.observed_at).toLocaleDateString()} Â· mean {o.mean !== null ? o.mean.toFixed(3) : 'n/a'} Â· cov {o.valid_pixel_pct !== null ? o.valid_pixel_pct.toFixed(1) + '%' : 'n/a'}
                      </button>
                    ))}
                  </div>
                )}
                {rasterLoading && <div className="mt-2 text-[10px] text-[var(--text-tertiary)]">Rendering raster...</div>}
                {raster && (
                  <div className="mt-2 text-[9px] text-[var(--text-tertiary)]">
                    Raster: {raster.width}Ã—{raster.height} Â· {raster.stats?.coverage_pct}% coverage Â· mean {raster.stats?.mean}
                  </div>
                )}
                {observations.length >= 2 && (
                  <div className="mt-3 border-t border-[var(--border)] pt-3 space-y-2">
                    <div className="text-xs font-semibold">Temporal comparison (NDVI change)</div>
                    <div className="flex gap-2">
                      <select value={compareA || ''} onChange={e => setCompareA(e.target.value || null)} className="flex-1 px-2 py-1 text-[10px] bg-[var(--surface)] border border-[var(--border)] rounded">
                        <option value="">Obs A</option>
                        {observations.map(o => <option key={o.id} value={o.id}>{new Date(o.observed_at).toLocaleDateString()}</option>)}
                      </select>
                      <select value={compareB || ''} onChange={e => setCompareB(e.target.value || null)} className="flex-1 px-2 py-1 text-[10px] bg-[var(--surface)] border border-[var(--border)] rounded">
                        <option value="">Obs B</option>
                        {observations.map(o => <option key={o.id} value={o.id}>{new Date(o.observed_at).toLocaleDateString()}</option>)}
                      </select>
                      <button onClick={loadDiff} disabled={!compareA || !compareB || diffLoading} className="px-2 py-1 text-[10px] bg-[var(--emerald-dim)] text-[var(--emerald)] rounded border border-[var(--emerald)] disabled:opacity-50">
                        {diffLoading ? '...' : 'Compare'}
                      </button>
                    </div>
                    {diff && (
                      <div className="space-y-1">
                        <div className="text-[10px] text-[var(--text-tertiary)]">
                          {new Date(diff.obs_1.observed_at).toLocaleDateString()} â†’ {new Date(diff.obs_2.observed_at).toLocaleDateString()} Â· common pixels: {diff.common_valid_pixels} Â· mean Î”: {diff.stats?.mean}
                        </div>
                        <div className="text-[10px] text-[var(--text-tertiary)]">
                          positive: {diff.stats?.positive_pixels} Â· negative: {diff.stats?.negative_pixels} Â· stable: {diff.stats?.stable_pixels}
                        </div>
                        {diff.png_base64 && (
                          <img src={`data:image/png;base64,${diff.png_base64}`} alt="NDVI difference" className="w-full rounded border border-[var(--border)]" />
                        )}
                        <div className="text-[9px] text-[var(--text-disabled)]">{diff.disclaimer}</div>
                        <div className="text-[9px] text-[var(--text-disabled)]">{diff.method}</div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </Card>

          <div className="space-y-4">
            <Card hover={false} className="p-0 overflow-hidden">
              <MapContainer center={[30.05, 31.05]} zoom={11} style={{ height: 560, width: '100%' }}>
                {activeBase && <TileLayer url={activeBase.url!} attribution={activeBase.attribution} />}
                {wmsLayers.map(l => (
                  <WmsOverlay key={l.id} url={l.url!} layers={l.wmsLayers!} opacity={opacity[l.id] ?? 1} attribution={l.attribution} />
                ))}
                {showSensors && sensors.map(s => (
                  <Marker key={s.id} position={[s.lat!, s.lng!]} icon={markerIcon}>
                    <Popup>
                      <div className="text-xs space-y-0.5">
                        <div className="font-semibold">{s.name} ({s.id})</div>
                        <div>Status: {s.status} Â· Type: {s.type}</div>
                        {s.latestReading && Object.entries(s.latestReading).map(([k, v]) => (<div key={k}>{k}: {String(v)}</div>))}
                      </div>
                    </Popup>
                  </Marker>
                ))}
                {showFields && fields.map(f => (
                  <GeoJSON key={f.id} data={f.geometry} style={fieldStyle as any} onEachFeature={(feat, layer) => {
                    layer.bindPopup(`<div class="text-xs"><b>${f.name}</b> (${f.id})<br/>Crop: ${f.crop_type || 'unknown'}<br/>Area: ${f.area_hectares?.toFixed(1)} ha</div>`);
                  }} />
                ))}
                {showRaster && selectedObs && (
                  <TileLayer url={`/api/atlas/raster/${selectedObs}/tile/{z}/{x}/{y}`} opacity={opacity['ndvi-raster'] ?? 0.7} attribution="PERN / Copernicus Sentinel-2" />
                )}
                {showRaster && raster && !selectedObs && (
                  <ImageOverlay url={`data:image/png;base64,${raster.png_base64}`} bounds={[[raster.bounds_wgs84[1], raster.bounds_wgs84[0]], [raster.bounds_wgs84[3], raster.bounds_wgs84[2]]]} opacity={opacity['ndvi-raster'] ?? 0.7} />
                )}
                <ClickInspector onPick={pickLocation} />
              </MapContainer>
            </Card>

            {picked && (
              <Card hover={false}>
                <div className="text-sm font-semibold mb-2 flex items-center gap-1"><MapPin size={14} /> Location inspector</div>
                <div className="text-xs text-[var(--text-tertiary)]">{picked.lat.toFixed(5)}, {picked.lng.toFixed(5)}</div>
                <div className="text-xs text-[var(--text-tertiary)] mt-1">Click location recorded. Use layer controls to inspect available environmental data for this area.</div>
                <button onClick={() => setPicked(null)} className="mt-2 text-xs text-[var(--text-tertiary)] hover:text-[var(--text-primary)]">Clear</button>
              </Card>
            )}

            {infoLayer && (
              <Card hover={false}>
                <div className="text-sm font-semibold mb-2">{infoLayer.name}</div>
                <div className="grid grid-cols-2 gap-1 text-xs">
                  <div><span className="text-[var(--text-tertiary)]">ID:</span> {infoLayer.id}</div>
                  <div><span className="text-[var(--text-tertiary)]">Category:</span> {infoLayer.category}</div>
                  <div><span className="text-[var(--text-tertiary)]">Provider:</span> {infoLayer.provider}</div>
                  <div><span className="text-[var(--text-tertiary)]">Viz:</span> {infoLayer.vizType}</div>
                  <div><span className="text-[var(--text-tertiary)]">Status:</span> <Pill tone={infoLayer.status === 'operational' ? 'emerald' : 'amber'}>{infoLayer.status}</Pill></div>
                  <div><span className="text-[var(--text-tertiary)]">Coverage:</span> {infoLayer.coverage}</div>
                  <div><span className="text-[var(--text-tertiary)]">Resolution:</span> {infoLayer.resolution || 'n/a'}</div>
                  <div><span className="text-[var(--text-tertiary)]">Update:</span> {infoLayer.updateFreq}</div>
                  <div><span className="text-[var(--text-tertiary)]">Units:</span> {infoLayer.units || 'n/a'}</div>
                  <div className="col-span-2"><span className="text-[var(--text-tertiary)]">Attribution:</span> {infoLayer.attribution}</div>
                  {infoLayer.requiresCredentials && <div className="col-span-2 text-[var(--amber)]">Requires credentials: {infoLayer.requiresCredentials.join(', ')}</div>}
                </div>
                <button onClick={() => setInfoLayer(null)} className="mt-2 text-xs text-[var(--text-tertiary)] hover:text-[var(--text-primary)]">Close</button>
              </Card>
            )}

            <Card hover={false}>
              <div className="text-xs text-[var(--text-tertiary)]">Functional: sensor markers (real locations + readings), SoilGrids/WorldCover WMS, basemaps, agricultural field polygons (from shared DB), NDVI raster image overlay (from stored GeoTIFF via pern-ai). Catalogue-only (needs creds): Sentinel-2 NDVI process, FIRMS. Agriculture services are reused via shared PostgreSQL, not duplicated.</div>
            </Card>
          </div>
        </div>
      )}
    </div>
  );
}