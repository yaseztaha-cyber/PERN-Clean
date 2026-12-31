import React, { useState, useEffect, useCallback } from 'react';
import { MapContainer, TileLayer, Marker, Popup, Circle } from 'react-leaflet';
import 'leaflet/dist/leaflet.css';
import L from 'leaflet';
import { apiClient } from '../lib/api-client';
import { fetchOpenAQData } from '../lib/openaq-service';
import { Pill, Btn, LoadingState } from '../components/ui';
import { PageBar, Section, Panel, Facts, EmptyNote, SearchField, Tag } from '../components/page-kit';
import { useI18n } from '../lib/i18n';
import { RefreshCw, Radio, Globe } from 'lucide-react';

delete (L.Icon.Default.prototype as any)._getIconUrl;
L.Icon.Default.mergeOptions({
  iconRetinaUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.7.1/images/marker-icon-2x.png',
  iconUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.7.1/images/marker-icon.png',
  shadowUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.7.1/images/marker-shadow.png',
});

interface SensorMarker {
  id: string;
  name: string;
  lat: number;
  lng: number;
  /** null = not reported (never conflated with a measured 0). */
  pm25: number | null;
  source: 'device' | 'openaq';
  status?: string;
  sensors?: Record<string, number>;
  firmware?: string;
}

const CITIES = ['Cairo', 'Alexandria', 'Giza', 'Aswan', 'Luxor'];

/** Pure source+search filter (exported for tests); combines, never replaces. */
export function filterRealSensors<T extends { source: string; name: string; id: string }>(list: T[], filter: string, query: string): T[] {
  const q = query.trim().toLowerCase();
  return list.filter(s => (filter === 'all' || s.source === filter))
    .filter(s => !q || `${s.name} ${s.id} ${s.source}`.toLowerCase().includes(q));
}

const cityCoords: Record<string, { lat: number; lng: number }> = {
  Cairo: { lat: 30.04, lng: 31.24 },
  Alexandria: { lat: 31.20, lng: 29.92 },
  Giza: { lat: 30.01, lng: 31.21 },
  Aswan: { lat: 24.09, lng: 32.90 },
  Luxor: { lat: 25.70, lng: 32.64 },
};

