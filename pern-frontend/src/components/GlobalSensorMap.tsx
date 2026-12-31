import { useEffect, useState, useMemo, useCallback } from 'react';
import { MapContainer, TileLayer, useMap } from 'react-leaflet';
import 'leaflet/dist/leaflet.css';
import L from 'leaflet';
import 'leaflet.markercluster';
import 'leaflet.markercluster/dist/MarkerCluster.css';
import 'leaflet.markercluster/dist/MarkerCluster.Default.css';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, PieChart, Pie, Cell } from 'recharts';
import { ChartTooltip, CHART_TICK } from './charts';
import { ResponsiveTable } from './ResponsiveTable';
import { Card, StatCard, Pill, SectionTitle, Btn } from './ui';
import ProvenanceBadge from './ProvenanceBadge';
import { Activity, Thermometer, Wind, CloudRain, Radio, Droplets, RefreshCw } from 'lucide-react';
import { fetchSensorCommunityData } from '../lib/sensor-community-service';
import { fetchOpenAQData } from '../lib/openaq-service';
import { apiClient } from '../lib/api-client';
import { useI18n } from '../lib/i18n';

delete (L.Icon.Default.prototype as any)._getIconUrl;
L.Icon.Default.mergeOptions({
  iconRetinaUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.7.1/images/marker-icon-2x.png',
  iconUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.7.1/images/marker-icon.png',
  shadowUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.7.1/images/marker-shadow.png',
});

interface SensorPoint {
  id: string; name: string; lat: number; lng: number;
  source: 'device' | 'community' | 'openaq';
  pm25: number | null; pm10: number | null; no2: number | null;
  temperature: number | null; humidity: number | null;
  lastSeen: string | null;
}

interface WindPoint {
  lat: number; lng: number; speed: number; direction: number;
}

const PM25_COLOR = (v: number | null) => v === null ? '#6b7280' : v > 100 ? '#ef4444' : v > 50 ? '#f59e0b' : '#22c55e';

/** Escape external sensor names before injecting them into Leaflet popup HTML. */
export function escapePopupHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** Index of the forecast hour covering `now` (Open-Meteo hourly arrays); falls back to first. */
export function pickWindHourIndex(times: string[], now: Date = new Date()): number {
  const t = now.getTime();
  let idx = times.findIndex(x => new Date(x).getTime() <= t);
  if (idx < 0) return 0;
  // findIndex gives first <= now; walk to the last hour that has started.
  while (idx + 1 < times.length && new Date(times[idx + 1]).getTime() <= t) idx += 1;
  return idx;
}

/** Display value for an average: never a misleading 0 when no sensor reported the parameter. */
export function avgDisplay(vals: number[], digits = 0): string {
  if (!vals.length) return '—';
  const m = vals.reduce((a, b) => a + b, 0) / vals.length;
  return digits ? m.toFixed(digits) : String(Math.round(m));
}
/** Usable marker coordinates: finite, in range, non-blank, not Null Island.
 *  Valid 0 latitude/longitude (equator / prime meridian) must be kept —
 *  a truthiness check (`lat && lng`) would silently drop those sensors. */
export function hasValidCoords(lat: unknown, lng: unknown): boolean {
  if (lat === null || lat === undefined || lng === null || lng === undefined) return false;
  if (typeof lat === 'string' && lat.trim() === '') return false;
  if (typeof lng === 'string' && lng.trim() === '') return false;
  const la = Number(lat); const lo = Number(lng);
  if (!Number.isFinite(la) || !Number.isFinite(lo)) return false;
  if (la < -90 || la > 90 || lo < -180 || lo > 180) return false;
  if (la === 0 && lo === 0) return false;
  return true;
}

const PIE_COLORS = ['#22c55e', '#f59e0b', '#6b7280'];
const SOURCE_TONES: Record<string, 'emerald' | 'cyan' | 'slate'> = { device: 'emerald', community: 'cyan', openaq: 'slate' };
const SOURCE_LABELS: Record<string, string> = { device: 'Device', community: 'Sensor.Community', openaq: 'OpenAQ' };

const CITIES = [
  { name: 'Cairo', lat: 30.04, lng: 31.24 },
  { name: 'Alexandria', lat: 31.20, lng: 29.92 },
  { name: 'Giza', lat: 30.01, lng: 31.21 },
  { name: 'London', lat: 51.51, lng: -0.13 },
  { name: 'Paris', lat: 48.86, lng: 2.35 },
  { name: 'Berlin', lat: 52.52, lng: 13.41 },
];

