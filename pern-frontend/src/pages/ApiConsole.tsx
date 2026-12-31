import { useState, useCallback, useMemo } from 'react';
import { Btn, Pill } from '../components/ui';
import { PageBar, Section, Panel, Facts, EmptyNote, Tag } from '../components/page-kit';
import { Code2, Send, Copy, Check, BookOpen, Clock } from 'lucide-react';
import { PieChart, Pie, Cell, Tooltip, ResponsiveContainer } from 'recharts';
import { ChartTooltip } from '../components/charts';
import { useI18n } from '../lib/i18n';

interface ApiEndpoint {
  method: string; path: string; description: string; params?: string;
}

interface HistoryEntry {
  method: string;
  path: string;
  status: number;
  timing: number;
}

const ENDPOINTS: ApiEndpoint[] = [
  { method: 'GET', path: '/api/v3/virtual-sensors', description: 'List all virtual sensors', params: '?region=&type=' },
  { method: 'POST', path: '/api/v3/virtual-sensors', description: 'Create virtual sensor at GPS pin', params: '{ lat, lng, name }' },
  { method: 'GET', path: '/api/v3/virtual-sensors/:id', description: 'Get virtual sensor details' },
  { method: 'DELETE', path: '/api/v3/virtual-sensors/:id', description: 'Delete virtual sensor' },
  { method: 'POST', path: '/api/v3/virtual-sensors/schedule', description: 'Schedule regional scan', params: '{ bounds, interval }' },
  { method: 'GET', path: '/api/v3/virtual-sensors/coverage', description: 'Show satellite coverage' },
  { method: 'GET', path: '/api/v3/ingestion/sources', description: 'List data sources', params: '?active=true' },
  { method: 'POST', path: '/api/v3/ingestion/scan', description: 'Run global scan', params: '{ lat, lng }' },
  { method: 'GET', path: '/api/v3/ingestion/readings', description: 'Get stored readings', params: '?source=&limit=' },
  { method: 'GET', path: '/api/v3/ingestion/stats', description: 'Get ingestion statistics' },
  { method: 'GET', path: '/api/v3/trust/scores', description: 'List all confidence scores' },
  { method: 'GET', path: '/api/v3/trust/scores/:sourceType', description: 'Get score by source type' },
  { method: 'GET', path: '/api/v3/trust/anomalies', description: 'List anomalies', params: '?limit=' },
  { method: 'POST', path: '/api/v3/trust/recalibrate', description: 'Trigger recalibration', params: '{ readings }' },
  { method: 'GET', path: '/api/v3/compliance/frameworks', description: 'List all compliance frameworks' },
  { method: 'POST', path: '/api/v3/compliance/detect', description: 'Detect country from GPS', params: '{ lat, lng }' },
  { method: 'POST', path: '/api/v3/compliance/report', description: 'Generate compliance report', params: '{ orgId, lat, lng, readings }' },
  { method: 'GET', path: '/api/v3/compliance/stats', description: 'Compliance statistics' },
  { method: 'GET', path: '/api/v3/compliance/trends', description: 'Compliance trends', params: '?country=&days=' },
  { method: 'GET', path: '/api/v3/wind/forecast', description: 'Wind forecast', params: '?lat=&lng=' },
  { method: 'GET', path: '/api/v3/wind/trajectory', description: 'Plume trajectory', params: '?lat=&lng=&pollutant=&hours=' },
  { method: 'GET', path: '/api/v3/wind/plume-events', description: 'Active plume events' },
  { method: 'POST', path: '/api/ai-tools/forecast', description: 'Calibrated 1/7/30-day temperature forecast (PERN engine)', params: '{ latitude, longitude, horizon, target_date, obs_temperature, nwp_temperature }' },
];

const METHOD_COLORS: Record<string, 'emerald' | 'blue' | 'amber' | 'rose'> = {
  GET: 'emerald', POST: 'blue', PUT: 'amber', DELETE: 'rose',
};

