import { useState, useEffect, useMemo, useCallback } from 'react';
import { useSearchParams } from 'react-router';
import { useData } from '../lib/data-provider';
import { apiClient } from '../lib/api-client';
import { useDevice } from '../lib/device-context';
import { useI18n } from '../lib/i18n';
import { Skeleton } from '../components/Skeleton';
import { ErrorState } from '../components/ErrorState';
import { SENSOR_TYPES } from '../lib/constants';
import { Card, Pill, Btn, fmt } from '../components/ui';
import { PageBar, Section, Panel, Facts, Segmented, EmptyNote, Tag } from '../components/page-kit';
import { PageIntro } from '../components/ux1/PageIntro';
import {
  LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer,
  RadarChart, PolarGrid, PolarAngleAxis, PolarRadiusAxis, Radar,
  BarChart, Bar, Legend
} from 'recharts';
import { ChartGrid, ChartTooltip, CHART_CURSOR, CHART_TICK } from '../components/charts';
import { useToast } from '../components/Toast';
import { Download, Globe } from 'lucide-react';

/* ---------------------------------------------------------------------------
 * Environmental change intelligence panel (Phase 10 W5): consumes the real
 * GET /environmental-analytics/brief contract. Gate-ok series come from
 * /availability; nothing is synthesised client-side — empty/error states
 * say so explicitly.
 * ------------------------------------------------------------------------ */

export interface GateOkSeries {
  source: string;
  variable: string;
  unit: string;
  n: number;
  simulated: number;
}

/** Flatten availability into gate-ok (source, variable) pairs, largest n first. */
export function gateOkSeries(availability: any): GateOkSeries[] {
  const sources: any[] = Array.isArray(availability?.sources) ? availability.sources : [];
  const out: GateOkSeries[] = [];
  for (const s of sources) {
    const vars: any[] = Array.isArray(s?.variables) ? s.variables : [];
    for (const v of vars) {
      if (v && v.gate === 'ok' && typeof v.variable === 'string') {
        out.push({ source: String(s.source_type), variable: v.variable, unit: String(v.unit || ''), n: Number(v.n || 0), simulated: Number(s.simulated || 0) });
      }
    }
  }
  return out.sort((a, b) => b.n - a.n || a.source.localeCompare(b.source) || a.variable.localeCompare(b.variable));
}

export function buildBriefQuery(source: string, variable: string, resolution: string): string {
  const q = new URLSearchParams({ source, variable, resolution });
  return q.toString();
}

const BRIEF_RESOLUTIONS = [
  { value: 'day', label: 'Day' },
  { value: 'hour', label: 'Hour' },
  { value: 'week', label: 'Week' },
] as const;

function briefFindingText(f: any): string {
  if (typeof f === 'string') return f;
  if (f && typeof f === 'object') {
    for (const k of ['statement', 'finding', 'text']) {
      if (typeof f[k] === 'string' && f[k]) return String(f[k]);
    }
    return JSON.stringify(f);
  }
  return String(f ?? '');
}

