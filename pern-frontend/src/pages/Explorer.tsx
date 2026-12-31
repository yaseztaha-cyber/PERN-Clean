/**
 * Earth Explorer (/explorer)
 * --------------------------
 * Structural migration to the approved reference composition
 * (PERN-UI-Reference/src/pages/Earth.tsx):
 *   - the map is the page; the place search floats over it instead of
 *     sitting in a narrow column beside a small map
 *   - the area profile is a ruled Inspector with view tabs (Weather, Air,
 *     Persisted, Land & water, Fields, Coverage) instead of one long card
 *   - the seven-day forecast is a ruled week list with temperature bars
 *
 * Real PERN behaviour is unchanged: GET /environmental/latest,
 * GET /atlas/fields, GET /atlas/layers, WMS land-cover/soil overlays,
 * place search (Nominatim), map-click point profile, and every area-profile
 * state (weather, air quality, persisted regional readings, intersecting
 * fields, coverage).
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { PageBar, Facts, SearchField, TabBar, Tag } from '../components/page-kit';
import { PageIntro } from '../components/ux1/PageIntro';
import { apiClient } from '../lib/api-client';
import { MapContainer, TileLayer, Marker, Popup, Rectangle, useMap, useMapEvents } from 'react-leaflet';
import 'leaflet/dist/leaflet.css';
import L from 'leaflet';
import { MapPin, CloudSun, Activity, Satellite, Waves, Sprout, Flame } from 'lucide-react';

interface LocationResult { lat: number; lon: number; display_name: string; }
interface Field { id: string; name: string; geometry: any; crop_type: string; area_hectares: number; }
interface LatestReading { source_type: string; source_id: string; timestamp: string; parameters: Record<string, { value: number; unit?: string }>; }
interface AtlasLayer { id: string; name: string; vizType: string; url?: string; wmsLayers?: string; attribution: string; status: string; }

/** Persisted evidence row from GET /environmental/readings (server-filtered). */
export interface EvReading {
  id: number | string; source_type: string; geo_scope?: string | null;
  station_id?: string | null; station_name?: string | null;
  observed_at?: string | null; retrieved_at?: string | null; timestamp?: string | null;
  latitude?: number | null; longitude?: number | null;
  parameters?: Record<string, { value?: unknown; unit?: string } | number>;
  provenance?: string | null; is_simulated?: boolean;
}

export const EXPLORER_RADII = [0.05, 0.15, 0.5, 1.0] as const;
export const EXPLORER_DEFAULT_RADIUS = 0.15;
export const EXPLORER_SCOPES = ['point', 'station', 'area', 'raster', 'regional', 'global', 'unknown'] as const;

/** bbox = minLng,minLat,maxLng,maxLat (the /environmental/readings contract), clamped to valid ranges. */
export function bboxForAoi(lat: number, lng: number, radiusDeg: number): [number, number, number, number] {
  const r = Number.isFinite(radiusDeg) && radiusDeg > 0 ? radiusDeg : EXPLORER_DEFAULT_RADIUS;
  const clampLat = (v: number) => Math.max(-90, Math.min(90, v));
  const clampLng = (v: number) => Math.max(-180, Math.min(180, v));
  return [
    clampLng(lng - r), clampLat(lat - r),
    clampLng(lng + r), clampLat(lat + r),
  ];
}

/** Parse ?lat=&lng=&r= from the hash query; invalid values are ignored (returns null). */
export function parseAoiParams(params: URLSearchParams): { lat: number; lng: number; radius: number } | null {
  const latRaw = params.get('lat');
  const lngRaw = params.get('lng');
  // Number(null) === 0 and Number('') === 0, so check presence first:
  // a missing coordinate must never be treated as Null Island.
  if (latRaw === null || lngRaw === null || latRaw.trim() === '' || lngRaw.trim() === '') return null;
  const lat = Number(latRaw);
  const lng = Number(lngRaw);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
  if (lat === 0 && lng === 0) return null; // Null Island: ambiguous sentinel, never a real AOI here
  const rRaw = Number(params.get('r'));
  const radius = (EXPLORER_RADII as readonly number[]).includes(rRaw) ? rRaw : EXPLORER_DEFAULT_RADIUS;
  return { lat, lng, radius };
}

