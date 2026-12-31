/**
 * Shared vulnerable-groups risk panel (W8).
 *
 * Used by both /vulnerable and the Vulnerable Groups tab of /compliance so
 * the two surfaces cannot drift. Truthfulness rule: a parameter with no
 * measurement is "No measurement" — never counted as within limits, and
 * the overall risk is "Unknown" until at least one parameter is measured.
 * Missing data must never read as safe.
 */
import { useState, useEffect, useMemo } from 'react';
import { Link } from 'react-router';
import { apiClient } from '../../lib/api-client';
import { SENSOR_TYPES } from '../../lib/constants';
import { useI18n } from '../../lib/i18n';
import { Card, Pill, Btn, SectionTitle, fmt } from '../ui';
import { HeartPulse, AlertTriangle, Shield, CircleHelp } from 'lucide-react';

export const VULN_GROUPS = [
  { id: 'children', labelKey: 'vulnerable.group.children', label: 'Children (0-12)', thresholds: { pm25: 10, co2: 600, tmp: 32, hum: 70, no2: 15 } },
  { id: 'elderly', labelKey: 'vulnerable.group.elderly', label: 'Elderly (65+)', thresholds: { pm25: 12, co2: 800, tmp: 30, hum: 65, no2: 20 } },
  { id: 'pregnant', labelKey: 'vulnerable.group.pregnant', label: 'Pregnant Women', thresholds: { pm25: 10, co2: 700, tmp: 30, hum: 65, no2: 15 } },
  { id: 'respiratory', labelKey: 'vulnerable.group.respiratory', label: 'Respiratory Conditions', thresholds: { pm25: 8, co2: 500, tmp: 28, hum: 60, no2: 10 } },
  { id: 'cardiovascular', labelKey: 'vulnerable.group.cardiovascular', label: 'Cardiovascular Conditions', thresholds: { pm25: 10, co2: 700, tmp: 30, hum: 65, no2: 12 } },
  { id: 'immunocompromised', labelKey: 'vulnerable.group.immunocompromised', label: 'Immunocompromised', thresholds: { pm25: 8, co2: 600, tmp: 28, hum: 60, no2: 10 } },
  { id: 'general', labelKey: 'vulnerable.group.general', label: 'General Population', thresholds: { pm25: 25, co2: 1000, tmp: 35, hum: 75, no2: 30 } },
];

const RECOMMENDATIONS: Record<string, string[]> = {
  pm25: ['Close windows and use air purifiers', 'Avoid outdoor exercise during peak hours', 'Wear N95 masks outdoors'],
  co2: ['Open windows for ventilation', 'Reduce indoor occupancy if possible', 'Use CO₂ monitors to track levels'],
  tmp: ['Stay hydrated', 'Use fans or air conditioning', 'Avoid direct sun exposure during peak hours'],
  hum: ['Use dehumidifiers if humidity is high', 'Monitor for mold growth', 'Maintain HVAC systems regularly'],
  no2: ['Avoid areas with heavy traffic', 'Ensure proper ventilation for gas appliances', 'Monitor NO₂ levels near industrial zones'],
};

const RECOMMENDATION_KEYS: Record<string, string[]> = {
  pm25: ['vulnerable.reco.pm25.0', 'vulnerable.reco.pm25.1', 'vulnerable.reco.pm25.2'],
  co2: ['vulnerable.reco.co2.0', 'vulnerable.reco.co2.1', 'vulnerable.reco.co2.2'],
  tmp: ['vulnerable.reco.tmp.0', 'vulnerable.reco.tmp.1', 'vulnerable.reco.tmp.2'],
  hum: ['vulnerable.reco.hum.0', 'vulnerable.reco.hum.1', 'vulnerable.reco.hum.2'],
  no2: ['vulnerable.reco.no2.0', 'vulnerable.reco.no2.1', 'vulnerable.reco.no2.2'],
};