function ChangeIntelligencePanel() {
  const { t } = useI18n();
  const { toast } = useToast();
  const [availability, setAvailability] = useState<any>(null);
  const [availError, setAvailError] = useState(false);
  const [series, setSeries] = useState<GateOkSeries[]>([]);
  const [selected, setSelected] = useState<string>('');
  const [resolution, setResolution] = useState<string>('day');
  const [brief, setBrief] = useState<any>(null);
  const [briefLoading, setBriefLoading] = useState(false);
  const [briefError, setBriefError] = useState(false);

  useEffect(() => {
    apiClient.get<any>('/environmental-analytics/availability')
      .then((r: any) => {
        setAvailability(r);
        const ok = gateOkSeries(r);
        setSeries(ok);
        const preferred = ok.find((s) => s.source === 'sensor_community' && s.variable === 'pm25') || ok[0];
        if (preferred) setSelected(`${preferred.source}::${preferred.variable}`);
      })
      .catch(() => setAvailError(true));
  }, []);

  const loadBrief = useCallback((source: string, variable: string, res: string) => {
    setBriefLoading(true);
    setBriefError(false);
    apiClient.get<any>(`/environmental-analytics/brief?${buildBriefQuery(source, variable, res)}`)
      .then((r: any) => setBrief(r && typeof r === 'object' ? r : null))
      .catch(() => { setBrief(null); setBriefError(true); toast('Environmental brief could not be loaded — the server did not return one, so nothing is shown as computed.', 'error'); })
      .finally(() => setBriefLoading(false));
  }, [toast]);

  useEffect(() => {
    if (!selected) return;
    const [source, variable] = selected.split('::');
    if (source && variable) loadBrief(source, variable, resolution);
  }, [selected, resolution, loadBrief]);

  const mainFindings: any[] = Array.isArray(brief?.main_findings) ? brief.main_findings : [];
  const supporting: any[] = Array.isArray(brief?.supporting_findings) ? brief.supporting_findings : [];
  const cd = brief?.change_detection || null;
  const md = brief?.missing_data || null;

  return (
    <Section
      title={t('analytics.changeIntelligence.title', 'Environmental change intelligence')}
      desc={t('analytics.changeIntelligence.desc', 'Evidence-linked brief over the selected persisted series: supported findings with method and n, change-detection strata, and missing-data coverage. Statistical descriptions only — no causal claim.')}
    >
      <Panel className="pt-4">
        {availError ? (
          <EmptyNote title="Availability unavailable">The series catalogue could not be loaded from the server, so no source/variable can be offered honestly. Retry from the range selector or reload the page.</EmptyNote>
        ) : series.length === 0 ? (
          <EmptyNote title="No gate-ok series">No stored series currently passes unit gating, so no brief can be computed. Availability counts stored records; it does not certify provider reachability.</EmptyNote>
        ) : (
          <>
            <div className="mb-4 flex flex-wrap items-end gap-3">
              <label className="block text-xs text-[var(--text-secondary)]">
                Source · variable (gate-ok only)
                <select
                  className="mt-1 block w-full min-w-[260px] rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--text-primary)]"
                  value={selected}
                  onChange={(e) => setSelected(e.target.value)}
                  aria-label="Source and variable"
                >
                  {series.map((s) => (
                    <option key={`${s.source}::${s.variable}`} value={`${s.source}::${s.variable}`}>
                      {s.source} · {s.variable} ({s.unit || 'unit?'}, n={s.n}{s.simulated > 0 ? `, ${s.simulated} simulated excluded` : ''})
                    </option>
                  ))}
                </select>
              </label>
              <Segmented label="Resolution" value={resolution} onChange={setResolution} options={BRIEF_RESOLUTIONS.map((r) => ({ value: r.value, label: r.label }))} />
              {brief?.status ? <Pill tone={brief.status === 'ok' ? 'emerald' : 'amber'}>{String(brief.status)}</Pill> : null}
              {brief?.unit ? <Tag>{String(brief.unit)}</Tag> : null}
            </div>

            {briefLoading && <p className="text-sm text-[var(--text-secondary)]">Computing brief from persisted records…</p>}
            {briefError && <EmptyNote title="Brief unavailable">The brief endpoint did not return a result for this series. No findings are shown rather than invented.</EmptyNote>}
            {!briefLoading && !briefError && brief && brief.status !== 'ok' && (
              <EmptyNote title="Insufficient supported findings">
                {brief.reason ? String(brief.reason) : 'No supported findings in the insight pack for this source/variable/window.'} Supporting (non-ok) findings are listed below.
              </EmptyNote>
            )}

            {mainFindings.length > 0 && (
              <ul className="space-y-3">
                {mainFindings.map((f: any, i: number) => (
                  <li key={i} className="border-t border-[var(--border)] pt-3 first:border-t-0 first:pt-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-medium text-[var(--text-primary)]">{f?.title || f?.type || 'Finding'}</span>
                      {f?.n != null ? <Tag>n={String(f.n)}</Tag> : null}
                      {f?.unit ? <Tag tone="accent">{String(f.unit)}</Tag> : null}
                    </div>
                    <p className="mt-1 text-sm text-[var(--text-secondary)]">{briefFindingText(f)}</p>
                    {f?.method ? <p className="mt-1 font-mono text-xs text-[var(--text-tertiary)]">method: {String(f.method)}</p> : null}
                    {Array.isArray(f?.limitations) && f.limitations.length > 0 ? (
                      <p className="mt-1 text-xs text-[var(--text-tertiary)]">Limitations: {f.limitations.map((x: any) => briefFindingText(x)).join('; ')}</p>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}

            {cd && (
              <div className="mt-5 border-t border-[var(--border)] pt-3">
                <h3 className="text-sm font-medium text-[var(--text-primary)]">Change detection (Pettitt per stratum)</h3>
                <p className="mt-1 text-sm text-[var(--text-secondary)]">
                  {cd.detected
                    ? `Change point detected in ${cd.detected_strata_count} of ${cd.strata_count} strata.`
                    : `No change point detected (${cd.detected_strata_count || 0} of ${cd.strata_count || 0} strata).`}
                  {cd.method ? ` Method: ${String(cd.method)}.` : ''}
                </p>
                {Array.isArray(cd.strata) && cd.strata.map((s: any, i: number) => (
                  <p key={i} className="mt-1 font-mono text-xs text-[var(--text-tertiary)]">
                    stratum {s?.group ? String(s.group) : i + 1}: n_buckets={String(s?.n_buckets ?? '—')}, detected={String(s?.pettitt?.detected ?? '—')}
                    {s?.pettitt?.split_at ? `, split ${String(s.pettitt.split_at)}` : ''}
                    {s?.pettitt?.p != null ? `, p=${String(s.pettitt.p)}` : ''}
                    {s?.pettitt?.median_difference != null ? `, median Δ ${String(s.pettitt.median_difference)}` : ''}
                  </p>
                ))}
              </div>
            )}

            {md && (
              <div className="mt-3">
                <h3 className="text-sm font-medium text-[var(--text-primary)]">Missing-data coverage</h3>
                <p className="mt-1 text-sm text-[var(--text-secondary)]">
                  Completeness {md.completeness != null ? `${Math.round(Number(md.completeness) * 1000) / 10}%` : 'unknown'} at {String(md.resolution || resolution)} resolution
                  {md.observed_buckets != null && md.expected_buckets != null ? ` (${String(md.observed_buckets)} of ${String(md.expected_buckets)} buckets)` : ''}
                  {md.gap_count != null ? `, ${String(md.gap_count)} gap(s)` : ''}
                  {md.cadence_regularity ? `, cadence '${String(md.cadence_regularity)}'` : ''}.
                </p>
              </div>
            )}

            {supporting.length > 0 && (
              <details className="mt-4">
                <summary className="cursor-pointer text-sm text-[var(--text-secondary)]">Supporting findings ({supporting.length} not ok — insufficient/incompatible)</summary>
                <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-[var(--text-tertiary)]">
                  {supporting.map((f: any, i: number) => <li key={i}>{briefFindingText(f)}</li>)}
                </ul>
              </details>
            )}

            {brief?.limitations?.length > 0 && (
              <p className="mt-4 text-xs text-[var(--text-tertiary)]">{Array.isArray(brief.limitations) ? brief.limitations.map((x: any) => briefFindingText(x)).join(' ') : ''}</p>
            )}
            {availability?.limitations?.length > 0 && (
              <p className="mt-1 text-xs text-[var(--text-tertiary)]">{availability.limitations.join(' ')}</p>
            )}
          </>
        )}
      </Panel>
    </Section>
  );
}

function EmptyChart({ message }: { message: string }) {
  return (
    <div className="flex h-72 items-center justify-center px-6 text-center text-sm text-[var(--text-tertiary)]">
      {message}
    </div>
  );
}

const DAY_RANGES = [7, 14, 30] as const;

export default function AnalyticsPage() {
  const { data, isLive, hasRealData } = useData();
  const { selectedDevice } = useDevice();
  const { t } = useI18n();
  const { toast } = useToast();
  const [loading, setLoading] = useState(true);
  const [ehiHistory, setEhiHistory] = useState<Array<{ ehi: number; recordedAt: string }>>([]);
  const [complianceTrends, setComplianceTrends] = useState<Array<{ country: string; compliance: number; framework: string }>>([]);
  const [fetchError, setFetchError] = useState(false);
  const [searchParams, setSearchParams] = useSearchParams();
  const [days, setDays] = useState<number>(() => {
    const d = Number(searchParams.get('days'));
    return d === 14 || d === 30 ? d : 7;
  });
  const noRealData = isLive && !hasRealData;

  useEffect(() => {
    const timer = setTimeout(() => setLoading(false), 300);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    const from = new Date(Date.now() - days * 86400000).toISOString();
    setFetchError(false);
    apiClient.getEHIHistory(selectedDevice?.id, from).then(raw => {
      const mapped = (Array.isArray(raw) ? raw : []).map((r: any) => ({
        ehi: Number(r.ehi ?? 0),
        recordedAt: r.recordedAt || r.recorded_at,
      }));
      setEhiHistory(mapped);
    }).catch(() => { setEhiHistory([]); setFetchError(true); });
  }, [selectedDevice?.id, days]);

  const handleDaysChange = useCallback((d: number) => {
    setDays(d);
    const params = new URLSearchParams(searchParams);
    params.set('days', String(d));
    setSearchParams(params, { replace: true });
  }, [searchParams, setSearchParams]);

  const handleRetry = useCallback(() => {
    const from = new Date(Date.now() - days * 86400000).toISOString();
    setFetchError(false);
    apiClient.getEHIHistory(selectedDevice?.id, from).then(raw => {
      const mapped = (Array.isArray(raw) ? raw : []).map((r: any) => ({
        ehi: Number(r.ehi ?? 0),
        recordedAt: r.recordedAt || r.recorded_at,
      }));
      setEhiHistory(mapped);
    }).catch(() => { setEhiHistory([]); setFetchError(true); });
  }, [days, selectedDevice?.id]);

  useEffect(() => {
    apiClient.get('/v3/compliance/trends').then((r: any) => {
      // The endpoint returns a summary object; per-country rows live in
      // `by_country` (computed from real stored reports only).
      if (r && Array.isArray(r.by_country)) setComplianceTrends(r.by_country);
    }).catch(err => console.warn('[Analytics] fetch error:', err));
  }, []);

  const trendData = useMemo(() => {
    if (ehiHistory.length < 2) return [];
    return ehiHistory.map((r, i) => ({
      t: new Date(r.recordedAt).toLocaleTimeString(),
      ehi: r.ehi,
      idx: i,
    }));
  }, [ehiHistory]);

  const radarData = useMemo(() => {
    return (data.virtualSensors || []).map(vs => {
      const cfg = SENSOR_TYPES[vs.id as keyof typeof SENSOR_TYPES];
      const [lo, hi] = cfg?.safeRange ?? [0, 100];
      const span = Math.max(hi - lo, 1e-9);
      const pct = Math.min(100, Math.max(0, ((Number(vs.value) - lo) / span) * 100));
      return {
        subject: vs.name.length > 12 ? vs.name.substring(0, 10) + '…' : vs.name,
        value: Math.round(pct * 10) / 10,
        fullMark: 100,
      };
    });
  }, [data.virtualSensors]);

  const stats = useMemo(() => {
    if (ehiHistory.length === 0) return null;
    const values = ehiHistory.map(r => r.ehi);
    const mean = values.reduce((s, v) => s + v, 0) / values.length;
    const min = Math.min(...values);
    const max = Math.max(...values);
    const variance = values.reduce((s, v) => s + (v - mean) ** 2, 0) / values.length;
    return { mean: mean.toFixed(1), min: min.toFixed(1), max: max.toFixed(1), std: Math.sqrt(variance).toFixed(1), count: values.length };
  }, [ehiHistory]);

  return (
    <div className="mx-auto max-w-[1300px]">
      <PageBar
        eyebrow="Intelligence"
        title={t('analytics.title', 'Advanced Analytics')}
        context={<span>{t('analytics.subtitle', 'Trends • Radar • Distribution • Correlations')}</span>}
        actions={
          <>
            <Segmented
              label="Range"
              value={String(days)}
              onChange={(v) => handleDaysChange(Number(v))}
              options={DAY_RANGES.map(d => ({ value: String(d), label: `${d}d` }))}
            />
            {noRealData ? <Pill tone="amber">{t('analytics.awaitingRealData', 'Awaiting real data')}</Pill> : undefined}
            <Btn variant="ghost" size="sm" onClick={() => apiClient.downloadCSV(apiClient.exportReadingsCSV(500, selectedDevice?.id), 'readings.csv').catch(err => { console.warn('[Analytics] export error:', err); toast(err instanceof Error ? err.message : t('analytics.exportFailed', 'Export failed — no file was downloaded.'), 'error'); })} aria-label={t('analytics.exportAria', 'Export analytics data')}>
              <Download size={12} /> {t('analytics.exportCsv', 'Export CSV')}
            </Btn>
          </>
        }
      />
      <PageIntro
        question="How is the environment changing over time?"
        detail="Use the range selector to compare recent history. EHI trend shows overall direction; the radar shows which virtual sensors are strongest or weakest. If charts are empty, the selected device has not produced enough real readings yet."
        next={[
          { label: 'See forecasts', to: '/predictions' },
          { label: 'Check alerts', to: '/alerts' },
          { label: 'View live sensors', to: '/sensors' },
        ]}
      />

      {stats && (
        <div className="mt-6 grid grid-cols-2 gap-px overflow-hidden rounded-[8px] border border-[var(--border)] bg-[var(--border)] sm:grid-cols-3 lg:grid-cols-5">
          {[
            { label: t('analytics.stat.readings', 'Readings'), value: String(stats.count) },
            { label: t('analytics.meanEhi', 'Mean EHI'), value: stats.mean },
            { label: t('analytics.stat.min', 'Min'), value: stats.min },
            { label: t('analytics.stat.max', 'Max'), value: stats.max },
            { label: t('analytics.stat.stdDev', 'Std Dev'), value: stats.std },
          ].map(s => (
            <div key={s.label} className="bg-[var(--bg-0)] px-4 py-3">
              <div className="text-[10px] uppercase tracking-wider text-[var(--text-tertiary)]">{s.label}</div>
              <div className="mt-0.5 font-mono text-xl font-semibold tabular-nums text-[var(--text-primary)]">{fmt(s.value)}</div>
            </div>
          ))}
        </div>
      )}

      <ChangeIntelligencePanel />

      {loading ? (
        <div className="mt-6 grid gap-6 lg:grid-cols-2">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className={`rounded-[8px] border border-[var(--border)] bg-[var(--surface)] p-4 ${i < 2 ? '' : 'lg:col-span-2'}`}>
              <Skeleton className="mb-4 h-4 w-40" />
              <Skeleton className="h-64 w-full rounded-xl" />
            </div>
          ))}
        </div>
      ) : fetchError ? (
        <div className="mt-6"><Panel><ErrorState onRetry={handleRetry} /></Panel></div>
      ) : (
        <div className="mt-10 grid gap-x-12 gap-y-10 lg:grid-cols-2">
          <Section title={t('analytics.chart.ehiTrendTitle', 'Environmental Health Index Trend (12h)')}>
            <Panel className="pt-4">
              {trendData.length >= 2 ? (
                <div className="h-72">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={trendData}>
                      <ChartGrid />
                      <XAxis dataKey="t" tick={false} axisLine={false} tickLine={false} />
                      <YAxis domain={[0, 100]} tick={CHART_TICK} axisLine={false} tickLine={false} />
                      <Tooltip content={<ChartTooltip />} cursor={CHART_CURSOR} />
                      <Line type="natural" dataKey="ehi" name="EHI" stroke="var(--emerald)" strokeWidth={2.5} dot={false} activeDot={{ r: 4, strokeWidth: 0 }} />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              ) : (
                <EmptyChart message={noRealData ? t('analytics.empty.ehiAwaiting', 'Awaiting real EHI data from connected devices…') : t('analytics.empty.ehiHistory', 'Not enough history yet — keep Live Mode running to build the trend.')} />
              )}
            </Panel>
          </Section>

          <Section title={t('analytics.chart.virtualSensorProfile', 'Virtual Sensor Profile')}>
            <Panel className="pt-4">
              {radarData.length > 0 ? (
                <div className="h-72">
                  <ResponsiveContainer width="100%" height="100%">
                    <RadarChart data={radarData}>
                      <PolarGrid stroke="var(--border)" strokeOpacity={0.5} />
                      <PolarAngleAxis dataKey="subject" stroke="var(--text-secondary)" tick={CHART_TICK} />
                      <PolarRadiusAxis domain={[0, 100]} stroke="var(--border)" tick={CHART_TICK} />
                      <Tooltip content={<ChartTooltip />} />
                      <Radar name={t('analytics.radarValue', 'Value')} dataKey="value" stroke="var(--emerald)" fill="var(--emerald)" fillOpacity={0.35} strokeWidth={2} />
                    </RadarChart>
                  </ResponsiveContainer>
                </div>
              ) : (
                <EmptyChart message={noRealData ? t('analytics.empty.radarAwaiting', 'No virtual sensors yet — connect a device sending real readings.') : t('analytics.empty.radarEmpty', 'No virtual sensor data available.')} />
              )}
            </Panel>
          </Section>

          {/* Compliance Trends */}
          {complianceTrends.length > 0 && (
            <Section className="lg:col-span-2" title={<span className="flex items-center gap-2"><Globe size={16} className="text-[var(--violet)]" />{t('analytics.complianceByCountry', 'Compliance Trends by Country')}</span>}>
              <Panel className="pt-4">
                <div className="h-64">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={complianceTrends} margin={{ top: 5, right: 10, left: -10, bottom: 20 }}>
                      <ChartGrid />
                      <XAxis dataKey="country" tick={CHART_TICK} axisLine={false} tickLine={false} angle={-15} textAnchor="end" height={40} />
                      <YAxis domain={[0, 100]} tick={CHART_TICK} axisLine={false} tickLine={false} />
                      <Tooltip content={<ChartTooltip />} cursor={{ fill: 'var(--surface-hover)' }} />
                      <Legend wrapperStyle={{ fontSize: 11 }} />
                      <Bar dataKey="compliance" name={t('analytics.compliancePct', 'Compliance %')} fill="var(--violet)" radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </Panel>
            </Section>
          )}

          <Section className="lg:col-span-2" title={t('analytics.realOnlyTitle', 'Computed from real inputs only')}>
            <EmptyNote title={t('analytics.realOnlyBody', 'All analytics above are computed exclusively from real sensor inputs. No simulated or estimated values are shown in Live Mode.')}>
              Every chart on this page reads stored readings; nothing is synthesised to fill a gap.
            </EmptyNote>
            <div className="mt-2 flex flex-wrap gap-1.5">
              <Tag>real inputs only</Tag>
              <Tag tone="accent">{days}-day window</Tag>
            </div>
          </Section>
        </div>
      )}
    </div>
  );
}