export default function RealSensorMap({ embedded = false }: { embedded?: boolean } = {}) {
  const { t } = useI18n();
  const [sensors, setSensors] = useState<SensorMarker[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [selectedSensor, setSelectedSensor] = useState<SensorMarker | null>(null);
  const [filter, setFilter] = useState<'all' | 'device' | 'openaq'>('all');
  const [query, setQuery] = useState('');

  const loadData = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);

    const allSensors: SensorMarker[] = [];

    // 1. Fetch real devices with coordinates + latest sensor readings
    try {
      const locations = await apiClient.getDeviceLocations();
      for (const d of locations as any[]) {
        if (d.lat == null || d.lng == null) continue; // Skip unlocated devices
        const pm25 = typeof d.latestReading?.pm25 === 'number' ? d.latestReading.pm25 : null;
        allSensors.push({
          id: d.id,
          name: d.name || d.id,
          lat: Number(d.lat),
          lng: Number(d.lng),
          pm25,
          source: 'device',
          status: d.status,
          sensors: d.latestReading || undefined,
          firmware: d.firmware || undefined,
        });
      }
    } catch { /* skip */ }

    // 2. Fetch OpenAQ city-level data
    for (const city of CITIES) {
      try {
        const data = await fetchOpenAQData(city);
        const coords = cityCoords[city];
        if (coords && data) {
          allSensors.push({
            id: `openaq-${city}`,
            name: `${city} (OpenAQ)`,
            lat: coords.lat,
            lng: coords.lng,
            pm25: typeof data.pm25 === 'number' ? data.pm25 : null,
            source: 'openaq',
          });
        }
      } catch { /* skip */ }
    }

    setSensors(allSensors);
    setLoading(false);
    setRefreshing(false);
  }, []);

  useEffect(() => { loadData(); }, [loadData]);

  const getMarkerColor = (pm25: number | null, source: string) => {
    if (pm25 == null) return '#6b7280'; // grey = not reported
    if (source === 'device') return '#3b82f6'; // blue for real devices (colour still PM2.5-scaled in list/detail)
    if (pm25 <= 12) return '#10b981';
    if (pm25 <= 25) return '#22c55e';
    if (pm25 <= 35) return '#eab308';
    return '#f97316';
  };

  const createIcon = (color: string, isDevice: boolean) => L.divIcon({
    className: '',
    html: isDevice
      ? `<div style="width:16px;height:16px;border-radius:50%;background:${color};border:2px solid white;box-shadow:0 1px 6px rgba(0,0,0,0.4);display:flex;align-items:center;justify-content:center;"><div style="width:6px;height:6px;border-radius:50%;background:white;"></div></div>`
      : `<div style="width:14px;height:14px;border-radius:50%;background:${color};border:2px solid white;box-shadow:0 1px 4px rgba(0,0,0,0.3);"></div>`,
    iconSize: isDevice ? [16, 16] : [14, 14],
    iconAnchor: isDevice ? [8, 8] : [7, 7],
  });

  const filtered = filterRealSensors(sensors, filter, query);

  // Clear a stale selection when the selected sensor is filtered out.
  useEffect(() => {
    if (selectedSensor && !filtered.some(s => s.id === selectedSensor.id)) setSelectedSensor(null);
  }, [filtered, selectedSensor]);
  const deviceCount = sensors.filter(s => s.source === 'device').length;
  const openaqCount = sensors.filter(s => s.source === 'openaq').length;

  // Map center
  const devices = sensors.filter(s => s.source === 'device');
  const center: [number, number] = devices.length > 0
    ? [devices.reduce((s, d) => s + d.lat, 0) / devices.length, devices.reduce((s, d) => s + d.lng, 0) / devices.length]
    : [30.04, 31.24];

  return (
    <div className="mx-auto max-w-[1500px]">
      {!embedded && (
        <PageBar
          eyebrow="Monitoring"
          title={t('realSensorMap.title', 'Real Sensor Map')}
          context={
            <>
              <span>{t('realSensorMap.devicesCount', '{count} devices', { count: deviceCount })}</span>
              <span aria-hidden>·</span>
              <span>{t('realSensorMap.openaqStations', '{count} OpenAQ stations', { count: openaqCount })}</span>
            </>
          }
          actions={
            <Btn variant="ghost" size="sm" onClick={() => loadData(true)} disabled={refreshing}>
              <RefreshCw size={14} className={refreshing ? 'animate-spin' : ''} /> {t('common.refresh', 'Refresh')}
            </Btn>
          }
        />
      )}

      {loading ? (
        <LoadingState label={t('realSensorMap.loading', 'Loading sensor locations…')} />
      ) : (
        <div className="mt-4 grid gap-4 lg:grid-cols-3">
          <div className="min-w-0 lg:col-span-2">
            <div className="h-[580px] overflow-hidden rounded-[8px] border border-[var(--border)]">
              <MapContainer center={center} zoom={devices.length > 0 ? 10 : 6} style={{ height: '100%', width: '100%' }}>
                <TileLayer attribution='&copy; OpenStreetMap' url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" />
                {filtered.map(sensor => (
                  <React.Fragment key={sensor.id}>
                    <Marker
                      position={[sensor.lat, sensor.lng]}
                      icon={createIcon(getMarkerColor(sensor.pm25, sensor.source), sensor.source === 'device')}
                      eventHandlers={{ click: () => setSelectedSensor(sensor) }}
                    >
                      <Popup>
                        <div style={{ fontFamily: 'system-ui' }}>
                          <div style={{ fontWeight: 600, fontSize: 14 }}>{sensor.name}</div>
                          {sensor.pm25 != null ? <div style={{ fontSize: 12 }}>PM2.5: <strong>{sensor.pm25.toFixed(1)}</strong> µg/m³</div> : <div style={{ fontSize: 12 }}>PM2.5: not reported</div>}
                          {sensor.source === 'openaq' && <div style={{ fontSize: 10, color: '#888' }}>City-level estimate plotted at city centroid — not a station point.</div>}
                          {sensor.status && <div style={{ fontSize: 11, color: sensor.status === 'online' ? '#10b981' : '#ef4444' }}>{t('realSensorMap.status', 'Status:')} {sensor.status}</div>}
                          {sensor.firmware && <div style={{ fontSize: 10, color: '#888' }}>{t('realSensorMap.fw', 'FW:')} {sensor.firmware}</div>}
                          <div style={{ fontSize: 10, color: '#888', marginTop: 4 }}>{t('realSensorMap.source', 'Source:')} {sensor.source}</div>
                          {sensor.sensors && Object.keys(sensor.sensors).length > 0 && (
                            <div style={{ fontSize: 10, borderTop: '1px solid #eee', paddingTop: 4, marginTop: 4 }}>
                              {Object.entries(sensor.sensors).slice(0, 5).map(([k, v]) => (
                                <div key={k}>{k}: <strong>{typeof v === 'number' ? v.toFixed(1) : v}</strong></div>
                              ))}
                            </div>
                          )}
                        </div>
                      </Popup>
                    </Marker>
                    <Circle
                      center={[sensor.lat, sensor.lng]}
                      radius={sensor.source === 'device' ? 12000 : 15000}
                      pathOptions={{
                        color: getMarkerColor(sensor.pm25, sensor.source),
                        fillColor: getMarkerColor(sensor.pm25, sensor.source),
                        fillOpacity: sensor.source === 'device' ? 0.2 : 0.12,
                        weight: sensor.source === 'device' ? 2 : 1,
                        dashArray: sensor.source === 'openaq' ? '5,5' : undefined,
                      }}
                    />
                  </React.Fragment>
                ))}
              </MapContainer>
            </div>
          </div>

          <aside aria-label="Sensor list" className="flex min-h-0 min-w-0 flex-col rounded-[8px] border border-[var(--border)] bg-[var(--surface)]">
            <div className="border-b border-[var(--border)] p-3">
              <SearchField className="w-full" label="Filter sensors" placeholder="Find a sensor" value={query} onChange={setQuery} />
              <div className="mt-2 flex gap-1" role="group" aria-label="Sensor source">
                {(['all', 'device', 'openaq'] as const).map(f => (
                  <button
                    key={f}
                    onClick={() => setFilter(f)}
                    aria-pressed={filter === f}
                    className={`flex items-center gap-1.5 rounded-[5px] px-2.5 py-1.5 text-xs font-medium transition ${
                      filter === f ? 'bg-[var(--emerald-dim)] text-[var(--emerald)]' : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {f === 'device' ? <Radio size={10} /> : f === 'openaq' ? <Globe size={10} /> : null}
                    {f === 'all' ? t('realSensorMap.filter.all', 'All') : f === 'device' ? t('realSensorMap.filter.devices', 'Devices') : 'OpenAQ'}
                  </button>
                ))}
                <span className="ms-auto self-center text-[10px] tabular-nums text-[var(--text-tertiary)]">Showing {filtered.length} of {sensors.length}</span>
              </div>
              {(filter !== 'all' || query.trim()) && (
                <button onClick={() => { setFilter('all'); setQuery(''); }} className="mt-1.5 text-[11px] text-[var(--emerald)] hover:underline">Clear filters</button>
              )}
              <div className="mt-1.5 text-[10px] leading-relaxed text-[var(--text-tertiary)]">
                Blue filled marker = PERN device; OpenAQ markers are city-level estimates at city centroids. Grey / — = PM2.5 not reported (not zero).
              </div>
            </div>

            <div className="max-h-[480px] flex-1 space-y-1 overflow-auto p-2">
              {filtered.length === 0 && (
                <div className="py-8 text-center text-sm text-[var(--text-tertiary)]">
                  {t('realSensorMap.noSensors', 'No sensors found.')} {filter === 'device' ? t('realSensorMap.deviceHint', 'Set device coordinates on the Map page first.') : ''}
                </div>
              )}
              {filtered.map(sensor => (
                <button
                  key={sensor.id}
                  onClick={() => setSelectedSensor(sensor)}
                  className={`flex w-full items-center justify-between gap-2 rounded-[6px] border px-3 py-2.5 text-start transition-all ${
                    selectedSensor?.id === sensor.id
                      ? 'border-[var(--emerald-glow)] bg-[var(--emerald-dim)]'
                      : 'border-transparent hover:bg-[var(--surface-hover)]'
                  }`}
                >
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium text-[var(--text-primary)]">{sensor.name}</span>
                    <span className="block truncate text-[10px] text-[var(--text-tertiary)]">
                      {sensor.source} • {sensor.lat.toFixed(3)}, {sensor.lng.toFixed(3)}
                    </span>
                    {sensor.sensors && (
                      <span className="mt-0.5 block truncate text-[10px] text-[var(--text-tertiary)]">
                        {Object.entries(sensor.sensors).slice(0, 3).map(([k, v]) => (
                          <span key={k} className="me-2">{k}: {typeof v === 'number' ? v.toFixed(1) : v}</span>
                        ))}
                      </span>
                    )}
                  </span>
                  <span className="shrink-0 text-end">
                    {sensor.pm25 != null ? (
                      <span className="block font-mono text-lg font-semibold" style={{ color: getMarkerColor(sensor.pm25, sensor.source) }}>
                        {sensor.pm25.toFixed(1)}
                      </span>
                    ) : (
                      <span className="block font-mono text-lg font-semibold text-[var(--text-tertiary)]">—</span>
                    )}
                    <span className="block text-[10px] text-[var(--text-tertiary)]">PM2.5</span>
                    {sensor.status && (
                      <Pill tone={sensor.status === 'online' ? 'emerald' : 'rose'} className="mt-0.5">
                        {sensor.status}
                      </Pill>
                    )}
                  </span>
                </button>
              ))}
            </div>
          </aside>
        </div>
      )}

      {selectedSensor && (
        <Section
          className="mt-10"
          title={t('realSensorMap.detailTitle', '{name} — Detail', { name: selectedSensor.name })}
          actions={<button className="btn btn-sm" onClick={() => setSelectedSensor(null)}>Close</button>}
          desc={`${selectedSensor.source} · ${selectedSensor.lat.toFixed(4)}, ${selectedSensor.lng.toFixed(4)}`}
        >
          <Facts items={[
            ['PM2.5', selectedSensor.pm25 != null ? `${selectedSensor.pm25.toFixed(1)} µg/m³` : 'not reported'],
            [t('realSensorMap.lat', 'Lat:'), selectedSensor.lat],
            [t('realSensorMap.lng', 'Lng:'), selectedSensor.lng],
            [t('realSensorMap.source', 'Source:'), <span key="src" className="text-[var(--emerald)]">{selectedSensor.source}</span>],
            selectedSensor.status ? [t('realSensorMap.status', 'Status:'), <Pill key="st" tone={selectedSensor.status === 'online' ? 'emerald' : 'rose'}>{selectedSensor.status}</Pill>] : null,
            selectedSensor.firmware ? ['Firmware', selectedSensor.firmware] : null,
          ]} />
          {selectedSensor.sensors && Object.keys(selectedSensor.sensors).length > 0 && (
            <div className="mt-5 border-t border-[var(--border)] pt-4">
              <div className="mb-2 text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--text-tertiary)]">{t('realSensorMap.allReadings', 'All Sensor Readings')}</div>
              <div className="grid grid-cols-2 gap-px overflow-hidden rounded-[8px] border border-[var(--border)] bg-[var(--border)] sm:grid-cols-4 md:grid-cols-6">
                {Object.entries(selectedSensor.sensors).map(([k, v]) => (
                  <div key={k} className="bg-[var(--bg-0)] p-2">
                    <div className="text-[10px] text-[var(--text-tertiary)]">{k}</div>
                    <div className="font-mono text-sm font-semibold text-[var(--text-primary)]">{typeof v === 'number' ? v.toFixed(1) : v}</div>
                  </div>
                ))}
              </div>
            </div>
          )}
          <div className="mt-3 flex flex-wrap gap-1.5">
            {selectedSensor.source === 'device'
              ? <Tag tone="mineral">PERN device (measured)</Tag>
              : <Tag tone="amber">OpenAQ city estimate (city centroid)</Tag>}
            <Tag>PM2.5 circles are indicative radius, not measured extent</Tag>
          </div>
        </Section>
      )}
    </div>
  );
}
