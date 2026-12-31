import { useState, useEffect, useCallback } from 'react';
import { Btn, Pill } from '../components/ui';
import { PageBar, Section, Panel, Facts, EmptyNote, Tag } from '../components/page-kit';
import { AlertTriangle, RefreshCw, Activity, BarChart3 } from 'lucide-react';
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, Cell } from 'recharts';
import { ChartTooltip, CHART_TICK } from '../components/charts';
import { useI18n } from '../lib/i18n';

interface ConfidenceScore {
  overall: number;
  factors: { baseTrust: number; freshness: number; spatialConsistency: number; historicalAccuracy: number; calibrationStatus: number };
  evaluated_at: string;
}

interface Anomaly {
  id: string; source_type: string; source_id: string;
  latitude: number; longitude: number;
  parameter: string; reason: string; severity: string; detected_at: string;
}

const SOURCE_COLORS: Record<string, string> = {
  physical: '#22c55e', sentinel_5p: '#06b6d4', waqi: '#a855f7',
  openaq: '#3b82f6', nasa_firms: '#f59e0b', sensor_community: '#ec4899', virtual: '#94a3b8',
};

const SEVERITY_COLORS: Record<string, string> = {
  critical: '#ef4444', warning: '#f59e0b', info: '#3b82f6',
};