export default function VulnerablePanel() {
  const { t } = useI18n();
  const [readings, setReadings] = useState<any[]>([]);
  const [loadFailed, setLoadFailed] = useState(false);
  const [selectedGroup, setSelectedGroup] = useState('children');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    apiClient.getSensorReadings(50).then((data: any) => {
      setReadings(Array.isArray(data) ? data : []);
    }).catch(() => { setReadings([]); setLoadFailed(true); }).finally(() => setLoading(false));
  }, []);

  const latestSensors = useMemo(() => {
    const sensors: Record<string, number> = {};
    for (const r of readings.slice(0, 20)) {
      const s = typeof r.sensors === 'string' ? (() => { try { return JSON.parse(r.sensors); } catch { return {}; } })() : (r.sensors || {});
      for (const [k, v] of Object.entries(s)) {
        if (typeof v === 'number' && !sensors[k]) sensors[k] = v;
      }
    }
    return sensors;
  }, [readings]);

  const group = VULN_GROUPS.find(g => g.id === selectedGroup)!;
  const violations = Object.entries(group.thresholds).map(([key, limit]) => {
    const val = latestSensors[key];
    if (val === undefined) return { key, limit, value: null as number | null, violated: false, severity: 'unknown' as const };
    const violated = key === 'hum' ? val > limit || val < 30 : val > limit;
    const severity = violated ? (val > limit * 1.5 ? 'critical' as const : 'warning' as const) : 'safe' as const;
    return { key, limit, value: val as number | null, violated, severity };
  });

  const measured = violations.filter(v => v.severity !== 'unknown');
  const critical = violations.filter(v => v.severity === 'critical').length;
  const warning = violations.filter(v => v.severity === 'warning').length;
  const safe = violations.filter(v => v.severity === 'safe').length;
  const unknown = violations.length - measured.length;

  const riskLevel = measured.length === 0 ? 'unknown' : critical > 0 ? 'high' : warning > 0 ? 'medium' : 'low';
  const riskColor = riskLevel === 'high' ? 'rose' : riskLevel === 'medium' ? 'amber' : riskLevel === 'unknown' ? 'slate' : 'emerald';
  const riskLabel = riskLevel === 'high' ? t('vulnerable.risk.high', 'HIGH RISK')
    : riskLevel === 'medium' ? t('vulnerable.risk.medium', 'MEDIUM RISK')
    : riskLevel === 'unknown' ? t('vulnerable.risk.unknown', 'RISK UNKNOWN — NO MEASUREMENTS')
    : t('vulnerable.risk.low', 'LOW RISK');
  const groupLabel = t(group.labelKey, group.label);

  return (
    <div>
      <div className="flex items-center justify-between mb-4 gap-3 flex-wrap">
        <p className="text-sm text-[var(--text-tertiary)]">{t('vulnerable.subtitle', 'Dynamic risk assessment for {count} risk groups based on real sensor data', { count: VULN_GROUPS.length })}</p>
        <Pill tone={riskColor}>{riskLabel}</Pill>
      </div>

      {!loading && measured.length === 0 && (
        <Card hover={false} className="mb-6">
          <SectionTitle>{loadFailed ? t('vulnerable.loadFailedTitle', 'Could not load sensor readings') : t('vulnerable.noDataTitle', 'No measurements yet — risk cannot be assessed')}</SectionTitle>
          <p className="text-sm text-[var(--text-secondary)]">
            {t('vulnerable.noDataBody', 'No stored readings include these parameters, so this page cannot say the air or water is safe for this group. Connect a device or check Data Sources for ingestion status, then return here.')}
          </p>
          <div className="mt-3 flex gap-x-4 gap-y-1 text-sm">
            <Link to="/devices" className="link">{t('vulnerable.noData.devices', 'Open Devices')}</Link>
            <Link to="/data-sources" className="link">{t('vulnerable.noData.sources', 'Check Data Sources')}</Link>
            <Link to="/sensors" className="link">{t('vulnerable.noData.sensors', 'Open Live Sensors')}</Link>
          </div>
        </Card>
      )}

      <div className="flex gap-2 mb-6 flex-wrap" role="group" aria-label={t('vulnerable.selectGroup', 'Select vulnerable group')}>
        {VULN_GROUPS.map(g => (
          <Btn key={g.id} variant={selectedGroup === g.id ? 'primary' : 'ghost'} onClick={() => setSelectedGroup(g.id)}>
            {t(g.labelKey, g.label)}
          </Btn>
        ))}
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-6 grid-entrance">
        <Card className="text-center">
          <div className="flex items-center justify-center gap-2 mb-1"><Shield size={16} className="text-[var(--emerald)]" /></div>
          <div className="text-2xl font-bold text-[var(--emerald)]">{safe}</div>
          <div className="text-[10px] text-[var(--text-disabled)] uppercase">{t('vulnerable.stat.withinLimits', 'Within Limits (measured)')}</div>
        </Card>
        <Card className="text-center">
          <div className="flex items-center justify-center gap-2 mb-1"><AlertTriangle size={16} className="text-[var(--amber)]" /></div>
          <div className="text-2xl font-bold text-[var(--amber)]">{warning}</div>
          <div className="text-[10px] text-[var(--text-disabled)] uppercase">{t('vulnerable.stat.warning', 'Warning')}</div>
        </Card>
        <Card className="text-center">
          <div className="flex items-center justify-center gap-2 mb-1"><HeartPulse size={16} className="text-[var(--rose)]" /></div>
          <div className="text-2xl font-bold text-[var(--rose)]">{critical}</div>
          <div className="text-[10px] text-[var(--text-disabled)] uppercase">{t('vulnerable.stat.critical', 'Critical')}</div>
        </Card>
        <Card className="text-center">
          <div className="flex items-center justify-center gap-2 mb-1"><CircleHelp size={16} className="text-[var(--text-disabled)]" /></div>
          <div className="text-2xl font-bold text-[var(--text-secondary)]">{unknown}</div>
          <div className="text-[10px] text-[var(--text-disabled)] uppercase">{t('vulnerable.stat.noMeasurement', 'No Measurement')}</div>
        </Card>
      </div>

      {loading ? (
        <Card className="text-center py-12 text-[var(--text-disabled)]" hover={false}>{t('vulnerable.loading', 'Loading sensor data…')}</Card>
      ) : (
        <>
          <Card className="mb-6" hover={false}>
            <SectionTitle>{t('vulnerable.section.riskAssessment', 'Risk Assessment — {group}', { group: groupLabel })}</SectionTitle>
            <div className="space-y-2">
              {violations.map(v => (
                <div key={v.key} className="flex items-center justify-between py-3 px-3 rounded-[var(--radius-sm)] bg-[var(--surface)] text-sm">
                  <div className="flex items-center gap-3">
                    {v.severity === 'safe' ? <Shield size={16} className="text-[var(--emerald)]" /> :
                     v.severity === 'warning' ? <AlertTriangle size={16} className="text-[var(--amber)]" /> :
                     v.severity === 'critical' ? <HeartPulse size={16} className="text-[var(--rose)]" /> :
                     <CircleHelp size={16} className="text-[var(--text-disabled)]" />}
                    <span className="font-medium">{SENSOR_TYPES[v.key as keyof typeof SENSOR_TYPES]?.name ?? v.key}</span>
                  </div>
                  <div className="flex items-center gap-4">
                    <span className="text-xs text-[var(--text-disabled)]">{t('vulnerable.label.threshold', 'Threshold: {limit} {unit}', { limit: v.limit, unit: SENSOR_TYPES[v.key as keyof typeof SENSOR_TYPES]?.unit ?? '' })}</span>
                    <span className={`text-xs font-mono ${v.severity === 'safe' ? 'text-[var(--emerald)]' : v.severity === 'warning' ? 'text-[var(--amber)]' : v.severity === 'critical' ? 'text-[var(--rose)]' : 'text-[var(--text-disabled)]'}`}>
                      {v.value !== null ? `${fmt(v.value)} ${SENSOR_TYPES[v.key as keyof typeof SENSOR_TYPES]?.unit ?? ''}` : t('vulnerable.noMeasurement', 'No measurement')}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </Card>

          <Card hover={false}>
            <SectionTitle>{t('vulnerable.section.recommendations', 'Health Recommendations')}</SectionTitle>
            <div className="space-y-3">
              {violations.filter(v => v.violated).map(v => (
                <div key={v.key}>
                  <div className="text-sm font-medium mb-1">{t('vulnerable.aboveThreshold', '{sensor} — above {group} threshold', { sensor: SENSOR_TYPES[v.key as keyof typeof SENSOR_TYPES]?.name ?? v.key, group: groupLabel.toLowerCase() })}</div>
                  <ul className="text-xs text-[var(--text-secondary)] space-y-1">
                    {(RECOMMENDATIONS[v.key] || ['Monitor levels closely']).map((fallback, i) => {
                      const rk = RECOMMENDATION_KEYS[v.key]?.[i] ?? 'vulnerable.reco.default';
                      return (
                        <li key={i} className="flex items-start gap-2">
                          <span className="text-[var(--text-disabled)]">•</span> {t(rk, fallback)}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ))}
              {measured.length > 0 && violations.filter(v => v.violated).length === 0 && (
                <div className="text-sm text-[var(--text-disabled)]">{t('vulnerable.allSafe', 'Measured parameters are within limits for {group}. Continue monitoring.', { group: groupLabel.toLowerCase() })}</div>
              )}
              {measured.length === 0 && (
                <div className="text-sm text-[var(--text-disabled)]">{t('vulnerable.noRecoWithoutData', 'No recommendations can be given without measurements.')}</div>
              )}
            </div>
          </Card>
        </>
      )}
    </div>
  );
}
