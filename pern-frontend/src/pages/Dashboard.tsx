/**
 * Dashboard (/)
 * ------------
 * Structural migration to the approved reference's Briefing composition
 * (PERN-UI-Reference/pages/Dashboard.tsx):
 *   - one featured briefing (status, headline, short reading, actions)
 *   - a two-column split: the working column and a 296px ruled rail
 *   - rail = Domains index (icon, name, context, value) + snapshot facts
 *     + compliance/wind + system health + physical-sensor ledger
 *   - flat ruled sections instead of card tiles; no decorative chrome.
 *
 * Real PERN behaviour is unchanged: useData/useDevice live state, EHI trend
 * from history, compliance and wind stats from the backend, health probe,
 * CSV exports and the live/simulation switch. Text nodes asserted by
 * src/__tests__/pages.test.tsx ('75%', '5.2', '210°', '9.5',
 * 'Loading wind data…', 'System health unavailable') are kept verbatim.
 */
import { useState, useEffect } from 'react';
import { useData } from '../lib/data-provider';
import { useI18n } from '../lib/i18n';
import { useNavigate } from 'react-router';
import {
  AlertTriangle, Users, Droplet, Wind,
  Zap, ArrowRight, TrendingUp, Activity, Loader2,
  Download, FileSpreadsheet, FileText, Server,
  Gauge as GaugeIcon, Cpu,
} from 'lucide-react';
import {
  LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer
} from 'recharts';
import { ChartGrid, ChartTooltip, CHART_CURSOR, CHART_TICK } from '../components/charts';
import { useDevice } from '../lib/device-context';
import { getEHIHistory } from '../lib/historical-data';
import { epaAQIMulti } from '../lib/epa-standards';
import { SENSOR_TYPES } from '../lib/constants';
import { apiClient } from '../lib/api-client';
import { LiveBadge, Btn, Gauge, fmt } from '../components/ui';
import { PageBar, Section, Facts, Tag } from '../components/page-kit';
import { PageIntro, Def } from '../components/ux1/PageIntro';

/* ---------- conditions & compliance (backend brief) ---------- */

function ComplianceWindBrief({ noRealData }: { noRealData: boolean }) {
  const [compliance, setCompliance] = useState<{ countries: number; frameworks: number; overallPct: number } | null>(null);
  const [wind, setWind] = useState<{ speed: number; direction: number; gust: number } | null>(null);
  const navigate = useNavigate();
  useEffect(() => {
    apiClient.get('/v3/compliance/stats').then((r: any) => {
      if (r) setCompliance({
        countries: r.unique_countries ?? r.countries ?? 0,
        frameworks: r.frameworks ?? 0,
        overallPct: r.overall_pct ?? r.overallPct ?? r.averageCompliance ?? 0
      });
    }).catch(() => {});
    apiClient.get('/v3/wind/forecast').then((r: any) => {
      if (r && r.source === 'open-meteo' && Array.isArray(r.hourly) && r.hourly.length > 0) {
        const h = r.hourly[0];
        setWind({ speed: Number(h.wind_speed), direction: Number(h.wind_direction) || 0, gust: Number(h.wind_gust) || 0 });
      } else if (Array.isArray(r) && r.length > 0) {
        setWind({ speed: r[0].speed, direction: r[0].direction, gust: r[0].gust });
      }
    }).catch(() => {});
  }, []);
  if (noRealData) return null;
  return (
    <section aria-labelledby="brief" className="mt-8">
      <h2 id="brief" className="mb-1.5 text-md">Conditions &amp; compliance</h2>
      <Facts
        items={[
          compliance && ['Compliance', <span key="cv"><span>{compliance.overallPct}%</span> average · {compliance.countries} countries reporting · {compliance.frameworks} frameworks</span>],
          wind && ['Wind', <span key="wv"><span>{fmt(wind.speed)}</span> m/s · <span>{wind.direction}°</span> · gust <span>{fmt(wind.gust)}</span> m/s</span>],
          !compliance && ['Compliance', <span key="c" className="text-ink-3">Loading compliance data…</span>],
          !wind && ['Wind', <span key="w" className="text-ink-3">Loading wind data…</span>],
        ]}
      />
      <div className="mt-2.5 flex gap-3">
        <button type="button" onClick={() => navigate('/compliance')} className="link text-xs">Compliance details</button>
        <button type="button" onClick={() => navigate('/map')} className="link text-xs">Wind map</button>
      </div>
    </section>
  );
}

