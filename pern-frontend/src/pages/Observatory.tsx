import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { PageHeader, Card, Pill, LoadingState } from '../components/ui';
import { apiClient } from '../lib/api-client';
import { Activity, Satellite, CloudSun, MapPin, Sprout, Waves, Flame, Compass } from 'lucide-react';

interface SourceSummary { source_type: string; readings: number; first_at: string | null; last_at: string | null; }
interface RegistryRow { id: number; name: string; type: string; country: string; active: boolean; last_fetch: string | null; }
interface LatestReading { source_type: string; source_id: string; timestamp: string; parameters: Record<string, { value: number; unit?: string }>; provenance: string; }

const SOURCE_LABEL: Record<string, string> = {
  waqi: 'WAQI', openaq: 'OpenAQ', sensor_community: 'Sensor.Community',
  nasa_firms: 'NASA FIRMS', sentinel_5p: 'Sentinel-5P', power: 'NASA POWER', cams: 'CAMS',
};

const SOURCE_KIND: Record<string, string> = {
  waqi: 'Ground air-quality stations (provider index)',
  openaq: 'Ground air-quality station network',
  sensor_community: 'Low-cost citizen sensors',
  nasa_firms: 'Satellite thermal anomalies / fire detections',
  sentinel_5p: 'Satellite atmospheric columns and aerosol index',
  power: 'Satellite/reanalysis meteorology (NASA POWER)',
  cams: 'Atmospheric model output (CAMS)',
};

function freshness(iso: string | null): { label: string; tone: 'emerald' | 'amber' | 'slate' } {
  if (!iso) return { label: 'no observations', tone: 'slate' };
  const days = (Date.now() - new Date(iso).getTime()) / 86400000;
  if (days <= 2) return { label: 'recent', tone: 'emerald' };
  if (days <= 30) return { label: `${Math.round(days)} days old`, tone: 'amber' };
  return { label: `${Math.round(days)} days old`, tone: 'slate' };
}

function fmtParams(params: Record<string, { value: number; unit?: string }>): string {
  return Object.entries(params || {})
    .filter(([, v]) => v && typeof v.value === 'number')
    .slice(0, 6)
    .map(([k, v]) => `${k}: ${v.value}${v.unit ? ' ' + v.unit : ''}`)
    .join(' · ');
}

