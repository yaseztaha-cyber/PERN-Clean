import { useState, useEffect, useCallback, useMemo } from 'react';
import { Btn, Pill, ProgressRing } from '../components/ui';
import { PageBar, Section, Panel, Facts, EmptyNote, Tag } from '../components/page-kit';
import { PageIntro } from '../components/ux1/PageIntro';
import ProvenanceBadge from '../components/ProvenanceBadge';
import { Globe, Activity, RefreshCw, Radio, BarChart3 } from 'lucide-react';
import { ResponsiveContainer, PieChart, Pie, Cell, Tooltip, LineChart, Line, XAxis, YAxis } from 'recharts';
import { ChartGrid, ChartTooltip, CHART_TICK, CHART_CURSOR, CHART_PALETTE } from '../components/charts';
import { useI18n, type Interpolation } from '../lib/i18n';
import { apiClient } from '../lib/api-client';

interface DataSource {
  id: string; name: string; type: string; active: boolean;
  base_trust: number; frequency_minutes: number; priority: number;
  last_fetch: string | null; created_at: string;
}

interface IngestionStats {
  total_readings: number; registered_sources: number;
  by_source: Record<string, number>; last_run: string;
  sources?: Record<string, { status: string; last_fetch: string | null; last_error: string | null }>;
}

interface SourceStatus {
  status?: string;
  last_fetch?: string | null;
  last_error?: string | null;
}

const STATUS_TONE: Record<string, 'emerald' | 'amber' | 'rose' | 'slate'> = {
  ok: 'emerald',
  unavailable: 'rose',
  never_fetched: 'slate',
};

// ---- Stage-2 W8: provider evidence from EXISTING endpoints ----
// GET /environmental/source-health (services/source-trust.js#sourceHealth)
// GET /reports/provider-evidence (services/source-trust.js#providerEvidence)
// Every count below keeps the backend's meaning: `readings` is RAW persisted
// rows. Raw is never relabelled as valid / eligible-paired / unique-station.
export interface ProviderEvidenceRow {
  source_type: string;
  status?: string;
  credential?: { env: string | null; required: boolean; present: boolean | null };
  persisted?: { readings: number } | null;
  note?: string;
}

export interface SourceHealthRow {
  source_type: string;
  class?: { key: string; label: string; physical: boolean; modeled: boolean; note: string | null };
  readings: number;
  simulated: number;
  unknown_provenance: number;
  station_identity?: { records: number; distinct_stations: number };
  scopes?: string[];
  time?: { basis: string; last_observed_at: string | null; last_retrieved_at: string | null; last_record_at: string | null };
  freshness?: { state: string; age_hours: number | null; note: string | null };
  delivery?: { state: string; age_hours: number | null };
  availability?: {
    persisted: boolean; registry_active: boolean | null;
    runtime: { status: string; configured?: boolean | null } | null;
  };
  limitations?: string[];
}

export type ConfiguredState = 'configured_credential' | 'configured_keyless' | 'unavailable_missing_credential' | 'configured' | 'not_configured' | 'unknown';

export interface MergedProvider {
  source_type: string;
  classLabel: string | null;
  configured: ConfiguredState;
  rawReadings: number | null;
  simulated: number | null;
  unknownProvenance: number | null;
  distinctStations: number | null;
  stationIdentityRecords: number | null;
  freshnessBasis: string;
  freshnessState: string | null;
  deliveryState: string | null;
  lastObservedAt: string | null;
  lastRetrievedAt: string | null;
  limitations: string[];
}

/** Configured resolution: credential audit > ingestion runtime > unknown. Never guessed. */
export function configuredState(evidence: ProviderEvidenceRow | undefined, health: SourceHealthRow | undefined): ConfiguredState {
  if (evidence?.status === 'configured_credential' || evidence?.status === 'configured_keyless' || evidence?.status === 'unavailable_missing_credential') {
    return evidence.status;
  }
  const rt = health?.availability?.runtime;
  if (rt && typeof rt.configured === 'boolean') return rt.configured ? 'configured' : 'not_configured';
  return 'unknown';
}

