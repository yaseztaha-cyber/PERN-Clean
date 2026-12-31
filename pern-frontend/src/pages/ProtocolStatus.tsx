import { useState, useEffect } from 'react';
import { apiClient } from '../lib/api-client';
import { Pill } from '../components/ui';
import { PageBar, Section, Panel, Facts, EmptyNote, Tag } from '../components/page-kit';
import { Radio, ServerCrash } from 'lucide-react';
import { useI18n } from '../lib/i18n';

interface ProtocolStatus {
  protocols: Record<string, boolean>;
  timestamp: string;
}

export default function ProtocolStatusDashboard() {
  const { t } = useI18n();
  const [status, setStatus] = useState<ProtocolStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [backendDown, setBackendDown] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<string | null>(null);

  const fetchStatus = async () => {
    try {
      const data = await apiClient.get<ProtocolStatus>('/protocols/status');
      setStatus(data);
      setBackendDown(false);
      setLastUpdated(new Date().toLocaleTimeString());
    } catch (error) {
      console.warn('[ProtocolStatus] Backend unreachable:', error);
      // Backend is down — keep showing the last known state (or an offline note)
      // instead of throwing. Degrade gracefully.
      setBackendDown(true);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchStatus();
    const interval = setInterval(fetchStatus, 15000); // Refresh every 15s
    return () => clearInterval(interval);
  }, []);

  const getProtocolIcon = (name: string) => {
    switch (name) {
      case 'MQTT': return '📡';
      case 'HTTP': return '🌐';
      case 'WebSocket': return '🔌';
      case 'CoAP': return '📶';
      case 'LoRaWAN': return '🛰️';
      default: return '🔧';
    }
  };

  const connectedCount = status ? Object.values(status.protocols).filter(Boolean).length : 0;
  const totalCount = status ? Object.keys(status.protocols).length : 0;

  return (
    <div className="mx-auto max-w-[1100px]">
      <PageBar
        eyebrow="System"
        title={t('protocol.title', 'Protocol Status')}
        context={<span>{t('protocol.subtitle', 'Multi-protocol device connection monitoring')}</span>}
        actions={
          backendDown
            ? <Pill tone="rose">{t('protocol.backendOffline', 'Backend offline')}</Pill>
            : lastUpdated
              ? <Pill tone="emerald">{t('protocol.liveSince', 'Live · {time}', { time: lastUpdated })}</Pill>
              : undefined
        }
      />

      {loading ? (
        <div className="mt-6"><EmptyNote title={t('protocol.loading', 'Loading protocol status…')}>Asking the backend which protocol adapters are connected.</EmptyNote></div>
      ) : status && Object.keys(status.protocols).length > 0 ? (
        <Section title="Connected adapters" desc="Reported by the backend every 15 seconds. A disconnected adapter is shown in red, never hidden.">
          <ul className="border-t border-[var(--border)]">
            {Object.entries(status.protocols).map(([name, connected]) => (
              <li key={name} className="flex items-center gap-4 border-b border-[var(--border)] py-3">
                <span className="w-8 text-center text-2xl">{getProtocolIcon(name)}</span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium text-[var(--text-primary)]">{name}</span>
                  <span className={`block text-xs ${connected ? 'text-[var(--emerald)]' : 'text-[var(--rose)]'}`}>
                    {connected ? t('protocol.connected', 'Connected') : t('protocol.disconnected', 'Disconnected')}
                  </span>
                </span>
                <Pill tone={connected ? 'emerald' : 'rose'}>{connected ? 'up' : 'down'}</Pill>
              </li>
            ))}
          </ul>
          <Facts className="mt-4" items={[
            ['Adapters connected', `${connectedCount}/${totalCount}`],
            ['Reported at', status.timestamp ? new Date(status.timestamp).toLocaleString() : '—'],
            ['Last poll', lastUpdated ?? '—'],
          ]} />
        </Section>
      ) : (
        <div className="mt-6">
          <EmptyNote
            title={backendDown ? t('protocol.backendOffline', 'Backend offline') : t('protocol.noData', 'No protocol data')}
            action={<button className="btn btn-sm" onClick={fetchStatus}><Radio size={13} /> Retry</button>}
          >
            {backendDown
              ? t('protocol.backendDownHint', 'The PERN backend is not reachable. Start it (npm start in pern-backend) to see live protocol status. The page will reconnect automatically.')
              : t('protocol.noDataHint', 'Protocol status is not available right now.')}
          </EmptyNote>
        </div>
      )}

      <Section title={t('protocol.section.supported', 'Supported Protocols')} desc="What PERN can speak, independent of what is connected right now.">
        <div className="grid gap-x-12 gap-y-4 border-t border-[var(--border)] pt-4 md:grid-cols-2">
          <div>
            <div className="text-sm font-medium text-[var(--text-primary)]">{t('protocol.mqttPrimary', 'MQTT (Primary)')}</div>
            <div className="text-sm text-[var(--text-tertiary)]">{t('protocol.mqttPrimary.desc', 'Best for real-time IoT devices')}</div>
          </div>
          <div>
            <div className="text-sm font-medium text-[var(--text-primary)]">HTTP/REST</div>
            <div className="text-sm text-[var(--text-tertiary)]">{t('protocol.httpRest.desc', 'Simple devices & webhooks')}</div>
          </div>
          <div>
            <div className="text-sm font-medium text-[var(--text-primary)]">WebSocket</div>
            <div className="text-sm text-[var(--text-tertiary)]">{t('protocol.websocket.desc', 'Browser-based devices')}</div>
          </div>
          <div>
            <div className="text-sm font-medium text-[var(--text-primary)]">CoAP / LoRaWAN</div>
            <div className="text-sm text-[var(--text-tertiary)]">{t('protocol.coapLorawan.desc', 'Low-power & long-range devices')}</div>
          </div>
        </div>
        <div className="mt-3 flex flex-wrap gap-1.5">
          <Tag>MQTT is the primary transport</Tag>
          <Tag tone="amber">status comes from the backend, not this page</Tag>
        </div>
      </Section>
    </div>
  );
}