/* ---------- EHI trend ---------- */

function EhiTrendChart({ ehi: _ehi }: { ehi: number }) {
  const { selectedDevice } = useDevice();
  const history = getEHIHistory(selectedDevice?.id);

  if (history.length < 2) {
    return (
      <div className="flex h-40 flex-col items-center justify-center gap-2 text-sm text-ink-3 md:h-52">
        <TrendingUp size={18} className="opacity-40" />
        <span>Not enough readings for trend</span>
      </div>
    );
  }

  const data = history.map((v, i) => ({ t: i + 1, ehi: v }));

  return (
    <div className="h-40 md:h-52">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 5, right: 10, left: -10, bottom: 0 }}>
          <ChartGrid />
          <XAxis dataKey="t" tick={false} axisLine={false} tickLine={false} />
          <YAxis domain={[0, 100]} tick={CHART_TICK} axisLine={false} tickLine={false} />
          <Tooltip content={<ChartTooltip />} cursor={CHART_CURSOR} />
          <Line
            type="natural"
            dataKey="ehi"
            name="EHI"
            stroke="var(--ds-s1)"
            strokeWidth={2}
            dot={{ fill: 'var(--ds-s1)', strokeWidth: 2, r: 2.5 }}
            activeDot={{ r: 4.5, strokeWidth: 0, fill: 'var(--ds-s1)' }}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

/* ---------- export ---------- */

function ExportDropdown() {
  const [open, setOpen] = useState(false);
  const [exporting, setExporting] = useState(false);

  const handleExport = async (type: 'csv-readings' | 'csv-alerts') => {
    setExporting(true);
    try {
      if (type === 'csv-readings') {
        await apiClient.downloadCSV(apiClient.exportReadingsCSV(500), 'readings.csv');
      } else {
        await apiClient.downloadCSV(apiClient.exportAlertsCSV(200), 'alerts.csv');
      }
    } catch (err) {
      console.error('Export failed:', err);
    } finally {
      setExporting(false);
      setOpen(false);
    }
  };

  return (
    <div className="relative">
      <Btn variant="ghost" size="sm" onClick={() => setOpen(!open)} disabled={exporting}>
        {exporting ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} />}
        <span className="hidden sm:inline">Export</span>
      </Btn>
      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
          <div className="float absolute end-0 top-full z-50 mt-1 min-w-[180px] py-1">
            <button type="button" onClick={() => handleExport('csv-readings')} className="menu-item flex w-full items-center gap-2 px-3 py-2 text-sm text-ink-2 transition-colors hover:bg-hover hover:text-ink">
              <FileSpreadsheet size={14} /> Sensor Data (CSV)
            </button>
            <button type="button" onClick={() => handleExport('csv-alerts')} className="menu-item flex w-full items-center gap-2 px-3 py-2 text-sm text-ink-2 transition-colors hover:bg-hover hover:text-ink">
              <FileText size={14} /> Alert History (CSV)
            </button>
          </div>
        </>
      )}
    </div>
  );
}

/* ---------- helpers ---------- */

function computeAQI(pm25: number | null): number {
  return epaAQIMulti({ pm25: pm25 ?? undefined });
}
function computeWQI(ph: number | null): number {
  const pH = ph ?? 7.2;
  return Math.round(Math.abs(pH - 7.15) * 18);
}
/** A missing metric must read as "not measured" (em dash), never as an empty cell or a zero. */
function display(v: number | string | null | undefined): number | string {
  return v === null || v === undefined || v === '' ? '—' : v;
}

/* ---------- page ---------- */

