import { useCallback, useEffect, useMemo, useState } from 'react';
import { PageHeader, Card, Pill } from '../components/ui';
import { apiClient } from '../lib/api-client';
import { MapContainer, TileLayer, CircleMarker, Marker, Popup, Rectangle, useMap, useMapEvents } from 'react-leaflet';
import 'leaflet/dist/leaflet.css';
import L from 'leaflet';
import { Search, MapPin, CloudSun, Activity, Satellite, Waves, Sprout, Flame } from 'lucide-react';

interface LocationResult { lat: number; lon: number; display_name: string; }
interface Field { id: string; name: string; geometry: any; crop_type: string; area_hectares: number; }
interface LatestReading { source_type: string; source_id: string; timestamp: string; parameters: Record<string, { value: number; unit?: string }>; }
interface AtlasLayer { id: string; name: string; vizType: string; url?: string; wmsLayers?: string; attribution: string; status: string; }

const pinIcon = L.divIcon({
  className: '',
  html: '<div style="background:#D8E66D;width:14px;height:14px;border-radius:50%;border:2px solid #121613;box-shadow:0 0 6px rgba(0,0,0,.6)"></div>',
  iconSize: [14, 14],
  iconAnchor: [7, 7],
});

const SOURCE_LABEL: Record<string, string> = {
  waqi: 'WAQI', openaq: 'OpenAQ', sensor_community: 'Sensor.Community',
  nasa_firms: 'NASA FIRMS', sentinel_5p: 'Sentinel-5P', power: 'NASA POWER', cams: 'CAMS',
};