function WindArrows({ data, visible }: { data: WindPoint[]; visible: boolean }) {
  const map = useMap();
  useEffect(() => {
    if (!visible || !data.length) return;
    const group = L.layerGroup();
    data.forEach(p => {
      const rad = p.direction * Math.PI / 180;
      const len = Math.min(p.speed * 3000, 30000);
      const endLat = p.lat + (len / 111000) * Math.cos(rad);
      const cosLat = Math.cos(p.lat * Math.PI / 180);
      const safeCos = Math.abs(cosLat) < 1e-6 ? 1e-6 : cosLat; // poles: avoid Infinity longitude
      const endLng = p.lng + (len / (111000 * safeCos)) * Math.sin(rad);
      L.polyline([[p.lat, p.lng], [endLat, endLng]], {
        color: '#34d399', weight: 1.5, opacity: 0.6
      }).addTo(group);
      L.circleMarker([endLat, endLng], {
        radius: 3, color: '#34d399', fillColor: '#34d399', fillOpacity: 0.8
      }).addTo(group);
    });
    group.addTo(map);
    return () => { group.remove(); };
  }, [data, visible, map]);
  return null;
}

function SensorCluster({ sensors }: { sensors: SensorPoint[] }) {
  const map = useMap();
  useEffect(() => {
    const mcg = L.markerClusterGroup({
      chunkedLoading: true, maxClusterRadius: 60,
      iconCreateFunction: (c) => {
        const count = c.getChildCount();
        const color = count > 10 ? '#ef4444' : count > 5 ? '#f59e0b' : '#22c55e';
        return L.divIcon({
          html: `<div style="background:${color};color:#fff;border-radius:50%;width:40px;height:40px;display:flex;align-items:center;justify-content:center;font-weight:bold;font-size:14px;border:2px solid rgba(255,255,255,0.3)">${count}</div>`,
          className: '', iconSize: L.point(40, 40),
        });
      },
    });
    sensors.forEach(s => {
      const color = PM25_COLOR(s.pm25);
      const borderColor = s.source === 'device' ? '#3b82f6' : s.source === 'openaq' ? '#a78bfa' : '#22c55e';
      const icon = L.divIcon({
        html: `<div style="background:${color};width:14px;height:14px;border-radius:50%;border:2px solid ${borderColor};box-shadow:0 2px 4px rgba(0,0,0,0.3)"></div>`,
        className: '', iconSize: L.point(14, 14), iconAnchor: [7, 7],
      });
      const m = L.marker([s.lat, s.lng], { icon });
      const rows = [
        s.pm25 != null ? `PM2.5: ${s.pm25} µg/m³` : 'PM2.5: not reported',
        s.pm10 != null ? `PM10: ${s.pm10} µg/m³` : null,
        s.no2 != null ? `NO₂: ${s.no2}` : null,
        s.temperature != null ? `Temp: ${s.temperature} °C` : null,
        s.humidity != null ? `Humidity: ${s.humidity} %` : null,
      ].filter(Boolean).join('<br/>');
      const seen = s.lastSeen ? `<br/>Last seen: ${escapePopupHtml(new Date(s.lastSeen).toLocaleString())}` : '<br/>Last seen: not reported';
      m.bindPopup(`<div><b>${escapePopupHtml(s.name)}</b><br/>${rows}<br/>Source: ${escapePopupHtml(SOURCE_LABELS[s.source] || s.source)} (${s.lat.toFixed(4)}, ${s.lng.toFixed(4)})${seen}${s.source === 'openaq' ? '<br/>City-level estimate at city centroid, not a station point.' : ''}</div>`);
      mcg.addLayer(m);
    });
    map.addLayer(mcg);
    return () => { map.removeLayer(mcg); };
  }, [sensors, map]);
  return null;
}

function HeatLayer({ sensors }: { sensors: SensorPoint[] }) {
  const map = useMap();
  useEffect(() => {
    const group = L.layerGroup();
    sensors.forEach(s => {
      if (s.pm25 != null) {
        const r = Math.min(s.pm25 * 150, 500000);
        L.circle([s.lat, s.lng], { radius: r, color: PM25_COLOR(s.pm25), fillColor: PM25_COLOR(s.pm25), fillOpacity: 0.12 }).addTo(group);
      }
    });
    group.addTo(map);
    return () => { group.remove(); };
  }, [sensors, map]);
  return null;
}

