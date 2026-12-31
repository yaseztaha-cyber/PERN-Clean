import { useMemo } from 'react';
import { useData } from '../lib/data-provider';
import { SENSOR_TYPES } from '../lib/constants';
import { exportToCSV, exportToExcel } from '../lib/export-utils';
import { showToast } from '../components/Toast';
import { PageErrorBoundary } from '../components/PageErrorBoundary';
import { PageIntro, ContinueTo } from '../components/ux1/PageIntro';
import { useI18n } from '../lib/i18n';
import { epaAQIMulti, aqiCategory, WHO_GUIDELINES } from '../lib/epa-standards';
import { computeEstimatedSensors } from '../lib/virtual-sensor-estimators';
import { Pill, Btn, Badge, fmt, Gauge, ProgressBar } from '../components/ui';
import { PageBar, Section, Panel, Facts, Tag } from '../components/page-kit';
import { Download, FileSpreadsheet, Activity, Cpu, CheckCircle2, AlertTriangle, Sigma, Gauge as GaugeIcon } from 'lucide-react';

export default function SensorsPage() {
  return (
    <PageErrorBoundary pageName="Sensors">
      <SensorsContent />
    </PageErrorBoundary>
  );
}

function SensorsContent() {
  const { data, updatePhysicalReading, isLive } = useData();
  const { t } = useI18n();

  const totalVirtual = data.virtualSensors.length;
  const avgConfidence = totalVirtual > 0
    ? Math.round(data.virtualSensors.reduce((s, v) => s + v.confidence, 0) / totalVirtual)
    : 0;

  const estimatedResult = useMemo(() => computeEstimatedSensors(data.physical), [data.physical]);
  const estimated = estimatedResult.all;

  const aqi = useMemo(() => {
    const p = data.physical;
    const hasPollutants = p.pm25 !== undefined || p.pm10 !== undefined || p.no2 !== undefined || p.so2 !== undefined || p.co !== undefined;
    if (!hasPollutants) return null;
    return epaAQIMulti({ pm25: p.pm25, pm10: p.pm10, no2: p.no2, so2: p.so2, co: p.co });
  }, [data.physical]);
  const aqiCat = useMemo(() => (aqi === null ? null : aqiCategory(aqi)), [aqi]);

  return (
    <div className="mx-auto max-w-[1400px]">
      <PageBar
        eyebrow="Monitoring"
        title={t('sensors.title', 'Live Sensor Monitoring')}
        context={
          <>
            <span>{Object.keys(data.physical).length} physical · {totalVirtual} virtual</span>
            <Pill tone={isLive ? 'emerald' : 'slate'}>
              {isLive ? t('sensors.badge.liveFromMqtt', 'LIVE FROM MQTT') : t('sensors.badge.simulationMode', 'SIMULATION MODE')}
            </Pill>
          </>
        }
        actions={
          <>
            <Btn variant="ghost" size="sm" onClick={() => { exportToCSV(data, 'pern-sensors'); showToast(t('sensors.toast.csvExportSuccess', 'CSV exported successfully!'), 'success'); }}>
              <Download size={13} /> .csv
            </Btn>
            <Btn variant="primary" size="sm" onClick={() => { exportToExcel(data, 'pern-sensors'); showToast(t('sensors.toast.excelExportSuccess', 'Excel file downloaded!'), 'success'); }}>
              <FileSpreadsheet size={13} /> .xlsx
            </Btn>
          </>
        }
      />

      <PageIntro
        question={t('sensors.intro.question', 'What is the environment measuring right now — and is it live or simulated?')}
        detail={isLive
          ? t('sensors.intro.live', 'Readings stream from connected devices. Virtual and estimated sensors are computed from those readings and are labelled as such, never as measurements.')
          : t('sensors.intro.simulated', 'No live stream is connected, so the sliders below only simulate readings in the browser. Nothing here is a measurement until a device is connected.')}
        next={[{ label: t('sensors.intro.nextDevices', 'Connect a device'), to: '/devices' }, { label: t('sensors.intro.nextObservatory', 'Open Observatory evidence'), to: '/observatory' }, { label: t('sensors.intro.nextSources', 'Check data sources'), to: '/data-sources' }]}
      />

      {/* Instrument band: AQI on the left, network facts on the right. */}
      <div className="mt-7 grid gap-x-14 gap-y-8 xl:grid-cols-[minmax(0,1fr)_320px]">
        <section aria-labelledby="aqi" className="min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="aqi" className="flex items-center gap-2 text-[15px] font-semibold">
              <Activity size={15} className="text-[var(--text-tertiary)]" /> EPA AQI
            </h2>
            <Pill tone={aqi === null ? 'slate' : aqi <= 50 ? 'emerald' : aqi <= 100 ? 'amber' : 'rose'}>{aqi === null ? t('sensors.noData', 'No data') : aqiCat?.label}</Pill>
          </div>
          {aqi === null ? (
            <Panel className="mt-2">
              <div className="py-4 text-sm text-[var(--text-tertiary)]">{t('sensors.noDataHint', 'No pollutant measurements available. AQI cannot be computed without physical sensor data.')}</div>
            </Panel>
          ) : (
            <Panel className="mt-2">
              <div className="flex flex-wrap items-center gap-6">
                <Gauge value={aqi} max={500} size={120} label="AQI" />
                <div className="min-w-[220px] flex-1">
                  <div className="text-[40px] font-semibold leading-none tabular-nums text-[var(--text-primary)]">{Math.round(aqi)}</div>
                  <div className="mt-1 text-sm text-[var(--text-tertiary)]">{aqiCat?.label}</div>
                  <div className="relative mt-4 h-3 overflow-hidden rounded-full bg-[var(--surface-hover)]">
                    <div className="absolute inset-0 bg-gradient-to-r from-[#00e400] via-[#ffff00] via-[#ff7e00] via-[#ff0000] to-[#7e0023] opacity-40" />
                    <div className="h-full rounded-full bg-white/80 shadow-lg transition-all duration-700" style={{ width: `${Math.min(100, (aqi / 300) * 100)}%` }} />
                    <div className="absolute top-0 h-full w-1 rounded-full bg-white shadow-white-glow transition-all duration-700" style={{ left: `${Math.min(100, (aqi / 300) * 100)}%` }} />
                  </div>
                  <div className="mt-1 flex justify-between text-[10px] text-[var(--text-tertiary)]">
                    <span>0</span><span>50 {t('sensors.aqiGood', 'Good')}</span><span>100 {t('sensors.aqiModerate', 'Mod')}</span><span>150 {t('sensors.aqiUsg', 'USG')}</span><span>300+ {t('sensors.aqiHazard', 'Hazard')}</span>
                  </div>
                </div>
              </div>
              <p className="mt-3 border-t border-[var(--border)] pt-2.5 text-xs text-[var(--text-tertiary)]">{aqiCat?.healthAdvice}</p>
            </Panel>
          )}
        </section>

        <aside className="min-w-0">
          <h2 className="mb-1.5 text-[15px] font-semibold">Network</h2>
          <Facts
            items={[
              [t('sensors.section.physicalSensors', 'Physical Sensors (13)'), Object.keys(data.physical).length],
              [t('sensors.section.virtualSensors', 'Virtual Sensors (Soft Sensors)'), totalVirtual],
              [t('sensors.estimated', 'Estimated'), estimated.length],
              [t('sensors.label.confidence', 'Confidence'), `${avgConfidence}%`],
              [t('sensors.status', 'Status'), (
                <span key="st" className="inline-flex items-center gap-2">
                  <span className={`h-2.5 w-2.5 rounded-full ${isLive ? 'animate-pulse-glow bg-[var(--emerald)]' : 'bg-white/20'}`} />
                  {isLive ? t('sensors.streaming', 'Streaming') : t('sensors.static', 'Static')}
                </span>
              )],
            ]}
          />
          <div className="mt-2 flex flex-wrap gap-1.5">
            <Tag tone={isLive ? 'accent' : undefined}>{isLive ? 'MQTT connected' : 'no live stream'}</Tag>
            <Tag>WHO guidelines compared</Tag>
          </div>
        </aside>
      </div>

      <Section
        title={<span className="flex items-center gap-2"><Cpu size={16} className="text-[var(--emerald)]" /> {t('sensors.section.physicalSensors', 'Physical Sensors (13)')}</span>}
        desc={isLive ? 'Readings stream from the device. Range bars compare each value with its documented safe range.' : 'Simulation mode: drag a slider to change a reading and watch dependent estimates update.'}
        actions={<Tag>{Object.keys(data.physical).length} reporting</Tag>}
      >
        <div className="grid grid-cols-1 gap-px overflow-hidden rounded-[8px] border border-[var(--border)] bg-[var(--border)] sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {Object.entries(data.physical).map(([key, value]) => {
            const meta = SENSOR_TYPES[key as keyof typeof SENSOR_TYPES];
            if (!meta) return null;

            const inRange = value >= meta.safeRange[0] && value <= meta.safeRange[1];
            const pct = Math.min(100, Math.max(0, ((value - meta.safeRange[0]) / (meta.safeRange[1] - meta.safeRange[0])) * 100));

            return (
              <div key={key} className="bg-[var(--bg-0)] p-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="truncate text-[10px] font-medium uppercase tracking-wider text-[var(--text-tertiary)]">{meta.name}</div>
                    <div className="mt-1.5 text-[28px] font-semibold leading-none tabular-nums text-[var(--text-primary)]">{fmt(value)}</div>
                    <div className="mt-1 text-[11px] text-[var(--text-tertiary)]">{meta.unit}</div>
                  </div>
                  <Pill tone={inRange ? 'emerald' : 'amber'}>{inRange ? t('sensors.safe', 'Safe') : t('sensors.check', 'Check')}</Pill>
                </div>

                <div className="mt-4">
                  <div className="mb-1 flex justify-between font-mono text-[9px] text-[var(--text-tertiary)]">
                    <span>{meta.safeRange[0]}</span>
                    <span>{meta.safeRange[1]}</span>
                  </div>
                  <div className="relative h-1.5 overflow-hidden rounded-full bg-white/5">
                    <div className={`h-full rounded-full transition-all duration-500 ${inRange ? 'bg-[var(--emerald)]' : 'bg-[var(--amber)]'}`} style={{ width: `${pct}%` }} />
                  </div>
                </div>

                {!isLive && (
                  <input
                    type="range"
                    aria-label={`${meta.name} reading`}
                    min={meta.safeRange[0]}
                    max={meta.safeRange[1] + 20}
                    step="0.1"
                    value={value}
                    onChange={(e) => updatePhysicalReading(key, parseFloat(e.target.value))}
                    className="mt-3 w-full"
                  />
                )}
              </div>
            );
          })}
        </div>
      </Section>

      <Section
        title={<span className="flex items-center gap-2"><Activity size={16} className="text-[var(--violet)]" /> {t('sensors.section.virtualSensors', 'Virtual Sensors (Soft Sensors)')}</span>}
        desc="Computed from physical readings by a documented formula. Confidence reflects how many inputs are present."
        actions={<Pill tone="violet">{t('sensors.badge.computed', 'COMPUTED')}</Pill>}
      >
        <ul className="border-t border-[var(--border)]">
          {data.virtualSensors.map((vs, index) => (
            <li key={index} className="grid gap-x-6 gap-y-2 border-b border-[var(--border)] py-3.5 md:grid-cols-[minmax(0,1.2fr)_130px_minmax(0,1fr)_170px] md:items-center">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: vs.color }} />
                  <span className="truncate text-sm font-medium text-[var(--text-primary)]">{vs.name}</span>
                  <Badge category={vs.category} />
                </div>
                <div className="mt-0.5 truncate font-mono text-[10px] text-[var(--text-tertiary)]">{vs.formula}</div>
              </div>
              <div className="num text-end md:text-start">
                <span className="text-xl font-semibold tabular-nums text-[var(--text-primary)]">{fmt(vs.value)}</span>
                <span className="ms-1 text-xs text-[var(--text-tertiary)]">{vs.unit}</span>
              </div>
              <div className="min-w-0">
                <div className="flex justify-between text-[10px]">
                  <span className="text-[var(--emerald)]">{t('sensors.label.confidence', 'Confidence')}</span>
                  <span className="font-mono text-[var(--text-secondary)]">{vs.confidence}%</span>
                </div>
                <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-white/5">
                  <div className="h-full rounded-full bg-[var(--emerald)] transition-all duration-700" style={{ width: `${vs.confidence}%` }} />
                </div>
                <div className="mt-1 flex justify-between text-[9px] text-[var(--text-tertiary)]">
                  <span>{t('sensors.inputsUsedSuffix', '{count} inputs used', { count: vs.inputs.length })}</span>
                  {vs.missingInputs && vs.missingInputs.length > 0 && <span className="text-[var(--amber)]">{t('sensors.missingPrefix', 'Missing: ')}{vs.missingInputs.join(', ')}</span>}
                </div>
              </div>
              <div className="text-[10px]">
                {(() => {
                  const who = WHO_GUIDELINES[vs.id as keyof typeof WHO_GUIDELINES] as { daily?: number } | undefined;
                  if (who?.daily && vs.value > who.daily) {
                    return <span className="inline-flex items-center gap-1 text-[var(--amber)]"><AlertTriangle size={10} />{t('sensors.exceedsWho', 'Exceeds WHO {daily} {unit}', { daily: who.daily, unit: vs.unit })}</span>;
                  }
                  if (who?.daily) {
                    return <span className="inline-flex items-center gap-1 text-[var(--emerald)]"><CheckCircle2 size={10} />{t('sensors.withinWho', 'Within WHO {daily} {unit}', { daily: who.daily, unit: vs.unit })}</span>;
                  }
                  return null;
                })()}
              </div>
            </li>
          ))}
        </ul>
      </Section>

      {estimated.length > 0 && (
        <Section
          title={<span className="flex items-center gap-2"><GaugeIcon size={16} className="text-[var(--cyan)]" /> {t('sensors.estimatedSensors', 'Estimated Sensors')}</span>}
          desc="Derived when a sensor is missing, using tiered estimators. Estimates are labelled, never shown as measurements."
          actions={<Pill tone="cyan">{estimated.length}</Pill>}
        >
          <div className="grid grid-cols-1 gap-px overflow-hidden rounded-[8px] border border-[var(--border)] bg-[var(--border)] sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {estimated.slice(0, 8).map((es) => (
              <div key={es.id} className="bg-[var(--bg-0)] p-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="truncate text-[10px] font-medium uppercase tracking-wider text-[var(--text-tertiary)]">{es.name}</div>
                    <div className="mt-1.5 text-[26px] font-semibold leading-none tabular-nums text-[var(--text-primary)]">{es.value.toLocaleString()}</div>
                    <div className="mt-1 text-[11px] text-[var(--text-tertiary)]">{es.unit}</div>
                  </div>
                  <Badge category={es.category} />
                </div>
                <div className="mt-3">
                  <ProgressBar value={es.confidence} label={t('sensors.label.confidence', 'Confidence')} accent={es.confidence >= 70 ? 'emerald' : es.confidence >= 50 ? 'amber' : 'rose'} />
                </div>
                <div className="mt-2 flex items-center gap-1 text-[10px] text-[var(--text-tertiary)]">
                  <Sigma size={10} className="opacity-60" />
                  <span className="line-clamp-1">{es.formula}</span>
                </div>
                <div className="mt-1 text-[9px] text-[var(--text-tertiary)]">{t('sensors.tierReference', 'Tier {tier} · R² reference', { tier: es.tier })}</div>
              </div>
            ))}
          </div>
        </Section>
      )}

      <ContinueTo steps={[
        { label: t('sensors.continue.devices', 'Devices'), to: '/devices' },
        { label: t('sensors.continue.observatory', 'Observatory'), to: '/observatory' },
        { label: t('sensors.continue.virtual', 'Virtual Sensors'), to: '/virtual-sensors' },
      ]} />
    </div>
  );
}
