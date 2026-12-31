import { useState, useMemo, useEffect, useRef } from 'react';
import { Pill, Btn, fmt } from '../components/ui';
import { PageBar, Section, Panel, Facts, EmptyNote, Tag } from '../components/page-kit';
import { calculateScientificEHI } from '../lib/scientific-ehi';
import { calculateAQI, calculateWQI } from '../lib/virtual-sensors';
import { ThermometerSun, Droplet, Wind, Cloud, Beaker, Waves, Eye, Volume2, Gauge, RotateCcw, Save, Download, Upload, BarChart3 } from 'lucide-react';
import { AreaChart, Area, XAxis, YAxis, Tooltip, ResponsiveContainer } from 'recharts';
import { ChartGrid, ChartTooltip, CHART_TICK, CHART_CURSOR } from '../components/charts';
import { useI18n } from '../lib/i18n';
import { useData } from '../lib/data-provider';
import { showToast } from '../components/Toast';
import type { Scenario } from '../lib/types';
import { PageIntro, ContinueTo } from '../components/ux1/PageIntro';

const SENSORS = [
  { key: 'pm25', label: 'PM2.5', icon: Wind, range: [0, 150], step: 0.5, unit: 'µg/m³' },
  { key: 'ph', label: 'pH', icon: Droplet, range: [4, 10], step: 0.05, unit: '' },
  { key: 'tmp', label: 'Temperature', icon: ThermometerSun, range: [-5, 55], step: 0.5, unit: '°C' },
  { key: 'hum', label: 'Humidity', icon: Droplet, range: [5, 100], step: 0.5, unit: '%' },
  { key: 'co2', label: 'CO₂', icon: Cloud, range: [300, 2500], step: 5, unit: 'ppm' },
  { key: 'pm10', label: 'PM10', icon: Wind, range: [0, 300], step: 0.5, unit: 'µg/m³' },
  { key: 'no2', label: 'NO₂', icon: Cloud, range: [0, 200], step: 0.5, unit: 'µg/m³' },
  { key: 'so2', label: 'SO₂', icon: Cloud, range: [0, 100], step: 0.5, unit: 'µg/m³' },
  { key: 'o3', label: 'O₃', icon: Eye, range: [0, 200], step: 0.5, unit: 'µg/m³' },
  { key: 'noise', label: 'Noise', icon: Volume2, range: [30, 120], step: 1, unit: 'dB' },
  { key: 'dO', label: 'Dissolved O₂', icon: Beaker, range: [0, 18], step: 0.1, unit: 'mg/L' },
  { key: 'tds', label: 'TDS', icon: Waves, range: [0, 1500], step: 5, unit: 'mg/L' },
  { key: 'mq', label: 'Methane', icon: Gauge, range: [0, 3], step: 0.01, unit: 'ppm' },
];

const PRESETS = [
  { name: 'Urban Cairo', values: { pm25: 45, ph: 7.2, tmp: 33, hum: 55, co2: 520, pm10: 75, no2: 40, so2: 15, o3: 60, noise: 75, dO: 7.5, tds: 220, mq: 0.4 } },
  { name: 'Clean Delta', values: { pm25: 8, ph: 7.0, tmp: 26, hum: 60, co2: 400, pm10: 15, no2: 5, so2: 3, o3: 35, noise: 40, dO: 9.0, tds: 150, mq: 0.2 } },
  { name: 'Industrial', values: { pm25: 95, ph: 6.8, tmp: 30, hum: 45, co2: 800, pm10: 180, no2: 120, so2: 65, o3: 90, noise: 95, dO: 5.5, tds: 450, mq: 1.2 } },
];

const PRESET_KEYS: Record<string, string> = {
  'Urban Cairo': 'digitalTwin.preset.urbanCairo',
  'Clean Delta': 'digitalTwin.preset.cleanDelta',
  'Industrial': 'digitalTwin.preset.industrial',
};