export default function GlobalSensorMap() {
  const { t } = useI18n();
  const [sensors, setSensors] = useState<SensorPoint[]>([]);
  const [wind, setWind] = useState<WindPoint[]>([]);
  const [windTime, setWindTime] = useState<string | null>(null);
  const [filter, setFilter] = useState<string>('all');
  const [search, setSearch] = useState('');
  const [showWind, setShowWind] = useState(false);
  const [showHeat, setShowHeat] = useState(true);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const loadData = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);

    const all: SensorPoint[] = [];

    // 1. Fetch own devices from backend (if available)
    try {
      const devices = await apiClient.getDevices();
      for (const d of devices) {
        if (hasValidCoords(d.location_lat, d.location_lng)) {
          all.push({
            id: d.id || `dev-${all.length}`,
            name: d.name || d.id || `Device ${all.length + 1}`,
            lat: Number(d.location_lat),
            lng: Number(d.location_lng),
            source: 'device',
            pm25: d.pm25 ?? null,
            pm10: d.pm10 ?? null,
            no2: d.no2 ?? null,
            temperature: d.temperature ?? null,
            humidity: d.humidity ?? null,
            lastSeen: d.last_seen || null,
          });
        }
      }
    } catch { /* no own devices */ }

    // 2. Fetch Sensor.Community data (open citizen sensors)
    try {
      const community = await fetchSensorCommunityData('DE');
      for (const r of community) {
        if (hasValidCoords(r.latitude, r.longitude)) {
          all.push({
            id: `sc-${all.length}`,
            name: r.location || `Community Sensor ${all.length + 1}`,
            lat: r.latitude,
            lng: r.longitude,
            source: 'community',
            pm25: r.pm25,
            pm10: r.pm10,
            no2: null,
            temperature: r.temperature,
            humidity: r.humidity,
            lastSeen: r.timestamp,
          });
        }
      }
    } catch { /* community unavailable */ }

    // 3. Fetch OpenAQ city-level air quality
    for (const city of CITIES) {
      try {
        const data = await fetchOpenAQData(city.name);
        if (data && (data.pm25 != null || data.no2 != null)) {
          all.push({
            id: `oa-${city.name}`,
            name: `${city.name} (OpenAQ)`,
            lat: city.lat,
            lng: city.lng,
            source: 'openaq',
            pm25: data.pm25,
            pm10: null,
            no2: data.no2,
            temperature: null,
            humidity: null,
            lastSeen: data.timestamp,
          });
        }
      } catch { /* skip */ }
    }

    setSensors(all);
    setLoading(false);
    setRefreshing(false);
  }, []);

  useEffect(() => { loadData(); }, [loadData]);

  // Fetch wind from Open-Meteo (real, free, no key needed).
  // Render as a deterministic grid around the queried point (not random positions).
  useEffect(() => {
    fetch('https://api.open-meteo.com/v1/forecast?latitude=30.5&longitude=31.5&hourly=wind_speed_10m,wind_direction_10m&forecast_days=1')
      .then(r => r.json())
      .then((d: any) => {
        if (!d?.hourly?.time?.length) return;
        const hi = pickWindHourIndex(d.hourly.time);
        setWindTime(d.hourly.time[hi]);
        const speed = Number(d.hourly.wind_speed_10m?.[hi] ?? 5);
        const direction = Number(d.hourly.wind_direction_10m?.[hi] ?? 180);
        const offsets = [-0.6, -0.2, 0.2, 0.6];
        const pts: WindPoint[] = [];
        offsets.forEach((dLat) => offsets.forEach((dLng) => {
          pts.push({ lat: 30.5 + dLat, lng: 31.5 + dLng, speed, direction });
        }));
        setWind(pts);
      })
      .catch(() => {});
  }, []);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return sensors.filter(s => {
      if (filter !== 'all' && s.source !== filter) return false;
      if (!q) return true;
      return `${s.name} ${s.id} ${s.source}`.toLowerCase().includes(q);
    });
  }, [sensors, filter, search]);
  const counts = useMemo(() => ({
    all: sensors.length,
    device: sensors.filter(s => s.source === 'device').length,
    community: sensors.filter(s => s.source === 'community').length,
    openaq: sensors.filter(s => s.source === 'openaq').length,
  }), [sensors]);

  // Stats reflect the currently displayed (filtered) set so filter changes
  // actually change the numbers the user sees.
  const sensorsWithPM25 = filtered.filter(s => s.pm25 != null);

  const avgPM25 = useMemo(() => avgDisplay(sensorsWithPM25.map(s => s.pm25!)), [sensorsWithPM25]);
  const avgPM10 = useMemo(() => avgDisplay(filtered.filter(s => s.pm10 != null).map(s => s.pm10!)), [filtered]);
  const avgNO2 = useMemo(() => avgDisplay(filtered.filter(s => s.no2 != null).map(s => s.no2!)), [filtered]);
  const avgTemp = useMemo(() => avgDisplay(filtered.filter(s => s.temperature != null).map(s => s.temperature!), 1), [filtered]);
  const avgHumidity = useMemo(() => avgDisplay(filtered.filter(s => s.humidity != null).map(s => s.humidity!)), [filtered]);

  const aqiDist = useMemo(() => {
    const good = sensorsWithPM25.filter(s => s.pm25! <= 50).length;
    const moderate = sensorsWithPM25.filter(s => s.pm25! > 50 && s.pm25! <= 100).length;
    const unhealthy = sensorsWithPM25.filter(s => s.pm25! > 100).length;
    return [
      { name: 'Good (0-50)', value: good, fill: '#22c55e' },
      { name: 'Moderate (51-100)', value: moderate, fill: '#f59e0b' },
      { name: 'Unhealthy (>100)', value: unhealthy, fill: '#ef4444' },
    ].filter(d => d.value > 0);
  }, [sensorsWithPM25]);

  const sourceDist = useMemo(() => {
    const fc = {
      device: filtered.filter(s => s.source === 'device').length,
      community: filtered.filter(s => s.source === 'community').length,
      openaq: filtered.filter(s => s.source === 'openaq').length,
    };
    return (['device', 'community', 'openaq'] as const).filter(k => fc[k] > 0).map((k, i) => ({
      name: SOURCE_LABELS[k], value: fc[k], color: PIE_COLORS[i],
    }));
  }, [filtered]);

  const tableData = useMemo(() => filtered.map(s => ({
    ...s,
    pm25Display: s.pm25 != null ? `${s.pm25}` : '—',
    pm10Display: s.pm10 != null ? `${s.pm10}` : '—',
    no2Display: s.no2 != null ? `${s.no2}` : '—',
    tempDisplay: s.temperature != null ? `${s.temperature}°C` : '—',
    humidityDisplay: s.humidity != null ? `${s.humidity}%` : '—',
    lastSeenDisplay: s.lastSeen ? new Date(s.lastSeen).toLocaleString() : '—',
  })), [filtered]);

  const sourceDistTotal = filtered.length || 1;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">{t('globalMap.title', 'Map')}</h2>
          <p className="text-xs text-slate-500">{sensors.length} sensors · {wind.length} wind data points{windTime ? ` (Open-Meteo hour starting ${new Date(windTime).toLocaleString()}, single grid point shown as deterministic 4×4 grid)` : ''}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Btn variant="ghost" size="sm" loading={refreshing} onClick={() => loadData(true)}>
            <RefreshCw size={14} />
          </Btn>
          <label className="flex items-center gap-1.5 text-xs text-slate-300 cursor-pointer">
            <input type="checkbox" checked={showHeat} onChange={e => setShowHeat(e.target.checked)} className="accent-emerald-500" />
            {t('globalMap.heat', 'Heat')}
          </label>
          <label className="flex items-center gap-1.5 text-xs text-slate-300 cursor-pointer">
            <input type="checkbox" checked={showWind} onChange={e => setShowWind(e.target.checked)} className="accent-emerald-500" />
            {t('globalMap.wind', 'Wind')}
          </label>
          <div className="w-px h-5 bg-white/10 mx-1" />
          {(['all','device','community','openaq'] as const).map(f => (
            <button key={f} onClick={() => setFilter(f)}
              className={`px-3 py-1 rounded-full text-xs font-medium capitalize transition ${
                f === filter ? 'bg-emerald-500 text-white' : 'bg-white/5 text-slate-300 hover:bg-white/10'
              }`}>
              {f === 'device' ? t('globalMap.filter.devices', 'Devices') : f === 'community' ? t('globalMap.filter.community', 'Community') : f === 'openaq' ? t('globalMap.filter.openaq', 'OpenAQ') : t('globalMap.filter.all', 'All')} ({counts[f]})
            </button>
          ))}
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t('globalMap.search', 'Search sensors...')}
            aria-label={t('globalMap.search', 'Search sensors')}
            className="ml-2 min-w-[180px] rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-xs text-slate-200 placeholder:text-slate-500 outline-none focus:border-emerald-500/30"
          />
          {(filter !== 'all' || search.trim()) && (
            <button
              onClick={() => { setFilter('all'); setSearch(''); }}
              className="px-3 py-1 rounded-full text-xs border border-white/10 bg-white/5 text-slate-400 hover:bg-white/10"
            >
              {t('common.clear', 'Clear')}
            </button>
          )}
          <span className="text-[10px] text-slate-500">
            {t('globalMap.showing', 'Showing {shown} of {total}', { shown: filtered.length, total: sensors.length })}
          </span>
        </div>
      </div>

      <div className="relative h-[600px] rounded-2xl overflow-hidden border border-white/10">
        {loading ? (
          <div className="h-full flex items-center justify-center bg-slate-900 text-slate-400">{t('globalMap.loading', 'Loading real sensor data from open sources...')}</div>
        ) : (
          <>
            <MapContainer center={[30.5, 31.5]} zoom={5} className="h-full w-full" scrollWheelZoom={true}>
              <TileLayer url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" attribution="&copy; OpenStreetMap" />
              {showHeat && <HeatLayer sensors={filtered} />}
              {showWind && <WindArrows data={wind} visible={showWind} />}
              <SensorCluster sensors={filtered} />
            </MapContainer>
            {filtered.length === 0 && (
              <div className="pointer-events-none absolute inset-0 z-[500] flex items-center justify-center">
                <div className="rounded-lg border border-white/10 bg-slate-950/85 px-4 py-3 text-center text-sm text-slate-300 shadow-lg">
                  {t('globalMap.noMatches', 'No sensors match the current filters.')}
                  <div className="mt-1 text-xs text-slate-500">{t('globalMap.noMatchesHint', 'Clear the filter or search to see all sensors.')}</div>
                </div>
              </div>
            )}
          </>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-500">
        <span>Marker fill = PM2.5: <span style={{ color: '#22c55e' }}>●</span> ≤50 <span style={{ color: '#f59e0b' }}>●</span> 51–100 <span style={{ color: '#ef4444' }}>●</span> &gt;100 <span style={{ color: '#6b7280' }}>●</span> not reported (µg/m³)</span>
        <span>Border = source: blue Device, purple OpenAQ (city centroid), green Sensor.Community</span>
        <span>Heat circles scale with PM2.5 (indicative, not measured extent)</span>
      </div>

      {!loading && (
        <>
          {sensors.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
              {t('globalMap.avgBasis', 'Averages combine:')}
              {counts.device > 0 && <ProvenanceBadge value="measured" source={t('globalMap.ownDevices', 'Own Devices')} />}
              {(counts.community + counts.openaq) > 0 && <ProvenanceBadge value="external_observation" source={t('globalMap.externalSources', 'Sensor.Community + OpenAQ')} />}
            </div>
          )}
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
            <StatCard label="Total Sources" value={filtered.length} accent="emerald" icon={<Radio size={18} />} />
            <StatCard label="Avg PM2.5" value={avgPM25} unit="µg/m³" accent="amber" icon={<Wind size={18} />} />
            <StatCard label="Avg PM10" value={avgPM10} unit="µg/m³" accent="violet" icon={<CloudRain size={18} />} />
            <StatCard label="Avg NO₂ (unit varies by source)" value={avgNO2} unit="" accent="rose" icon={<Activity size={18} />} />
            <StatCard label="Avg Temp" value={avgTemp} unit="°C" accent="rose" icon={<Thermometer size={18} />} />
            <StatCard label="Avg Humidity" value={avgHumidity} unit="%" accent="blue" icon={<Droplets size={18} />} />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <Card className="p-4 lg:col-span-2">
              <SectionTitle>{t('globalMap.sensorReadings', 'Sensor Readings')}</SectionTitle>
              <div className="text-xs text-slate-500 mb-3">
                {t('globalMap.dataSources', 'Data sources:')} <Pill tone="emerald">{t('globalMap.ownDevices', 'Own Devices')}</Pill> <Pill tone="cyan">{t('globalMap.sensorCommunity', 'Sensor.Community')}</Pill> <Pill tone="slate">OpenAQ</Pill>
              </div>
              <ResponsiveTable
                columns={[
                  { key: 'name', header: 'Sensor', render: (r: any) => <span className="font-medium text-sm">{r.name}</span> },
                  { key: 'source', header: 'Source', render: (r: any) => <Pill tone={SOURCE_TONES[r.source] || 'slate'}>{SOURCE_LABELS[r.source]}</Pill> },
                  { key: 'pm25Display', header: 'PM2.5', render: (r: any) => <span style={{ color: PM25_COLOR(r.pm25) }} className="font-mono">{r.pm25Display}</span> },
                  { key: 'pm10Display', header: 'PM10', className: 'hidden md:table-cell', render: (r: any) => <span className="font-mono">{r.pm10Display}</span> },
                  { key: 'no2Display', header: 'NO₂', className: 'hidden lg:table-cell', render: (r: any) => <span className="font-mono">{r.no2Display}</span> },
                  { key: 'tempDisplay', header: 'Temp', className: 'hidden lg:table-cell' },
                  { key: 'humidityDisplay', header: 'Humidity', className: 'hidden lg:table-cell' },
                  { key: 'lastSeenDisplay', header: 'Last Seen', className: 'hidden xl:table-cell text-xs text-slate-400' },
                ]}
                data={tableData}
                renderCard={(r: any) => (
                  <div className="p-3 space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="font-medium text-sm">{r.name}</span>
                      <Pill tone={SOURCE_TONES[r.source]}>{SOURCE_LABELS[r.source]}</Pill>
                    </div>
                    <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs">
                      <span>PM2.5: <span className="font-mono" style={{ color: PM25_COLOR(r.pm25) }}>{r.pm25Display}</span></span>
                      <span>PM10: <span className="font-mono">{r.pm10Display}</span></span>
                      <span>NO₂: <span className="font-mono">{r.no2Display}</span></span>
                      <span>Temp: {r.tempDisplay}</span>
                      <span>Humidity: {r.humidityDisplay}</span>
                      <span className="text-slate-500">{r.lastSeenDisplay}</span>
                    </div>
                  </div>
                )}
              />
            </Card>

            <div className="space-y-4">
              <Card className="p-4">
                <SectionTitle>AQI Distribution (PM2.5)</SectionTitle>
                <ResponsiveContainer width="100%" height={180}>
                  <BarChart data={aqiDist.length ? aqiDist : [{ name: 'No data', value: 1, fill: '#374151' }]}>
                    <XAxis dataKey="name" tick={CHART_TICK} axisLine={false} tickLine={false} />
                    <YAxis hide />
                    <Tooltip content={<ChartTooltip />} />
                    <Bar dataKey="value" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </Card>

              <Card className="p-4">
                <SectionTitle>{t('globalMap.dataSourcesTitle', 'Data Sources')}</SectionTitle>
                <div className="flex items-center gap-4">
                  <ResponsiveContainer width={120} height={120}>
                    <PieChart>
                      <Pie data={sourceDist} cx="50%" cy="50%" innerRadius={30} outerRadius={55} dataKey="value" paddingAngle={2}>
                        {sourceDist.map((_, i) => <Cell key={i} fill={PIE_COLORS[i]} />)}
                      </Pie>
                      <Tooltip content={<ChartTooltip />} />
                    </PieChart>
                  </ResponsiveContainer>
                  <div className="space-y-2 text-xs">
                    {sourceDist.map((s, i) => (
                      <div key={s.name} className="flex items-center gap-2">
                        <span className="w-2 h-2 rounded-full" style={{ backgroundColor: PIE_COLORS[i] }} />
                        <span className="text-slate-400">{s.name}</span>
                        <span className="font-medium">{s.value}</span>
                        <span className="text-slate-500">({Math.round((s.value / sourceDistTotal) * 100)}%)</span>
                      </div>
                    ))}
                  </div>
                </div>
              </Card>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
