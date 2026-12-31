import { useState, useEffect, useCallback, useMemo } from 'react';
import { useI18n } from '../lib/i18n';
import { useAuth } from '../lib/auth-context';
import { apiClient } from '../lib/api-client';
import { Pill, Btn, Toggle } from '../components/ui';
import { PageBar, TabBar, Section, Panel, Facts, EmptyNote, Tag } from '../components/page-kit';
import { PageIntro } from '../components/ux1/PageIntro';
import { showToast } from '../components/Toast';
import {
  Bell, BellRing, Mail, MessageSquare, Smartphone, Radio, Send, Trash2, Clock, Check, X, RefreshCw,
} from 'lucide-react';

interface ChannelState {
  configured: boolean;
}

interface DispatchEntry {
  id: string;
  title: string;
  message: string;
  severity: string;
  channels: string[];
  results: Array<{ channel: string; sent: boolean; reason?: string }>;
  dispatched_at: string;
}

interface Preference {
  id?: number;
  user_id: string;
  channel: string;
  alert_types: string[] | string;
  enabled: boolean;
}

const CHANNEL_META: Record<string, { icon: React.ReactNode; labelKey: string; key: string }> = {
  'in-app': { icon: <Bell size={18} />, labelKey: 'notifications.channel.inApp', key: 'inApp' },
  ntfy: { icon: <Radio size={18} />, labelKey: 'notifications.channel.ntfy', key: 'ntfy' },
  email: { icon: <Mail size={18} />, labelKey: 'notifications.channel.email', key: 'email' },
  slack: { icon: <MessageSquare size={18} />, labelKey: 'notifications.channel.slack', key: 'slack' },
  sms: { icon: <Smartphone size={18} />, labelKey: 'notifications.channel.sms', key: 'sms' },
};

const ALL_CHANNELS = ['in-app', 'ntfy', 'email', 'slack', 'sms'];