/** Build the /environmental/readings query from UI filter state (empty filters omitted). */
export function buildReadingsQuery(f: {
  source?: string; scope?: string; since?: string; until?: string; station?: string;
  bbox: [number, number, number, number]; limit?: number;
}): string {
  const q = new URLSearchParams();
  if (f.source) q.set('source', f.source);
  if (f.scope) q.set('scope', f.scope);
  const since = f.since ? new Date(f.since) : null;
  if (since && Number.isFinite(since.getTime())) q.set('since', since.toISOString());
  const until = f.until ? new Date(f.until) : null;
  if (until && Number.isFinite(until.getTime())) q.set('until', until.toISOString());
  if (f.station?.trim()) q.set('station', f.station.trim());
  q.set('bbox', f.bbox.map(v => v.toFixed(4)).join(','));
  q.set('limit', String(f.limit ?? 30));
  return q.toString();
}

const pinIcon = L.divIcon({
  className: '',
  html: '<div style="background:#D8E66D;width:14px;height:14px;border-radius:50%;border:2px solid #121613;box-shadow:0 0 6px rgba(0,0,0,.6)"></div>',
  iconSize: [14, 14],
  iconAnchor: [7, 7],
});

const SOURCE_LABEL: Record<string, string> = {
  waqi: 'WAQI', openaq: 'OpenAQ', sensor_community: 'Sensor.Community',
  nasa_firms: 'NASA FIRMS', sentinel_5p: 'Sentinel-5P', power: 'NASA POWER', cams: 'CAMS',
  open_meteo: 'Open-Meteo',
};

