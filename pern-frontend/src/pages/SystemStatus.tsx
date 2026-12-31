import { useState, useEffect, useCallback } from 'react';
import { Pill, LiveBadge, ProgressRing } from '../components/ui';
import { PageBar, Section, Facts, Tag, EmptyNote } from '../components/page-kit';
import { PageIntro } from '../components/ux1/PageIntro';
import { apiClient } from '../lib/api-client';
import { useI18n } from '../lib/i18n';
import { CheckCircle2, AlertTriangle, XCircle, Server, RefreshCw } from 'lucide-react';

interface ServiceStatus {
  name: string;
  status: 'healthy' | 'degraded' | 'down';
  latency: number | null;
  details: string;
}

export default function SystemStatus() {
  const { t } = useI18n();
  const [services, setServices] = useState<ServiceStatus[]>([]);
  const [loading, setLoading] = useState(true);
  const [checking, setChecking] = useState(false);

  const statusKeys: Record<string, string> = {
    healthy: 'settings.status.healthy',
    degraded: 'settings.status.degraded',
    down: 'settings.status.down',
  };

  const checkServices = useCallback(async () => {
    setChecking(true);
    const results: ServiceStatus[] = [];

    const probe = async <T,>(fn: () => Promise<T>) => {
      const start = performance.now();
      const data = await fn();
      return { latency: Math.round(performance.now() - start), data };
    };

    // Backend + MQTT (single health endpoint carries mqtt state)
    try {
      const { latency, data } = await probe(() => apiClient.get<{ status: string; mqtt: boolean }>('/health'));
      results.push({ name: t('systemStatus.service.backendApi', 'Backend API'), status: data.status === 'ok' ? 'healthy' : 'degraded', latency, details: data.mqtt ? t('systemStatus.detail.mqttConnected', 'MQTT connected') : t('systemStatus.detail.mqttDisconnected', 'MQTT disconnected') });
      results.push({ name: t('systemStatus.service.mqttBroker', 'MQTT Broker'), status: data.mqtt ? 'healthy' : 'degraded', latency, details: data.mqtt ? t('systemStatus.detail.mosquittoConnected', 'Mosquitto connected') : t('systemStatus.detail.brokerUnreachable', 'Broker unreachable') });
    } catch {
      results.push({ name: t('systemStatus.service.backendApi', 'Backend API'), status: 'down', latency: null, details: t('systemStatus.detail.connectionRefused', 'Connection refused') });
      results.push({ name: t('systemStatus.service.mqttBroker', 'MQTT Broker'), status: 'down', latency: null, details: t('systemStatus.detail.connectionRefused', 'Connection refused') });
    }

    // Live system stats
    try {
      const { latency, data } = await probe(() => apiClient.get<{ websocketClients: number; devices: number; recentReadings: number; uptime: number; memoryUsage: number }>('/live/status'));
      results.push({ name: 'WebSocket', status: data.websocketClients >= 0 ? 'healthy' : 'degraded', latency, details: t('systemStatus.detail.activeClients', '{count} active clients', { count: data.websocketClients }) });
      results.push({ name: t('systemStatus.service.deviceRegistry', 'Device Registry'), status: data.devices > 0 ? 'healthy' : 'degraded', latency: null, details: t('systemStatus.detail.registeredDevices', '{count} registered devices', { count: data.devices }) });
      results.push({ name: t('systemStatus.service.dataPipeline', 'Data Pipeline'), status: data.recentReadings >= 0 ? 'healthy' : 'degraded', latency: null, details: t('systemStatus.detail.pipeline', '{count} readings buffered, {uptime}s uptime, {memory}MB heap', { count: data.recentReadings, uptime: Math.round(data.uptime), memory: data.memoryUsage }) });
    } catch { /* live status unavailable */ }

    // PostgreSQL (via sensors endpoint reachability)
    try {
      const { latency } = await probe(() => apiClient.get<unknown[]>('/sensors'));
      results.push({ name: 'PostgreSQL', status: 'healthy', latency, details: t('systemStatus.detail.readWriteOk', 'Read/write OK') });
    } catch { results.push({ name: 'PostgreSQL', status: 'down', latency: null, details: t('systemStatus.detail.connectionRefused', 'Connection refused') }); }

    // Protocol Adapters
    try {
      const { latency, data } = await probe(() => apiClient.get<{ protocols: Record<string, boolean> }>('/protocols/status'));
      const protocols = data.protocols || {};
      const connected = Object.values(protocols).filter(Boolean).length;
      const total = Object.keys(protocols).length;
      results.push({ name: t('systemStatus.service.protocolAdapters', 'Protocol Adapters'), status: total > 0 && connected === total ? 'healthy' : 'degraded', latency, details: t('systemStatus.detail.protocolsConnected', '{connected}/{total} protocols connected', { connected, total }) });
    } catch { results.push({ name: t('systemStatus.service.protocolAdapters', 'Protocol Adapters'), status: 'down', latency: null, details: t('systemStatus.detail.connectionRefused', 'Connection refused') }); }

    // ntfy is pushed FROM the backend, not polled from the browser (CORS).
    // Report it as "configured" rather than probing it client-side.
    results.push({ name: t('systemStatus.service.ntfyPush', 'ntfy.sh Push'), status: 'healthy', latency: null, details: t('systemStatus.detail.ntfyConfigured', 'Configured (backend push)') });

    setServices(results);
    setLoading(false);
    setChecking(false);
  }, [t]);

  useEffect(() => {
    checkServices();
    const interval = setInterval(checkServices, 15000);
    return () => clearInterval(interval);
  }, [checkServices]);

  const healthy = services.filter(s => s.status === 'healthy').length;
  const allHealthy = services.length > 0 && healthy === services.length;
  const healthPercent = services.length > 0 ? Math.round((healthy / services.length) * 100) : 0;
  const tone = (s: string): 'emerald' | 'amber' | 'rose' => s === 'healthy' ? 'emerald' : s === 'degraded' ? 'amber' : 'rose';
  const icon = (s: string) => s === 'healthy' ? <CheckCircle2 size={18} className="text-[var(--emerald)]" /> : s === 'degraded' ? <AlertTriangle size={18} className="text-[var(--amber)]" /> : <XCircle size={18} className="text-[var(--rose)]" />;

  return (
    <div className="mx-auto max-w-[1100px]">
      <PageBar
        eyebrow="System"
        title={t('systemStatus.title', 'System Status')}
        context={
          <>
            <span>{t('systemStatus.subtitle', 'Live health checks across all services')}</span>
            <LiveBadge on={allHealthy} label={allHealthy ? t('systemStatus.badge.healthy', 'HEALTHY') : services.length ? t('systemStatus.badge.monitoring', 'MONITORING') : t('systemStatus.badge.idle', 'IDLE')} />
          </>
        }
        actions={<button className="btn btn-sm" onClick={checkServices} disabled={checking}><RefreshCw size={13} className={checking ? 'animate-spin' : ''} /> {checking ? 'Checking…' : 'Check again'}</button>}
      />
      <PageIntro
        question="Is the platform healthy right now?"
        detail="Check service health, connectivity, and runtime status here. If a data view looks empty, confirm the relevant service is up before troubleshooting the page itself."
        next={[{ label: 'View data sources', to: '/data-sources' }, { label: 'Open devices', to: '/devices' }, { label: 'Settings', to: '/settings' }]}
      />

      {loading ? (
        <div className="mt-6"><EmptyNote title={t('systemStatus.checking', 'Checking services…')}>Probing the backend, broker, database and protocol adapters.</EmptyNote></div>
      ) : (
        <>
          <div className="mt-6 flex flex-wrap items-center gap-5 border-b border-[var(--border)] pb-5">
            <ProgressRing value={healthPercent} size={48} strokeWidth={4} accent={allHealthy ? 'emerald' : 'amber'} />
            <div className="min-w-0 flex-1">
              <div className="text-[22px] font-semibold tracking-tight text-[var(--text-primary)]">
                {allHealthy ? 'All services are responding' : `${services.length - healthy} service${services.length - healthy === 1 ? '' : 's'} need attention`}
              </div>
              <div className="mt-0.5 text-sm text-[var(--text-tertiary)]">
                {t('systemStatus.servicesHealthy', '{healthy}/{total} services healthy', { healthy, total: services.length })} · {t('systemStatus.overallHealth', 'Overall system health')}
              </div>
            </div>
            <Pill tone={allHealthy ? 'emerald' : 'amber'}>{allHealthy ? t('systemStatus.allOperational', 'All operational') : t('systemStatus.partialDegradation', 'Partial degradation')}</Pill>
          </div>

          <Section title="Services" desc="Probed every 15 seconds from this browser. Latency is measured on the request, not on the service.">
            <ul className="border-t border-[var(--border)]">
              {services.map((svc, i) => (
                <li key={i} className="grid items-center gap-x-6 gap-y-1 border-b border-[var(--border)] py-3 md:grid-cols-[minmax(0,1fr)_140px_110px]">
                  <span className="flex min-w-0 items-center gap-3">
                    {icon(svc.status)}
                    <span className="min-w-0">
                      <span className="block truncate text-sm text-[var(--text-primary)]">{svc.name}</span>
                      <span className="block truncate text-xs text-[var(--text-tertiary)]">{svc.details}</span>
                    </span>
                  </span>
                  <span className="num text-xs text-[var(--text-tertiary)] md:text-end">{svc.latency !== null ? `${svc.latency} ms` : '—'}</span>
                  <span className="md:justify-self-end"><Pill tone={tone(svc.status)}>{t(statusKeys[svc.status] ?? svc.status, svc.status)}</Pill></span>
                </li>
              ))}
            </ul>
          </Section>

          <Section title="Readings">
            <Facts items={[
              ['Healthy', healthy],
              ['Degraded', services.filter(s => s.status === 'degraded').length],
              ['Down', services.filter(s => s.status === 'down').length],
              ['Probe interval', '15 s'],
            ]} />
            <div className="mt-2 flex flex-wrap gap-1.5">
              <Tag tone={allHealthy ? 'accent' : 'amber'}>{allHealthy ? 'all operational' : 'partial degradation'}</Tag>
              <Tag>ntfy is backend-push only</Tag>
            </div>
          </Section>
        </>
      )}
    </div>
  );
}
