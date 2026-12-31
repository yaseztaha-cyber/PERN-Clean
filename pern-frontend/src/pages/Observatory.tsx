/**
 * Environmental Observatory (/observatory)
 * ----------------------------------------
 * Structural migration to the approved reference composition
 * (PERN-UI-Reference/src/pages/Observatory.tsx):
 *   - one heading band and one set of view tabs (Domains / Latest
 *     observations / Source registry) instead of stacked card sections
 *   - domains as a flat ruled index: icon, name, what it covers, source
 *     chips, persisted-reading count and freshness, then a caret
 *   - latest observations as expandable evidence rows: value summary and
 *     freshness on the row, parameters/provenance/source id in the panel
 *   - the source registry as a ruled list with fetch dates and coverage notes
 *
 * Real PERN behaviour is unchanged: GET /environmental/sources and
 * GET /environmental/latest, domain navigation, freshness states, and
 * loading/error handling with retry.
 */
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { PageBar, TabBar, Facts, EmptyNote, Tag } from '../components/page-kit';
import { PageIntro, ContinueTo } from '../components/ux1/PageIntro';
import { apiClient } from '../lib/api-client';
import { Activity, Satellite, CloudSun, Sprout, Waves, Flame, ChevronRight, ChevronDown, Compass } from 'lucide-react';

interface SourceSummary { source_type: string; readings: number; first_at: string | null; last_at: string | null; }
interface RegistryRow { id: number; name: string; type: string; country: string; active: boolean; last_fetch: string | null; }
interface LatestReading { source_type: string; source_id: string; timestamp: string; parameters: Record<string, { value: number; unit?: string }>; provenance: string; }

const SOURCE_LABEL: Record<string, string> = {
  waqi: 'WAQI', openaq: 'OpenAQ', sensor_community: 'Sensor.Community',
  nasa_firms: 'NASA FIRMS', sentinel_5p: 'Sentinel-5P', power: 'NASA POWER', cams: 'CAMS',
  open_meteo: 'Open-Meteo',
};

const SOURCE_KIND: Record<string, string> = {
  waqi: 'Ground air-quality stations (provider index)',
  openaq: 'Ground air-quality station network',
  sensor_community: 'Low-cost citizen sensors',
  nasa_firms: 'Satellite thermal anomalies / fire detections',
  sentinel_5p: 'Satellite atmospheric columns and aerosol index',
  power: 'Satellite/reanalysis meteorology (NASA POWER)',
  cams: 'Atmospheric model output (CAMS)',
  open_meteo: 'Live weather forecast and current conditions (Open-Meteo)',
};

function freshness(iso: string | null): { label: string; tone?: 'accent' | 'amber' } {
  if (!iso) return { label: 'no observations' };
  const days = (Date.now() - new Date(iso).getTime()) / 86400000;
  if (days <= 2) return { label: 'recent', tone: 'accent' };
  if (days <= 30) return { label: `${Math.round(days)} days old`, tone: 'amber' };
  return { label: `${Math.round(days)} days old` };
}

function fmtParams(params: Record<string, { value: number; unit?: string }>): string {
  return Object.entries(params || {})
    .filter(([, v]) => v && typeof v.value === 'number')
    .slice(0, 6)
    .map(([k, v]) => `${k}: ${v.value}${v.unit ? ' ' + v.unit : ''}`)
    .join(' · ');
}

type View = 'domains' | 'observations' | 'sources';

