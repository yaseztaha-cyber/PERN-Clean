import { useState, useEffect, useCallback } from 'react';
import { MapContainer, TileLayer, useMap } from 'react-leaflet';
import 'leaflet/dist/leaflet.css';
import L from 'leaflet';
import { Btn } from '../components/ui';
import { PageBar, TabBar, Facts, EmptyNote } from '../components/page-kit';
import { PageIntro } from '../components/ux1/PageIntro';
import { useI18n } from '../lib/i18n';
import { msToKmh } from '../lib/units';
import { Navigation, AlertTriangle, RefreshCw } from 'lucide-react';

interface TrajectoryPoint {
  hour: number; lat: number; lng: number; concentration: number;
}

interface TrajectoryData {
  origin: { lat: number; lng: number };
  pollutant: string;
  trajectory: TrajectoryPoint[];
}

interface WindForecast {
  latitude: number; longitude: number;
  hourly: { hour: number; wind_speed: number; wind_direction: number; temperature: number }[];
}

interface PlumeEvent {
  id: string; source_lat: number; source_lon: number;
  pollutant: string; severity: string;
  trajectory_path: TrajectoryPoint[];
  affected_regions: string[];
  detected_at: string;
}

/** Parse the free-text plume origin; null when blank/non-numeric/out-of-range/Null Island. */
export function parsePlumeOrigin(latText: string, lngText: string): { lat: number; lng: number } | null {
  if (latText.trim() === '' || lngText.trim() === '') return null;
  const lat = Number(latText); const lng = Number(lngText);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
  if (lat === 0 && lng === 0) return null;
  return { lat, lng };
}

/** Keep only trajectory points with usable coordinates, so bounds/polyline never see NaN. */
export function validTrajectoryPoints(points: TrajectoryPoint[] | undefined | null): TrajectoryPoint[] {
  if (!Array.isArray(points)) return [];
  return points.filter(p => Number.isFinite(p.lat) && Number.isFinite(p.lng) && p.lat >= -90 && p.lat <= 90 && p.lng >= -180 && p.lng <= 180);
}

function TrajectoryLayer({ data }: { data: TrajectoryData | null }) {
  const { t } = useI18n();
  const map = useMap();
  useEffect(() => {
    const validPoints = validTrajectoryPoints(data?.trajectory);
    if (!data || !validPoints.length) return;
    const group = L.layerGroup();
    const coords = validPoints.map(p => [p.lat, p.lng] as [number, number]);

    L.polyline(coords, { color: '#ef4444', weight: 2, opacity: 0.6, dashArray: '5, 5' }).addTo(group);
    L.circleMarker([data.origin.lat, data.origin.lng], {
      radius: 8, color: '#ef4444', fillColor: '#ef4444', fillOpacity: 0.8,
    }).addTo(group).bindPopup(t('plumeMap.originPopup', 'Origin: {pollutant}', { pollutant: data.pollutant }));

    validPoints.filter(p => p.hour % 3 === 0).forEach(p => {
      const radius = Math.max(3, p.concentration / 10);
      L.circleMarker([p.lat, p.lng], {
        radius, color: '#f59e0b', fillColor: '#f59e0b', fillOpacity: 0.3,
      }).addTo(group).bindPopup(t('plumeMap.hourPopup', 'Hour {hour}: {concentration}% conc.', { hour: p.hour, concentration: p.concentration }));
    });

    group.addTo(map);
    const bounds = L.latLngBounds(coords);
    map.fitBounds(bounds, { padding: [30, 30] });
    return () => { group.remove(); };
  }, [data, map, t]);
  return null;
}

function PlumeMarkers({ events }: { events: PlumeEvent[] }) {
  const { t } = useI18n();
  const map = useMap();
  useEffect(() => {
    if (!events.length) return;
    const group = L.layerGroup();
    events.filter(ev => Number.isFinite(ev.source_lat) && Number.isFinite(ev.source_lon) && ev.source_lat >= -90 && ev.source_lat <= 90 && ev.source_lon >= -180 && ev.source_lon <= 180 && !(ev.source_lat === 0 && ev.source_lon === 0)).forEach(ev => {
      L.circleMarker([ev.source_lat, ev.source_lon], {
        radius: 10, color: ev.severity === 'critical' ? '#ef4444' : '#f59e0b',
        fillColor: ev.severity === 'critical' ? '#ef4444' : '#f59e0b', fillOpacity: 0.4,
      }).addTo(group).bindPopup(t('plumeMap.plumePopup', 'Plume: {pollutant} ({severity})', { pollutant: ev.pollutant, severity: ev.severity }));
    });
    group.addTo(map);
    return () => { group.remove(); };
  }, [events, map, t]);
  return null;
}

