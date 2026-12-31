import { useState, useEffect, useCallback, useMemo } from 'react';
import { MapContainer, TileLayer, Marker, Popup, useMap } from 'react-leaflet';
import 'leaflet/dist/leaflet.css';
import L from 'leaflet';
import { Btn, Pill } from '../components/ui';
import { PageBar, Section, Panel, Facts, EmptyNote, Tag } from '../components/page-kit';
import { useI18n } from '../lib/i18n';
import { Globe, Satellite, MapPin, RefreshCw, Activity } from 'lucide-react';
import { apiClient } from '../lib/api-client';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, PieChart, Pie, Cell } from 'recharts';
import { ChartGrid, ChartTooltip, CHART_TICK } from '../components/charts';

delete (L.Icon.Default.prototype as any)._getIconUrl;
L.Icon.Default.mergeOptions({
  iconRetinaUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.7.1/images/marker-icon-2x.png',
  iconUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.7.1/images/marker-icon.png',
  shadowUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.7.1/images/marker-shadow.png',
});

interface VirtualSensor {
  id: string; name: string; latitude: number; longitude: number;
  source_type: string; parameters: string[];
  latest_values: Record<string, { value: number; unit: string }>;
  created_at: string; last_reading_at: string; active: boolean;
}

interface CoverageData {
  total_sensors: number; resolution: string; parameters: string[]; last_scan: string;
}

const SAT_PARAMS = [
  { key: 'no2', label: 'NO₂', unit: 'ppb', color: '#ef4444' },
  { key: 'o3', label: 'O₃', unit: 'ppb', color: '#f59e0b' },
  { key: 'so2', label: 'SO₂', unit: 'ppb', color: '#a855f7' },
  { key: 'co', label: 'CO', unit: 'ppb', color: '#3b82f6' },
  { key: 'ch4', label: 'CH₄', unit: 'ppb', color: '#22c55e' },
  { key: 'aerosol_index', label: 'Aerosol', unit: '', color: '#ec4899' },
];

const PIE_COLORS = ['#22c55e', '#06b6d4', '#a855f7', '#3b82f6', '#f59e0b'];

function MapBoundsUpdater({ sensors }: { sensors: VirtualSensor[] }) {
  const map = useMap();
  useEffect(() => {
    if (sensors.length > 0) {
      const bounds = L.latLngBounds(sensors.map(s => [Number(s.latitude), Number(s.longitude)]));
      map.fitBounds(bounds, { padding: [50, 50] });
    }
  }, [sensors, map]);
  return null;
}