/** Pan/zoom the map to a newly selected area (Leaflet ignores later center props). */
function FlyTo({ lat, lng }: { lat: number; lng: number }) {
  const map = useMap();
  useEffect(() => {
    const zoom = Math.max(map.getZoom(), 9);
    map.flyTo([lat, lng], zoom, { duration: 0.8 });
  }, [lat, lng, map]);
  return null;
}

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
  const [searchParams, setSearchParams] = useSearchParams();
  const initialAoi = useMemo(() => parseAoiParams(searchParams), []); // read once: URL is write-synced below
  const [radius, setRadius] = useState<number>(initialAoi?.radius ?? EXPLORER_DEFAULT_RADIUS);
  const [aoi, setAoi] = useState<{ lat: number; lng: number; label?: string } | null>(
    initialAoi ? { lat: initialAoi.lat, lng: initialAoi.lng } : { lat: 30.0444, lng: 31.2357, label: 'Cairo (deployment region)' },
  );
  const [latText, setLatText] = useState(String(initialAoi?.lat ?? 30.0444));
  const [lngText, setLngText] = useState(String(initialAoi?.lng ?? 31.2357));
  const [coordError, setCoordError] = useState<string | null>(null);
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

  // Server-filtered persisted readings for the AOI (GET /environmental/readings:
  // source, scope, since/until on record timestamp, station, bbox — all applied
  // by the backend; bbox is derived from the selected point ± radius).
  const [evSource, setEvSource] = useState('');
  const [evScope, setEvScope] = useState('');
  const [evSince, setEvSince] = useState('');
  const [evUntil, setEvUntil] = useState('');
  const [evStation, setEvStation] = useState('');
  const [evReadings, setEvReadings] = useState<EvReading[]>([]);
  const [evLoading, setEvLoading] = useState(false);
  const [evError, setEvError] = useState<string | null>(null);
  const evBbox = useMemo(
    () => (aoi ? bboxForAoi(aoi.lat, aoi.lng, radius) : null),
    [aoi, radius],
  );

  // Keep the manual-coordinate inputs in sync with map/search selections.
  useEffect(() => {
    if (aoi) { setLatText(String(aoi.lat)); setLngText(String(aoi.lng)); setCoordError(null); }
  }, [aoi?.lat, aoi?.lng]);

  // URL-state: shareable investigation link (?lat=&lng=&r= in the hash query).
  useEffect(() => {
    if (!aoi) return;
    setSearchParams(prev => {
      const p = new URLSearchParams(prev);
      p.set('lat', String(aoi.lat)); p.set('lng', String(aoi.lng)); p.set('r', String(radius));
      return p;
    }, { replace: true });
  }, [aoi?.lat, aoi?.lng, radius, setSearchParams]);

  // Server-filtered readings (debounced for the free-text station filter).
  useEffect(() => {
    if (!evBbox) { setEvReadings([]); return; }
    let cancelled = false;
    const t = setTimeout(() => {
      setEvLoading(true); setEvError(null);
      const qs = buildReadingsQuery({ source: evSource, scope: evScope, since: evSince, until: evUntil, station: evStation, bbox: evBbox });
      apiClient.get<EvReading[]>(`/environmental/readings?${qs}`)
        .then(d => { if (!cancelled) setEvReadings(Array.isArray(d) ? d : []); })
        .catch((e: any) => { if (!cancelled) { setEvReadings([]); setEvError(e?.message || 'Persisted readings unavailable'); } })
        .finally(() => { if (!cancelled) setEvLoading(false); });
    }, 300);
    return () => { cancelled = true; clearTimeout(t); };
  }, [evBbox, evSource, evScope, evSince, evUntil, evStation]);

  const goToCoords = useCallback(() => {
    const lat = Number(latText.trim());
    const lng = Number(lngText.trim());
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) { setCoordError('Enter numeric latitude and longitude.'); return; }
    if (lat < -90 || lat > 90) { setCoordError('Latitude must be between -90 and 90.'); return; }
    if (lng < -180 || lng > 180) { setCoordError('Longitude must be between -180 and 180.'); return; }
    setAoi({ lat, lng });
  }, [latText, lngText]);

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
      setResults((Array.isArray(data) ? data : [])
        .map((d: any) => ({ lat: parseFloat(d.lat), lon: parseFloat(d.lon), display_name: d.display_name }))
        // Drop malformed/out-of-range geocodes instead of flying to NaN.
        .filter((r: any) => Number.isFinite(r.lat) && Number.isFinite(r.lon) && r.lat >= -90 && r.lat <= 90 && r.lon >= -180 && r.lon <= 180 && !(r.lat === 0 && r.lon === 0)));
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
    const a = bboxForAoi(aoi.lat, aoi.lng, radius);
    const box = { minLng: a[0], minLat: a[1], maxLng: a[2], maxLat: a[3] };
    return fields.filter(f => {
      const b = bboxOf(f.geometry);
      if (!b) return false;
      return b[0] <= box.maxLng && b[2] >= box.minLng && b[1] <= box.maxLat && b[3] >= box.minLat;
    });
  }, [aoi, fields, radius]);

  const landCover = atlasLayers.find(l => l.id === 'land-cover');
  const soilLayer = atlasLayers.find(l => l.id === 'soil-properties');
  const wmsReady = (l?: AtlasLayer) => !!(l && l.url && l.wmsLayers);

  const regional = useMemo(() => latest.filter(r => ['waqi', 'openaq', 'sensor_community', 'sentinel_5p', 'cams', 'nasa_firms', 'power'].includes(r.source_type)), [latest]);

  const chip = (on: boolean) => `rounded-full border px-2 py-1 text-[10px] transition-colors ${on ? 'border-accent bg-wash text-accent-text' : 'border-line text-ink-3 hover:text-ink'}`;

  return (
    <div className="mx-auto max-w-[1500px]">
      <PageBar
        eyebrow="Monitoring"
        title="Earth Explorer"
        context={<span>Investigate any geographic area - no agricultural field required</span>}
        actions={aoi ? <Tag tone="accent" className="num">{aoi.lat.toFixed(4)}, {aoi.lng.toFixed(4)}</Tag> : undefined}
      />
      <PageIntro
        question="What is happening at this place?"
        detail="Search for a place or click the map to set an area of interest. Then read the profile on the right: weather, air quality, persisted evidence, land/water layers, and nearby fields. This is the fastest way to investigate a location before opening a domain workspace."
        next={[
          { label: 'See domain evidence', to: '/observatory' },
          { label: 'Open agriculture fields', to: '/agriculture' },
        ]}
      />

      <div className="mt-4 flex flex-col gap-4 xl:flex-row xl:items-stretch">
        {/* Map surface with the floating place search */}
        <div className="relative h-[calc(100dvh-210px)] min-h-[540px] min-w-0 flex-1 overflow-hidden rounded-[8px] border border-line">
          <MapContainer center={[aoi?.lat ?? 30.0444, aoi?.lng ?? 31.2357]} zoom={10} style={{ height: '100%', width: '100%' }}>
            <TileLayer url="https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}" attribution="Tiles &copy; Esri" />
            <TileLayer url="https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}" attribution="Tiles &copy; Esri" />
            {showLandCover && wmsReady(landCover) && <WmsOverlay url={landCover!.url!} layers={landCover!.wmsLayers!} opacity={0.6} attribution={landCover?.attribution} />}
            {showSoil && wmsReady(soilLayer) && <WmsOverlay url={soilLayer!.url!} layers={soilLayer!.wmsLayers!} opacity={0.6} attribution={soilLayer?.attribution} />}
            <ClickPicker onPick={(lat, lng) => setAoi({ lat, lng })} />
            {aoi && <FlyTo lat={aoi.lat} lng={aoi.lng} />}
            {aoi && (
              <Marker position={[aoi.lat, aoi.lng]} icon={pinIcon}>
                <Popup>{aoi.label || 'Area of interest (selected point)'}</Popup>
              </Marker>
            )}
            {aoi && evBbox && <Rectangle bounds={[[evBbox[1], evBbox[0]], [evBbox[3], evBbox[2]]]} pathOptions={{ color: '#D8E66D', weight: 1, dashArray: '4 4', fillOpacity: 0 }} />}
          </MapContainer>

          <div className="absolute end-3 top-3 z-[900] w-[min(340px,calc(100%-24px))]">
            <div className="float p-3">
              <div className="mb-2 flex items-center gap-2 text-sm font-semibold text-ink"><MapPin size={14} /> Select an area</div>
              <div className="flex gap-2">
                <SearchField className="flex-1" label="Search a place" placeholder="Search a city or place…" value={query} onChange={setQuery} />
                <button onClick={search} disabled={searching} className="btn btn-primary btn-sm disabled:opacity-50">{searching ? '…' : 'Search'}</button>
              </div>
              {searchError && <div className="mt-1 text-[10px] text-[var(--ds-amber)]">{searchError}</div>}
              {results.length > 0 && (
                <div className="mt-2 max-h-[220px] space-y-1 overflow-y-auto">
                  {results.map((r, i) => (
                    <button key={i} onClick={() => { setAoi({ lat: r.lat, lng: r.lon, label: r.display_name }); setResults([]); setQuery(r.display_name); }}
                      className="w-full rounded-[5px] border border-line px-2 py-1.5 text-left text-[11px] text-ink-2 hover:border-accent hover:text-ink">
                      {r.display_name}
                    </button>
                  ))}
                </div>
              )}
              <div className="mt-2 text-[10px] text-ink-3">…or click anywhere on the map.</div>
              {aoi && (
                <div className="mt-2 text-[11px] text-ink-2">
                  <div className="flex items-center gap-1 truncate"><MapPin size={11} className="shrink-0 text-accent-text" /> {aoi.label || 'Selected point'}</div>
                  <div className="num mt-0.5 text-[10px] text-ink-3" dir="ltr">{aoi.lat.toFixed(4)}, {aoi.lng.toFixed(4)}</div>
                </div>
              )}
              <div className="mt-3 border-t border-line pt-2">
                <div className="mb-1 text-[10px] font-medium uppercase tracking-wider text-ink-3">Exact coordinates</div>
                <div className="flex gap-1.5">
                  <label className="flex-1 text-[10px] text-ink-3">Latitude
                    <input value={latText} onChange={e => setLatText(e.target.value)} inputMode="decimal" aria-label="Latitude" className="input mt-0.5 !h-8 w-full !text-xs" placeholder="-90 to 90" />
                  </label>
                  <label className="flex-1 text-[10px] text-ink-3">Longitude
                    <input value={lngText} onChange={e => setLngText(e.target.value)} inputMode="decimal" aria-label="Longitude" className="input mt-0.5 !h-8 w-full !text-xs" placeholder="-180 to 180" />
                  </label>
                  <button onClick={goToCoords} className="btn btn-sm self-end">Go</button>
                </div>
                {coordError && <div className="mt-1 text-[10px] text-[var(--ds-amber)]">{coordError}</div>}
                <div className="mt-2 text-[10px] font-medium uppercase tracking-wider text-ink-3">
                  Search radius ±{radius}° (~{Math.round(radius * 111)} km N–S)
                </div>
                <div className="mt-1 flex flex-wrap gap-1" role="group" aria-label="Search radius">
                  {EXPLORER_RADII.map(r => (
                    <button key={r} onClick={() => setRadius(r)} aria-pressed={radius === r}
                      className={`rounded-full border px-2 py-1 text-[10px] transition-colors ${radius === r ? 'border-accent bg-wash text-accent-text' : 'border-line text-ink-3 hover:text-ink'}`}>
                      ±{r}°
                    </button>
                  ))}
                </div>
                <p className="mt-1.5 text-[9px] leading-relaxed text-ink-3">
                  Pin = selected point (weather/air values apply at the pin). Dashed rectangle = ±radius search area used for persisted readings (bbox) and nearby-field matching — it is not a data-coverage extent.
                </p>
              </div>
              <div className="mt-3 flex flex-wrap gap-1.5">
                <button onClick={() => setShowLandCover(v => !v)} disabled={!wmsReady(landCover)} className={chip(showLandCover) + ' disabled:opacity-40'}>Land cover</button>
                <button onClick={() => setShowSoil(v => !v)} disabled={!wmsReady(soilLayer)} className={chip(showSoil) + ' disabled:opacity-40'}>Soil (Sand %)</button>
              </div>
            </div>
          </div>
        </div>

        {/* Area profile: ruled inspector with one view at a time */}
        <aside className="min-w-0 overflow-hidden rounded-[8px] border border-line bg-surface xl:h-[calc(100dvh-210px)] xl:min-h-[540px] xl:w-[380px] xl:shrink-0 xl:overflow-y-auto">
          <PageProfile
            aoi={aoi} radius={radius}
            weather={weather} weatherError={weatherError}
            air={air} airError={airError}
            regional={regional}
            evReadings={evReadings} evLoading={evLoading} evError={evError} evBbox={evBbox}
            evSource={evSource} evScope={evScope} evSince={evSince} evUntil={evUntil} evStation={evStation}
            onEvSource={setEvSource} onEvScope={setEvScope} onEvSince={setEvSince} onEvUntil={setEvUntil} onEvStation={setEvStation}
            onEvClear={() => { setEvSource(''); setEvScope(''); setEvSince(''); setEvUntil(''); setEvStation(''); }}
            intersectingFields={intersectingFields}
            showLandCover={showLandCover} showSoil={showSoil}
            landCoverReady={wmsReady(landCover)} soilReady={wmsReady(soilLayer)}
          />
        </aside>
      </div>
    </div>
  );
}