export default function ObservatoryPage() {
  const navigate = useNavigate();
  const [sources, setSources] = useState<SourceSummary[]>([]);
  const [registry, setRegistry] = useState<RegistryRow[]>([]);
  const [latest, setLatest] = useState<LatestReading[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<View>('domains');
  const [open, setOpen] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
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
  }, [reloadKey]);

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
      },
      {
        id: 'weather', title: 'Weather & Climate', icon: CloudSun, path: '/maps-weather',
        explanation: 'Current conditions and 7-day forecasts (Open-Meteo) plus persisted meteorology (NASA POWER).',
        sources: ['power'], readings: total(['power']), last: lastOf(['power']),
      },
      {
        id: 'events', title: 'Environmental Events', icon: Flame, path: '/global-sensors-v3',
        explanation: 'Satellite thermal-anomaly detections (NASA FIRMS). A detection is not a verified wildfire.',
        sources: ['nasa_firms'], readings: total(['nasa_firms']), last: lastOf(['nasa_firms']),
      },
      {
        id: 'land', title: 'Land & Ecosystems', icon: Satellite, path: '/atlas',
        explanation: 'ESA WorldCover land cover, SoilGrids properties, Sentinel-2 imagery and processed NDVI products in the Atlas.',
        sources: [], readings: null as number | null, last: null as string | null,
      },
      {
        id: 'water', title: 'Water & Land Fluxes', icon: Waves, path: '/agriculture',
        explanation: 'FAO WaPOR evapotranspiration, soil moisture and net primary production, linked to registered fields.',
        sources: [], readings: null as number | null, last: null as string | null,
      },
      {
        id: 'agri', title: 'Agriculture Intelligence', icon: Sprout, path: '/agriculture',
        explanation: 'Field-level vegetation, soil, water, weather evidence and the Field Decision Center assessment.',
        sources: [], readings: null as number | null, last: null as string | null,
      },
    ];
  }, [bySource]);

  const totalReadings = sources.reduce((n, s) => n + (s.readings || 0), 0);

  return (
    <div className="mx-auto max-w-[1400px]">
      <PageBar
        eyebrow="Overview"
        title="Environmental Observatory"
        context={<>
          <span>{domains.length} domains</span>
          <span aria-hidden>·</span>
          <span className="num">{totalReadings.toLocaleString()} persisted observations</span>
        </>}
        actions={
          <button onClick={() => navigate('/explorer')} className="btn btn-primary btn-sm">
            <Compass size={13} /> Open Earth Explorer
          </button>
        }
        tabs={
          <TabBar
            label="Observatory views"
            current={view}
            onSelect={(v) => setView(v as View)}
            items={[
              { id: 'domains', label: 'Domains', count: domains.length },
              { id: 'observations', label: 'Latest observations', count: latest.length },
              { id: 'sources', label: 'Source registry', count: registry.length },
            ]}
          />
        }
      />
      <PageIntro
        question="What evidence does PERN have, and where did it come from?"
        detail="Start with Domains to see coverage by topic. Open Latest observations to inspect real readings and freshness. Use Source registry to confirm which providers are active and when they last fetched."
        next={[
          { label: 'Investigate a location on the map', to: '/explorer' },
          { label: 'Check data sources & trust', to: '/data-sources' },
        ]}
      />

      {loading && (
        <div className="mt-6 space-y-3" aria-busy="true" aria-label="Loading environmental sources">
          {[0, 1, 2, 3, 4].map(i => (
            <div key={i} className="skeleton h-9" style={{ width: `${88 - i * 9}%` }} />
          ))}
        </div>
      )}

      {error && !loading && (
        <div className="mt-6">
          <EmptyNote
            title="Environmental Observatory unavailable"
            action={<button className="btn btn-sm" onClick={() => setReloadKey(k => k + 1)}>Retry</button>}
          >
            {error}
          </EmptyNote>
        </div>
      )}

      {!loading && !error && (
        <div key={view} className="anim-rise mt-5">
          {view === 'domains' && (
            <>
              <p className="max-w-[92ch] text-sm text-ink-3">
                What PERN currently observes, with honest coverage. Each domain opens the workspace that holds its readings.
              </p>
              <ul className="mt-4 max-w-[1080px] border-t border-line">
                {domains.map(d => {
                  const Icon = d.icon;
                  const fr = freshness(d.last);
                  return (
                    <li key={d.id} className="border-b border-line">
                      <button
                        type="button"
                        onClick={() => navigate(d.path)}
                        className="group flex w-full items-center gap-5 rounded-md px-3 py-6 text-start transition-colors hover:bg-hover md:gap-7"
                      >
                        <Icon size={30} strokeWidth={1.6} className="shrink-0 text-accent-text" />
                        <span className="min-w-0 flex-1">
                          <span className="block text-xl text-ink group-hover:text-accent-text">{d.title}</span>
                          <span className="mt-0.5 block max-w-[90ch] text-base text-ink-3">{d.explanation}</span>
                          {d.sources.length > 0 && (
                            <span className="mt-2 flex flex-wrap gap-1.5">
                              {d.sources.map(id => {
                                const s = bySource.get(id);
                                return (
                                  <span
                                    key={id}
                                    className={`inline-flex items-center rounded-full border px-1.5 py-0.5 text-[9px] ${s ? 'border-accent text-accent-text' : 'border-line text-ink-3'}`}
                                  >
                                    {SOURCE_LABEL[id] || id}{s ? ` · ${s.readings}` : ' · none stored'}
                                  </span>
                                );
                              })}
                            </span>
                          )}
                        </span>
                        <span className="num hidden shrink-0 text-end text-sm text-ink-3 sm:block">
                          {d.readings != null
                            ? <>{d.readings} readings{fr.tone && <span className="block">{fr.label}</span>}</>
                            : 'Available in linked workspace'}
                        </span>
                        <ChevronRight size={18} className="shrink-0 text-ink-3 transition-transform group-hover:translate-x-1" />
                      </button>
                    </li>
                  );
                })}
              </ul>
              <div className="mt-6 flex flex-wrap items-center gap-3 text-sm text-ink-3">
                <Compass size={15} className="shrink-0" />
                <span className="min-w-0 flex-1">Select any point on the map to build an environmental profile for that area - no agricultural field required.</span>
                <button type="button" className="link" onClick={() => navigate('/explorer')}>Earth Explorer</button>
              </div>
            </>
          )}

          {view === 'observations' && (
            <>
              <p className="max-w-[92ch] text-sm text-ink-3">
                Latest observation per source, collected for PERN's deployment region (currently Cairo). Regional information, not
                measurements at an arbitrary point. Provider sentinel “missing” values are omitted.
              </p>
              {latest.length === 0 ? (
                <div className="mt-4">
                  <EmptyNote title="No persisted observations">Sources will appear here after their first successful fetch.</EmptyNote>
                </div>
              ) : (
                <ul className="mt-4 border-t border-line">
                  {latest.map(r => {
                    const on = open === r.source_type;
                    const fr = freshness(r.timestamp);
                    const numeric = Object.entries(r.parameters || {}).filter(([, v]) => v && typeof v.value === 'number');
                    return (
                      <li key={r.source_type} className="border-b border-line">
                        <button
                          type="button"
                          aria-expanded={on}
                          onClick={() => setOpen(on ? null : r.source_type)}
                          className={`grid w-full grid-cols-[minmax(0,1fr)_auto_18px] items-center gap-x-6 rounded-md px-3 py-4 text-start transition-colors hover:bg-hover md:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_170px_18px] ${on ? 'bg-hover' : ''}`}
                        >
                          <span className="min-w-0">
                            <span className="block text-md text-ink">{SOURCE_LABEL[r.source_type] || r.source_type}</span>
                            <span className="block truncate text-sm text-ink-3">{SOURCE_KIND[r.source_type] || 'external source'}</span>
                          </span>
                          <span className="num hidden min-w-0 truncate text-sm text-ink-2 md:block">
                            {numeric.slice(0, 2).map(([k, v]) => `${k} ${v.value}${v.unit ? ' ' + v.unit : ''}`).join(' · ') || 'no numeric parameters'}
                          </span>
                          <span className="hidden md:block"><Tag tone={fr.tone}>{fr.label}</Tag></span>
                          <ChevronDown size={15} className={`text-ink-3 transition-transform ${on ? 'rotate-180' : ''}`} />
                        </button>
                        <div className="grid transition-[grid-template-rows] duration-250 ease-out" style={{ gridTemplateRows: on ? '1fr' : '0fr' }}>
                          <div className="min-h-0 overflow-hidden" inert={!on}>
                            <div className="grid gap-x-14 gap-y-5 px-3 pb-7 pt-3 text-base md:grid-cols-[1.3fr_1fr]">
                              <div>
                                <div className="font-mono text-sm text-ink" dir="ltr">{fmtParams(r.parameters) || 'no numeric parameters'}</div>
                                <p className="mt-2 max-w-[54ch] text-sm text-ink-3">
                                  These products apply to the deployment region, not to an arbitrary point. A source's fetch time is not
                                  an observation time.
                                </p>
                              </div>
                              <Facts
                                items={[
                                  ['Observed', new Date(r.timestamp).toLocaleString()],
                                  ['Freshness', <Tag key="f" tone={fr.tone}>{fr.label}</Tag>],
                                  ['Provenance', r.provenance || 'unknown'],
                                  ['Source id', r.source_id],
                                  ['Numeric parameters', numeric.length],
                                ]}
                              />
                            </div>
                          </div>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </>
          )}

          {view === 'sources' && (
            <>
              <p className="max-w-[92ch] text-sm text-ink-3">
                Registered providers and when each was last fetched. A source's fetch date is not an observation timestamp;
                availability differs per source and per date.
              </p>
              <ul className="mt-4 max-w-[960px] border-t border-line">
                {registry.map(s => (
                  <li key={s.id} className="flex items-center gap-3 border-b border-line px-1 py-3 text-sm">
                    <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${s.active ? 'bg-accent-text' : 'bg-ink-3'}`} aria-hidden />
                    <span className="min-w-0 flex-1 truncate text-ink">{s.name}</span>
                    <span className="hidden shrink-0 text-xs text-ink-3 sm:block">{s.country}</span>
                    <span className="num shrink-0 text-xs text-ink-3">
                      {s.last_fetch ? new Date(s.last_fetch).toLocaleDateString() : 'never fetched'}
                    </span>
                  </li>
                ))}
                {registry.length === 0 && (
                  <li className="border-b border-line px-1 py-3 text-sm text-ink-3">No sources registered.</li>
                )}
              </ul>
              <div className="mt-3 flex flex-wrap gap-1.5">
                <Tag>fetch date ≠ observation time</Tag>
                <Tag tone="amber">coverage differs per source</Tag>
              </div>
              <p className="mt-2 max-w-[92ch] text-xs leading-relaxed text-ink-3">
                Open a domain to inspect actual readings. Availability differs per source and per date.
              </p>
            </>
          )}

          <ContinueTo
            steps={[
              { label: 'Investigate a location', to: '/explorer' },
              { label: 'View live device readings', to: '/sensors' },
              { label: 'Review data trust', to: '/trust' },
            ]}
          />
        </div>
      )}
    </div>
  );
}
