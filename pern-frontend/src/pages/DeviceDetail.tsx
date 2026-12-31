import { useState, useEffect } from 'react';
import { useParams, useNavigate } from 'react-router';
import { apiClient } from '../lib/api-client';
import { SENSOR_TYPES } from '../lib/constants';
import { Pill } from '../components/ui';
import { PageBar, Section, Panel, Facts, EmptyNote, Tag } from '../components/page-kit';
import ProvenanceBadge from '../components/ProvenanceBadge';
import { showToast } from '../components/Toast';
import ConfirmDialog from '../components/ConfirmDialog';
import { ArrowLeft, Wifi, Clock, Cpu, MapPin, Settings, Trash2, Activity, AlertTriangle } from 'lucide-react';
import { useI18n } from '../lib/i18n';

export default function DeviceDetailPage() {
  const { t } = useI18n();
  const { deviceId } = useParams();
  const navigate = useNavigate();
  const [device, setDevice] = useState<any>(null);
  const [readings, setReadings] = useState<any[]>([]);
  const [metadata, setMetadata] = useState<any>(null);
  const [healthStatus, setHealthStatus] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState({ name: '', type: '', status: '' });
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    if (!deviceId) return;
    setLoading(true);
    Promise.all([
      apiClient.getDevice(deviceId).catch(() => null),
      apiClient.getDeviceReadings(deviceId).catch(() => []),
      apiClient.getDeviceHealthStatus(deviceId).catch(() => null),
    ]).then(([dev, rds, hs]) => {
      setDevice(dev);
      if (dev) setForm({ name: dev.name || dev.id, type: dev.type || '', status: dev.status || 'online' });
      setReadings(Array.isArray(rds) ? rds : []);
      if (dev?.metadata) setMetadata(dev.metadata);
      setHealthStatus(hs);
    }).finally(() => setLoading(false));
  }, [deviceId]);

  const handleSave = async () => {
    if (!deviceId) return;
    try {
      await apiClient.updateDevice(deviceId, form);
      setEditing(false);
      const dev = await apiClient.getDevice(deviceId).catch(() => null);
      setDevice(dev);
      showToast(t('deviceDetail.saved', 'Device saved'), 'success');
    } catch (err) {
      console.error('Failed to save device:', err);
      showToast(t('deviceDetail.saveFailed', 'Failed to save device'), 'error');
    }
  };

  const handleDelete = async () => {
    if (!deviceId) return;
    try {
      await apiClient.deleteDevice(deviceId);
      setConfirmDelete(false);
      navigate('/devices');
    } catch (err) {
      console.error('Failed to delete device:', err);
      showToast(t('deviceDetail.deleteFailed', 'Failed to delete device'), 'error');
    }
  };

  if (loading) {
    return (
      <div className="mx-auto max-w-[1100px]">
        <PageBar eyebrow="Monitoring" title={t('deviceDetail.loading', 'Loading...')} context={<span>{deviceId}</span>} />
        <Panel className="mt-6 py-16 text-center text-sm text-[var(--text-tertiary)]">{t('deviceDetail.loading', 'Loading...')}</Panel>
      </div>
    );
  }
  if (!device) {
    return (
      <div className="mx-auto max-w-[1100px]">
        <PageBar eyebrow="Monitoring" title={t('deviceDetail.notFound', 'Device not found')} context={<span>{deviceId}</span>} />
        <div className="mt-6"><EmptyNote title={t('deviceDetail.notFound', 'Device not found')} action={<button className="btn btn-sm" onClick={() => navigate('/devices')}>{t('deviceDetail.back', 'Back to Devices')}</button>} /></div>
      </div>
    );
  }

  const timeSince = (dateStr: string) => {
    const ms = Date.now() - new Date(dateStr).getTime();
    if (ms < 60000) return t('deviceDetail.timeJustNow', 'just now');
    if (ms < 3600000) return t('deviceDetail.timeMinutesAgo', '{n}m ago', { n: Math.floor(ms / 60000) });
    if (ms < 86400000) return t('deviceDetail.timeHoursAgo', '{n}h ago', { n: Math.floor(ms / 3600000) });
    return t('deviceDetail.timeDaysAgo', '{n}d ago', { n: Math.floor(ms / 86400000) });
  };

  const inputCls = 'h-[34px] w-full rounded-[6px] border border-[var(--border-hover)] bg-[var(--surface)] px-3 text-sm text-[var(--text-primary)]';

  return (
    <div className="mx-auto max-w-[1100px]">
      <button onClick={() => navigate('/devices')} aria-label={t('deviceDetail.back', 'Back to Devices')} className="mb-3 flex items-center gap-2 text-sm text-[var(--text-tertiary)] hover:text-[var(--text-primary)]">
        <ArrowLeft size={14} /> {t('deviceDetail.back', 'Back to Devices')}
      </button>

      <PageBar
        eyebrow="Monitoring"
        title={device.name || device.id}
        context={
          <>
            <span className="font-mono text-xs">{device.id}</span>
            <span aria-hidden>·</span>
            <span>{device.type}</span>
            <Pill tone={device.status === 'online' ? 'emerald' : device.status === 'warning' ? 'amber' : 'rose'}>
              <Wifi size={12} /> {t('deviceDetail.status.' + device.status, device.status)}
            </Pill>
          </>
        }
        actions={
          <>
            <button onClick={() => setEditing(!editing)} aria-label={t('deviceDetail.editAria', 'Edit device')} className="icon-btn" aria-pressed={editing}>
              <Settings size={16} aria-hidden="true" />
            </button>
            <button onClick={() => setConfirmDelete(true)} aria-label={t('deviceDetail.deleteAria', 'Delete device')} className="icon-btn text-[var(--rose)] hover:bg-red-500/20">
              <Trash2 size={16} aria-hidden="true" />
            </button>
          </>
        }
      />

      {editing && (
        <Panel className="mt-6">
          <div className="mb-3 text-sm font-semibold">{t('deviceDetail.editTitle', 'Edit Device')}</div>
          <div className="grid grid-cols-1 items-end gap-3 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_160px_auto]">
            <div>
              <label htmlFor="device-edit-name" className="mb-1 block text-[10px] uppercase tracking-wider text-[var(--text-tertiary)]">{t('deviceDetail.nameLabel', 'Name')}</label>
              <input id="device-edit-name" name="deviceName" value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} className={inputCls} />
            </div>
            <div>
              <label htmlFor="device-edit-type" className="mb-1 block text-[10px] uppercase tracking-wider text-[var(--text-tertiary)]">{t('deviceDetail.typeLabel', 'Type')}</label>
              <input id="device-edit-type" name="deviceType" value={form.type} onChange={e => setForm({ ...form, type: e.target.value })} className={inputCls} />
            </div>
            <div>
              <label htmlFor="device-edit-status" className="mb-1 block text-[10px] uppercase tracking-wider text-[var(--text-tertiary)]">{t('deviceDetail.statusLabel', 'Status')}</label>
              <select id="device-edit-status" name="deviceStatus" value={form.status} onChange={e => setForm({ ...form, status: e.target.value })} className={inputCls}>
                <option value="online">{t('deviceDetail.status.online', 'Online')}</option>
                <option value="warning">{t('deviceDetail.status.warning', 'Warning')}</option>
                <option value="offline">{t('deviceDetail.status.offline', 'Offline')}</option>
              </select>
            </div>
            <button onClick={handleSave} className="btn btn-primary btn-sm">{t('deviceDetail.save', 'Save')}</button>
          </div>
        </Panel>
      )}

      <div className="mt-6">
        <Facts items={[
          [<span key="l1" className="inline-flex items-center gap-1.5"><Cpu size={12} />{t('deviceDetail.statDeviceId', 'Device ID')}</span>, device.id],
          [<span key="l2" className="inline-flex items-center gap-1.5"><Cpu size={12} />{t('deviceDetail.statType', 'Type')}</span>, device.type],
          [<span key="l3" className="inline-flex items-center gap-1.5"><Wifi size={12} />{t('deviceDetail.statStatus', 'Status')}</span>, device.status],
          [<span key="l4" className="inline-flex items-center gap-1.5"><Clock size={12} />{t('deviceDetail.statLastSeen', 'Last Seen')}</span>, timeSince(device.last_seen)],
        ]} />
      </div>

      {healthStatus && (
        <Section title={<span className="flex items-center gap-2"><Activity size={14} /> {t('deviceDetail.healthStatus', 'Health Status')}</span>} actions={<Tag tone={healthStatus.overall?.state === 'ONLINE' || healthStatus.overall?.state === 'HEALTHY' ? 'accent' : 'amber'}>{healthStatus.overall?.state || 'UNKNOWN'}</Tag>}>
          <Panel>
            <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
              <div>
                <div className="mb-1 text-[10px] uppercase tracking-wider text-[var(--text-tertiary)]">{t('deviceDetail.connection', 'Connection')}</div>
                <Pill tone={healthStatus.connection?.state === 'ONLINE' ? 'emerald' : healthStatus.connection?.state === 'OFFLINE' ? 'rose' : 'amber'}>
                  {healthStatus.connection?.state || 'UNKNOWN'}
                </Pill>
                {healthStatus.connection?.secondsSinceLastSeen != null && (
                  <div className="mt-1 text-[10px] text-[var(--text-tertiary)]">{healthStatus.connection.secondsSinceLastSeen}s ago</div>
                )}
              </div>
              <div>
                <div className="mb-1 text-[10px] uppercase tracking-wider text-[var(--text-tertiary)]">{t('deviceDetail.measurementHealth', 'Measurement Health')}</div>
                <Pill tone={healthStatus.measurementHealth?.state === 'HEALTHY' ? 'emerald' : healthStatus.measurementHealth?.state === 'DEGRADED' ? 'amber' : 'rose'}>
                  {healthStatus.measurementHealth?.state || 'UNKNOWN'}
                </Pill>
              </div>
              <div>
                <div className="mb-1 text-[10px] uppercase tracking-wider text-[var(--text-tertiary)]">{t('deviceDetail.administrative', 'Administrative')}</div>
                <Pill tone={healthStatus.administrative?.state === 'ACTIVE' ? 'emerald' : 'amber'}>
                  {healthStatus.administrative?.state || 'ACTIVE'}
                </Pill>
              </div>
              <div>
                <div className="mb-1 text-[10px] uppercase tracking-wider text-[var(--text-tertiary)]">{t('deviceDetail.overall', 'Overall')}</div>
                <Pill tone={healthStatus.overall?.state === 'ONLINE' || healthStatus.overall?.state === 'HEALTHY' ? 'emerald' : healthStatus.overall?.state === 'DEGRADED' ? 'amber' : 'rose'}>
                  {healthStatus.overall?.state || 'UNKNOWN'}
                </Pill>
              </div>
            </div>
            {healthStatus.measurementHealth?.reasons?.length > 0 && (
              <div className="mt-3 space-y-1">
                {healthStatus.measurementHealth.reasons.map((r: any, i: number) => (
                  <div key={i} className="flex items-start gap-2 text-xs text-[var(--amber)]">
                    <AlertTriangle size={12} className="mt-0.5 shrink-0" />
                    <span>{r.message || r.code}</span>
                    {r.invalidCount != null && (
                      <span className="text-[var(--text-tertiary)]">({r.invalidCount} invalid / {r.validCount} valid, {Math.round((r.invalidRatio || 0) * 100)}%)</span>
                    )}
                  </div>
                ))}
              </div>
            )}
            <div className="mt-3 text-[11px] text-[var(--text-tertiary)]">
              {t('deviceDetail.dataSufficiency', 'Data sufficiency')}: {healthStatus.dataSufficiency || 'UNKNOWN'} · {t('deviceDetail.evaluatedAt', 'Evaluated')}: {healthStatus.evaluatedAt ? new Date(healthStatus.evaluatedAt).toLocaleString() : '—'}
            </div>
            <div className="mt-3 flex items-center gap-2">
              <button
                onClick={async () => {
                  if (!deviceId) return;
                  try {
                    await apiClient.updateDeviceStatus(deviceId, 'maintenance', 'Manual maintenance');
                    const hs = await apiClient.getDeviceHealthStatus(deviceId).catch(() => null);
                    setHealthStatus(hs);
                    showToast(t('deviceDetail.maintenanceSet', 'Device set to maintenance'), 'success');
                  } catch (err) {
                    showToast(t('deviceDetail.statusFailed', 'Failed to update status'), 'error');
                  }
                }}
                className="btn btn-sm bg-[var(--amber-dim)] text-[var(--amber)] hover:bg-[var(--amber)]/20"
              >
                {t('deviceDetail.setMaintenance', 'Set Maintenance')}
              </button>
              <button
                onClick={async () => {
                  if (!deviceId) return;
                  try {
                    await apiClient.updateDeviceStatus(deviceId, 'active');
                    const hs = await apiClient.getDeviceHealthStatus(deviceId).catch(() => null);
                    setHealthStatus(hs);
                    showToast(t('deviceDetail.activeSet', 'Device set to active'), 'success');
                  } catch (err) {
                    showToast(t('deviceDetail.statusFailed', 'Failed to update status'), 'error');
                  }
                }}
                className="btn btn-sm bg-[var(--emerald-dim)] text-[var(--emerald)] hover:bg-[var(--emerald)]/20"
              >
                {t('deviceDetail.setActive', 'Set Active')}
              </button>
            </div>
          </Panel>
        </Section>
      )}

      {metadata && (
        <Section title={<span className="flex items-center gap-2"><MapPin size={14} /> {t('deviceDetail.metadata', 'Metadata')}</span>}>
          <Facts items={[
            metadata.location_lat ? [t('deviceDetail.latLabel', 'Lat:'), metadata.location_lat] : null,
            metadata.location_lng ? [t('deviceDetail.lngLabel', 'Lng:'), metadata.location_lng] : null,
            metadata.firmware_version ? [t('deviceDetail.firmwareLabel', 'Firmware:'), metadata.firmware_version] : null,
            metadata.source_type ? [t('deviceDetail.sourceTypeLabel', 'Source Type:'), metadata.source_type] : null,
            metadata.installed_at ? [t('deviceDetail.installedAtLabel', 'Installed:'), new Date(metadata.installed_at).toLocaleDateString()] : null,
            metadata.owner_org && metadata.owner_org !== 'default' ? [t('deviceDetail.ownerOrgLabel', 'Organization:'), metadata.owner_org] : null,
            metadata.description ? [t('deviceDetail.descriptionLabel', 'Description:'), metadata.description] : null,
          ]} />
        </Section>
      )}

      <Section title={t('deviceDetail.recentReadings', 'Recent Readings ({count})', { count: readings.length })} desc="Most recent 50 stored readings, newest first.">
        {readings.length === 0 ? (
          <EmptyNote title={t('deviceDetail.noReadings', 'No readings recorded yet')} />
        ) : (
          <div className="max-h-[420px] overflow-y-auto">
            {readings.slice(0, 50).map((r) => (
              <div key={`${r.recordedAt || r.recorded_at}-${r.id || r.index || Math.random()}`} className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] py-2 text-xs">
                <span className="text-[var(--text-secondary)]">{new Date(r.recordedAt || r.recorded_at).toLocaleString()}</span>
                <ProvenanceBadge value={r.provenance} source={r.source} />
                <span className="font-mono text-[var(--text-secondary)]">
                  {r.sensors && typeof r.sensors === 'object'
                    ? Object.entries(r.sensors).map(([k, v]) => {
                        const meta = SENSOR_TYPES[k as keyof typeof SENSOR_TYPES];
                        return `${meta?.name ?? k}: ${typeof v === 'number' ? v.toFixed(1) : v}${meta?.unit ? ' ' + meta.unit : ''}`;
                      }).join(' · ')
                    : '—'}
                </span>
              </div>
            ))}
          </div>
        )}
      </Section>

      <ConfirmDialog
        open={confirmDelete}
        title={t('confirm.deleteTitle', 'Delete this item?')}
        message={t('deviceDetail.deleteConfirm', 'Delete this device permanently?')}
        confirmLabel={t('confirm.delete', 'Delete')}
        onConfirm={handleDelete}
        onCancel={() => setConfirmDelete(false)}
      />
    </div>
  );
}