export default function TrustDashboard() {
  const { t } = useI18n();
  const [scores, setScores] = useState<Record<string, ConfidenceScore>>({});
  const [anomalies, setAnomalies] = useState<Anomaly[]>([]);
  const [loading, setLoading] = useState(true);
  const [calibrating, setCalibrating] = useState(false);

  const loadData = useCallback(async () => {
    try {
      const [scoresData, anomaliesData] = await Promise.all([
        fetch('/api/v3/trust/scores').then(r => r.json()),
        fetch('/api/v3/trust/anomalies').then(r => r.json()),
      ]);
      // Error envelopes ({error}) must not be treated as score maps.
      setScores(scoresData && !Array.isArray(scoresData) && typeof scoresData === 'object' && !scoresData.error ? scoresData : {});
      setAnomalies(Array.isArray(anomaliesData) ? anomaliesData : []);
    } catch { /* fallback */ }
    setLoading(false);
  }, []);

  useEffect(() => { loadData(); }, [loadData]);

  // BROKEN-CONTROL FIX (Stage-2 W8): the previous handler POSTed an empty
  // readings array to the trust recalibration endpoint, which recalibrated
  // zero sources (the engine groups by reading source_type) — a silent no-op
  // presented as an action. Recalibration needs a real readings payload this
  // page does not have, so the button now honestly just refreshes the scores.
  const handleRecalibrate = async () => {
    setCalibrating(true);
    try {
      await loadData();
    } catch { /* ignore */ }
    setCalibrating(false);
  };

  const chartData = Object.entries(scores).map(([key, val]) => ({
    name: key, score: Math.round(val.overall * 100),
    fill: SOURCE_COLORS[key] || '#94a3b8',
  }));
  const avgTrust = chartData.length ? Math.round(chartData.reduce((a, b) => a + b.score, 0) / chartData.length) : 0;

  return (
    <div className="mx-auto max-w-[1200px]">
      <PageBar
        eyebrow="Platform"
        title={t('trust.title', 'Trust & Calibration Dashboard')}
        context={<span>{t('trust.subtitle', 'Spatial cross-validation confidence scores for all data sources')}</span>}
        actions={
          <Btn variant="primary" size="sm" loading={calibrating} onClick={handleRecalibrate}>
            <RefreshCw size={14} /> {t('trust.recalibrate', 'Refresh scores')}
          </Btn>
        }
      />

      {loading ? (
        <div className="mt-6"><EmptyNote title={t('trust.loading', 'Loading trust data...')}>Fetching confidence scores and anomalies.</EmptyNote></div>
      ) : (
        <>
          <div className="mt-6 flex flex-wrap items-center gap-x-10 gap-y-3 border-b border-[var(--border)] pb-5">
            <div>
              <div className="text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--text-tertiary)]">{t('trust.stat.sourceTypes', 'Source Types')}</div>
              <div className="mt-0.5 flex items-center gap-2 text-xl font-semibold tabular-nums text-[var(--text-primary)]"><Activity size={16} className="text-[var(--emerald)]" />{Object.keys(scores).length}</div>
            </div>
            <div>
              <div className="text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--text-tertiary)]">{t('trust.stat.anomalies', 'Anomalies')}</div>
              <div className="mt-0.5 flex items-center gap-2 text-xl font-semibold tabular-nums text-[var(--text-primary)]"><AlertTriangle size={16} className={anomalies.length ? 'text-[var(--rose)]' : 'text-[var(--emerald)]'} />{anomalies.length}</div>
            </div>
            <div>
              <div className="text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--text-tertiary)]">{t('trust.stat.avgTrustScore', 'Avg Trust Score')}</div>
              <div className="mt-0.5 flex items-center gap-2 text-xl font-semibold tabular-nums text-[var(--text-primary)]"><BarChart3 size={16} className="text-[var(--cyan)]" />{avgTrust}%</div>
            </div>
            <div>
              <div className="text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--text-tertiary)]">{t('trust.stat.lastEvaluation', 'Last Evaluation')}</div>
              <div className="mt-0.5 flex items-center gap-2 text-xl font-semibold tabular-nums text-[var(--text-primary)]"><RefreshCw size={16} className="text-[var(--blue)]" />{Object.values(scores)[0]?.evaluated_at ? new Date(Object.values(scores)[0].evaluated_at).toLocaleTimeString() : '—'}</div>
            </div>
          </div>

          <div className="mt-10 grid grid-cols-1 gap-x-12 gap-y-8 lg:grid-cols-2">
            <Section title={t('trust.section.bySource', 'Confidence Scores by Source')}>
              <Panel className="pt-3">
                <ResponsiveContainer width="100%" height={250}>
                  <BarChart data={chartData} layout="vertical" margin={{ left: 80 }}>
                    <XAxis type="number" domain={[0, 100]} tick={CHART_TICK} axisLine={false} tickLine={false} />
                    <YAxis type="category" dataKey="name" tick={CHART_TICK} axisLine={false} tickLine={false} width={90} />
                    <Tooltip content={<ChartTooltip />} cursor={{ fill: 'var(--surface-hover)' }} />
                    <Bar dataKey="score" radius={[0, 4, 4, 0]}>
                      {chartData.map((cell, i) => <Cell key={i} fill={cell.fill} />)}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </Panel>
            </Section>

            <Section title={t('trust.section.sourceDetails', 'Source Details')}>
              {Object.entries(scores).length === 0 ? (
                <EmptyNote title={t('trust.noScores', 'No scores yet — run recalibration')} />
              ) : (
                <ul className="max-h-[290px] overflow-y-auto border-t border-[var(--border)]">
                  {Object.entries(scores).map(([key, val]) => (
                    <li key={key} className="border-b border-[var(--border)] py-3">
                      <div className="mb-1 flex items-center justify-between gap-3">
                        <span className="text-sm font-medium capitalize text-[var(--text-primary)]">{key.replace(/_/g, ' ')}</span>
                        <Pill tone={val.overall > 0.8 ? 'emerald' : val.overall > 0.6 ? 'amber' : 'rose'}>{Math.round(val.overall * 100)}%</Pill>
                      </div>
                      <div className="grid grid-cols-5 gap-1 text-[10px] text-[var(--text-tertiary)]">
                        <div>{t('trust.factor.base', 'Base:')} {(val.factors.baseTrust * 100).toFixed(0)}%</div>
                        <div>{t('trust.factor.freshness', 'Fresh:')} {(val.factors.freshness * 100).toFixed(0)}%</div>
                        <div>{t('trust.factor.spatial', 'Space:')} {(val.factors.spatialConsistency * 100).toFixed(0)}%</div>
                        <div>{t('trust.factor.historical', 'Hist:')} {(val.factors.historicalAccuracy * 100).toFixed(0)}%</div>
                        <div>{t('trust.factor.calibration', 'Cal:')} {(val.factors.calibrationStatus * 100).toFixed(0)}%</div>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </Section>
          </div>

          <Section title={t('trust.section.anomalies', 'Detected Anomalies')}>
            {anomalies.length === 0 ? (
              <EmptyNote title={t('trust.noAnomalies', 'No anomalies detected')}>Spatial cross-validation found no source disagreeing with its neighbours.</EmptyNote>
            ) : (
              <ul className="max-h-64 overflow-y-auto border-t border-[var(--border)]">
                {anomalies.map(a => (
                  <li key={a.id} className="flex items-start gap-3 border-b border-[var(--border)] py-3">
                    <AlertTriangle size={16} className="mt-0.5 shrink-0" style={{ color: SEVERITY_COLORS[a.severity] || '#94a3b8' }} />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-medium text-[var(--text-primary)]">{a.parameter}</span>
                        <Pill tone={a.severity === 'critical' ? 'rose' : a.severity === 'warning' ? 'amber' : 'slate'}>{a.severity}</Pill>
                        <span className="text-xs text-[var(--text-tertiary)]">{a.source_type}</span>
                      </div>
                      <p className="mt-0.5 text-xs text-[var(--text-secondary)]">{a.reason}</p>
                      <p className="mt-0.5 text-[10px] text-[var(--text-tertiary)]">{a.latitude?.toFixed(2)}, {a.longitude?.toFixed(2)} · {new Date(a.detected_at).toLocaleString()}</p>
                    </div>
                  </li>
                ))}
              </ul>
            )}
            <div className="mt-2 flex flex-wrap gap-1.5">
              <Tag>spatial cross-validation</Tag>
              <Tag tone="amber">scores are 0–100%</Tag>
            </div>
          </Section>
        </>
      )}
    </div>
  );
}