export default function DigitalTwinPage() {
  const { t } = useI18n();
  const { data, isLive, hasRealData } = useData();
  const [sensors, setSensors] = useState<Record<string, number>>({ pm25: 25, ph: 7.1, tmp: 28, hum: 55, co2: 450, pm10: 40, no2: 20, so2: 10, o3: 50, noise: 60, dO: 8.0, tds: 200, mq: 0.35 });
  const [scenarios, setScenarios] = useState<Scenario[]>([]);
  const [simHistory, setSimHistory] = useState<{ time: number; ehi: number }[]>([]);
  const [complianceData, setComplianceData] = useState<{ body: string; param: string; pass: boolean }[]>([]);
  const initializedRef = useRef(false);

  // When live sensor data arrives, seed the sliders with real values
  useEffect(() => {
    if (isLive && hasRealData && data.physical && Object.keys(data.physical).length > 0 && !initializedRef.current) {
      initializedRef.current = true;
      setSensors(prev => {
        const next = { ...prev };
        Object.keys(data.physical).forEach(key => {
          if (key in next) next[key] = data.physical[key];
        });
        return next;
      });
    }
    if (!isLive) {
      initializedRef.current = false;
    }
  }, [isLive, hasRealData, data.physical]);

  const updateSensor = (key: string, value: number) => {
    setSensors(prev => {
      const next = { ...prev, [key]: value };
      return next;
    });
  };

  const ehi = useMemo(() => {
    const scientific = calculateScientificEHI(sensors);
    if (!scientific) return 0;
    // Blend scientific EHI with contributions from sensors not covered by
    // the scientific model (pm10, no2, so2, o3, noise) so every slider has
    // a visible effect in the Digital Twin "what-if" scenario.
    let bonus = 0;
    if (sensors.pm10 > 150) bonus -= (sensors.pm10 - 150) * 0.08;
    if (sensors.pm10 > 250) bonus -= (sensors.pm10 - 250) * 0.12;
    if (sensors.no2 > 100) bonus -= (sensors.no2 - 100) * 0.06;
    if (sensors.so2 > 50)  bonus -= (sensors.so2 - 50) * 0.08;
    if (sensors.o3 > 120)  bonus -= (sensors.o3 - 120) * 0.05;
    if (sensors.noise > 85) bonus -= (sensors.noise - 85) * 0.2;
    return Math.round(Math.max(5, Math.min(98, scientific.score + bonus)));
  }, [sensors]);

  const aqi = useMemo(() => calculateAQI(sensors), [sensors]);
  const wqi = useMemo(() => calculateWQI(sensors), [sensors]);

  const saveScenario = () => {
    const name = t('digitalTwin.scenarioName', 'Scenario {count}', { count: String(scenarios.length + 1) });
    const entry: Scenario = { name, values: { ...sensors }, ehi: +ehi.toFixed(1), aqi: aqi?.value ?? 0, wqi: wqi?.value ?? 0, timestamp: Date.now() };
    setScenarios(prev => [...prev, entry]);
    setSimHistory(prev => [...prev.slice(-49), { time: Date.now(), ehi: +ehi.toFixed(1) }]);
  };

  const loadPreset = (preset: typeof PRESETS[0]) => setSensors(preset.values);
  const resetAll = () => setSensors(PRESETS[1].values);

  const exportScenarios = () => {
    const blob = new Blob([JSON.stringify(scenarios, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a'); a.href = url; a.download = `twin-scenarios-${Date.now()}.json`; a.click();
    URL.revokeObjectURL(url);
    showToast(t('digitalTwin.toast.exported', 'Scenarios exported'), 'success');
  };

  const importScenarios = () => {
    const input = document.createElement('input'); input.type = 'file'; input.accept = '.json';
    input.onchange = async (e) => {
      const file = (e.target as HTMLInputElement).files?.[0];
      if (!file) return;
      try {
        const text = await file.text();
        const data = JSON.parse(text);
        if (Array.isArray(data)) { setScenarios(prev => [...prev, ...data]); showToast(t('digitalTwin.toast.imported', '{count} scenarios imported', { count: String(data.length) }), 'success'); }
      } catch { showToast(t('digitalTwin.toast.invalidFile', 'Invalid scenario file'), 'error'); }
    };
    input.click();
  };

  // Compute simple compliance check based on current values
  useEffect(() => {
    const checks: { body: string; param: string; pass: boolean }[] = [];
    if (sensors.pm25 > 15) checks.push({ body: 'WHO', param: 'PM2.5', pass: false }); else checks.push({ body: 'WHO', param: 'PM2.5', pass: true });
    if (sensors.pm25 > 35) checks.push({ body: 'EPA', param: 'PM2.5', pass: false }); else checks.push({ body: 'EPA', param: 'PM2.5', pass: true });
    if (sensors.co2 > 1000) checks.push({ body: 'WHO', param: 'CO₂', pass: false }); else checks.push({ body: 'WHO', param: 'CO₂', pass: true });
    if (sensors.ph < 6.5 || sensors.ph > 8.5) checks.push({ body: 'WHO', param: 'pH', pass: false }); else checks.push({ body: 'WHO', param: 'pH', pass: true });
    if (sensors.pm10 > 45) checks.push({ body: 'WHO', param: 'PM10', pass: false }); else checks.push({ body: 'WHO', param: 'PM10', pass: true });
    setComplianceData(checks);
  }, [sensors]);

  const ehiColor = ehi >= 70 ? 'var(--emerald)' : ehi >= 40 ? 'var(--amber)' : 'var(--rose)';
  const ehiColorHex = ehi >= 70 ? '#10b981' : ehi >= 40 ? '#f59e0b' : '#ef4444';
  const ehiLabel = ehi >= 70 ? t('common.status.good', 'Good') : ehi >= 40 ? t('common.status.moderate', 'Moderate') : t('digitalTwin.ehi.poor', 'Poor');
  const ehiPillTone = ehi >= 70 ? 'emerald' as const : ehi >= 40 ? 'amber' as const : 'rose' as const;
  const passCount = complianceData.filter(c => c.pass).length;

  return (
    <div className="mx-auto max-w-[1200px]">
      <PageBar
        eyebrow="Intelligence"
        title={t('digitalTwin.title', 'Digital Twin Simulator')}
        context={<><span>{t('digitalTwin.subtitle', 'Adjust sensor values to see the simulated impact on EHI. This is a what-if model, not a measurement and not a forecast.')}</span><Pill tone="amber">{t('digitalTwin.simulatedBadge', 'SIMULATED')}</Pill><Pill tone={ehiPillTone}>{t('digitalTwin.simulatedEhi', 'Simulated')} {ehiLabel} — EHI {fmt(ehi)}</Pill></>}
        actions={
          <>
            <Btn onClick={resetAll} size="sm" aria-label={t('digitalTwin.reset', 'Reset')}><RotateCcw size={14} /></Btn>
            <Btn onClick={saveScenario} variant="primary" size="sm"><Save size={12} /> {t('common.save', 'Save')}</Btn>
            <Btn onClick={exportScenarios} size="sm" aria-label={t('digitalTwin.exportScenarios', 'Export scenarios')}><Download size={14} /></Btn>
            <Btn onClick={importScenarios} size="sm" aria-label={t('digitalTwin.importScenarios', 'Import scenarios')}><Upload size={14} /></Btn>
          </>
        }
      />

      <PageIntro
        question={t('digitalTwin.intro.question', 'What would the index be if conditions changed?')}
        detail={t('digitalTwin.intro.detail', 'Every value on this page is a simulated what-if, including the presets. Saved scenarios live only in this browser tab — export them as JSON to keep them. For measured evidence, use Observatory or Compliance.')}
        next={[{ label: t('digitalTwin.intro.nextCompliance', 'Check measured compliance'), to: '/compliance' }, { label: t('digitalTwin.intro.nextObservatory', 'Open Observatory'), to: '/observatory' }, { label: t('digitalTwin.intro.nextSensors', 'Open Live Sensors'), to: '/sensors' }]}
      />

      <div className="mt-6 grid grid-cols-2 gap-px overflow-hidden rounded-[8px] border border-[var(--border)] bg-[var(--border)] md:grid-cols-4">
        {[
          { value: fmt(ehi), label: t('digitalTwin.ehiScore', 'Simulated EHI Score'), color: ehiColor },
          { value: fmt(aqi?.value), label: t('digitalTwin.aqi', 'Simulated AQI'), color: 'var(--cyan)' },
          { value: fmt(wqi?.value), label: t('digitalTwin.wqi', 'Simulated WQI'), color: 'var(--cyan)' },
          { value: scenarios.length, label: t('digitalTwin.scenariosSaved', 'Scenarios Saved'), color: 'var(--text-primary)' },
        ].map(s => (
          <div key={s.label} className="bg-[var(--bg-0)] px-4 py-3 text-center">
            <div className="text-2xl font-semibold tabular-nums" style={{ color: s.color }}>{s.value}</div>
            <div className="text-[10px] uppercase tracking-wider text-[var(--text-tertiary)]">{s.label}</div>
          </div>
        ))}
      </div>

      <div className="mt-6 flex flex-wrap items-center gap-2" role="group" aria-label={t('digitalTwin.quickPresets', 'Quick presets')}>
        <span className="text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--text-tertiary)]">{t('digitalTwin.quickPresets', 'Illustrative presets (invented values, not observations)')}</span>
        {PRESETS.map(p => (
          <Btn key={p.name} onClick={() => loadPreset(p)} variant="ghost" size="sm">
            {t(PRESET_KEYS[p.name] ?? p.name, p.name)}
          </Btn>
        ))}
      </div>

      <div className="mt-8 grid grid-cols-1 gap-x-12 gap-y-10 lg:grid-cols-[minmax(0,1fr)_340px]">
        <Section title="Sensors" desc="Drag a value to test a what-if scenario. The index recomputes immediately; nothing is written to the device.">
          <div className="border-t border-[var(--border)]">
            {SENSORS.map(s => (
              <div key={s.key} className="border-b border-[var(--border)] py-2.5">
                <div className="mb-1.5 flex items-center justify-between gap-3">
                  <span className="flex items-center gap-2 text-sm font-medium text-[var(--text-primary)]">
                    <s.icon size={14} className="text-[var(--emerald)]" />
                    {t(`digitalTwin.sensor.${s.key}`, s.label)}
                  </span>
                  <span className="font-mono text-xs tabular-nums text-[var(--text-secondary)]">{fmt(sensors[s.key])} {s.unit}</span>
                </div>
                <input type="range" min={s.range[0]} max={s.range[1]} step={s.step} value={sensors[s.key] || 0}
                  onChange={e => updateSensor(s.key, parseFloat(e.target.value))}
                  className="h-1.5 w-full cursor-pointer appearance-none rounded-full bg-[var(--surface)] accent-[var(--emerald)]"
                  aria-label={t('digitalTwin.sensorSlider', '{name} slider', { name: t(`digitalTwin.sensor.${s.key}`, s.label) })} />
                <div className="mt-1 flex justify-between text-[9px] text-[var(--text-tertiary)]">
                  <span>{fmt(s.range[0])}</span><span>{fmt(s.range[1])} {s.unit}</span>
                </div>
              </div>
            ))}
          </div>
        </Section>

        <aside className="min-w-0 space-y-8">
          <section aria-labelledby="twin-chart">
            <h2 id="twin-chart" className="mb-1.5 text-[15px] font-semibold">{t('digitalTwin.ehiOverTime', 'EHI Over Time')}</h2>
            {simHistory.length > 1 ? (
              <Panel className="pt-3">
                <ResponsiveContainer width="100%" height={150}>
                  <AreaChart data={simHistory.map(h => ({ t: new Date(h.time).toLocaleTimeString(), ehi: h.ehi }))}>
                    <ChartGrid />
                    <XAxis dataKey="t" tick={CHART_TICK} axisLine={false} tickLine={false} />
                    <YAxis domain={[0, 100]} tick={CHART_TICK} axisLine={false} tickLine={false} />
                    <Tooltip content={<ChartTooltip />} cursor={CHART_CURSOR} />
                    <Area type="monotone" dataKey="ehi" name="EHI" stroke={ehiColorHex} fill={ehiColorHex} fillOpacity={0.2} activeDot={{ r: 4, strokeWidth: 0 }} />
                  </AreaChart>
                </ResponsiveContainer>
              </Panel>
            ) : (
              <EmptyNote title="No saved points yet">Save a scenario to start the history.</EmptyNote>
            )}
          </section>

          <section aria-labelledby="twin-compliance">
            <h2 id="twin-compliance" className="mb-1.5 flex items-center gap-2 text-[15px] font-semibold"><BarChart3 size={14} className="text-[var(--violet)]" />{t('digitalTwin.compliance', 'Compliance')}</h2>
            <Facts items={complianceData.map((c, i) => [
              `${c.body} ${c.param}`,
              <Pill key={i} tone={c.pass ? 'emerald' : 'rose'}>{c.pass ? t('digitalTwin.compliance.pass', 'PASS') : t('digitalTwin.compliance.fail', 'FAIL')}</Pill>,
            ])} />
            <div className="mt-2"><Tag tone={passCount === complianceData.length ? 'accent' : 'amber'}>{passCount}/{complianceData.length} checks pass</Tag></div>
            <p className="mt-2 text-[11px] text-[var(--text-tertiary)]">{t('digitalTwin.complianceNote', 'Illustrative thresholds applied to the simulated values above — not an official compliance determination. See the Compliance page for standards checked against measured readings.')}</p>
          </section>

          {scenarios.length > 0 && (
            <section aria-labelledby="twin-scenarios">
              <h2 id="twin-scenarios" className="mb-1.5 text-[15px] font-semibold">{t('digitalTwin.savedScenarios', 'Saved Scenarios ({count})', { count: String(scenarios.length) })}</h2>
              <div className="max-h-[300px] overflow-y-auto">
                {[...scenarios].reverse().map((s, i) => (
                  <div key={i} className="flex items-center justify-between gap-3 border-b border-[var(--border)] py-2 text-xs last:border-0">
                    <span className="truncate text-[var(--text-secondary)]">{s.name}</span>
                    <Pill tone={s.ehi >= 70 ? 'emerald' : s.ehi >= 40 ? 'amber' : 'rose'}>EHI {fmt(s.ehi)}</Pill>
                  </div>
                ))}
              </div>
            </section>
          )}
        </aside>
      </div>

      <ContinueTo steps={[
        { label: t('digitalTwin.continue.compliance', 'Compliance (measured)'), to: '/compliance' },
        { label: t('digitalTwin.continue.observatory', 'Observatory'), to: '/observatory' },
        { label: t('digitalTwin.continue.sensors', 'Live Sensors'), to: '/sensors' },
      ]} />
    </div>
  );
}