export default function Dashboard() {
  const { data, isLive, setLiveMode, mqttConnected, lastUpdate, simulateNewReading, canSimulate, hasRealData } = useData();
  const { selectedDevice, connectedDevices } = useDevice();
  const navigate = useNavigate();
  const [isSwitchingMode, setIsSwitchingMode] = useState(false);
  const [backendHealth, setBackendHealth] = useState<{ status: string; uptime: number; mqtt: boolean; db: string } | null>(null);
  const [backendHealthFailed, setBackendHealthFailed] = useState(false);
  const { t } = useI18n();

  useEffect(() => {
    apiClient.getHealth().then((h: any) => {
      if (h && typeof h.db === 'string' && h.db.length > 0) {
        setBackendHealth({ status: h.status, uptime: h.uptime, mqtt: h.mqtt, db: h.db });
        setBackendHealthFailed(false);
      } else {
        setBackendHealth(null);
        setBackendHealthFailed(true);
      }
    }).catch(() => { setBackendHealth(null); setBackendHealthFailed(true); });
  }, []);

  const noRealData = isLive && !hasRealData;
  const ehiValid = data.ehi >= 0;

  const getEhiCategory = (score: number) => {
    if (score >= 80) return { label: t('dashboard.ehi.category.excellent'), color: 'emerald' as const };
    if (score >= 60) return { label: t('dashboard.ehi.category.good'), color: 'emerald' as const };
    if (score >= 40) return { label: t('dashboard.ehi.category.moderate'), color: 'amber' as const };
    if (score >= 20) return { label: t('dashboard.ehi.category.poor'), color: 'rose' as const };
    return { label: t('dashboard.ehi.category.critical'), color: 'rose' as const };
  };

  const category = ehiValid ? getEhiCategory(data.ehi) : { label: 'No Data', color: 'slate' as const };

  const aqiSensor = data.virtualSensors.find(v => v.id === 'aqi');
  const wqiSensor = data.virtualSensors.find(v => v.id === 'wqi');

  const activeAlerts = data.virtualSensors.filter(v => v.category === 'poor' || v.category === 'critical').length;
  const connectedCount = connectedDevices.filter(d => d.status === 'connected').length;

  const aqiValue = display(aqiSensor?.value ?? (noRealData ? null : computeAQI(data.physical.pm25)));
  const wqiValue = display(wqiSensor?.value ?? (noRealData ? null : computeWQI(data.physical.ph)));

  // Headline and reading are derived from real state only. No fabricated claims.
  const headline = !ehiValid
    ? 'No environmental health reading yet'
    : noRealData
      ? 'Live mode is on, waiting for real readings'
      : `Environmental health is ${String(category.label).toLowerCase()} at ${fmt(data.ehi)} of 100`;
  const pm25 = data.physical.pm25;
  const reading = [
    pm25 !== undefined ? `Fine particles (PM2.5) read ${fmt(pm25)} µg/m³` : null,
    aqiValue !== '—' && aqiValue !== undefined ? `air quality index ${fmt(aqiValue)}` : null,
    activeAlerts > 0 ? `${activeAlerts} alert${activeAlerts === 1 ? '' : 's'} need attention` : 'no active alert',
    connectedCount > 0 ? `${connectedCount} device${connectedCount === 1 ? '' : 's'} connected` : 'no device connected',
  ].filter(Boolean).join('; ') + '.';

  const domainRows = [
    { id: 'air', icon: Wind, color: 'var(--ds-aqua)', label: 'Air quality', sub: 'PM2.5 · AQI', value: aqiValue, to: '/sensors' },
    { id: 'water', icon: Droplet, color: 'var(--ds-s5)', label: 'Water quality', sub: 'pH · WQI', value: wqiValue, to: '/sensors' },
    { id: 'alerts', icon: AlertTriangle, color: 'var(--ds-alert)', label: 'Active alerts', sub: 'Poor or critical sensors', value: noRealData ? '—' : activeAlerts, to: '/alerts' },
    { id: 'devices', icon: Cpu, color: 'var(--ds-mineral)', label: 'Devices', sub: `${connectedDevices.length} registered`, value: noRealData ? '—' : `${connectedCount}/${connectedDevices.length}`, to: '/devices' },
  ];

  return (
    <div className="mx-auto max-w-[1400px]">
      <PageBar
        eyebrow={t('header.platform')}
        title={t('dashboard.title.page')}
        context={
          <>
            <span className="truncate">{data.location}{selectedDevice ? ` · ${selectedDevice.name}` : ''}</span>
            <LiveBadge on={isLive && mqttConnected} label={isLive ? undefined : 'Simulation'} />
            {ehiValid && <span className="num hidden text-xs text-ink-3 sm:inline">Updated {new Date(lastUpdate).toLocaleTimeString()}</span>}
          </>
        }
        actions={
          <>
            <ExportDropdown />
            <Btn
              variant={isLive ? 'primary' : 'ghost'}
              onClick={() => {
                setIsSwitchingMode(true);
                setLiveMode(!isLive);
                setTimeout(() => setIsSwitchingMode(false), 600);
              }}
            >
              {isLive ? t('dashboard.mode.live') : t('dashboard.mode.simulation')}
            </Btn>
            <Btn variant="ghost" disabled={!canSimulate || isLive} onClick={simulateNewReading}>
              <Zap size={14} /> Generate
            </Btn>
          </>
        }
      />

      <PageIntro
        question="What is the environment like right now, and what needs attention?"
        detail="EHI is a 0–100 health score (higher is healthier) that blends air quality, water quality and device coverage. Start with the briefing; if a domain looks off, open it for evidence."
        next={[
          { label: 'Investigate a location', to: '/explorer' },
          { label: 'Evidence & sources', to: '/observatory' },
        ]}
      />

      {isSwitchingMode && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50 backdrop-blur-sm">
          <div className="float flex items-center gap-3 px-6 py-4">
            <Loader2 size={18} className="animate-spin text-accent-text" />
            <span className="text-sm font-medium">{t('dashboard.switchingMode', undefined, { mode: isLive ? t('dashboard.mode.live') : t('dashboard.mode.simulation') })}</span>
          </div>
        </div>
      )}

      <div className="mt-7 grid gap-x-14 gap-y-11 xl:grid-cols-[minmax(0,1fr)_296px]">
        {/* Working column: featured briefing, trend, virtual-sensor ledger */}
        <div className="min-w-0">
          <section aria-label="Environmental briefing" data-tour="situation">
            <div className="flex flex-wrap items-center gap-2.5 text-sm text-ink-3">
              <span className="inline-flex items-center gap-1.5"><GaugeIcon size={14} /> {t('dashboard.ehi.label')}</span>
              <Tag tone={category.color === 'emerald' ? 'accent' : category.color === 'amber' ? 'amber' : category.color === 'rose' ? 'alert' : undefined}>
                {category.label}
              </Tag>
            </div>
            <h2 className="mt-2 max-w-[26ch] text-[2.1rem] leading-[1.16] [font-weight:430]">{headline}</h2>
            <p className="mt-2.5 max-w-[62ch] text-md text-ink-2">{reading}</p>
            <div className="mt-5 flex flex-wrap items-center gap-2.5">
              <Btn variant="primary" size="sm" onClick={() => navigate('/ai')}>AI analysis <ArrowRight size={13} /></Btn>
              <Btn variant="ghost" size="sm" onClick={() => navigate('/sensors')}><Activity size={13} /> Sensors</Btn>
              <Btn variant="ghost" size="sm" onClick={() => navigate('/virtual-sensors')}><GaugeIcon size={13} /> Virtual</Btn>
              <span className="ms-auto flex items-baseline gap-2 pe-1">
                <span className="num text-3xl leading-none text-ink [font-weight:330]">{ehiValid ? fmt(data.ehi) : '—'}</span>
                <Def term="EHI / 100" className="text-xs text-ink-3">0–100 health score, higher is healthier. It blends air quality, water quality and how much of the device fleet is reporting.</Def>
              </span>
            </div>
            <div className="mt-4 flex items-center gap-6 border-t border-line pt-4">
              <Gauge value={ehiValid ? data.ehi : 0} max={100} size={104} label="EHI" unit="%" />
              <dl className="min-w-0 flex-1 text-sm">
                <div className="flex items-baseline justify-between gap-4 border-b border-line py-1.5">
                  <dt><Def term="Air" className="text-ink-3">US EPA Air Quality Index from PM2.5. Higher is worse (0–50 good, 100+ unhealthy for sensitive groups).</Def></dt>
                  <dd className="num text-ink">{aqiValue}</dd>
                </div>
                <div className="flex items-baseline justify-between gap-4 border-b border-line py-1.5">
                  <dt><Def term="Water" className="text-ink-3">Water quality index derived from pH and related water readings. Higher is better.</Def></dt>
                  <dd className="num text-ink">{wqiValue}</dd>
                </div>
                <div className="flex items-baseline justify-between gap-4 py-1.5">
                  <dt><Def term="Devices connected" className="text-ink-3">Devices currently reporting to the platform, out of all registered devices.</Def></dt>
                  <dd className="num text-ink">{connectedCount}/{connectedDevices.length}</dd>
                </div>
              </dl>
            </div>
          </section>

          <section aria-labelledby="trend" className="mt-10">
            <div className="mb-2 flex flex-wrap items-end justify-between gap-2">
              <div>
                <h2 id="trend" className="text-md">{t('dashboard.chart.ehiTrendTitle')}</h2>
                <p className="mt-0.5 flex items-center gap-1 text-xs text-ink-3">
                  <TrendingUp size={12} /> {category.label} {t('dashboard.chart.trendSuffix')}
                </p>
              </div>
              <Btn variant="ghost" size="sm" onClick={() => navigate('/analytics')}>
                {t('dashboard.button.viewAnalytics')} <ArrowRight size={12} />
              </Btn>
            </div>
            <div className="border-t border-line pt-4">
              {ehiValid ? (
                <EhiTrendChart ehi={data.ehi} />
              ) : (
                <div className="flex h-40 items-center justify-center text-sm text-ink-3 md:h-52">
                  {noRealData ? 'Awaiting real EHI data from connected devices…' : 'No trend data yet.'}
                </div>
              )}
            </div>
          </section>

          <Section
            title={t('dashboard.section.virtualSensors')}
            actions={<Btn variant="ghost" size="sm" onClick={() => navigate('/sensors')}>{t('dashboard.button.viewAll')} <ArrowRight size={12} /></Btn>}
          >
            <ul className="border-t border-line">
              {data.virtualSensors.slice(0, 5).map((vs, idx) => (
                <li key={idx} className="flex items-center gap-4 border-b border-line py-3">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm text-ink">{vs.name}</span>
                    <span className="block truncate font-mono text-[10px] text-ink-3">{vs.formula}</span>
                  </span>
                  <span className="num shrink-0 text-end">
                    <span className="text-lg font-semibold tabular-nums text-ink">{fmt(vs.value)}</span>
                    <span className="ms-1 text-[11px] text-ink-3">{vs.unit}</span>
                  </span>
                  <Tag>{vs.category}</Tag>
                </li>
              ))}
            </ul>
          </Section>
        </div>

        {/* Ruled rail */}
        <aside className="min-w-0">
          <section aria-labelledby="domains">
            <h2 id="domains" className="mb-1.5 text-md">Domains</h2>
            <ul>
              {domainRows.map((d) => {
                const Icon = d.icon;
                return (
                  <li key={d.id} className="border-b border-line last:border-0">
                    <button type="button" onClick={() => navigate(d.to)} className="group flex w-full items-center gap-3 py-2.5 text-start">
                      <Icon size={19} style={{ color: d.color }} className="shrink-0" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm text-ink group-hover:text-accent-text">{d.label}</span>
                        <span className="block truncate text-xs text-ink-3">{d.sub}</span>
                      </span>
                      <span className="num text-md text-ink">{d.value}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>

          <section aria-labelledby="snapshot" className="mt-8">
            <h2 id="snapshot" className="mb-1.5 text-md">Reading this page</h2>
            <Facts
              items={[
                ['EHI', 'combined 0–100 health score; higher is better'],
                ['AQI', 'air quality; higher is worse (EPA)'],
                ['WQI', 'water quality; higher is better'],
                ['Freshness', 'the "Updated" time in the header is the last reading'],
              ]}
            />
          </section>

          <ComplianceWindBrief noRealData={noRealData} />

          {(backendHealth || backendHealthFailed) && (
            <section aria-labelledby="health" className="mt-8">
              <h2 id="health" className="mb-1.5 flex items-center gap-2 text-md">
                <Server size={14} className="text-ink-3" /> System health
              </h2>
              {backendHealth ? (
                <Facts
                  items={[
                    ['Backend', <span key="b" className="inline-flex items-center gap-1.5"><span className={`h-1.5 w-1.5 rounded-full ${backendHealth.status === 'ok' ? 'bg-accent-text' : 'bg-alert'}`} />v3.1.0</span>],
                    ['MQTT', <span key="m" className="inline-flex items-center gap-1.5"><span className={`h-1.5 w-1.5 rounded-full ${mqttConnected ? 'bg-accent-text' : 'bg-[var(--ds-amber)]'}`} />{mqttConnected ? 'Connected' : 'Disconnected'}</span>],
                    ['Database', <span key="d" className="inline-flex items-center gap-1.5"><span className={`h-1.5 w-1.5 rounded-full ${backendHealth.db.startsWith('ok') ? 'bg-accent-text' : 'bg-[var(--ds-amber)]'}`} />{backendHealth.db}</span>],
                    ['Uptime', `${Math.floor(backendHealth.uptime / 60)}m`],
                    ['Active sensors', Object.keys(data.physical).length],
                  ]}
                />
              ) : (
                <p className="text-xs text-[var(--ds-amber)]">
                  System health unavailable — the backend did not return a valid health response. Other panels are unaffected.
                </p>
              )}
            </section>
          )}

          <section aria-labelledby="physical" className="mt-8">
            <h2 id="physical" className="mb-1.5 flex items-center gap-2 text-md">
              {t('dashboard.section.livePhysicalSensors')}
              <LiveBadge on={isLive && mqttConnected} label={isLive && mqttConnected ? 'STREAMING' : 'STATIC'} />
            </h2>
            <div className="grid grid-cols-2 gap-px overflow-hidden rounded-[8px] border border-line bg-line sm:grid-cols-3 xl:grid-cols-2">
              {Object.entries(data.physical).map(([key, value]) => {
                const meta = SENSOR_TYPES[key as keyof typeof SENSOR_TYPES];
                return (
                  <div key={key} className="bg-bg px-3 py-2.5">
                    <div className="truncate text-[10px] uppercase tracking-wider text-ink-3">{meta?.name ?? key}</div>
                    <div className="mt-0.5 truncate text-base font-semibold tabular-nums text-ink">
                      {fmt(value)}<span className="ms-0.5 text-[10px] font-normal text-ink-3">{meta?.unit ?? ''}</span>
                    </div>
                  </div>
                );
              })}
            </div>
            {isLive && !hasRealData && (
              <div className="mt-3 rounded-[8px] border border-dashed border-line-2 p-3 text-center text-xs text-ink-3">
                {selectedDevice
                  ? <>Viewing <span className="text-accent-text">{selectedDevice.name}</span> — waiting for data.</>
                  : <>No device data. Connect one from <span className="text-accent-text">Connect Device</span>.</>}
              </div>
            )}
          </section>

          <div className="mt-8 flex items-center gap-3 border-t border-line pt-3 text-xs text-ink-3">
            <Users size={13} />
            <span className="min-w-0 flex-1 truncate">{connectedDevices.length} registered · {connectedCount} online</span>
            <button type="button" onClick={() => navigate('/devices')} className="link">Devices</button>
          </div>
        </aside>
      </div>
    </div>
  );
}