export function mergeProviderHealth(
  healthSources: SourceHealthRow[] | null | undefined,
  evidenceSources: ProviderEvidenceRow[] | null | undefined,
): MergedProvider[] {
  const byType = new Map<string, { health?: SourceHealthRow; evidence?: ProviderEvidenceRow }>();
  for (const h of healthSources || []) byType.set(h.source_type, { ...(byType.get(h.source_type) || {}), health: h });
  for (const e of evidenceSources || []) byType.set(e.source_type, { ...(byType.get(e.source_type) || {}), evidence: e });
  return [...byType.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([source_type, { health, evidence }]) => ({
    source_type,
    classLabel: health?.class?.label ?? null,
    configured: configuredState(evidence, health),
    rawReadings: health ? health.readings : (evidence?.persisted?.readings ?? null),
    simulated: health ? health.simulated : null,
    unknownProvenance: health ? health.unknown_provenance : null,
    distinctStations: health?.station_identity?.distinct_stations ?? null,
    stationIdentityRecords: health?.station_identity?.records ?? null,
    freshnessBasis: health?.time?.basis ?? 'none',
    freshnessState: health?.freshness?.state ?? null,
    deliveryState: health?.delivery?.state ?? null,
    lastObservedAt: health?.time?.last_observed_at ?? null,
    lastRetrievedAt: health?.time?.last_retrieved_at ?? null,
    limitations: health?.limitations ? [...health.limitations] : [],
  }));
}

const TEMPORAL_KEYS = new Set(['acq_date', 'acq_time', 'timestamp', 'observed_at', 'retrieved_at', 'date', 'time']);

/**
 * Pollutant keys seen in the LATEST-READINGS SAMPLE only (limit=20 above).
 * Deliberately NOT a coverage total: source-health returns no per-pollutant
 * breakdown — that is exactly what docs/phase11/data/acquisition/COVERAGE_API_SPEC.md specifies.
 */
export function pollutantSampleCounts(readings: any[]): { parameter: string; sample_count: number }[] {
  const counts = new Map<string, number>();
  for (const r of readings || []) {
    const params = r?.parameters;
    if (!params || typeof params !== 'object' || Array.isArray(params)) continue;
    for (const [key, value] of Object.entries(params)) {
      if (TEMPORAL_KEYS.has(key) || value === null || value === undefined) continue;
      counts.set(key, (counts.get(key) || 0) + 1);
    }
  }
  return [...counts.entries()]
    .map(([parameter, sample_count]) => ({ parameter, sample_count }))
    .sort((a, b) => b.sample_count - a.sample_count || a.parameter.localeCompare(b.parameter));
}

export const FRESHNESS_BASIS_LABEL: Record<string, string> = {
  observed_at: 'observed time (observed_at)',
  timestamp: 'record timestamp only — may be ingest time, not equivalent to observed_at',
  none: 'no observation time available — freshness unknown',
};

/**
 * Honest hourly bucketing of ACTUAL stored readings (F-05 remediation).
 * Replaces the previous Math.random-fabricated trend line: sparse hours show
 * low/zero counts from real data, and an empty store renders an honest empty
 * state instead of a plausible-looking curve.
 */
const bucketReadingsByHour = (readings: any[], t: (key: string, fallback?: string, params?: Interpolation) => string) => {
  const hours = [6, 5, 4, 3, 2, 1, 0];
  const now = Date.now();
  return hours.map((h) => {
    const start = now - (h + 1) * 3600 * 1000;
    const end = now - h * 3600 * 1000;
    const count = readings.filter((r) => {
      const ts = new Date(r.timestamp || r.created_at || 0).getTime();
      return Number.isFinite(ts) && ts > start && ts <= end;
    }).length;
    return {
      label: h === 0 ? t('dataSources.now', 'Now') : t('dataSources.hoursAgo', '{hours}h ago', { hours: h }),
      readings: count,
    };
  });
};

