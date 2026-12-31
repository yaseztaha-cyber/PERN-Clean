import { useState, useEffect, useRef } from 'react';
import { useI18n } from '../lib/i18n';
import { sendNtfyNotification, notifyAutomationTrigger } from '../lib/ntfy';
import { useData } from '../lib/data-provider';
import { executeAutomationRule } from '../lib/automation-control';
import type { AutomationRule } from '../lib/automation-control';
import { SENSOR_TYPES } from '../lib/constants';
import { showToast } from '../components/Toast';
import { apiClient } from '../lib/api-client';
import { logAuditEvent } from '../lib/audit-log';
import { useOrganization } from '../lib/organization-context';
import { mqttClient } from '../lib/mqtt-client';
import { connectActuatorWebSocket, onActuatorStatus } from '../lib/actuator-ws';
import { PageErrorBoundary } from '../components/PageErrorBoundary';
import { Pill, Btn, Toggle } from '../components/ui';
import { PageBar, Section, Panel, Facts, EmptyNote, Tag } from '../components/page-kit';
import ConfirmDialog from '../components/ConfirmDialog';
import { Link } from 'react-router';
import { Trash2, Plus, Wand2, ListFilter } from 'lucide-react';

interface ActuatorStatus {
  device: string;
  actuator: string;
  state: 'on' | 'off';
  lastChanged: string;
}

export default function AutomationPage() {
  return (
    <PageErrorBoundary pageName="Automation">
      <AutomationContent />
    </PageErrorBoundary>
  );
}