export default function NotificationsCenter() {
  const { t } = useI18n();
  const { user } = useAuth();
  const userId = user?.id || 'demo-user';

  const [tab, setTab] = useState<'channels' | 'preferences' | 'history'>('channels');
  const [channels, setChannels] = useState<Record<string, ChannelState>>({});
  const [clients, setClients] = useState(0);
  const [prefs, setPrefs] = useState<Preference[]>([]);
  const [history, setHistory] = useState<DispatchEntry[]>([]);
  const [sending, setSending] = useState(false);
  const [testTitle, setTestTitle] = useState('');
  const [testMessage, setTestMessage] = useState('');
  const [testSeverity, setTestSeverity] = useState('info');
  const [testChannels, setTestChannels] = useState<string[]>(['in-app', 'ntfy']);

  const loadStatus = useCallback(() => {
    apiClient.getNotificationStatus().then((res) => {
      if (res && res.channels) setChannels(res.channels);
      if (typeof res?.clients === 'number') setClients(res.clients);
    }).catch(() => {});
  }, []);

  const loadHistory = useCallback(() => {
    apiClient.getNotificationLog(50).then((res) => {
      setHistory(Array.isArray(res?.entries) ? res.entries : []);
    }).catch(() => setHistory([]));
  }, []);

  const loadPrefs = useCallback(() => {
    apiClient.getNotificationPreferences(userId).then((rows) => {
      setPrefs(Array.isArray(rows) ? rows : []);
    }).catch(() => setPrefs([]));
  }, [userId]);

  useEffect(() => {
    loadStatus();
    loadHistory();
    loadPrefs();
  }, [loadStatus, loadHistory, loadPrefs]);

  const configuredCount = useMemo(() => Object.values(channels).filter(c => c.configured).length, [channels]);

  const sendTest = async () => {
    setSending(true);
    try {
      const res = await apiClient.sendTestNotification({
        title: testTitle.trim() || t('notifications.test.title', 'PERN test notification'),
        message: testMessage.trim() || t('notifications.test.message', 'This is a test from the Notification Center.'),
        severity: testSeverity,
        channels: testChannels,
      });
      const ok = Array.isArray(res?.results) && res.results.some((r: { sent?: boolean }) => r.sent);
      showToast(t(ok ? 'notifications.test.toast.sent' : 'notifications.test.toast.failed'), ok ? 'success' : 'error');
      loadHistory();
    } catch {
      showToast(t('notifications.test.toast.failed'), 'error');
    } finally {
      setSending(false);
    }
  };

  const toggleChannel = (channel: string) => {
    setTestChannels(prev => prev.includes(channel) ? prev.filter(c => c !== channel) : [...prev, channel]);
  };

  const savePreference = async (pref: Preference) => {
    try {
      await apiClient.saveNotificationPreferences(userId, {
        channel: pref.channel,
        alert_types: pref.alert_types || ['critical', 'warning', 'info'],
        enabled: pref.enabled,
      });
      showToast(t('notifications.savePref'), 'success');
      loadPrefs();
    } catch {
      showToast(t('notifications.test.toast.failed'), 'error');
    }
  };

  const removePreference = async (channel: string) => {
    try {
      await apiClient.deleteNotificationPreference(userId, channel);
      loadPrefs();
    } catch {
      /* noop */
    }
  };

  const inputCls = 'h-[34px] w-full rounded-[6px] border border-[var(--border-hover)] bg-[var(--surface)] px-3 text-sm text-[var(--text-primary)]';

  return (
    <div className="mx-auto max-w-[1000px]">
      <PageBar
        eyebrow="Automation"
        title={t('notifications.title')}
        context={<><span>{t('notifications.subtitle')}</span><span aria-hidden>·</span><span className="num">{configuredCount}/{ALL_CHANNELS.length} channels</span></>}
        actions={<button onClick={() => { loadStatus(); loadHistory(); loadPrefs(); }} className="btn btn-sm btn-ghost" aria-label={t('notifications.refresh', 'Refresh')}><RefreshCw size={12} /> {t('notifications.refresh', 'Refresh')}</button>}
        tabs={
          <TabBar
            label={t('notifications.title')}
            current={tab}
            onSelect={(id) => setTab(id as 'channels' | 'preferences' | 'history')}
            items={[
              { id: 'channels', label: <span className="inline-flex items-center gap-1.5"><Radio size={13} />{t('notifications.tab.channels')}</span> },
              { id: 'preferences', label: <span className="inline-flex items-center gap-1.5"><BellRing size={13} />{t('notifications.tab.preferences')}</span>, count: prefs.length },
              { id: 'history', label: <span className="inline-flex items-center gap-1.5"><Clock size={13} />{t('notifications.tab.history')}</span>, count: history.length },
            ]}
          />
        }
      />
      <PageIntro
        question="How are alerts delivered, and who gets notified?"
        detail="Review notification history and delivery behavior here. If alerts fire but nobody sees them, fix routing here; if alerts don't fire, check Rules."
        next={[{ label: 'Review alerts', to: '/alerts' }, { label: 'Edit rules', to: '/automation' }, { label: 'Notification settings', to: '/settings' }]}
      />

      <div className="mt-5">
        {tab === 'channels' && (
          <>
            <Facts items={[
              [t('notifications.stat.channels', 'Channels'), `${configuredCount}/${ALL_CHANNELS.length}`],
              [t('notifications.clients'), clients],
              [t('notifications.tab.preferences'), prefs.length],
              [t('notifications.tab.history'), history.length],
            ]} />

            <Section title="Delivery channels" desc="What the backend can actually send through. Configured is reported by the service, not assumed." className="mt-8">
              <ul className="border-t border-[var(--border)]">
                {ALL_CHANNELS.map(channel => {
                  const meta = CHANNEL_META[channel];
                  const cfg = channels[channel] || { configured: false };
                  return (
                    <li key={channel} className="flex items-center gap-4 border-b border-[var(--border)] py-3">
                      <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-[6px] ${cfg.configured ? 'bg-[var(--emerald-dim)] text-[var(--emerald)]' : 'bg-[var(--surface-hover)] text-[var(--text-tertiary)]'}`}>
                        {meta.icon}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-medium text-[var(--text-primary)]">{t(meta.labelKey)}</span>
                        <span className="block font-mono text-[10px] text-[var(--text-tertiary)]">{channel}</span>
                      </span>
                      {cfg.configured
                        ? <Pill tone="emerald"><Check size={10} /> {t('notifications.channel.configured')}</Pill>
                        : <Pill tone="slate"><X size={10} /> {t('notifications.channel.notConfigured')}</Pill>}
                    </li>
                  );
                })}
              </ul>
            </Section>

            <Section title={t('notifications.sendTest')} desc="A real dispatch through the selected channels. The result is recorded in History.">
              <Panel>
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                  <div>
                    <label htmlFor="notif-title" className="mb-1 block text-xs font-medium text-[var(--text-tertiary)]">{t('notifications.dispatch.title')}</label>
                    <input id="notif-title" value={testTitle} onChange={e => setTestTitle(e.target.value)} placeholder={t('notifications.test.title', 'PERN test notification')} className={inputCls} />
                  </div>
                  <div>
                    <label htmlFor="notif-severity" className="mb-1 block text-xs font-medium text-[var(--text-tertiary)]">{t('notifications.dispatch.severity')}</label>
                    <select id="notif-severity" value={testSeverity} onChange={e => setTestSeverity(e.target.value)} className={`${inputCls} capitalize`}>
                      {['info', 'warning', 'critical'].map(s => <option key={s} value={s}>{s}</option>)}
                    </select>
                  </div>
                </div>
                <div className="mt-3">
                  <label htmlFor="notif-message" className="mb-1 block text-xs font-medium text-[var(--text-tertiary)]">{t('notifications.dispatch.message', 'Message')}</label>
                  <textarea id="notif-message" value={testMessage} onChange={e => setTestMessage(e.target.value)} rows={2} className="w-full rounded-[6px] border border-[var(--border-hover)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--text-primary)]" />
                </div>
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <span className="text-xs font-medium text-[var(--text-tertiary)]">{t('notifications.dispatch.channels')}:</span>
                  {ALL_CHANNELS.map(channel => (
                    <button key={channel} onClick={() => toggleChannel(channel)} aria-pressed={testChannels.includes(channel)}
                      className={`rounded-full border px-3 py-1.5 text-[11px] font-semibold transition-colors ${testChannels.includes(channel) ? 'border-[var(--emerald-glow)] bg-[var(--emerald)]/15 text-[var(--emerald)]' : 'border-[var(--border)] bg-[var(--surface)] text-[var(--text-tertiary)]'}`}>
                      {t(CHANNEL_META[channel].labelKey)}
                    </button>
                  ))}
                  <Btn variant="primary" size="sm" onClick={sendTest} loading={sending} disabled={testChannels.length === 0} className="ms-auto">
                    <Send size={13} /> {t('notifications.sendTest')}
                  </Btn>
                </div>
              </Panel>
            </Section>
          </>
        )}

        {tab === 'preferences' && (
          <>
            <p className="text-sm text-[var(--text-tertiary)]">
              {t('notifications.channelsFor')} <span className="font-mono text-[var(--text-secondary)]">{userId}</span>
            </p>
            <div className="mt-4">
              {prefs.length === 0 ? (
                <EmptyNote title={t('notifications.tab.preferences')}>{t('notifications.noPrefs')}</EmptyNote>
              ) : (
                <ul className="border-t border-[var(--border)]">
                  {prefs.map(p => {
                    const types = Array.isArray(p.alert_types) ? p.alert_types : (typeof p.alert_types === 'string' ? JSON.parse(p.alert_types) : []);
                    return (
                      <li key={p.id || p.channel} className="grid gap-x-6 gap-y-2 border-b border-[var(--border)] py-3 md:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_90px_44px] md:items-center">
                        <span className="flex items-center gap-2.5">
                          <span className="flex h-8 w-8 items-center justify-center rounded bg-[var(--surface-hover)] text-[var(--text-secondary)]">{CHANNEL_META[p.channel]?.icon || <Bell size={16} />}</span>
                          <span className="text-sm font-medium text-[var(--text-primary)]">{t(CHANNEL_META[p.channel]?.labelKey || p.channel)}</span>
                        </span>
                        <span className="flex flex-wrap gap-1">
                          {(Array.isArray(types) ? types : []).map((ty: string) => <Pill key={ty} tone="slate">{ty}</Pill>)}
                        </span>
                        <Toggle checked={p.enabled} onChange={(v) => savePreference({ ...p, enabled: v })} label={p.enabled ? t('notifications.prefs.on', 'On') : t('notifications.prefs.off', 'Off')} />
                        <span className="flex justify-end">
                          <button onClick={() => removePreference(p.channel)} className="rounded p-1.5 text-[var(--text-tertiary)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--rose)]" aria-label={t('notifications.removePreference', 'Remove preference')}><Trash2 size={13} /></button>
                        </span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </>
        )}

        {tab === 'history' && (
          <>
            {history.length === 0 ? (
              <EmptyNote title={t('notifications.emptyHistory')}>Nothing has been dispatched yet.</EmptyNote>
            ) : (
              <ul className="border-t border-[var(--border)]">
                {history.map(e => (
                  <li key={e.id} className="border-b border-[var(--border)] py-3">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-medium text-[var(--text-primary)]">{e.title}</span>
                        <span className="block truncate text-xs text-[var(--text-tertiary)]">{e.message}</span>
                      </span>
                      <span className="flex shrink-0 items-center gap-2">
                        <span className="num text-[10px] text-[var(--text-tertiary)]">{new Date(e.dispatched_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</span>
                        <Pill tone={e.severity === 'critical' ? 'rose' : e.severity === 'warning' ? 'amber' : 'emerald'}>{e.severity}</Pill>
                      </span>
                    </div>
                    <div className="mt-1.5 flex flex-wrap items-center gap-1">
                      {e.channels.map(c => <Pill key={c} tone="slate">{c}</Pill>)}
                      <span className="mx-1 text-[var(--text-tertiary)]">→</span>
                      {(e.results || []).map(r => (
                        r.sent
                          ? <Pill key={r.channel} tone="emerald"><Check size={10} /> {r.channel}</Pill>
                          : <Pill key={r.channel} tone="rose"><X size={10} /> {r.channel}{r.reason ? ` · ${r.reason}` : ''}</Pill>
                      ))}
                    </div>
                  </li>
                ))}
              </ul>
            )}
            <div className="mt-2 flex flex-wrap gap-1.5">
              <Tag>most recent 50 dispatches</Tag>
              <Tag tone="amber">a failed channel is shown, never hidden</Tag>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