export default function DataSources() {
  const { t } = useI18n();
  const [sources, setSources] = useState<DataSource[]>([]);
  const [stats, setStats] = useState<IngestionStats | null>(null);
  const [readings, setReadings] = useState<any[]>([]);
  const [providerHealth, setProviderHealth] = useState<SourceHealthRow[] | null>(null);
  const [providerEvidence, setProviderEvidence] = useState<ProviderEvidenceRow[] | null>(null);
  const [providerHealthError, setProviderHealthError] = useState(false);
  const [loading, setLoading] = useState(true);
  const [scanning, setScanning] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [s, st, r, health, evidence] = await Promise.all([
        apiClient.get<DataSource[]>('/v3/ingestion/sources?active=true').catch(() => null),
        apiClient.get<IngestionStats>('/v3/ingestion/stats').catch(() => null),
        apiClient.get<any[]>('/v3/ingestion/readings?limit=20').catch(() => null),
        // Existing read-only endpoints (routes/environmental.js, routes/reports.js).
        // /environmental/diagnostics wraps the same sourceHealth payload, so
        // source-health is called directly to avoid a duplicate audit query.
        apiClient.get<any>('/environmental/source-health').catch(() => null),
        apiClient.get<any>('/reports/provider-evidence').catch(() => null),
      ]);
      // Error envelopes (non-Array/non-stats payloads) must degrade to the honest
      // empty state instead of crashing Object.entries downstream (401 fix).
      setSources(Array.isArray(s) ? s : []);
      setStats(st && !Array.isArray(st) && st.by_source ? st : null);
      setReadings(Array.isArray(r) ? r : []);
      const healthSources = health && !Array.isArray(health) && Array.isArray(health.sources) ? health.sources : null;
      const evidenceSources = evidence && !Array.isArray(evidence) && Array.isArray(evidence.sources) ? evidence.sources : null;
      setProviderHealth(healthSources);
      setProviderEvidence(evidenceSources);
      // Honest error state: both failed = unavailable, never zero-filled rows.
      setProviderHealthError(!healthSources && !evidenceSources);
    } catch { /* fallback */ }
    setLoading(false);
  }, []);

  useEffect(() => { loadData(); }, [loadData]);

  const handleScan = async () => {
    setScanning(true);
    try {
      await apiClient.post('/v3/ingestion/scan', { lat: 30.5, lng: 31.5 });
      await loadData();
    } catch { /* ignore */ }
    setScanning(false);
  };

  const pieData = stats ? Object.entries(stats.by_source || {}).map(([k, v], i) => ({
    name: k, value: v, color: CHART_PALETTE[i % CHART_PALETTE.length],
  })) : [];

  const readingsOverTime = useMemo(() => bucketReadingsByHour(readings, t), [readings, t]);
  const hasRecentReadings = readingsOverTime.some((d) => d.readings > 0);

  const mergedProviders = useMemo(
    () => mergeProviderHealth(providerHealth, providerEvidence),
    [providerHealth, providerEvidence],
  );
  const pollutantSample = useMemo(() => pollutantSampleCounts(readings), [readings]);

  const activeCount = sources.filter(s => s.active).length;
  const inactiveCount = sources.length - activeCount;
  const healthPercent = sources.length > 0 ? Math.round((activeCount / sources.length) * 100) : 0;
  const allHealthy = sources.length > 0 && inactiveCount === 0;

  return (
    <div className="mx-auto max-w-[1300px]">
      <PageBar
        eyebrow="Platform"
        title={t('nav.dataSources', 'Data Sources')}
        context={<span>{t('dataSources.subtitle', 'Global data ingestion pipeline management')}</span>}
        actions={<Btn variant="primary" size="sm" loading={scanning} onClick={handleScan}><RefreshCw size={14} /> {t('dataSources.runGlobalScan', 'Run Global Scan')}</Btn>}
      />
      <PageIntro
        question="Where does PERN's data come from, and is it fresh?"
        detail="This page shows each connected provider, its status, and when it last delivered data. If something looks missing in Observatory or Explorer, check here first."
        next={[{ label: 'See evidence in Observatory', to: '/observatory' }, { label: 'Review data trust', to: '/trust' }, { label: 'Investigate a location', to: '/explorer' }]}
      />

      {loading ? (
        <div className="mt-6"><EmptyNote title={t('dataSources.loading', 'Loading data sources...')}>Reading the ingestion registry and the latest stored records.</EmptyNote></div>
      ) : (
        <>
          <div className="mt-6 grid grid-cols-2 gap-px overflow-hidden rounded-[8px] border border-[var(--border)] bg-[var(--border)] md:grid-cols-4">
            {[
              { label: t('dataSources.stat.sources', 'Sources'), value: stats?.registered_sources || sources.length, icon: <Radio size={15} /> },
              { label: t('dataSources.stat.totalReadings', 'Stored readings (raw)'), value: stats?.total_readings || 0, icon: <Activity size={15} /> },
              { label: t('dataSources.stat.activeSources', 'Active Sources'), value: activeCount, icon: <Globe size={15} /> },
              { label: t('dataSources.stat.lastScan', 'Last Scan'), value: stats?.last_run ? new Date(stats.last_run).toLocaleTimeString() : '—', icon: <BarChart3 size={15} /> },
            ].map(s => (
              <div key={s.label} className="bg-[var(--bg-0)] px-4 py-3">
                <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-[var(--text-tertiary)]">{s.icon}{s.label}</div>
                <div className="mt-0.5 text-xl font-semibold tabular-nums text-[var(--text-primary)]">{s.value}</div>
              </div>
            ))}
          </div>

          <p className="mt-2 text-[11px] text-[var(--text-tertiary)]">
            {t('dataSources.countsMeaning', '“Stored readings (raw)” counts persisted rows as stored. It is not a valid-record, eligible-paired, or unique-station count — those require the coverage endpoint specified in COVERAGE_API_SPEC.md and are shown per provider below only where source-health returns them (distinct stations).')}
          </p>

          <div className="mt-10 grid grid-cols-1 gap-x-12 gap-y-10 lg:grid-cols-2">
            <Section title={t('dataSources.readingsOverTime', 'Readings Over Time')}>
              <Panel className="pt-4">
                {hasRecentReadings ? (
                  <ResponsiveContainer width="100%" height={180}>
                    <LineChart data={readingsOverTime} margin={{ top: 5, right: 10, left: -10, bottom: 0 }}>
                      <ChartGrid />
                      <XAxis dataKey="label" tick={CHART_TICK} axisLine={false} tickLine={false} />
                      <YAxis tick={CHART_TICK} axisLine={false} tickLine={false} allowDecimals={false} />
                      <Tooltip content={<ChartTooltip />} cursor={CHART_CURSOR} />
                      <Line type="monotone" dataKey="readings" name={t('dataSources.chart.readings', 'Readings')} stroke="var(--emerald)" strokeWidth={2.5} dot={{ r: 3, strokeWidth: 2, fill: 'var(--emerald)' }} activeDot={{ r: 4, strokeWidth: 0 }} />
                    </LineChart>
                  </ResponsiveContainer>
                ) : (
                  <p className="flex h-[180px] items-center justify-center py-8 text-center text-sm text-[var(--text-tertiary)]">{t('dataSources.noRecentReadings', 'No readings recorded in the last 7 hours')}</p>
                )}
              </Panel>
            </Section>

            <Section title={t('dataSources.sourceHealth', 'Source Health')}>
              <Panel>
                {sources.length > 0 ? (
                  <div className="flex items-center gap-6">
                    <ProgressRing value={healthPercent} size={80} strokeWidth={6} accent={allHealthy ? 'emerald' : 'amber'} />
                    <div className="space-y-2 text-sm">
                      <div className="flex items-center gap-2">
                        <span className="h-2.5 w-2.5 rounded-full bg-[var(--emerald)]" />
                        <span className="text-[var(--text-secondary)]">{t('dataSources.active', 'Active')}</span>
                        <span className="font-semibold text-[var(--text-primary)]">{activeCount}</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="h-2.5 w-2.5 rounded-full bg-[var(--rose)]" />
                        <span className="text-[var(--text-secondary)]">{t('dataSources.inactive', 'Inactive')}</span>
                        <span className="font-semibold text-[var(--text-primary)]">{inactiveCount}</span>
                      </div>
                      <div className="pt-1">
                        <Pill tone={allHealthy ? 'emerald' : 'amber'}>{allHealthy ? t('dataSources.allHealthy', 'All healthy') : t(inactiveCount > 1 ? 'dataSources.sourcesDown' : 'dataSources.sourceDown', inactiveCount > 1 ? '{count} sources down' : '{count} source down', { count: inactiveCount })}</Pill>
                      </div>
                    </div>
                  </div>
                ) : (
                  <p className="py-8 text-center text-sm text-[var(--text-tertiary)]">{t('dataSources.noSources', 'No sources registered')}</p>
                )}
              </Panel>
            </Section>
          </div>

          <div className="mt-10 grid grid-cols-1 gap-x-12 gap-y-10 lg:grid-cols-3">
            <Section title={t('dataSources.sourceRegistry', 'Source Registry')}>
              <div className="border-t border-[var(--border)]">
                {sources.length === 0 ? (
                  <p className="py-4 text-center text-sm text-[var(--text-tertiary)]">{t('dataSources.noSources', 'No sources registered')}</p>
                ) : (
                  sources.map(s => {
                    const live: SourceStatus | undefined = stats?.sources?.[s.id];
                    const status = live?.status || (s.active ? 'never_fetched' : 'unavailable');
                    return (
                      <div key={s.id} className="flex items-center justify-between gap-3 border-b border-[var(--border)] py-2.5">
                        <div className="min-w-0">
                          <div className="truncate text-sm font-medium capitalize text-[var(--text-primary)]">{s.name || s.id}</div>
                          <div className="truncate text-[10px] text-[var(--text-tertiary)]">
                            {t('dataSources.trustEvery', 'Trust: {pct}% · Every {minutes}min', { pct: Math.round(s.base_trust * 100), minutes: s.frequency_minutes })}
                          </div>
                        </div>
                        <div className="flex shrink-0 items-center gap-1.5">
                          <Pill tone={STATUS_TONE[status] || 'slate'}>{t(`dataSources.sourceStatus.${status}`, status.replace(/_/g, ' '))}</Pill>
                          <Pill tone={s.active ? 'emerald' : 'rose'}>{s.active ? t('dataSources.active', 'Active') : t('dataSources.inactive', 'Inactive')}</Pill>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </Section>

            <Section title={t('dataSources.readingsBySource', 'Readings by Source (raw stored)')}>
              {pieData.length > 0 ? (
                <div className="flex items-center gap-4">
                  <ResponsiveContainer width={140} height={140}>
                    <PieChart>
                      <Pie data={pieData} cx="50%" cy="50%" innerRadius={30} outerRadius={60} dataKey="value" paddingAngle={2}>
                        {pieData.map((cell, i) => <Cell key={i} fill={cell.color} />)}
                      </Pie>
                      <Tooltip content={<ChartTooltip />} />
                    </PieChart>
                  </ResponsiveContainer>
                  <div className="space-y-1.5 text-xs">
                    {pieData.map(d => (
                      <div key={d.name} className="flex items-center gap-2">
                        <span className="h-2 w-2 rounded-full" style={{ backgroundColor: d.color }} />
                        <span className="text-[var(--text-secondary)]">{d.name}</span>
                        <span className="font-medium text-[var(--text-primary)]">{d.value}</span>
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                <p className="py-8 text-center text-sm text-[var(--text-tertiary)]">{t('dataSources.noReadingsYet', 'No readings yet — run a scan')}</p>
              )}
            </Section>

            <Section title={t('dataSources.recentReadings', 'Recent Readings')}>
              <div className="max-h-48 overflow-y-auto">
                {readings.length === 0 ? (
                  <p className="py-4 text-center text-sm text-[var(--text-tertiary)]">{t('dataSources.noReadings', 'No readings')}</p>
                ) : (
                  readings.map((r, i) => (
                    <div key={i} className="flex items-center justify-between gap-2 border-b border-[var(--border)] py-1.5 text-xs">
                      <span className="font-mono text-[10px] text-[var(--text-secondary)]">{r.source_type}</span>
                      <ProvenanceBadge value={r.provenance} />
                      <span className="text-[var(--text-tertiary)]">{r.latitude?.toFixed(1)}, {r.longitude?.toFixed(1)}</span>
                      <span className="text-[var(--text-tertiary)]">{new Date(r.timestamp || r.created_at).toLocaleTimeString()}</span>
                    </div>
                  ))
                )}
              </div>
            </Section>
          </div>

          <Section title={t('dataSources.providerEvidence', 'Provider evidence — raw stored counts, stations & freshness basis')}>
            <Panel>
              <p className="pb-3 text-xs leading-relaxed text-[var(--text-tertiary)]">
                {t('dataSources.providerEvidenceNote', 'Source: GET /environmental/source-health + GET /reports/provider-evidence. “Raw readings” = persisted rows as stored — NOT valid, eligible-paired, or unique-station counts. Freshness basis distinguishes observation time from retrieval (delivery) time; the two are never substituted. Per-pollutant eligible coverage is not returned by these endpoints — see COVERAGE_API_SPEC.md.')}
              </p>
              {providerHealthError ? (
                <EmptyNote title={t('dataSources.providerEvidenceUnavailable', 'Provider evidence unavailable')}>
                  {t('dataSources.providerEvidenceUnavailableDetail', 'source-health and provider-evidence both failed or returned no data. Counts are not shown rather than invented — retry with Refresh / Run Global Scan.')}
                </EmptyNote>
              ) : mergedProviders.length === 0 ? (
                <p className="py-4 text-center text-sm text-[var(--text-tertiary)]">{t('dataSources.noProviderEvidence', 'No provider evidence returned yet — no persisted rows and no credential audit rows.')}</p>
              ) : (
                <ul className="border-t border-[var(--border)]">
                  {mergedProviders.map((p) => (
                    <li key={p.source_type} className="border-b border-[var(--border)] py-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-medium capitalize text-[var(--text-primary)]">{p.source_type.replace(/_/g, ' ')}</span>
                        {p.classLabel ? <Tag>{p.classLabel}</Tag> : <Tag tone="amber">{t('dataSources.classUnknown', 'class unknown')}</Tag>}
                        <Pill tone={p.configured.startsWith('configured') ? 'emerald' : p.configured === 'unavailable_missing_credential' || p.configured === 'not_configured' ? 'rose' : 'slate'}>
                          {p.configured === 'configured_credential' ? 'configured (credential)'
                            : p.configured === 'configured_keyless' ? 'configured (keyless)'
                            : p.configured === 'unavailable_missing_credential' ? 'unavailable — missing credential'
                            : p.configured === 'configured' ? 'configured'
                            : p.configured === 'not_configured' ? 'not configured'
                            : 'configuration unknown'}
                        </Pill>
                      </div>
                      <div className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5 text-xs text-[var(--text-secondary)]">
                        <span>{t('dataSources.rawReadings', 'Raw readings')}: <strong className="text-[var(--text-primary)]">{p.rawReadings ?? '—'}</strong></span>
                        <span>{t('dataSources.simulated', 'simulated')}: {p.simulated ?? '—'}</span>
                        <span>{t('dataSources.unknownProvenance', 'unknown provenance')}: {p.unknownProvenance ?? '—'}</span>
                        <span>{t('dataSources.distinctStations', 'unique stations (distinct station_id)')}: {p.distinctStations ?? '—'}</span>
                        <span>{t('dataSources.stationIdentityRecords', 'records with station identity')}: {p.stationIdentityRecords ?? '—'}</span>
                      </div>
                      <div className="mt-0.5 text-[11px] leading-relaxed text-[var(--text-tertiary)]">
                        {t('dataSources.freshnessBasis', 'Freshness basis')}: {FRESHNESS_BASIS_LABEL[p.freshnessBasis] || p.freshnessBasis}
                        {p.freshnessState ? ` · ${p.freshnessState}` : ''}
                        {p.lastObservedAt ? ` · ${t('dataSources.lastObserved', 'last observed')} ${new Date(p.lastObservedAt).toLocaleString()}` : ''}
                        {p.lastRetrievedAt ? ` · ${t('dataSources.lastRetrieved', 'last retrieved (delivery, not observation)')} ${new Date(p.lastRetrievedAt).toLocaleString()}` : ''}
                      </div>
                      {p.limitations.length > 0 && (
                        <ul className="mt-1 list-disc pl-4 text-[11px] leading-relaxed text-[var(--text-tertiary)]">
                          {p.limitations.map((lim) => <li key={lim}>{lim}</li>)}
                        </ul>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              <div className="mt-3 border-t border-[var(--border)] pt-3">
                <div className="text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--text-tertiary)]">
                  {t('dataSources.pollutantSample', 'Pollutants in latest-readings sample only (not coverage)')}
                </div>
                {pollutantSample.length > 0 ? (
                  <div className="mt-1 flex flex-wrap gap-1.5">
                    {pollutantSample.map((c) => (
                      <Tag key={c.parameter}>{c.parameter} ×{c.sample_count} {t('dataSources.inSample', 'in sample')}</Tag>
                    ))}
                  </div>
                ) : (
                  <p className="mt-1 text-xs text-[var(--text-tertiary)]">{t('dataSources.pollutantSampleEmpty', 'No parameter keys in the latest-20 sample — per-pollutant coverage is NOT assessed by source-health (see COVERAGE_API_SPEC.md).')}</p>
                )}
              </div>
            </Panel>
          </Section>

          <Section title="Pipeline notes">
            <Facts items={[
              ['Registered sources', stats?.registered_sources ?? sources.length],
              ['Readings stored (raw persisted rows)', stats?.total_readings ?? 0],
              ['Last scan', stats?.last_run ? new Date(stats.last_run).toLocaleString() : 'Never'],
              ['Scan AOI', '30.5, 31.5'],
            ]} />
            <div className="mt-2 flex flex-wrap gap-1.5">
              <Tag tone={allHealthy ? 'accent' : 'amber'}>{allHealthy ? 'all sources active' : `${inactiveCount} inactive`}</Tag>
              <Tag>honest hourly buckets</Tag>
            </div>
          </Section>
        </>
      )}
    </div>
  );
}