function AutomationContent() {
  const { t } = useI18n();
  const { data } = useData();

  const { currentOrganization } = useOrganization();
  const orgId = currentOrganization?.id || 'default';

  const [rules, setRules] = useState<AutomationRule[]>([]);
  const [showCreate, setShowCreate] = useState(false);
  const [newRule, setNewRule] = useState({
    name: '',
    sensor: 'pm25',
    operator: '>',
    threshold: 45,
    actuatorDevice: 'ESP32-Cairo-001',
    actuatorType: 'fan',
    actuatorCommand: 'on' as 'on' | 'off',
  });

  const [actuatorStatuses, setActuatorStatuses] = useState<ActuatorStatus[]>([]);
  const [logs, setLogs] = useState<string[]>([]);
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const [ntfyTopic, setNtfyTopic] = useState(localStorage.getItem('pern_ntfy_topic') || 'pern-platform-alerts-2026');

  // Load rules from backend API, fallback to localStorage
  useEffect(() => {
      apiClient.getAutomationRules().then(rows => {
      if (Array.isArray(rows) && rows.length > 0) {
        const parsed = rows
          .filter((r: any) => r.enabled)
          .map((r: any): AutomationRule => {
            let action = r.action;
            if (typeof action === 'string') {
              try { action = JSON.parse(action); } catch { action = null; }
            }
            return {
              id: r.id,
              name: r.name,
              sensor: r.sensor,
              operator: r.operator,
              threshold: Number(r.threshold),
              action: action?.device ? action : { device: 'unknown', actuator: 'relay', command: 'on', duration: 0 },
              priority: 5,
              enabled: r.enabled,
              cooldown: 300,
              lastTriggered: 0,
            };
          });
        setRules(parsed);
      } else {
        const saved = localStorage.getItem(`pern_${orgId}_automation_rules`);
        if (saved) {
          try { setRules(JSON.parse(saved)); } catch { /* empty */ }
        }
      }
    }).catch(() => {
      const saved = localStorage.getItem(`pern_${orgId}_automation_rules`);
      if (saved) {
        try { setRules(JSON.parse(saved)); } catch { /* empty */ }
      }
    });
  }, [orgId]);

  useEffect(() => {
    localStorage.setItem(`pern_${orgId}_automation_rules`, JSON.stringify(rules));
  }, [rules, orgId]);

  const addLog = (msg: string) => {
    setLogs(prev => [new Date().toLocaleTimeString() + ' — ' + msg, ...prev].slice(0, 12));
  };

  const toggleRule = (id: string) => {
    const rule = rules.find(r => r.id === id);
    const newState = !rule?.enabled;

    setRules(prev => prev.map(r => r.id === id ? { ...r, enabled: newState } : r));

    logAuditEvent(
      newState ? 'enable_automation_rule' : 'disable_automation_rule',
      'automation',
      { ruleId: id, ruleName: rule?.name },
      'info'
    );
  };

  const deleteRule = async (id: string) => {
    setRules(prev => prev.filter(r => r.id !== id));
    await apiClient.deleteAutomationRule(id);
    setPendingDeleteId(null);
    addLog(t('automation.log.ruleDeleted', 'Deleted rule {id}', { id }));
    showToast(t('automation.toast.ruleDeleted', 'Rule deleted'), 'success');
  };

  const createRule = async () => {
    if (!newRule.name) return;
    const rulePayload = {
      name: newRule.name,
      sensor: newRule.sensor,
      operator: newRule.operator,
      threshold: newRule.threshold,
      action: { device: newRule.actuatorDevice, actuator: newRule.actuatorType, command: newRule.actuatorCommand, duration: 0 },
      enabled: true,
      organization_id: orgId,
    };
    const result = await apiClient.createAutomationRule(rulePayload) as any;
    if (result) {
      const parsed = typeof result.action === 'string' ? (() => { try { return JSON.parse(result.action); } catch { return result.action; } })() : result.action;
      setRules(prev => [...prev, {
        id: result.id,
        name: result.name,
        sensor: result.sensor,
        operator: result.operator,
        threshold: Number(result.threshold),
        action: parsed?.device ? parsed : rulePayload.action,
        priority: 5,
        enabled: true,
        cooldown: 300,
        lastTriggered: 0,
      }]);
      addLog(t('automation.log.ruleCreated', 'Created rule: {name}', { name: newRule.name }));
      showToast(t('automation.toast.ruleCreated', 'Rule created'), 'success');
      setShowCreate(false);
      setNewRule({ name: '', sensor: 'pm25', operator: '>', threshold: 45, actuatorDevice: 'ESP32-Cairo-001', actuatorType: 'fan', actuatorCommand: 'on' });
    }
  };

  const dataRef = useRef(data);
  dataRef.current = data;

  useEffect(() => {
    const interval = setInterval(() => {
      const d = dataRef.current;
      const current = { ...d.physical, ...d.virtualSensors.reduce((acc, vs) => { acc[vs.id] = vs.value; return acc; }, {} as any) };

      rules.forEach(rule => {
        const value = current[rule.sensor];
        if (value !== undefined) {
          executeAutomationRule(rule, value).then(triggered => {
            if (triggered) {
              addLog(t('automation.log.ruleExecuted', 'Executed: {name}', { name: rule.name }));
              notifyAutomationTrigger(rule.name, value);

              const newStatus: ActuatorStatus = {
                device: rule.action.device,
                actuator: rule.action.actuator,
                state: rule.action.command === 'on' ? 'on' : 'off',
                lastChanged: new Date().toISOString()
              };

              setActuatorStatuses(prev => {
                const filtered = prev.filter(s => !(s.device === newStatus.device && s.actuator === newStatus.actuator));
                return [...filtered, newStatus].slice(-8);
              });
            }
          }).catch(() => {});
        }
      });
    }, 8000);
    return () => clearInterval(interval);
  }, [rules, t]);

  useEffect(() => {
    connectActuatorWebSocket();

    const unsubscribeWS = onActuatorStatus((status) => {
      const newStatus: ActuatorStatus = {
        device: status.device,
        actuator: status.actuator,
        state: status.state,
        lastChanged: new Date(status.timestamp).toISOString()
      };

      setActuatorStatuses(prev => {
        const filtered = prev.filter(s =>
          !(s.device === newStatus.device && s.actuator === newStatus.actuator)
        );
        return [...filtered, newStatus].slice(-8);
      });
    });

    const unsubscribeMQTT = mqttClient.onActuatorStatus((status) => {
      const newStatus: ActuatorStatus = {
        device: status.device,
        actuator: status.actuator,
        state: status.state,
        lastChanged: new Date(status.timestamp).toISOString()
      };

      setActuatorStatuses(prev => {
        const filtered = prev.filter(s =>
          !(s.device === newStatus.device && s.actuator === newStatus.actuator)
        );
        return [...filtered, newStatus].slice(-8);
      });
    });

    return () => {
      unsubscribeWS();
      unsubscribeMQTT();
    };
  }, []);

  const testNtfy = async () => {
    const success = await sendNtfyNotification({
      title: t('automation.ntfy.testTitle', '🧪 PERN Automation Test'),
      message: t('automation.ntfy.testMessage', 'Test notification from automation engine. Current EHI: {ehi}', { ehi: data.ehi }),
      priority: 4,
      tags: ['test', 'automation'],
      topic: ntfyTopic
    });

    if (success) {
      addLog(t('automation.log.testSentViaNtfy', 'Test notification sent via ntfy.sh'));
      showToast(t('automation.toast.testSent', 'Test notification sent!'), 'success');
    } else {
      addLog(t('automation.log.sendFailed', 'Failed to send notification'));
      showToast(t('automation.toast.testFailed', 'Failed to send notification'), 'error');
    }
  };

  const saveTopic = () => {
    localStorage.setItem('pern_ntfy_topic', ntfyTopic);
    addLog(t('automation.log.topicSaved', 'ntfy topic saved: {topic}', { topic: ntfyTopic }));
  };

  const inputCls = 'h-[34px] w-full rounded-[6px] border border-[var(--border-hover)] bg-[var(--surface)] px-3 text-sm text-[var(--text-primary)]';

  return (
    <div className="mx-auto max-w-[1200px]">
      <PageBar
        eyebrow="Automation"
        title={t('automation.title', 'Automation Engine')}
        context={<><span>{t('automation.subtitle', 'Real ntfy.sh push notifications + device control')}</span><Tag tone="amber">rules evaluate every 8s</Tag></>}
        actions={
          <>
            <Link to="/alerts" className="btn btn-sm btn-ghost"><ListFilter size={12} /> {t('nav.alertRules', 'Alert Rules')}</Link>
            <Link to="/rule-generator" className="btn btn-sm btn-ghost"><Wand2 size={12} /> {t('nav.aiRuleGen', 'AI Rule Gen')}</Link>
            <Btn variant="primary" size="sm" onClick={testNtfy}>{t('automation.button.sendTestNotification', 'Send Test ntfy Notification')}</Btn>
          </>
        }
      />

      <Section title="Push notifications" className="mt-6" desc="ntfy.sh delivers rule triggers to your phone. The topic is stored in this browser.">
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-[260px] flex-1">
            <label htmlFor="ntfy-topic" className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--text-tertiary)]">{t('automation.label.ntfyTopic', 'ntfy.sh Topic')}</label>
            <input
              id="ntfy-topic"
              type="text"
              value={ntfyTopic}
              onChange={(e) => setNtfyTopic(e.target.value)}
              className={`${inputCls} font-mono`}
            />
          </div>
          <Btn variant="ghost" onClick={saveTopic}>{t('automation.button.saveTopic', 'Save Topic')}</Btn>
        </div>
      </Section>

      <Section
        title={t('automation.section.activeRules', 'Active Automation Rules (Ordered Execution)')}
        desc="A rule matches a sensor reading against a threshold, then commands an actuator."
        actions={<button className="btn btn-sm" onClick={() => setShowCreate(!showCreate)}><Plus size={14} /> {t('automation.newRule', 'New Rule')}</button>}
      >
        {showCreate && (
          <Panel className="mb-4 border-[var(--emerald-glow)]">
            <div className="grid grid-cols-2 gap-3 text-sm md:grid-cols-4">
              <div>
                <label htmlFor="rule-name" className="text-xs text-[var(--text-tertiary)]">{t('automation.label.name', 'Name')}</label>
                <input id="rule-name" value={newRule.name} onChange={e => setNewRule(p => ({ ...p, name: e.target.value }))} className={inputCls} placeholder={t('automation.placeholder.ruleName', 'Rule name')} />
              </div>
              <div>
                <label htmlFor="rule-sensor" className="text-xs text-[var(--text-tertiary)]">{t('automation.label.sensor', 'Sensor')}</label>
                <select id="rule-sensor" value={newRule.sensor} onChange={e => setNewRule(p => ({ ...p, sensor: e.target.value }))} className={inputCls}>
                  {Object.entries(SENSOR_TYPES).map(([k, v]) => <option key={k} value={k}>{v.name}</option>)}
                </select>
              </div>
              <div>
                <label htmlFor="rule-threshold" className="text-xs text-[var(--text-tertiary)]">{t('automation.label.condition', 'Condition')}</label>
                <div className="flex gap-1">
                  <select aria-label="Operator" value={newRule.operator} onChange={e => setNewRule(p => ({ ...p, operator: e.target.value }))} className={`${inputCls} !w-16 !px-2`}>
                    <option value=">">{`>`}</option><option value="<">{`<`}</option><option value=">=">{`>=`}</option><option value="<=">{`<=`}</option><option value="==">==</option>
                  </select>
                  <input id="rule-threshold" type="number" value={newRule.threshold} onChange={e => setNewRule(p => ({ ...p, threshold: Number(e.target.value) }))} className={`${inputCls} !px-2`} />
                </div>
              </div>
              <div>
                <label htmlFor="rule-actuator" className="text-xs text-[var(--text-tertiary)]">{t('automation.label.actuator', 'Actuator')}</label>
                <div className="flex gap-1">
                  <select id="rule-actuator" value={newRule.actuatorType} onChange={e => setNewRule(p => ({ ...p, actuatorType: e.target.value }))} className={inputCls}>
                    <option>fan</option><option>pump</option><option>relay</option><option>buzzer</option><option>led</option>
                  </select>
                  <select aria-label="Command" value={newRule.actuatorCommand} onChange={e => setNewRule(p => ({ ...p, actuatorCommand: e.target.value as 'on' | 'off' }))} className={`${inputCls} !w-16 !px-2`}>
                    <option value="on">{t('automation.on', 'ON')}</option><option value="off">{t('automation.off', 'OFF')}</option>
                  </select>
                </div>
              </div>
            </div>
            <div className="mt-3 flex gap-2">
              <Btn variant="primary" size="sm" onClick={createRule}>{t('automation.createRule', 'Create Rule')}</Btn>
              <Btn variant="ghost" size="sm" onClick={() => setShowCreate(false)}>{t('common.cancel', 'Cancel')}</Btn>
            </div>
          </Panel>
        )}

        {rules.length === 0 ? (
          <EmptyNote title="No automation rules" action={<button className="btn btn-sm" onClick={() => setShowCreate(true)}><Plus size={14} /> New rule</button>}>
            Create a rule to command an actuator when a reading crosses a threshold.
          </EmptyNote>
        ) : (
          <ul className="border-t border-[var(--border)]">
            {rules.map(rule => (
              <li key={rule.id} className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] py-3">
                <div className="min-w-0">
                  <div className="truncate text-sm font-medium text-[var(--text-primary)]">{rule.name}</div>
                  <div className="mt-px truncate text-xs text-[var(--text-tertiary)]">
                    {t('automation.if', 'IF')} {SENSOR_TYPES[rule.sensor as keyof typeof SENSOR_TYPES]?.name ?? rule.sensor} {rule.operator} {rule.threshold} → {rule.action.actuator} {rule.action.command}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-3">
                  <Toggle
                    checked={rule.enabled}
                    onChange={() => toggleRule(rule.id)}
                    label={rule.enabled ? t('automation.status.enabled', 'ENABLED') : t('automation.status.disabled', 'DISABLED')}
                  />
                  <button onClick={() => setPendingDeleteId(rule.id)} className="flex h-9 w-9 items-center justify-center rounded text-[var(--text-tertiary)] transition-colors hover:text-[var(--rose)]" title={t('automation.deleteRule', 'Delete rule')} aria-label={t('automation.deleteRule', 'Delete rule')}>
                    <Trash2 size={14} aria-hidden="true" />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section
        title={<span className="flex items-center gap-2">{t('automation.section.actuatorStatus', 'Real Actuator Status')}<Pill tone="emerald">{t('automation.badge.live', 'LIVE')}</Pill></span>}
        desc="Reported by the actuator WebSocket and MQTT broker, not simulated."
      >
        {actuatorStatuses.length === 0 ? (
          <EmptyNote title={t('automation.emptyState.noActuatorCommands', 'No actuator commands sent yet. Rules will update this section when triggered.')} />
        ) : (
          <div className="grid gap-x-10 md:grid-cols-2">
            {actuatorStatuses.map((status, i) => (
              <div key={i} className="flex items-center justify-between gap-3 border-b border-[var(--border)] py-2.5">
                <div className="min-w-0">
                  <div className="truncate text-sm font-medium text-[var(--text-primary)]">{status.device} — {status.actuator}</div>
                  <div className="text-xs text-[var(--text-tertiary)]">{t('automation.label.lastChanged', 'Last changed: ')}{new Date(status.lastChanged).toLocaleTimeString()}</div>
                </div>
                <Pill tone={status.state === 'on' ? 'emerald' : 'slate'}>
                  {status.state.toUpperCase()}
                </Pill>
              </div>
            ))}
          </div>
        )}
      </Section>

      <Section title={t('automation.section.executionLog', 'Execution Log + Real Actuator Commands')}>
        <Panel flush>
          <div className="h-52 overflow-auto bg-black/30 p-4 font-mono text-xs">
            {logs.length === 0 ? (
              <div className="text-[var(--text-tertiary)]">{t('automation.emptyState.logPlaceholder', 'Rules evaluated every 8s. Real MQTT actuator commands are sent when conditions met.')}</div>
            ) : logs.map((log, i) => <div key={i} className="py-px text-[var(--text-secondary)]">{log}</div>)}
          </div>
        </Panel>
        <Facts className="mt-4" items={[
          ['Rules loaded', rules.length],
          ['Enabled', rules.filter(r => r.enabled).length],
          ['Actuators seen', actuatorStatuses.length],
          ['Evaluation interval', '8 s'],
        ]} />
      </Section>

      <ConfirmDialog
        open={pendingDeleteId !== null}
        title={t('confirm.deleteTitle', 'Delete this item?')}
        message={t('automation.deleteConfirm', 'Delete automation rule {id}?', { id: pendingDeleteId ?? '' })}
        confirmLabel={t('confirm.delete', 'Delete')}
        onConfirm={() => pendingDeleteId && deleteRule(pendingDeleteId)}
        onCancel={() => setPendingDeleteId(null)}
      />
    </div>
  );
}