function ClickPicker({ onPick }: { onPick: (lat: number, lng: number) => void }) {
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

function bboxOf(geometry: any): [number, number, number, number] | null {
  const coords = geometry?.coordinates;
  if (!Array.isArray(coords)) return null;
  let minLng = Infinity, minLat = Infinity, maxLng = -Infinity, maxLat = -Infinity;
  const walk = (c: any) => {
    if (Array.isArray(c) && typeof c[0] === 'number' && typeof c[1] === 'number') {
      minLng = Math.min(minLng, c[0]); maxLng = Math.max(maxLng, c[0]);
      minLat = Math.min(minLat, c[1]); maxLat = Math.max(maxLat, c[1]);
    } else if (Array.isArray(c)) for (const x of c) walk(x);
  };
  walk(coords);
  return isFinite(minLng) ? [minLng, minLat, maxLng, maxLat] : null;
}

export default function ExplorerPage() {
  const [aoi, setAoi] = useState<{ lat: number; lng: number; label?: string } | null>({ lat: 30.0444, lng: 31.2357, label: 'Cairo (deployment region)' });
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<LocationResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);

  const [weather, setWeather] = useState<any>(null);
  const [air, setAir] = useState<any>(null);
  const [weatherError, setWeatherError] = useState<string | null>(null);
  const [airError, setAirError] = useState<string | null>(null);
  const [latest, setLatest] = useState<LatestReading[]>([]);
  const [fields, setFields] = useState<Field[]>([]);
  const [atlasLayers, setAtlasLayers] = useState<AtlasLayer[]>([]);
  const [showLandCover, setShowLandCover] = useState(false);
  const [showSoil, setShowSoil] = useState(false);

  // Place search (same Nominatim integration pattern as field creation).
  const search = useCallback(async () => {
    const q = query.trim();
    if (!q) return;
    setSearching(true); setSearchError(null);
    try {
      const url = `https://nominatim.openstreetmap.org/search?format=json&limit=5&accept-language=en&q=${encodeURIComponent(q)}`;
      const resp = await fetch(url, { headers: { Accept: 'application/json' } });
      if (!resp.ok) throw new Error(`Search provider HTTP ${resp.status}`);
      const data = await resp.json();
      setResults((Array.isArray(data) ? data : []).map((d: any) => ({ lat: parseFloat(d.lat), lon: parseFloat(d.lon), display_name: d.display_name })));
    } catch (e: any) {
      setSearchError(e?.message || 'Place search unavailable');
      setResults([]);
    } finally { setSearching(false); }
  }, [query]);

  useEffect(() => {
    apiClient.get<LatestReading[]>('/environmental/latest').then(d => setLatest(Array.isArray(d) ? d : [])).catch(() => {});
    apiClient.get<{ fields: Field[] }>('/atlas/fields').then(d => setFields(d.fields || [])).catch(() => {});
    apiClient.get<{ layers: AtlasLayer[] }>('/atlas/layers').then(d => setAtlasLayers(d.layers || [])).catch(() => {});
  }, []);

  // Weather + air quality for the AOI (point-accurate, live provider data).
  useEffect(() => {
    if (!aoi) return;
    let cancelled = false;
    setWeatherError(null); setAirError(null); setWeather(null); setAir(null);
    fetch(`https://api.open-meteo.com/v1/forecast?latitude=${aoi.lat}&longitude=${aoi.lng}&current=temperature_2m,relative_humidity_2m,precipitation,wind_speed_10m,weather_code&daily=temperature_2m_max,temperature_2m_min,precipitation_sum&timezone=auto&forecast_days=7`)
      .then(r => r.ok ? r.json() : Promise.reject(new Error(`Open-Meteo HTTP ${r.status}`)))
      .then(d => { if (!cancelled) setWeather(d); })
      .catch(e => { if (!cancelled) setWeatherError(e.message); });
    fetch(`https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${aoi.lat}&longitude=${aoi.lng}&current=pm2_5,pm10,nitrogen_dioxide,ozone,us_aqi&timezone=auto`)
      .then(r => r.ok ? r.json() : Promise.reject(new Error(`Air quality HTTP ${r.status}`)))
      .then(d => { if (!cancelled) setAir(d); })
      .catch(e => { if (!cancelled) setAirError(e.message); });
    return () => { cancelled = true; };
  }, [aoi?.lat, aoi?.lng]);

  const intersectingFields = useMemo(() => {
    if (!aoi) return [];
    const dLat = 0.15, dLng = 0.15;
    const a = { minLng: aoi.lng - dLng, minLat: aoi.lat - dLat, maxLng: aoi.lng + dLng, maxLat: aoi.lat + dLat };
    return fields.filter(f => {
      const b = bboxOf(f.geometry);
      if (!b) return false;
      return b[0] <= a.maxLng && b[2] >= a.minLng && b[1] <= a.maxLat && b[3] >= a.minLat;
    });
  }, [aoi, fields]);

  const landCover = atlasLayers.find(l => l.id === 'land-cover');
  const soilLayer = atlasLayers.find(l => l.id === 'soil-properties');
  const wmsReady = (l?: AtlasLayer) => !!(l && l.url && l.wmsLayers);

  const regional = useMemo(() => latest.filter(r => ['waqi', 'openaq', 'sensor_community', 'sentinel_5p', 'cams', 'nasa_firms', 'power'].includes(r.source_type)), [latest]);

  return (
    <div className="max-w-[1400px] mx-auto">
      <PageHeader title="Earth Explorer" subtitle="Investigate any geographic area - no agricultural field required" />

      <div className="grid grid-cols-1 lg:grid-cols-[380px_1fr] gap-4">
        {/* Left: location + map */}
        <div className="space-y-3">
          <Card hover={false}>
            <div className="text-sm font-semibold mb-2 flex items-center gap-2"><Search size={14} /> Select an area</div>
            <div className="flex gap-2">
              <input value={query} onChange={e => setQuery(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') search(); }}
                placeholder="Search a city or place…"
                className="flex-1 px-3 py-2 rounded-[var(--radius-sm)] bg-[var(--surface)] border border-[var(--border)] text-sm" />
              <button onClick={search} disabled={searching} className="px-3 py-1.5 rounded-[var(--radius-sm)] bg-[var(--emerald)] text-white text-xs font-medium disabled:opacity-50">{searching ? '…' : 'Search'}</button>
            </div>
            {searchError && <div className="text-[10px] text-amber-500 mt-1">{searchError}</div>}
            {results.length > 0 && (
              <div className="mt-2 space-y-1">
                {results.map((r, i) => (
                  <button key={i} onClick={() => { setAoi({ lat: r.lat, lng: r.lon, label: r.display_name }); setResults([]); setQuery(r.display_name); }}
                    className="w-full text-left text-[11px] px-2 py-1.5 rounded border border-[var(--border)] hover:border-[var(--emerald)]">
                    {r.display_name}
                  </button>
                ))}
              </div>
            )}
            <div className="text-[10px] text-[var(--text-tertiary)] mt-2">…or click anywhere on the map.</div>
            {aoi && (
              <div className="mt-2 text-[11px] text-[var(--text-secondary)]">
                <div className="flex items-center gap-1"><MapPin size={11} className="text-[var(--emerald)]" /> {aoi.label || 'Selected point'}</div>
                <div className="text-[10px] text-[var(--text-tertiary)] font-mono" dir="ltr">{aoi.lat.toFixed(4)}, {aoi.lng.toFixed(4)}</div>
              </div>
            )}
            <div className="mt-3 flex flex-wrap gap-1.5">
              <button onClick={() => setShowLandCover(v => !v)} disabled={!wmsReady(landCover)}
                className={`text-[10px] px-2 py-1 rounded-full border ${showLandCover ? 'border-[var(--emerald)] text-[var(--emerald)] bg-[var(--emerald)]/10' : 'border-[var(--border)] text-[var(--text-tertiary)]'} disabled:opacity-40`}>Land cover</button>
              <button onClick={() => setShowSoil(v => !v)} disabled={!wmsReady(soilLayer)}
                className={`text-[10px] px-2 py-1 rounded-full border ${showSoil ? 'border-[var(--emerald)] text-[var(--emerald)] bg-[var(--emerald)]/10' : 'border-[var(--border)] text-[var(--text-tertiary)]'} disabled:opacity-40`}>Soil (Sand %)</button>
            </div>
          </Card>

          <Card hover={false} className="p-0 overflow-hidden">
            <MapContainer center={[aoi?.lat ?? 30.0444, aoi?.lng ?? 31.2357]} zoom={10} style={{ height: 420, width: '100%' }}>
              <TileLayer url="https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}" attribution="Tiles &copy; Esri" />
              <TileLayer url="https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}" attribution="Tiles &copy; Esri" />
              {showLandCover && wmsReady(landCover) && <WmsOverlay url={landCover!.url!} layers={landCover!.wmsLayers!} opacity={0.6} attribution={landCover?.attribution} />}
              {showSoil && wmsReady(soilLayer) && <WmsOverlay url={soilLayer!.url!} layers={soilLayer!.wmsLayers!} opacity={0.6} attribution={soilLayer?.attribution} />}
              <ClickPicker onPick={(lat, lng) => setAoi({ lat, lng })} />
              {aoi && (
                <Marker position={[aoi.lat, aoi.lng]} icon={pinIcon}>
                  <Popup>{aoi.label || 'Area of interest'}</Popup>
                </Marker>
              )}
              {aoi && <Rectangle bounds={[[aoi.lat - 0.15, aoi.lng - 0.15], [aoi.lat + 0.15, aoi.lng + 0.15]]} pathOptions={{ color: '#D8E66D', weight: 1, dashArray: '4 4', fillOpacity: 0 }} />}
            </MapContainer>
          </Card>
        </div>

        {/* Right: area profile */}
        <div className="space-y-3">
          <Card hover={false}>
            <div className="text-sm font-semibold mb-1">Area profile</div>
            <div className="text-[10px] text-[var(--text-tertiary)] mb-3">
              Each section states what its source measures and how far it applies. Missing information is shown as unavailable - never as a zero or a normal condition.
            </div>

            <div className="space-y-3">
              {/* Weather */}
              <div className="border border-[var(--border)] rounded-[var(--radius-sm)] p-3">
                <div className="text-xs font-semibold flex items-center gap-1.5 mb-1"><CloudSun size={13} className="text-[var(--emerald)]" /> Weather at this point</div>
                <div className="text-[9px] text-[var(--text-disabled)] uppercase mb-1.5">Observed now + model forecast · Open-Meteo</div>
                {weatherError && <div className="text-[11px] text-amber-500">{weatherError}</div>}
                {!weather && !weatherError && <div className="text-[11px] text-[var(--text-tertiary)]">Loading…</div>}
                {weather?.current && (
                  <>
                    <div className="text-[11px] text-[var(--text-secondary)]">
                      {weather.current.temperature_2m} °C · humidity {weather.current.relative_humidity_2m}% · wind {weather.current.wind_speed_10m} km/h · precip {weather.current.precipitation} mm
                    </div>
                    {weather.daily?.time && (
                      <div className="grid grid-cols-7 gap-1 mt-2">
                        {weather.daily.time.map((t: string, i: number) => (
                          <div key={t} className="text-center text-[9px] border border-[var(--border)] rounded p-1">
                            <div className="text-[var(--text-tertiary)]">{new Date(t).toLocaleDateString(undefined, { weekday: 'short' })}</div>
                            <div className="text-[var(--text-secondary)]">{Math.round(weather.daily.temperature_2m_max[i])}°</div>
                            <div className="text-[var(--text-disabled)]">{Math.round(weather.daily.temperature_2m_min[i])}°</div>
                            <div className="text-[var(--text-disabled)]">{weather.daily.precipitation_sum[i]} mm</div>
                          </div>
                        ))}
                      </div>
                    )}
                  </>
                )}
              </div>

              {/* Air quality */}
              <div className="border border-[var(--border)] rounded-[var(--radius-sm)] p-3">
                <div className="text-xs font-semibold flex items-center gap-1.5 mb-1"><Activity size={13} className="text-[var(--emerald)]" /> Air quality at this point</div>
                <div className="text-[9px] text-[var(--text-disabled)] uppercase mb-1.5">Model output (Open-Meteo / CAMS) · not a station measurement</div>
                {airError && <div className="text-[11px] text-amber-500">{airError}</div>}
                {!air && !airError && <div className="text-[11px] text-[var(--text-tertiary)]">Loading…</div>}
                {air?.current && (
                  <div className="text-[11px] text-[var(--text-secondary)]">
                    PM2.5 {air.current.pm2_5 ?? 'n/a'} µg/m³ · PM10 {air.current.pm10 ?? 'n/a'} µg/m³ · NO₂ {air.current.nitrogen_dioxide ?? 'n/a'} µg/m³ · O₃ {air.current.ozone ?? 'n/a'} µg/m³
                    {air.current.us_aqi != null && <span className="text-[var(--text-tertiary)]"> · US AQI {air.current.us_aqi} (Open-Meteo)</span>}
                  </div>
                )}
                <div className="text-[9px] text-[var(--text-disabled)] mt-1">Gridded model value for this coordinate - it does not describe a specific monitor or street-level exposure.</div>
              </div>

              {/* Regional persisted sources */}
              <div className="border border-[var(--border)] rounded-[var(--radius-sm)] p-3">
                <div className="text-xs font-semibold flex items-center gap-1.5 mb-1"><Satellite size={13} className="text-[var(--emerald)]" /> Persisted regional observations</div>
                <div className="text-[9px] text-[var(--text-disabled)] uppercase mb-1.5">Deployment region (Cairo) · stored evidence</div>
                {regional.length === 0 && <div className="text-[11px] text-[var(--text-tertiary)]">No persisted sources available.</div>}
                <div className="flex flex-wrap gap-1">
                  {regional.map(r => (
                    <span key={r.source_type} className="text-[9px] px-1.5 py-0.5 rounded-full border border-[var(--border)] text-[var(--text-tertiary)]">
                      {SOURCE_LABEL[r.source_type] || r.source_type} · {new Date(r.timestamp).toLocaleDateString()}
                    </span>
                  ))}
                </div>
                <div className="text-[9px] text-[var(--text-disabled)] mt-1">These products carry no station coordinates; they apply to the deployment region, not necessarily to this point.</div>
              </div>

              {/* Land & ecosystems */}
              <div className="border border-[var(--border)] rounded-[var(--radius-sm)] p-3">
                <div className="text-xs font-semibold flex items-center gap-1.5 mb-1"><Flame size={13} className="text-[var(--emerald)]" /> Land & ecosystems</div>
                <div className="text-[11px] text-[var(--text-secondary)]">
                  {showLandCover || showSoil
                    ? 'Overlay enabled on the map - inspect the classification visually.'
                    : 'Enable Land cover or Soil overlays on the map to inspect classifications for this area.'}
                </div>
                <div className="text-[9px] text-[var(--text-disabled)] mt-1">WMS imagery is visual only: no area percentages are calculated from rendered images.</div>
              </div>

              {/* Water */}
              <div className="border border-[var(--border)] rounded-[var(--radius-sm)] p-3">
                <div className="text-xs font-semibold flex items-center gap-1.5 mb-1"><Waves size={13} className="text-[var(--emerald)]" /> Water & land fluxes</div>
                <div className="text-[11px] text-[var(--text-secondary)]">
                  {intersectingFields.length > 0
                    ? `WaPOR water statistics are available through the registered field(s) near this point: ${intersectingFields.map(f => f.name).join(', ')}.`
                    : 'WaPOR water statistics are linked to registered fields only; no field intersects this area.'}
                </div>
                <div className="text-[9px] text-[var(--text-disabled)] mt-1">AETI = actual evapotranspiration (mm/day); RSM = relative soil moisture (%); NPP = net primary production. Different quantities - not interchangeable.</div>
              </div>

              {/* Fields */}
              <div className="border border-[var(--border)] rounded-[var(--radius-sm)] p-3">
                <div className="text-xs font-semibold flex items-center gap-1.5 mb-1"><Sprout size={13} className="text-[var(--emerald)]" /> Registered fields near this area</div>
                {intersectingFields.length === 0 && <div className="text-[11px] text-[var(--text-tertiary)]">None registered within ±0.15° of this point.</div>}
                <div className="space-y-1">
                  {intersectingFields.map(f => (
                    <div key={f.id} className="flex items-center justify-between text-[11px]">
                      <span>{f.name} <span className="text-[var(--text-disabled)]">({f.id})</span></span>
                      <span className="flex gap-2">
                        <a className="text-[var(--emerald)] hover:underline" href={`#/atlas?field=${encodeURIComponent(f.id)}`}>Atlas</a>
                        <a className="text-[var(--emerald)] hover:underline" href={`#/agriculture?field=${encodeURIComponent(f.id)}`}>Agriculture</a>
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              {/* Coverage summary */}
              <div className="border border-[var(--border)] rounded-[var(--radius-sm)] p-3">
                <div className="text-xs font-semibold mb-1.5">Coverage for this area</div>
                <div className="grid grid-cols-2 gap-1 text-[10px]">
                  {([
                    ['Weather (point)', !!weather],
                    ['Air quality (model)', !!air],
                    ['Regional sources', regional.length > 0],
                    ['Land cover (visual)', wmsReady(landCover)],
                    ['Soil (visual)', wmsReady(soilLayer)],
                    ['Water (field-linked)', intersectingFields.length > 0],
                    ['Satellite NDVI (processed)', intersectingFields.length > 0],
                    ['Registered fields', intersectingFields.length > 0],
                  ] as const).map(([label, ok]) => (
                    <div key={label} className="flex items-center gap-1.5">
                      <span className={`w-1.5 h-1.5 rounded-full ${ok ? 'bg-[var(--emerald)]' : 'bg-[var(--text-disabled)]'}`} />
                      <span className={ok ? 'text-[var(--text-secondary)]' : 'text-[var(--text-disabled)]'}>{label}{ok ? '' : ' · unavailable'}</span>
                    </div>
                  ))}
                </div>
                <div className="text-[9px] text-[var(--text-disabled)] mt-2">Unavailable means the information does not exist for this area - it is not a negative environmental result.</div>
              </div>
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}