export default function PlumeMap({ embedded = false }: { embedded?: boolean } = {}) {
  const { t } = useI18n();
  const [trajectory, setTrajectory] = useState<TrajectoryData | null>(null);
  const [events, setEvents] = useState<PlumeEvent[]>([]);
  const [windData, setWindData] = useState<WindForecast | null>(null);
  const [loading, setLoading] = useState(true);
  const [originLat, setOriginLat] = useState('30.5');
  const [originLng, setOriginLng] = useState('31.5');
  const [pollutant, setPollutant] = useState('PM2.5');

  const loadData = useCallback(async (calcTrajectory = true) => {
    setLoading(true);
    try {
      const [wind, plumeEvents] = await Promise.all([
        fetch(`/api/v3/wind/forecast?lat=30.5&lng=31.5`).then(async r => {
          const data = await r.json();
          return data && data.hourly ? data : null;
        }),
        fetch(`/api/v3/wind/plume-events`).then(async r => {
          const data = await r.json();
          return Array.isArray(data) ? data : (data?.events || []);
        }),
      ]);
      setWindData(wind || null);
      setEvents(plumeEvents || []);
      if (calcTrajectory) {
        const origin = parsePlumeOrigin(originLat, originLng);
        if (!origin) { setTrajectory(null); }
        else {
          const qs = new URLSearchParams({ lat: String(origin.lat), lng: String(origin.lng), pollutant, hours: '24' });
          const traj = await fetch(`/api/v3/wind/trajectory?${qs.toString()}`).then(r => r.json());
          setTrajectory(traj || null);
        }
      }
    } catch { /* fallback */ }
    setLoading(false);
  }, [originLat, originLng, pollutant]);

  useEffect(() => { loadData(); }, [loadData]);

  const handleCalculate = () => loadData(true);
  const [tab, setTab] = useState<'wind' | 'events' | 'trajectory'>('wind');
  const tabItems = [
    { id: 'wind', label: t('plumeMap.windForecast', 'Wind Forecast'), count: windData?.hourly?.slice(0, 24).length },
    { id: 'events', label: t('plumeMap.activePlumeEvents', 'Active Plume Events'), count: events.length },
    { id: 'trajectory', label: t('plumeMap.trajectoryStats', 'Trajectory Stats') },
  ];

  return (
    <div className="mx-auto max-w-[1400px]">
      {!embedded && (
        <>
          <PageBar
            eyebrow="Monitoring"
            title={t('plumeMap.title', 'Plume Tracker')}
            context={<span>{t('plumeMap.subtitle', 'Wind trajectory & pollution transport simulation')}</span>}
            actions={<Btn variant="ghost" size="sm" onClick={() => loadData(false)} aria-label="Refresh plume data"><RefreshCw size={14} /></Btn>}
          />
          <PageIntro
            question="Where could pollution spread from a source?"
            detail="Use the plume view to explore dispersion from a selected point. Treat this as a modeled scenario, then confirm with real sensor readings and alerts before taking action."
            next={[{ label: 'Check real sensor readings', to: '/sensors' }, { label: 'Review alerts', to: '/alerts' }, { label: 'Investigate on Earth Explorer', to: '/explorer' }]}
          />
        </>
      )}

      <div className="mt-6">
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <label htmlFor="plume-lat" className="mb-1 block text-[10px] uppercase tracking-wider text-[var(--text-tertiary)]">{t('plumeMap.latitude', 'Latitude')}</label>
            <input id="plume-lat" value={originLat} onChange={e => setOriginLat(e.target.value)}
              className="h-[34px] w-24 rounded-[6px] border border-[var(--border-hover)] bg-[var(--surface)] px-3 text-sm text-[var(--text-primary)]" />
          </div>
          <div>
            <label htmlFor="plume-lng" className="mb-1 block text-[10px] uppercase tracking-wider text-[var(--text-tertiary)]">{t('plumeMap.longitude', 'Longitude')}</label>
            <input id="plume-lng" value={originLng} onChange={e => setOriginLng(e.target.value)}
              className="h-[34px] w-24 rounded-[6px] border border-[var(--border-hover)] bg-[var(--surface)] px-3 text-sm text-[var(--text-primary)]" />
          </div>
          <div>
            <label htmlFor="plume-pollutant" className="mb-1 block text-[10px] uppercase tracking-wider text-[var(--text-tertiary)]">{t('plumeMap.pollutant', 'Pollutant')}</label>
            <select id="plume-pollutant" value={pollutant} onChange={e => setPollutant(e.target.value)}
              className="h-[34px] rounded-[6px] border border-[var(--border-hover)] bg-[var(--surface)] px-3 text-sm text-[var(--text-primary)]">
              <option>PM2.5</option><option>PM10</option><option>NO2</option><option>SO2</option>
            </select>
          </div>
          <Btn variant="primary" size="sm" onClick={handleCalculate}>
            <Navigation size={14} /> {t('plumeMap.calculateTrajectory', 'Calculate Trajectory')}
          </Btn>
        </div>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="relative h-[min(70dvh,640px)] min-h-[380px] overflow-hidden rounded-[8px] border border-line">
          {loading ? (
            <div className="flex h-full items-center justify-center bg-deep text-sm text-ink-3">{t('plumeMap.loading', 'Loading plume data...')}</div>
          ) : (
            <MapContainer center={[30.5, 31.5]} zoom={6} className="h-full w-full" scrollWheelZoom={true}>
              <TileLayer url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" attribution="&copy; OpenStreetMap" />
              <TrajectoryLayer data={trajectory} />
              <PlumeMarkers events={events} />
            </MapContainer>
          )}
          <div className="float pointer-events-none absolute bottom-3 start-3 z-[805] px-3 py-2 text-xs text-ink-2">
            {trajectory
              ? <><span className="num">{trajectory.trajectory.length}</span> {t('plumeMap.pointsSuffix', 'trajectory points')} · {trajectory.pollutant}</>
              : t('plumeMap.noTrajectory', 'No trajectory calculated yet')}
            {events.length > 0 && <> · <span className="num">{events.length}</span> {t('plumeMap.eventsSuffix', 'plume events')}</>}
          </div>
        </div>

        {/* Inspector: one tabbed detail column instead of three stacked sections. */}
        <aside className="min-w-0 overflow-hidden rounded-[8px] border border-line bg-surface" aria-label={t('plumeMap.details', 'Plume details')}>
          <TabBar label={t('plumeMap.details', 'Plume details')} current={tab} onSelect={(id) => setTab(id as typeof tab)} items={tabItems} />
          <div className="max-h-[560px] overflow-y-auto p-4">
            {tab === 'wind' && (
              windData ? (
                <div>
                  {windData.hourly?.slice(0, 24).map(h => (
                    <div key={h.hour} className="flex items-baseline justify-between gap-2 border-b border-line py-1.5 text-xs text-ink-2 last:border-0">
                      <span className="num text-ink-3">+{h.hour}h</span>
                      <span className="num">{msToKmh(h.wind_speed).toFixed(1)} km/h</span>
                      <span className="num">{h.wind_direction}°</span>
                      <span className="num text-ink-3">{h.temperature}°C</span>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-sm text-ink-3">{t('plumeMap.noForecast', 'No forecast data')}</p>
              )
            )}

            {tab === 'events' && (
              events.length === 0 ? (
                <p className="text-sm text-ink-3">{t('plumeMap.noActivePlumes', 'No active plumes')}</p>
              ) : (
                <ul>
                  {events.map(ev => (
                    <li key={ev.id} className="border-b border-line py-2.5 text-xs last:border-0">
                      <div className="flex items-center gap-2">
                        <AlertTriangle size={12} className={ev.severity === 'critical' ? 'text-alert' : 'text-[var(--ds-amber)]'} />
                        <span className="font-medium text-ink">{ev.pollutant}</span>
                        <span className="text-ink-3">{ev.severity}</span>
                      </div>
                      <div className="mt-1 text-ink-3">
                        {Number(ev.source_lat).toFixed(2)}°, {Number(ev.source_lon).toFixed(2)}° · {ev.affected_regions?.join(', ')}
                      </div>
                    </li>
                  ))}
                </ul>
              )
            )}

            {tab === 'trajectory' && (
              trajectory ? (
                <Facts items={[
                  [t('plumeMap.origin', 'Origin'), `${Number(trajectory.origin.lat).toFixed(2)}°, ${Number(trajectory.origin.lng).toFixed(2)}°`],
                  [t('plumeMap.pollutant', 'Pollutant'), trajectory.pollutant],
                  [t('plumeMap.trajectoryPoints', 'Trajectory Points'), trajectory.trajectory.length],
                  [t('plumeMap.maxConcentration', 'Max Concentration'), `${Math.max(...trajectory.trajectory.map(p => p.concentration))}%`],
                  [t('plumeMap.affectedAreaRadius', 'Affected Area Radius'), `~${Math.round(Math.max(...trajectory.trajectory.map(p => Math.abs(p.lat - trajectory.origin.lat))) * 111)} km`],
                ]} />
              ) : (
                <EmptyNote title={t('plumeMap.calculateHint', 'Calculate trajectory')}>Set an origin and pollutant, then calculate to see the wind path.</EmptyNote>
              )
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