export default function ObservatoryPage() {
  const navigate = useNavigate();
  const [sources, setSources] = useState<SourceSummary[]>([]);
  const [registry, setRegistry] = useState<RegistryRow[]>([]);
  const [latest, setLatest] = useState<LatestReading[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [src, lat] = await Promise.all([
          apiClient.get<{ sources: SourceSummary[]; registry: RegistryRow[] }>('/environmental/sources'),
          apiClient.get<LatestReading[]>('/environmental/latest'),
        ]);
        if (cancelled) return;
        setSources(src.sources || []);
        setRegistry((src.registry || []).filter(r => r.country === 'global' || r.country));
        setLatest(lat || []);
      } catch (e: any) {
        if (!cancelled) setError(e?.message || 'Environmental service unavailable');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  const bySource = useMemo(() => {
    const m = new Map<string, SourceSummary>();
    for (const s of sources) m.set(s.source_type, s);
    return m;
  }, [sources]);

  const domains = useMemo(() => {
    const S = (id: string) => bySource.get(id);
    const total = (ids: string[]) => ids.reduce((sum, id) => sum + (S(id)?.readings || 0), 0);
    const lastOf = (ids: string[]) => {
      const dates = ids.map(id => S(id)?.last_at).filter(Boolean) as string[];
      return dates.length ? dates.sort().slice(-1)[0] : null;
    };
    return [
      {
        id: 'air', title: 'Air Quality & Atmosphere', icon: Activity, path: '/global-sensors-v3',
        explanation: 'Ground station networks, low-cost sensors, satellite columns and model output for atmospheric conditions.',
        sources: ['waqi', 'openaq', 'sensor_community', 'sentinel_5p', 'cams'],
        readings: total(['waqi', 'openaq', 'sensor_community', 'sentinel_5p', 'cams']), last: lastOf(['waqi', 'openaq', 'sensor_community', 'sentinel_5p', 'cams']),
        link: 'Inspect source readings',
      },
      {
        id: 'weather', title: 'Weather & Climate', icon: CloudSun, path: '/maps-weather',
        explanation: 'Current conditions and 7-day forecasts (Open-Meteo) plus persisted meteorology (NASA POWER).',
        sources: ['power'], readings: total(['power']), last: lastOf(['power']),
        link: 'Open weather hub',
      },
      {
        id: 'events', title: 'Environmental Events', icon: Flame, path: '/global-sensors-v3',
        explanation: 'Satellite thermal-anomaly detections (NASA FIRMS). A detection is not a verified wildfire.',
        sources: ['nasa_firms'], readings: total(['nasa_firms']), last: lastOf(['nasa_firms']),
        link: 'Inspect detections',
      },
      {
        id: 'land', title: 'Land & Ecosystems', icon: Satellite, path: '/atlas',
        explanation: 'ESA WorldCover land cover, SoilGrids properties, Sentinel-2 imagery and processed NDVI products in the Atlas.',
        sources: [], readings: null, last: null,
        link: 'Explore in Atlas',
      },
      {
        id: 'water', title: 'Water & Land Fluxes', icon: Waves, path: '/agriculture',
        explanation: 'FAO WaPOR evapotranspiration, soil moisture and net primary production, linked to registered fields.',
        sources: [], readings: null, last: null,
        link: 'Open via a field',
      },
      {
        id: 'agri', title: 'Agriculture Intelligence', icon: Sprout, path: '/agriculture',
        explanation: 'Field-level vegetation, soil, water, weather evidence and the Field Decision Center assessment.',
        sources: [], readings: null, last: null,
        link: 'Open Agriculture',
      },
    ];
  }, [bySource]);

  return (
    <div className="max-w-[1400px] mx-auto">
      <PageHeader title="Environmental Observatory" subtitle="What PERN currently observes across environmental domains, with honest coverage" />

      <Card hover={false} className="mb-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-sm font-semibold flex items-center gap-2"><Compass size={15} /> Explore an area</div>
            <div className="text-xs text-[var(--text-tertiary)] mt-1">Select any point on the map to build an environmental profile for that area - no agricultural field required.</div>
          </div>
          <button onClick={() => navigate('/explorer')} className="px-3 py-1.5 rounded-[var(--radius-sm)] bg-[var(--emerald)] text-white text-xs font-medium">Open Earth Explorer</button>
        </div>
      </Card>

      {loading && <LoadingState label="Loading environmental sources..." />}
      {error && <Card hover={false}><div className="text-sm text-[var(--rose)]">{error}</div></Card>}

      {!loading && !error && (
        <>
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3 mb-4">
            {domains.map(d => {
              const Icon = d.icon;
              const fr = freshness(d.last);
              return (
                <Card key={d.id} className="flex flex-col gap-2">
                  <div className="flex items-center justify-between">
                    <div className="text-sm font-semibold flex items-center gap-2"><Icon size={15} className="text-[var(--emerald)]" /> {d.title}</div>
                    {d.readings != null && <Pill tone={fr.tone}>{fr.label}</Pill>}
                  </div>
                  <div className="text-[11px] text-[var(--text-tertiary)] leading-relaxed flex-1">{d.explanation}</div>
                  <div className="text-[10px] text-[var(--text-tertiary)]">
                    {d.readings != null
                      ? <>{d.readings} persisted observations{d.last ? ` · latest ${new Date(d.last).toLocaleDateString()}` : ''}</>
                      : 'Available in the linked workspace'}
                  </div>
                  {d.sources.length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {d.sources.map(id => {
                        const s = bySource.get(id);
                        return (
                          <span key={id} className={`text-[9px] px-1.5 py-0.5 rounded-full border ${s ? 'border-[var(--emerald)] text-[var(--emerald)]' : 'border-[var(--border)] text-[var(--text-disabled)]'}`}>
                            {SOURCE_LABEL[id] || id}{s ? ` · ${s.readings}` : ' · none stored'}
                          </span>
                        );
                      })}
                    </div>
                  )}
                  <button onClick={() => navigate(d.path)} className="self-start text-[11px] text-[var(--emerald)] hover:underline">{d.link} →</button>
                </Card>
              );
            })}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-[1fr_360px] gap-4">
            <Card hover={false}>
              <div className="text-sm font-semibold mb-1 flex items-center gap-2"><MapPin size={14} /> Latest observation per source</div>
              <div className="text-[10px] text-[var(--text-tertiary)] mb-3">
                These products are collected for PERN's deployment region (currently Cairo). They are regional information, not measurements at an arbitrary point. Values shown with their source units; provider sentinel "missing" values are omitted.
              </div>
              {latest.length === 0 && <div className="text-xs text-[var(--text-tertiary)]">No persisted observations.</div>}
              <div className="space-y-2">
                {latest.map(r => {
                  const fr = freshness(r.timestamp);
                  return (
                    <div key={r.source_type} className="border border-[var(--border)] rounded-[var(--radius-sm)] p-2.5">
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <div className="text-xs font-medium">{SOURCE_LABEL[r.source_type] || r.source_type} <span className="text-[var(--text-disabled)] font-normal">· {SOURCE_KIND[r.source_type] || 'external source'}</span></div>
                        <div className="flex items-center gap-2">
                          <span className="text-[10px] text-[var(--text-tertiary)]">{new Date(r.timestamp).toLocaleString()}</span>
                          <Pill tone={fr.tone}>{fr.label}</Pill>
                        </div>
                      </div>
                      <div className="text-[10px] text-[var(--text-secondary)] font-mono mt-1" dir="ltr">{fmtParams(r.parameters) || 'no numeric parameters'}</div>
                      <div className="text-[9px] text-[var(--text-disabled)] mt-0.5">provenance: {r.provenance || 'unknown'} · id {r.source_id}</div>
                    </div>
                  );
                })}
              </div>
            </Card>

            <Card hover={false}>
              <div className="text-sm font-semibold mb-2">Source registry</div>
              <div className="space-y-1.5">
                {registry.map(s => (
                  <div key={s.id} className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="flex items-center gap-1.5">
                      <span className={`w-1.5 h-1.5 rounded-full ${s.active ? 'bg-[var(--emerald)]' : 'bg-[var(--text-disabled)]'}`} />
                      {s.name}
                    </span>
                    <span className="text-[10px] text-[var(--text-tertiary)]">{s.last_fetch ? `fetched ${new Date(s.last_fetch).toLocaleDateString()}` : 'never fetched'}</span>
                  </div>
                ))}
              </div>
              <div className="text-[9px] text-[var(--text-disabled)] mt-3 leading-relaxed">
                A source's fetch date is not an observation timestamp. Availability differs per source and per date; open a domain above to inspect actual readings.
              </div>
            </Card>
          </div>
        </>
      )}
    </div>
  );
}