export default function GlobalSensorsV3({ embedded = false }: { embedded?: boolean } = {}) {
  const { t } = useI18n();
  const [sensors, setSensors] = useState<VirtualSensor[]>([]);
  const [coverage, setCoverage] = useState<CoverageData | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [dropPinMode, setDropPinMode] = useState(false);

  const paramLabel = useCallback((p: { key: string; label: string }) =>
    p.key === 'aerosol_index' ? t('globalSensors.param.aerosol', 'Aerosol') : p.label,
  [t]);

  const loadData = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true); else setLoading(true);
    try {
      const [sensorList, cov] = await Promise.all([
        fetch('/api/v3/virtual-sensors').then(r => r.json()),
        fetch('/api/v3/virtual-sensors/coverage').then(r => r.json()),
      ]);
      setSensors(sensorList || []);
      setCoverage(cov || null);
    } catch {
      const devices = await apiClient.getDevices().catch(() => []);
      setSensors(devices.filter((d: any) => d.location_lat).map((d: any) => ({
        id: d.id, name: d.name || d.id, latitude: d.location_lat,
        longitude: d.location_lng, source_type: 'physical',
        parameters: ['pm25', 'pm10', 'no2'], latest_values: {},
        created_at: d.last_seen, last_reading_at: d.last_seen, active: true,
      })));
    }
    setLoading(false); setRefreshing(false);
  }, []);

  useEffect(() => { loadData(); }, [loadData]);

  const handleMapClick = async (e: any) => {
    if (!dropPinMode) return;
    const { lat, lng } = e.latlng;
    try {
      const sensor = await fetch('/api/v3/virtual-sensors', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ lat, lng, name: `Satellite Pin @ ${lat.toFixed(4)}, ${lng.toFixed(4)}` }),
      }).then(r => r.json());
      setSensors(prev => [...prev, sensor]);
      setDropPinMode(false);
    } catch { /* ignore */ }
  };

  const handleScan = async () => {
    try {
      const result = await fetch('/api/v3/virtual-sensors/schedule', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bounds: { north: 33, south: 29, east: 33, west: 29 }, interval: 360 }),
      }).then(r => r.json());
      if (result.sensors) setSensors(prev => [...prev, ...result.sensors]);
    } catch { /* ignore */ }
  };

  const getParamValue = (sensor: VirtualSensor, paramKey: string) => {
    return sensor.latest_values?.[paramKey]?.value;
  };

  const totalParams = sensors.reduce((acc, s) => {
    s.parameters?.forEach(p => { acc.add(p); });
    return acc;
  }, new Set<string>());

  const paramAvailData = useMemo(() => {
    const counts: Record<string, number> = {};
    sensors.forEach(s => {
      s.parameters?.forEach(p => {
        counts[p] = (counts[p] || 0) + 1;
      });
    });
    return Object.entries(counts).map(([key, count]) => {
      const meta = SAT_PARAMS.find(p => p.key === key);
      return { name: meta ? paramLabel(meta) : key, count, color: meta?.color || '#64748b' };
    }).sort((a, b) => b.count - a.count);
  }, [sensors, paramLabel]);

  const sourceDist = useMemo(() => {
    const counts: Record<string, number> = {};
    sensors.forEach(s => {
      const type = s.source_type || 'unknown';
      counts[type] = (counts[type] || 0) + 1;
    });
    return Object.entries(counts).map(([name, value], i) => ({
      name: name.charAt(0).toUpperCase() + name.slice(1),
      value,
      color: PIE_COLORS[i % PIE_COLORS.length],
    }));
  }, [sensors]);

  const paramCoverage = useMemo(() => {
    if (sensors.length === 0) return [];
    return SAT_PARAMS.map(p => {
      const count = sensors.filter(s => s.parameters?.includes(p.key)).length;
      return { ...p, percent: Math.round((count / sensors.length) * 100), count };
    });
  }, [sensors]);

  return (
    <div className="mx-auto max-w-[1400px]">
      {!embedded && (
        <PageBar
          eyebrow="Monitoring"
          title={t('globalSensors.title', 'Global Satellite Sensors (v3)')}
          context={
            <>
              <span>{coverage ? `${coverage.resolution} · ${t('globalSensors.parametersSuffix', '{count} parameters', { count: coverage.parameters.length })}` : t('globalSensors.subtitle.simulated', 'Sentinel-5P simulated data')}</span>
              <span aria-hidden>·</span>
              <span className="num">{sensors.length} sensors</span>
            </>
          }
          actions={
            <>
              <Btn variant="ghost" size="sm" loading={refreshing} onClick={() => loadData(true)} aria-label="Refresh"><RefreshCw size={14} /></Btn>
              <Btn variant={dropPinMode ? 'primary' : 'ghost'} size="sm" onClick={() => setDropPinMode(p => !p)}>
                <MapPin size={14} /> {dropPinMode ? t('globalSensors.cancelPin', 'Cancel Pin') : t('globalSensors.dropPin', 'Drop Pin')}
              </Btn>
              <Btn variant="ghost" size="sm" onClick={handleScan}>{t('globalSensors.scanRegion', 'Scan Region')}</Btn>
            </>
          }
        />
      )}

      <div className="relative mt-4 h-[500px] overflow-hidden rounded-[8px] border border-[var(--border)]">
        {loading ? (
          <div className="flex h-full items-center justify-center bg-[var(--bg-1)] text-sm text-[var(--text-tertiary)]">
            {t('globalSensors.loading', 'Loading satellite sensor data...')}
          </div>
        ) : (
          <MapContainer center={[30.5, 31.5]} zoom={5} className="h-full w-full" scrollWheelZoom={true}>
            <TileLayer url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" attribution="&copy; OpenStreetMap" />
            <MapBoundsUpdater sensors={sensors} />
            {dropPinMode && <MapClickHandler onClick={handleMapClick} />}
            {sensors.map(s => (
              <Marker key={s.id} position={[s.latitude, s.longitude]}
                icon={L.divIcon({
                  html: `<div style="background:#22c55e;width:12px;height:12px;border-radius:50%;border:2px solid #fff;box-shadow:0 2px 6px rgba(0,0,0,0.4)"></div>`,
                  className: '', iconSize: L.point(12, 12), iconAnchor: [6, 6],
                })}
              >
                <Popup>
                  <div style={{ minWidth: 180, fontSize: 12 }}>
                    <b>{s.name}</b><br />
                    <span style={{ color: '#22c55e' }}>{s.source_type}</span><br />
                    {SAT_PARAMS.filter(p => s.parameters?.includes(p.key)).map(p => (
                      <div key={p.key} style={{ display: 'flex', justifyContent: 'space-between', gap: 12, marginTop: 2 }}>
                        <span>{paramLabel(p)}:</span>
                        <span style={{ fontWeight: 600 }}>{getParamValue(s, p.key) ?? '—'} {p.unit}</span>
                      </div>
                    ))}
                    <div style={{ marginTop: 6, color: '#64748b', fontSize: 10 }}>
                      {new Date(s.last_reading_at).toLocaleString()}
                    </div>
                  </div>
                </Popup>
              </Marker>
            ))}
          </MapContainer>
        )}
        {dropPinMode && (
          <div className="absolute inset-x-3 bottom-3 z-[900] rounded-[6px] border border-[var(--emerald-glow)] bg-[var(--emerald-dim)] px-4 py-2 text-center text-sm text-[var(--emerald)]">
            {t('globalSensors.dropPinHint', 'Click anywhere on the map to create a virtual satellite sensor at that location')}
          </div>
        )}
      </div>

      {!loading && (
        <>
          <Facts className="mt-6" items={[
            [<span key="a" className="inline-flex items-center gap-1.5"><Globe size={13} />{t('globalSensors.stat.virtualSensors', 'Virtual Sensors')}</span>, sensors.length],
            [<span key="b" className="inline-flex items-center gap-1.5"><Satellite size={13} />{t('globalSensors.stat.resolution', 'Resolution')}</span>, `${coverage?.resolution?.split(' ')[0] || t('globalSensorsV3.na', 'N/A')} deg`],
            [<span key="c" className="inline-flex items-center gap-1.5"><Activity size={13} />{t('globalSensors.stat.parameters', 'Parameters')}</span>, totalParams.size],
            [<span key="d" className="inline-flex items-center gap-1.5"><RefreshCw size={13} />{t('globalSensors.stat.lastScan', 'Last Scan')}</span>, coverage?.last_scan ? new Date(coverage.last_scan).toLocaleTimeString() : '—'],
          ]} />

          <div className="mt-10 grid grid-cols-1 gap-x-12 gap-y-10 lg:grid-cols-3">
            <Section title={t('globalSensors.section.parameterAvailability', 'Parameter Availability')}>
              <Panel className="pt-4">
                {paramAvailData.length > 0 ? (
                  <ResponsiveContainer width="100%" height={180}>
                    <BarChart data={paramAvailData}>
                      <ChartGrid />
                      <XAxis dataKey="name" tick={CHART_TICK} axisLine={false} tickLine={false} />
                      <YAxis hide />
                      <Tooltip content={<ChartTooltip />} cursor={{ fill: 'var(--surface-hover)' }} />
                      <Bar dataKey="count" name={t('globalSensors.chart.count', 'Count')} radius={[4, 4, 0, 0]}>
                        {paramAvailData.map((entry, i) => <Cell key={i} fill={entry.color} />)}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                ) : (
                  <p className="py-8 text-center text-sm text-[var(--text-tertiary)]">{t('globalSensors.noParameterData', 'No parameter data')}</p>
                )}
              </Panel>
            </Section>

            <Section title={t('globalSensors.section.sourceDistribution', 'Source Distribution')}>
              <Panel>
                {sourceDist.length > 0 ? (
                  <div className="flex items-center gap-4">
                    <ResponsiveContainer width={120} height={120}>
                      <PieChart>
                        <Pie data={sourceDist} cx="50%" cy="50%" innerRadius={30} outerRadius={55} dataKey="value" paddingAngle={2}>
                          {sourceDist.map((cell, i) => <Cell key={i} fill={cell.color} />)}
                        </Pie>
                        <Tooltip content={<ChartTooltip />} />
                      </PieChart>
                    </ResponsiveContainer>
                    <div className="space-y-1.5 text-xs">
                      {sourceDist.map(d => (
                        <div key={d.name} className="flex items-center gap-2">
                          <span className="h-2 w-2 rounded-full" style={{ backgroundColor: d.color }} />
                          <span className="capitalize text-[var(--text-secondary)]">{d.name}</span>
                          <span className="font-medium text-[var(--text-primary)]">{d.value}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : (
                  <p className="py-8 text-center text-sm text-[var(--text-tertiary)]">{t('globalSensors.noSourceData', 'No source data')}</p>
                )}
              </Panel>
            </Section>

            <Section title={t('globalSensors.section.parameterCoverage', 'Parameter Coverage')}>
              <Panel>
                {paramCoverage.length > 0 && sensors.length > 0 ? (
                  <div className="space-y-3">
                    {paramCoverage.map(p => (
                      <div key={p.key}>
                        <div className="mb-1 flex items-center justify-between text-xs">
                          <span className="font-medium" style={{ color: p.color }}>{paramLabel(p)}</span>
                          <span className="text-[var(--text-tertiary)]">{p.count}/{sensors.length} · {p.percent}%</span>
                        </div>
                        <div className="h-1.5 overflow-hidden rounded-full bg-white/5">
                          <div className="h-full rounded-full transition-all duration-500" style={{ width: `${p.percent}%`, backgroundColor: p.color }} />
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="py-8 text-center text-sm text-[var(--text-tertiary)]">{t('globalSensors.noCoverageData', 'No coverage data')}</p>
                )}
              </Panel>
            </Section>
          </div>

          <Section title={t('globalSensors.section.satelliteVirtualSensors', 'Satellite Virtual Sensors')} desc="Every sensor with its stored parameters. Values come from the virtual-sensor service; missing parameters are shown as a dash.">
            {sensors.length === 0 ? (
              <EmptyNote title={t('globalSensors.emptyTitle', 'No virtual sensors yet')}>
                {t('globalSensors.empty', 'No virtual sensors yet. Click "{dropPin}" to add one, or "{scanRegion}" to auto-generate a grid.', {
                  dropPin: t('globalSensors.dropPin', 'Drop Pin'),
                  scanRegion: t('globalSensors.scanRegion', 'Scan Region'),
                })}
              </EmptyNote>
            ) : (
              <div className="grid grid-cols-1 gap-px overflow-hidden rounded-[8px] border border-[var(--border)] bg-[var(--border)] sm:grid-cols-2 lg:grid-cols-3">
                {sensors.map(s => (
                  <div key={s.id} className="bg-[var(--bg-0)] p-3">
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <span className="truncate text-sm font-medium text-[var(--text-primary)]">{s.name}</span>
                      <Pill tone="emerald">{s.source_type}</Pill>
                    </div>
                    <div className="font-mono text-xs text-[var(--text-tertiary)]">
                      {Number(s.latitude).toFixed(4)}, {Number(s.longitude).toFixed(4)}
                    </div>
                    <div className="mt-2 grid grid-cols-2 gap-1 text-xs">
                      {SAT_PARAMS.filter(p => s.parameters?.includes(p.key)).slice(0, 4).map(p => (
                        <div key={p.key} className="flex justify-between">
                          <span className="text-[var(--text-tertiary)]">{paramLabel(p)}</span>
                          <span className="font-mono" style={{ color: p.color }}>{getParamValue(s, p.key) ?? '—'}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
            <div className="mt-2 flex flex-wrap gap-1.5">
              <Tag tone="accent">{sensors.length} stored</Tag>
              <Tag>Sentinel-5P</Tag>
              <Tag tone="amber">pin and scan write to the service</Tag>
            </div>
          </Section>
        </>
      )}
    </div>
  );
}

function MapClickHandler({ onClick }: { onClick: (e: any) => void }) {
  const map = useMap();
  useEffect(() => {
    map.on('click', onClick);
    return () => { map.off('click', onClick); };
  }, [map, onClick]);
  return null;
}