const fmtEvTime = (v?: string | null) => (v ? new Date(v).toLocaleString() : 'not recorded');
const fmtEvParam = (v: unknown): string => {
  if (typeof v === 'number') return String(v);
  if (v && typeof v === 'object') {
    const val = (v as { value?: unknown }).value;
    const unit = (v as { unit?: string }).unit;
    return `${val ?? '—'}${unit ? ` ${unit}` : ''}`;
  }
  return '—';
};

function PageProfile({
  aoi, radius, weather, weatherError, air, airError, regional, intersectingFields, showLandCover, showSoil, landCoverReady, soilReady,
  evReadings, evLoading, evError, evBbox, evSource, evScope, evSince, evUntil, evStation,
  onEvSource, onEvScope, onEvSince, onEvUntil, onEvStation, onEvClear,
}: {
  aoi: { lat: number; lng: number; label?: string } | null;
  radius: number;
  weather: any; weatherError: string | null;
  air: any; airError: string | null;
  regional: LatestReading[];
  evReadings: EvReading[]; evLoading: boolean; evError: string | null;
  evBbox: [number, number, number, number] | null;
  evSource: string; evScope: string; evSince: string; evUntil: string; evStation: string;
  onEvSource: (v: string) => void; onEvScope: (v: string) => void;
  onEvSince: (v: string) => void; onEvUntil: (v: string) => void; onEvStation: (v: string) => void;
  onEvClear: () => void;
  intersectingFields: Field[];
  showLandCover: boolean; showSoil: boolean;
  landCoverReady: boolean; soilReady: boolean;
}) {
  const [tab, setTab] = useState('weather');

  const Row = ({ icon, title, source, children }: { icon: React.ReactNode; title: string; source: string; children: React.ReactNode }) => (
    <div className="border-b border-line py-3.5 last:border-0">
      <div className="flex items-center gap-1.5 text-sm font-medium text-ink">{icon} {title}</div>
      <div className="mb-1.5 mt-0.5 text-[9px] uppercase tracking-wider text-ink-3">{source}</div>
      {children}
    </div>
  );

  const daily = weather?.daily;
  const hasDays = Array.isArray(daily?.time) && Array.isArray(daily?.temperature_2m_min) && Array.isArray(daily?.temperature_2m_max);
  const temps = hasDays ? [...daily.temperature_2m_min, ...daily.temperature_2m_max].filter((v: unknown) => v != null).map(Number).filter(Number.isFinite) : [];
  const dayLo = temps.length ? Math.min(...temps) : 0;
  const dayHi = temps.length ? Math.max(...temps) : 1;
  const p = (v: number) => ((v - dayLo) / (dayHi - dayLo || 1)) * 100;

  return (
    <>
      <div className="sticky top-0 z-10 border-b border-line bg-surface px-4 pt-3">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-md text-ink">Area profile</h2>
            <div className="num mt-0.5 truncate text-xs text-ink-3">
              {aoi ? `${aoi.label || 'Selected point'} · ${aoi.lat.toFixed(4)}, ${aoi.lng.toFixed(4)}` : 'No point selected'}
            </div>
          </div>
          <Tag>{intersectingFields.length} field{intersectingFields.length === 1 ? '' : 's'}</Tag>
        </div>
        <TabBar
          label="Area profile views"
          current={tab}
          onSelect={setTab}
          items={[
            { id: 'weather', label: 'Weather' },
            { id: 'air', label: 'Air' },
            { id: 'persisted', label: 'Persisted', count: evReadings.length },
            { id: 'land', label: 'Land & water' },
            { id: 'fields', label: 'Fields', count: intersectingFields.length },
            { id: 'coverage', label: 'Coverage' },
          ]}
        />
      </div>

      <div key={tab} className="anim-fade px-4 py-4">
        <p className="mb-2 text-xs text-ink-3">
          Each section states what its source measures and how far it applies. Missing information is shown as unavailable - never as a zero or a normal condition.
        </p>

        {tab === 'weather' && (
          <Row icon={<CloudSun size={13} className="text-accent-text" />} title="Weather at this point" source="Observed now + model forecast · Open-Meteo">
            {weatherError && <div className="text-[11px] text-[var(--ds-amber)]">{weatherError}</div>}
            {!weather && !weatherError && <div className="text-[11px] text-ink-3">Loading…</div>}
            {weather?.current && (
              <>
                <div className="flex items-end gap-3">
                  <span className="num text-3xl leading-none text-ink [font-weight:300]">
                    {weather.current.temperature_2m}<span className="text-sm text-ink-3"> °C</span>
                  </span>
                  <span className="pb-0.5 text-[11px] text-ink-2">
                    humidity {weather.current.relative_humidity_2m}%<br />
                    wind {weather.current.wind_speed_10m} km/h · precip {weather.current.precipitation} mm
                  </span>
                </div>
                {hasDays && (
                  <ul className="mt-3 border-t border-line">
                    {daily.time.map((t: string, i: number) => {
                      const lo = Number(daily.temperature_2m_min[i]);
                      const hi = Number(daily.temperature_2m_max[i]);
                      const rain = Number(daily.precipitation_sum[i]);
                      return (
                        <li key={t} className="num grid grid-cols-[52px_minmax(0,1fr)_58px] items-center gap-2 border-b border-line py-1.5 text-[10px] last:border-0">
                          <span className="text-ink">{new Date(t).toLocaleDateString(undefined, { weekday: 'short' })}</span>
                          <span className="flex items-center gap-1.5" dir="ltr">
                            <span className="w-6 text-end text-ink-3">{Math.round(lo)}°</span>
                            <span className="relative h-1 flex-1 rounded-full bg-deep">
                              <span className="absolute inset-y-0 rounded-full bg-accent-text" style={{ left: `${p(lo)}%`, right: `${100 - p(hi)}%` }} />
                            </span>
                            <span className="w-6 text-ink">{Math.round(hi)}°</span>
                          </span>
                          <span className="text-end text-ink-3">{Number.isFinite(rain) ? `${rain} mm` : 'n/a'}</span>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </>
            )}
          </Row>
        )}

        {tab === 'air' && (
          <Row icon={<Activity size={13} className="text-accent-text" />} title="Air quality at this point" source="Model output (Open-Meteo / CAMS) · not a station measurement">
            {airError && <div className="text-[11px] text-[var(--ds-amber)]">{airError}</div>}
            {!air && !airError && <div className="text-[11px] text-ink-3">Loading…</div>}
            {air?.current && (
              <>
                <div className="num text-3xl leading-none text-ink [font-weight:300]">
                  {air.current.pm2_5 ?? 'n/a'} <span className="text-sm text-ink-3">µg/m³ PM2.5</span>
                </div>
                <Facts
                  className="mt-3"
                  items={[
                    ['PM10', `${air.current.pm10 ?? 'n/a'} µg/m³`],
                    ['Nitrogen dioxide', `${air.current.nitrogen_dioxide ?? 'n/a'} µg/m³`],
                    ['Ozone', `${air.current.ozone ?? 'n/a'} µg/m³`],
                    ['US AQI', air.current.us_aqi != null ? `${air.current.us_aqi} (Open-Meteo)` : 'n/a'],
                  ]}
                />
              </>
            )}
            <div className="mt-1 text-[9px] text-ink-3">Gridded model value for this coordinate - it does not describe a specific monitor or street-level exposure.</div>
          </Row>
        )}

        {tab === 'persisted' && (
          <Row icon={<Satellite size={13} className="text-accent-text" />} title="Persisted readings in this area" source="Server-filtered stored evidence · /environmental/readings">
            <div className="space-y-1.5 text-[11px]">
              <div className="grid grid-cols-2 gap-1.5">
                <label>Source
                  <select value={evSource} onChange={e => onEvSource(e.target.value)} aria-label="Evidence source" className="input mt-0.5 !h-8 w-full !text-xs">
                    <option value="">All sources</option>
                    {Object.entries(SOURCE_LABEL).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
                  </select>
                </label>
                <label>Scope
                  <select value={evScope} onChange={e => onEvScope(e.target.value)} aria-label="Evidence scope" className="input mt-0.5 !h-8 w-full !text-xs">
                    <option value="">All scopes</option>
                    {EXPLORER_SCOPES.map(s => <option key={s} value={s}>{s}</option>)}
                  </select>
                </label>
                <label>Recorded from
                  <input type="datetime-local" value={evSince} onChange={e => onEvSince(e.target.value)} aria-label="Recorded from" className="input mt-0.5 !h-8 w-full !text-xs" />
                </label>
                <label>Recorded to
                  <input type="datetime-local" value={evUntil} onChange={e => onEvUntil(e.target.value)} aria-label="Recorded to" className="input mt-0.5 !h-8 w-full !text-xs" />
                </label>
              </div>
              <label className="block">Station (id or name)
                <input value={evStation} onChange={e => onEvStation(e.target.value)} aria-label="Station filter" placeholder="e.g. 92531" className="input mt-0.5 !h-8 w-full !text-xs" />
              </label>
              <div className="num text-[10px] text-ink-3" dir="ltr">
                bbox {evBbox ? evBbox.map(v => v.toFixed(4)).join(', ') : '—'} (point ±{radius}°)
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[10px] text-ink-3">
                  {evLoading ? 'Loading…' : `Showing ${evReadings.length} (limit 30, newest first)`}
                </span>
                {(evSource || evScope || evSince || evUntil || evStation) && (
                  <button onClick={onEvClear} className="text-[11px] text-accent-text hover:underline">Clear filters</button>
                )}
              </div>
            </div>
            {evError && <div className="mt-1 text-[11px] text-[var(--ds-amber)]">{evError}</div>}
            {!evError && !evLoading && evReadings.length === 0 && (
              <div className="text-[11px] text-ink-3">No persisted readings match this area and filters. Try a wider radius or clear filters — empty here means no stored record, not clean air/water.</div>
            )}
            <div className="mt-2 space-y-1.5">
              {evReadings.map(r => (
                <div key={String(r.id)} className="rounded-[5px] border border-line px-2 py-1.5 text-[11px]">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-medium text-ink">{SOURCE_LABEL[r.source_type] || r.source_type}</span>
                    {r.geo_scope && <span className="rounded-full border border-line px-1.5 py-px text-[9px] text-ink-3">{r.geo_scope}</span>}
                    {r.is_simulated && <span className="rounded-full border border-[var(--ds-amber)] px-1.5 py-px text-[9px] text-[var(--ds-amber)]">simulated</span>}
                    <span className="num ms-auto text-[9px] text-ink-3">
                      {r.latitude != null && r.longitude != null ? `${Number(r.latitude).toFixed(4)}, ${Number(r.longitude).toFixed(4)}` : 'no coordinates'}
                    </span>
                  </div>
                  <div className="mt-0.5 text-ink-3">
                    Station: {r.station_name || r.station_id || '—'}
                    {r.parameters && Object.keys(r.parameters).length > 0 && (
                      <> · {Object.entries(r.parameters).slice(0, 4).map(([k, v]) => `${k} ${fmtEvParam(v)}`).join(' · ')}</>
                    )}
                  </div>
                  <div className="num mt-0.5 grid grid-cols-[auto_1fr] gap-x-2 text-[9px] text-ink-3">
                    <span>Observed</span><span>{fmtEvTime(r.observed_at)}</span>
                    <span>Retrieved</span><span>{fmtEvTime(r.retrieved_at)}</span>
                    <span>Recorded</span><span>{fmtEvTime(r.timestamp)}</span>
                  </div>
                </div>
              ))}
            </div>
            <div className="mt-2 border-t border-line pt-2">
              <div className="text-[10px] font-medium uppercase tracking-wider text-ink-3">Regional context (unfiltered by area)</div>
              <div className="mt-1 flex flex-wrap gap-1">
                {regional.length === 0 && <span className="text-[11px] text-ink-3">No persisted sources available.</span>}
                {regional.map(r => (
                  <span key={r.source_type} className="rounded-full border border-line px-1.5 py-0.5 text-[9px] text-ink-3">
                    {SOURCE_LABEL[r.source_type] || r.source_type} · {new Date(r.timestamp).toLocaleDateString()}
                  </span>
                ))}
              </div>
              <div className="mt-1 text-[9px] text-ink-3">Latest-per-source products carry no station coordinates; they describe the deployment region, not necessarily this point. Scope states what each record actually is: station = provider station, regional = gridded/model product, point = located detection.</div>
            </div>
          </Row>
        )}

        {tab === 'land' && (
          <>
            <Row icon={<Flame size={13} className="text-accent-text" />} title="Land & ecosystems" source="ESA WorldCover · SoilGrids (WMS imagery)">
              <div className="text-[11px] text-ink-2">
                {showLandCover || showSoil
                  ? 'Overlay enabled on the map - inspect the classifications visually.'
                  : 'Enable Land cover or Soil overlays on the map to inspect classifications for this area.'}
              </div>
              <div className="mt-1 text-[9px] text-ink-3">WMS imagery is visual only: no area percentages are calculated from rendered images.</div>
            </Row>
            <Row icon={<Waves size={13} className="text-accent-text" />} title="Water & land fluxes" source="WaPOR v3 · linked to registered fields">
              <div className="text-[11px] text-ink-2">
                {intersectingFields.length > 0
                  ? `WaPOR water statistics are available through the registered field(s) near this point: ${intersectingFields.map(f => f.name).join(', ')}.`
                  : 'WaPOR water statistics are linked to registered fields only; no field intersects this area.'}
              </div>
              <div className="mt-1 text-[9px] text-ink-3">AETI = actual evapotranspiration (mm/day); RSM = relative soil moisture (%); NPP = net primary production. Different quantities - not interchangeable.</div>
            </Row>
          </>
        )}

        {tab === 'fields' && (
          <Row icon={<Sprout size={13} className="text-accent-text" />} title="Registered fields near this area" source="PERN field register">
            {intersectingFields.length === 0 && <div className="text-[11px] text-ink-3">None registered within ±{radius}° of this point.</div>}
            <div className="space-y-1">
              {intersectingFields.map(f => (
                <div key={f.id} className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="min-w-0 truncate text-ink-2">{f.name} <span className="text-ink-3">({f.id})</span></span>
                  <span className="flex shrink-0 gap-2">
                    <a className="text-accent-text hover:underline" href={`#/atlas?field=${encodeURIComponent(f.id)}`}>Atlas</a>
                    <a className="text-accent-text hover:underline" href={`#/agriculture?field=${encodeURIComponent(f.id)}`}>Agriculture</a>
                  </span>
                </div>
              ))}
            </div>
          </Row>
        )}

        {tab === 'coverage' && (
          <Row icon={<MapPin size={13} className="text-accent-text" />} title="Coverage for this area" source={aoi ? `${aoi.lat.toFixed(4)}, ${aoi.lng.toFixed(4)}` : 'no point selected'}>
            <div className="grid grid-cols-2 gap-1 text-[10px]">
              {([
                ['Weather (point)', !!weather],
                ['Air quality (model)', !!air],
                ['Regional sources', regional.length > 0],
                ['Land cover (visual)', landCoverReady],
                ['Soil (visual)', soilReady],
                ['Water (field-linked)', intersectingFields.length > 0],
                ['Satellite NDVI (field-linked only)', intersectingFields.length > 0],
                ['Registered fields', intersectingFields.length > 0],
              ] as const).map(([label, ok]) => (
                <div key={label} className="flex items-center gap-1.5">
                  <span className={`h-1.5 w-1.5 rounded-full ${ok ? 'bg-accent-text' : 'bg-[var(--text-disabled)]'}`} />
                  <span className={ok ? 'text-ink-2' : 'text-ink-3'}>{label}{ok ? '' : ' · unavailable'}</span>
                </div>
              ))}
            </div>
            <div className="mt-2 text-[9px] text-ink-3">Unavailable means the information does not exist for this area - it is not a negative environmental result.</div>
          </Row>
        )}

        <div className="border-t border-line px-1 pt-3">
          <div className="text-[10px] uppercase tracking-wider text-ink-3">Next</div>
          <div className="mt-2 flex flex-wrap gap-3 text-xs">
            <a className="link" href="#/observatory">Evidence & sources</a>
            <a className="link" href="#/agriculture">Agriculture fields</a>
            <a className="link" href="#/alerts">Alerts</a>
          </div>
        </div>
      </div>
    </>
  );
}
