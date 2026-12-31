import { useState, useEffect, type ReactNode } from 'react';
import { useSearchParams, Link } from 'react-router';
import { apiClient } from '../lib/api-client';
import { Pill, Btn, ProgressRing } from '../components/ui';
import { PageBar, Section, Panel, Facts, EmptyNote, Segmented, SearchField, Tag } from '../components/page-kit';
import { PageIntro } from '../components/ux1/PageIntro';
import { Cpu, Wifi, Clock, CircleSlash, Plus, Trash2, ChevronRight } from 'lucide-react';
import { useI18n } from '../lib/i18n';
import ConfirmDialog from '../components/ConfirmDialog';
import { ErrorState } from '../components/ErrorState';

const statusMeta: Record<string, { tone: 'emerald' | 'amber' | 'rose'; icon: ReactNode; label: string }> = {
  online: { tone: 'emerald', icon: <Wifi size={13} />, label: 'online' },
  warning: { tone: 'amber', icon: <Clock size={13} />, label: 'warning' },
  offline: { tone: 'rose', icon: <CircleSlash size={13} />, label: 'offline' },
};

interface Device {
  id: string;
  name: string;
  type: string;
  status: string;
  last_seen: string | null;
  metadata?: any;
}

export default function DevicesPage() {
  const { t } = useI18n();
  const [searchParams, setSearchParams] = useSearchParams();
  const [devices, setDevices] = useState<Device[]>([]);
  const [loading, setLoading] = useState(true);
  const [fetchError, setFetchError] = useState(false);
  const [search, setSearch] = useState(() => searchParams.get('q') ?? '');
  const [filter, setFilter] = useState<'all' | 'online' | 'warning' | 'offline'>(() => {
    const f = searchParams.get('status');
    return f === 'online' || f === 'warning' || f === 'offline' ? f : 'all';
  });
  const [showCreate, setShowCreate] = useState(false);
  const [newDevice, setNewDevice] = useState({ id: '', name: '', type: 'Generic' });
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);

  const updateParams = (nextSearch: string, nextFilter: string) => {
    const params = new URLSearchParams(searchParams);
    if (nextSearch) params.set('q', nextSearch); else params.delete('q');
    if (nextFilter !== 'all') params.set('status', nextFilter); else params.delete('status');
    setSearchParams(params, { replace: true });
  };

  const handleSearchChange = (value: string) => {
    setSearch(value);
    updateParams(value, filter);
  };

  const handleFilterChange = (value: 'all' | 'online' | 'warning' | 'offline') => {
    setFilter(value);
    updateParams(search, value);
  };

  const loadDevices = () => {
    setLoading(true);
    setFetchError(false);
    apiClient.getDevices().then(raw => {
      const mapped = (Array.isArray(raw) ? raw : []).map((r: any) => ({
        id: r.id,
        name: r.name || r.id,
        type: r.type || 'Generic',
        status: r.status || 'online',
        last_seen: r.last_seen || r.lastSeen || null,
        metadata: r.metadata,
      }));
      setDevices(mapped);
    }).catch(err => { console.warn('[Devices] fetch error:', err); setDevices([]); setFetchError(true); }).finally(() => setLoading(false));
  };

  useEffect(() => { loadDevices(); }, []);

  const filteredDevices = devices
    .filter(d => d.id.toLowerCase().includes(search.toLowerCase()) || d.name.toLowerCase().includes(search.toLowerCase()))
    .filter(d => filter === 'all' || d.status === filter);

  const online = devices.filter(d => d.status === 'online').length;
  const offline = devices.filter(d => d.status === 'offline').length;
  const uptimePct = devices.length > 0 ? Math.round((online / devices.length) * 100) : 0;

  const handleCreate = async () => {
    if (!newDevice.id) return;
    try {
      await apiClient.saveDevice({ id: newDevice.id, name: newDevice.name || newDevice.id, type: newDevice.type, status: 'online' });
      setNewDevice({ id: '', name: '', type: 'Generic' });
      setShowCreate(false);
      loadDevices();
    } catch (err) {
      console.error('Failed to create device:', err);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await apiClient.deleteDevice(id);
      setPendingDeleteId(null);
      loadDevices();
    } catch (err) {
      console.error('Failed to delete device:', err);
    }
  };

  const timeSince = (dateStr: string | null) => {
    if (!dateStr) return t('devices.timeNever', 'Never');
    const ms = Date.now() - new Date(dateStr).getTime();
    if (!isFinite(ms)) return t('devices.timeNever', 'Never');
    if (ms < 60000) return t('devices.timeJustNow', 'just now');
    if (ms < 3600000) return t('devices.timeMinutesAgo', '{n}m ago', { n: Math.floor(ms / 60000) });
    if (ms < 86400000) return t('devices.timeHoursAgo', '{n}h ago', { n: Math.floor(ms / 3600000) });
    return t('devices.timeDaysAgo', '{n}d ago', { n: Math.floor(ms / 86400000) });
  };

  return (
    <div className="mx-auto max-w-[1200px]">
      <PageBar
        eyebrow="Monitoring"
        title={t('devices.title', 'Device Management')}
        context={
          <>
            <span>{t('devices.subtitle', 'Real connected device fleet')}</span>
            <Pill tone="emerald"><Wifi size={12} /> {t('devices.onlineCount', '{count} online', { count: online })}</Pill>
            <Pill tone={offline > 0 ? 'rose' : 'slate'}>{t('devices.offlineCount', '{count} offline', { count: offline })}</Pill>
          </>
        }
        actions={
          <Btn variant="primary" size="sm" onClick={() => setShowCreate(!showCreate)}>
            <Plus size={14} /> {t('devices.addDevice', 'Add Device')}
          </Btn>
        }
      />

      <PageIntro
        question="Which devices are connected, and are they healthy?"
        detail="Use this list to confirm a device is online, when it last reported, and whether it needs attention. Open a device for details, or add one manually if it hasn't auto-registered yet."
        next={[
          { label: 'See live sensor readings', to: '/sensors' },
          { label: 'Check device alerts', to: '/alerts' },
          { label: 'Set up a device', to: '/device-setup-guide' },
        ]}
      />

      {/* Fleet facts */}
      <div className="mt-6 flex flex-wrap items-center gap-x-10 gap-y-4 border-b border-[var(--border)] pb-5">
        <div className="flex items-center gap-3">
          <ProgressRing value={uptimePct} size={44} strokeWidth={4} accent="emerald" />
          <div>
            <div className="text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--text-tertiary)]">{t('devices.fleetUptime', 'Fleet Uptime')}</div>
            <div className="text-xl font-semibold tabular-nums text-[var(--emerald)]">{uptimePct}%</div>
          </div>
        </div>
        <div>
          <div className="text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--text-tertiary)]">{t('devices.totalDevices', 'Total Devices')}</div>
          <div className="mt-0.5 text-xl font-semibold tabular-nums text-[var(--text-primary)]">{devices.length}</div>
        </div>
        <div>
          <div className="text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--text-tertiary)]">{t('devices.deviceTypes', 'Device Types')}</div>
          <div className="mt-0.5 text-xl font-semibold tabular-nums text-[var(--text-primary)]">{new Set(devices.map(d => d.type)).size}</div>
        </div>
      </div>

      {showCreate && (
        <Panel className="mt-6">
          <div className="mb-3 text-sm font-semibold">{t('devices.registerNewDevice', 'Register New Device')}</div>
          <div className="grid grid-cols-1 items-end gap-3 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_160px_auto]">
            <div>
              <label htmlFor="device-create-id" className="mb-1 block text-[10px] uppercase tracking-wider text-[var(--text-tertiary)]">{t('devices.deviceIdLabel', 'Device ID *')}</label>
              <input id="device-create-id" name="deviceId" value={newDevice.id} onChange={e => setNewDevice({ ...newDevice, id: e.target.value })}
                placeholder="esp32-room-001" className="h-[34px] w-full rounded-[6px] border border-[var(--border-hover)] bg-[var(--surface)] px-3 text-sm text-[var(--text-primary)]" />
            </div>
            <div>
              <label htmlFor="device-create-name" className="mb-1 block text-[10px] uppercase tracking-wider text-[var(--text-tertiary)]">{t('devices.nameLabel', 'Name')}</label>
              <input id="device-create-name" name="deviceName" value={newDevice.name} onChange={e => setNewDevice({ ...newDevice, name: e.target.value })}
                placeholder={t('devices.namePlaceholder', 'Living Room Sensor')} className="h-[34px] w-full rounded-[6px] border border-[var(--border-hover)] bg-[var(--surface)] px-3 text-sm text-[var(--text-primary)]" />
            </div>
            <div>
              <label htmlFor="device-create-type" className="mb-1 block text-[10px] uppercase tracking-wider text-[var(--text-tertiary)]">{t('devices.typeLabel', 'Type')}</label>
              <select id="device-create-type" name="deviceType" value={newDevice.type} onChange={e => setNewDevice({ ...newDevice, type: e.target.value })}
                className="h-[34px] w-full rounded-[6px] border border-[var(--border-hover)] bg-[var(--surface)] px-3 text-sm text-[var(--text-primary)]">
                <option>Generic</option><option>ESP32</option><option>NodeMCU</option><option>RPi</option><option>Arduino</option>
              </select>
            </div>
            <button onClick={handleCreate} className="btn btn-primary btn-sm">{t('devices.create', 'Create')}</button>
          </div>
        </Panel>
      )}

      {/* Filters */}
      <div className="mt-6 flex flex-wrap items-center gap-2.5">
        <SearchField className="w-full sm:w-[300px]" label={t('devices.searchPlaceholder', 'Search devices…')} placeholder={t('devices.searchPlaceholder', 'Search devices…')} value={search} onChange={handleSearchChange} />
        <Segmented<'all' | 'online' | 'warning' | 'offline'>
          label={t('devices.filterAll', 'All Status')}
          value={filter}
          onChange={handleFilterChange}
          options={[
            { value: 'all', label: t('devices.filterAll', 'All Status') },
            { value: 'online', label: t('devices.status.online', 'Online') },
            { value: 'warning', label: t('devices.status.warning', 'Warning') },
            { value: 'offline', label: t('devices.status.offline', 'Offline') },
          ]}
        />
        <span className="ms-auto text-xs text-[var(--text-tertiary)]">{filteredDevices.length} of {devices.length}</span>
      </div>

      <div className="mt-4">
        {loading ? (
          <div className="py-16 text-center text-sm text-[var(--text-tertiary)]">{t('devices.loading', 'Loading devices...')}</div>
        ) : fetchError ? (
          <Panel><ErrorState onRetry={loadDevices} /></Panel>
        ) : devices.length === 0 ? (
          <EmptyNote title={t('devices.noDevicesTitle', 'No devices registered')}>
            {t('devices.noDevicesMessage', 'Devices auto-register when they send MQTT data, or you can add one manually above.')}
          </EmptyNote>
        ) : filteredDevices.length === 0 ? (
          <EmptyNote title="No device matches these filters" action={<button className="btn btn-sm" onClick={() => { handleSearchChange(''); handleFilterChange('all'); }}>Clear filters</button>}>
            Try a different search term or status.
          </EmptyNote>
        ) : (
          <div className="overflow-x-auto rounded-[8px] border border-[var(--border)]">
            <table className="w-full min-w-[640px] border-collapse text-sm">
              <thead>
                <tr className="border-b border-[var(--border)] bg-[var(--bg-1)] text-start text-[11px] uppercase tracking-wider text-[var(--text-tertiary)]">
                  <th className="px-4 py-2.5 text-start font-medium">Device</th>
                  <th className="px-4 py-2.5 text-start font-medium">Type</th>
                  <th className="px-4 py-2.5 text-start font-medium">Status</th>
                  <th className="px-4 py-2.5 text-end font-medium">Last seen</th>
                  <th className="w-12 px-2 py-2.5" />
                </tr>
              </thead>
              <tbody>
                {filteredDevices.map((d) => (
                  <tr key={d.id} className="group border-b border-[var(--border)] transition-colors last:border-0 hover:bg-[var(--surface-hover)]">
                    <td className="px-4 py-3">
                      <Link to={`/devices/${d.id}`} className="flex min-w-0 items-center gap-3">
                        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[6px] bg-[var(--emerald-dim)] text-[var(--emerald)]"><Cpu size={16} aria-hidden="true" /></span>
                        <span className="min-w-0">
                          <span className="block truncate text-[15px] text-[var(--text-primary)]">{d.name}</span>
                          <span className="block truncate font-mono text-[11px] text-[var(--text-tertiary)]">{d.id}</span>
                        </span>
                      </Link>
                    </td>
                    <td className="px-4 py-3 text-[var(--text-secondary)]">{d.type}</td>
                    <td className="px-4 py-3">
                      <Pill tone={statusMeta[d.status]?.tone || 'slate'}>
                        {statusMeta[d.status]?.icon} {t('devices.status.' + (statusMeta[d.status]?.label || d.status), statusMeta[d.status]?.label || d.status)}
                      </Pill>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-end text-xs text-[var(--text-tertiary)]">{timeSince(d.last_seen)}</td>
                    <td className="px-2 py-3">
                      <div className="flex items-center justify-end gap-1">
                        <button onClick={() => setPendingDeleteId(d.id)}
                          aria-label={t('devices.deleteAria', 'Delete device {id}', { id: d.id })}
                          className="flex h-8 w-8 items-center justify-center rounded text-[var(--rose)] opacity-0 transition-opacity hover:bg-red-500/20 focus:opacity-100 group-hover:opacity-100">
                          <Trash2 size={14} aria-hidden="true" />
                        </button>
                        <Link to={`/devices/${d.id}`} aria-label={`Open ${d.name}`} className="flex h-8 w-8 items-center justify-center rounded text-[var(--text-tertiary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]">
                          <ChevronRight size={15} />
                        </Link>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <Section title="Fleet notes" className="mt-12">
        <Facts items={[
          ['Auto-registration', 'Devices appear when they send MQTT data'],
          ['Manual add', 'Use Add Device above'],
          ['Deep links', 'q and status are kept in the URL'],
        ]} />
        <div className="mt-2 flex flex-wrap gap-1.5">
          <Tag>MQTT fleet</Tag>
          <Tag tone="accent">{online} online</Tag>
          {offline > 0 && <Tag tone="alert">{offline} offline</Tag>}
        </div>
      </Section>

      <ConfirmDialog
        open={pendingDeleteId !== null}
        title={t('confirm.deleteTitle', 'Delete this item?')}
        message={pendingDeleteId ? t('devices.deleteConfirm', 'Delete device {id}?', { id: pendingDeleteId }) : undefined}
        confirmLabel={t('confirm.delete', 'Delete')}
        onConfirm={() => pendingDeleteId && handleDelete(pendingDeleteId)}
        onCancel={() => setPendingDeleteId(null)}
      />
    </div>
  );
}