const CHART_COLORS: Record<string, string> = {
  GET: 'var(--emerald)', POST: 'var(--blue)', DELETE: 'var(--rose)', PUT: 'var(--amber)',
};

export default function ApiConsole() {
  const { t } = useI18n();
  const [selectedEndpoint, setSelectedEndpoint] = useState<ApiEndpoint | null>(null);
  const [requestBody, setRequestBody] = useState('');
  const [response, setResponse] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [history, setHistory] = useState<HistoryEntry[]>([]);

  const handleSend = useCallback(async () => {
    if (!selectedEndpoint) return;
    setLoading(true); setError(null); setResponse(null);
    const start = performance.now();
    try {
      const options: RequestInit = { method: selectedEndpoint.method };
      if (selectedEndpoint.method === 'POST' && requestBody) {
        options.headers = { 'Content-Type': 'application/json' };
        try { options.body = JSON.stringify(JSON.parse(requestBody)); }
        catch { options.body = requestBody; }
      }
      const res = await fetch(selectedEndpoint.path.replace(/:id/, 'demo').replace(/:sourceType/, 'waqi'), options);
      const data = await res.json();
      const timing = Math.round(performance.now() - start);
      setResponse({ status: res.status, data });
      setHistory(prev => [{ method: selectedEndpoint.method, path: selectedEndpoint.path, status: res.status, timing }, ...prev].slice(0, 10));
    } catch (e: any) {
      const timing = Math.round(performance.now() - start);
      setError(e.message || t('apiConsole.requestFailed', 'Request failed'));
      setHistory(prev => [{ method: selectedEndpoint.method, path: selectedEndpoint.path, status: 0, timing }, ...prev].slice(0, 10));
    }
    setLoading(false);
  }, [selectedEndpoint, requestBody, t]);

  const handleCopy = (text: string) => {
    navigator.clipboard.writeText(text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000); });
  };

  const generateCurl = (ep: ApiEndpoint) => {
    let cmd = `curl -X ${ep.method} http://localhost:3100${ep.path.replace(/:id/, 'demo')}`;
    if (ep.method === 'POST' && requestBody) {
      cmd += ` -H "Content-Type: application/json" -d '${requestBody}'`;
    }
    return cmd;
  };

  const methodData = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const h of history) {
      counts[h.method] = (counts[h.method] || 0) + 1;
    }
    return Object.entries(counts).map(([name, value]) => ({ name, value, color: CHART_COLORS[name] || '#6b7280' }));
  }, [history]);

  const totalRequests = history.length;
  const uniqueEndpoints = new Set(history.map(h => h.path)).size;
  const successRate = totalRequests > 0 ? Math.round((history.filter(h => h.status >= 200 && h.status < 400).length / totalRequests) * 100) : 0;

  return (
    <div className="mx-auto max-w-[1500px]">
      <PageBar
        eyebrow="Platform"
        title={t('nav.apiConsole', 'API Console')}
        context={<span>{t('apiConsole.subtitle', 'Interactive explorer for PERN v3 Global Intelligence API')}</span>}
        actions={<Tag>{ENDPOINTS.length} endpoints</Tag>}
      />

      <div className="mt-4 grid min-h-[560px] grid-cols-1 gap-4 lg:grid-cols-[330px_minmax(0,1fr)]">
        {/* Endpoint directory */}
        <aside aria-label="Endpoints" className="min-h-0 overflow-hidden rounded-[8px] border border-[var(--border)] bg-[var(--surface)]">
          <div className="border-b border-[var(--border)] px-4 py-2.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--text-tertiary)]">
            {t('apiConsole.endpoints', 'Endpoints')}
          </div>
          <ul className="max-h-[520px] overflow-y-auto p-1">
            {ENDPOINTS.map(ep => {
              const on = selectedEndpoint?.path === ep.path && selectedEndpoint?.method === ep.method;
              return (
                <li key={`${ep.method}-${ep.path}`}>
                  <button
                    onClick={() => { setSelectedEndpoint(ep); setResponse(null); setError(null); }}
                    aria-pressed={on}
                    className={`flex w-full items-center gap-2 rounded-[5px] border-s-2 px-2 py-1.5 text-left transition-colors ${on ? 'border-s-[var(--emerald)] bg-[var(--surface-hover)]' : 'border-s-transparent hover:bg-[var(--surface-hover)]'}`}
                  >
                    <Pill tone={METHOD_COLORS[ep.method] || 'slate'}>{ep.method}</Pill>
                    <span className="truncate font-mono text-[10px] text-[var(--text-secondary)]">{ep.path}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </aside>

        {/* Request workspace */}
        <section aria-label="Request" className="min-w-0 rounded-[8px] border border-[var(--border)] bg-[var(--surface)] p-4">
          {selectedEndpoint ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] pb-3">
                <div className="flex min-w-0 items-center gap-2">
                  <Pill tone={METHOD_COLORS[selectedEndpoint.method] || 'slate'}>{selectedEndpoint.method}</Pill>
                  <span className="truncate font-mono text-sm text-[var(--text-primary)]">{selectedEndpoint.path}</span>
                </div>
                <div className="flex items-center gap-2">
                  <Btn variant="ghost" size="sm" onClick={() => handleCopy(generateCurl(selectedEndpoint))} aria-label="Copy cURL">
                    {copied ? <Check size={14} /> : <Copy size={14} />}
                  </Btn>
                  <Btn variant="primary" size="sm" loading={loading} onClick={handleSend}>
                    <Send size={14} /> {t('apiConsole.send', 'Send')}
                  </Btn>
                </div>
              </div>

              <p className="mt-3 text-sm text-[var(--text-secondary)]">{t(`apiConsole.api.desc.${ENDPOINTS.indexOf(selectedEndpoint)}`, selectedEndpoint.description)}</p>

              {selectedEndpoint.params && (
                <div className="mt-3">
                  <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-tertiary)]">{t('apiConsole.parameters', 'Parameters')}</div>
                  <div className="rounded-[6px] border border-[var(--border)] bg-[var(--bg-1)] p-2 font-mono text-xs text-[var(--text-secondary)]">{selectedEndpoint.params}</div>
                </div>
              )}

              {selectedEndpoint.method === 'POST' && (
                <div className="mt-3">
                  <label htmlFor="api-body" className="mb-1 block text-[10px] font-semibold uppercase tracking-wider text-[var(--text-tertiary)]">{t('apiConsole.requestBody', 'Request Body (JSON)')}</label>
                  <textarea id="api-body" value={requestBody} onChange={e => setRequestBody(e.target.value)}
                    className="h-24 w-full resize-none rounded-[6px] border border-[var(--border)] bg-[var(--bg-1)] px-3 py-2 font-mono text-xs text-[var(--text-primary)]"
                    placeholder='{"key": "value"}' />
                </div>
              )}

              <div className="mt-3">
                <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-tertiary)]">{t('apiConsole.curl', 'cURL')}</div>
                <div className="relative">
                  <pre className="overflow-x-auto rounded-[6px] border border-[var(--border)] bg-[var(--bg-0)] p-3 font-mono text-xs text-[var(--text-secondary)]">{generateCurl(selectedEndpoint)}</pre>
                  <button onClick={() => handleCopy(generateCurl(selectedEndpoint))} aria-label="Copy cURL" className="absolute right-2 top-2 rounded p-1 text-[var(--text-tertiary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]">
                    {copied ? <Check size={12} /> : <Copy size={12} />}
                  </button>
                </div>
              </div>

              {error && (
                <div className="mt-3 rounded-[6px] border border-[var(--rose)]/20 bg-[var(--rose-dim)] p-3 text-xs text-[var(--rose)]">{error}</div>
              )}

              {response && (
                <div className="mt-3" aria-live="polite">
                  <div className="mb-1 flex items-center gap-2">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-tertiary)]">{t('apiConsole.response', 'Response')}</span>
                    <Pill tone={response.status < 400 ? 'emerald' : 'rose'}>{response.status}</Pill>
                  </div>
                  <pre className="max-h-64 overflow-auto rounded-[6px] border border-[var(--border)] bg-[var(--bg-0)] p-3 font-mono text-xs text-[var(--text-secondary)]">{JSON.stringify(response.data, null, 2)}</pre>
                </div>
              )}
            </>
          ) : (
            <div className="flex h-full min-h-[420px] flex-col items-center justify-center text-center text-[var(--text-tertiary)]">
              <BookOpen size={32} className="mb-2 opacity-50" />
              <p className="text-sm text-[var(--text-secondary)]">{t('apiConsole.selectEndpoint', 'Select an endpoint from the list')}</p>
              <p className="mt-1 text-xs">{t('apiConsole.endpointsAvailable', '22 endpoints available')}</p>
            </div>
          )}
        </section>
      </div>

      <Facts className="mt-6" items={[
        [<span key="1" className="inline-flex items-center gap-1.5"><Send size={12} />{t('apiConsole.stat.totalRequests', 'Total Requests')}</span>, totalRequests],
        [<span key="2" className="inline-flex items-center gap-1.5"><Code2 size={12} />{t('apiConsole.stat.uniqueEndpoints', 'Unique Endpoints')}</span>, uniqueEndpoints],
        [<span key="3" className="inline-flex items-center gap-1.5"><Check size={12} />{t('apiConsole.stat.successRate', 'Success Rate')}</span>, totalRequests > 0 ? `${successRate}%` : '—'],
      ]} />

      <div className="mt-10 grid grid-cols-1 gap-x-12 gap-y-10 lg:grid-cols-2">
        <Section title={t('apiConsole.methodDistribution', 'Method Distribution')}>
          <Panel>
            {methodData.length > 0 ? (
              <div className="flex items-center gap-4">
                <ResponsiveContainer width={140} height={150}>
                  <PieChart>
                    <Pie data={methodData} cx="50%" cy="50%" innerRadius={35} outerRadius={60} dataKey="value" paddingAngle={2}>
                      {methodData.map((entry, i) => <Cell key={i} fill={entry.color} />)}
                    </Pie>
                    <Tooltip content={<ChartTooltip />} />
                  </PieChart>
                </ResponsiveContainer>
                <div className="space-y-1.5 text-xs">
                  {methodData.map(d => (
                    <div key={d.name} className="flex items-center gap-2">
                      <span className="h-2 w-2 rounded-full" style={{ backgroundColor: d.color }} />
                      <span className="text-[var(--text-tertiary)]">{d.name}</span>
                      <span className="font-medium text-[var(--text-primary)]">{d.value}</span>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <p className="py-8 text-center text-xs text-[var(--text-tertiary)]">{t('apiConsole.noRequests', 'No requests sent yet')}</p>
            )}
          </Panel>
        </Section>

        <Section title={t('apiConsole.requestHistory', 'Request History')}>
          {history.length > 0 ? (
            <ul className="border-t border-[var(--border)]">
              {history.map((h, i) => (
                <li key={i} className="flex items-center gap-2 border-b border-[var(--border)] py-2 text-xs">
                  <Pill tone={METHOD_COLORS[h.method] || 'slate'}>{h.method}</Pill>
                  <span className="min-w-0 flex-1 truncate font-mono text-[10px] text-[var(--text-secondary)]">{h.path}</span>
                  <Pill tone={h.status && h.status < 400 ? 'emerald' : 'rose'}>{h.status || t('apiConsole.statusErr', 'ERR')}</Pill>
                  <span className="flex items-center gap-0.5 text-[var(--text-tertiary)]"><Clock size={10} />{h.timing}ms</span>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyNote title={t('apiConsole.noRequests', 'No requests sent yet')}>Send an endpoint to populate the history.</EmptyNote>
          )}
        </Section>
      </div>
    </div>
  );
}
