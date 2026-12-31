import { useState, useEffect } from 'react';
import { useData } from '../lib/data-provider';
import { useI18n } from '../lib/i18n';
import jsPDF from 'jspdf';
import { FileSpreadsheet, FileText, Download, Loader2, Check, BarChart3, Wind, Trash2, X, RefreshCw, Eye } from 'lucide-react';
import { apiClient } from '../lib/api-client';
import { useToast } from '../components/Toast';
import { Btn } from '../components/ui';
import { PageBar, Section, Panel, Facts, Tag } from '../components/page-kit';
import { PageIntro } from '../components/ux1/PageIntro';

// ── W7 saved investigations + watchlists (DB-backed via /api/reports/*) ──
// Rows are tenant+owner scoped on the server and survive refresh: this panel
// only ever renders what GET /reports/investigations and /reports/watchlists
// actually return. Empty/error states are stated plainly; nothing is
// fabricated locally.
export interface SavedInvestigation {
  id: string | number;
  title: string;
  location_label?: string | null;
  device_id?: string | null;
  variable?: string | null;
  status?: string | null;
  period_start?: string | null;
  period_end?: string | null;
  notes?: string | null;
  parameters?: Record<string, unknown> | null;
  created_at?: string;
  updated_at?: string;
}

export interface WatchlistItemRow {
  id: string | number;
  item_type: string;
  item_ref: string;
  label?: string | null;
  created_at?: string;
}

export interface Watchlist {
  id: string | number;
  name: string;
  description?: string | null;
  items: WatchlistItemRow[];
  created_at?: string;
  updated_at?: string;
}

export const WATCHLIST_ITEM_TYPES = ['location', 'station', 'device', 'variable'] as const;

/** Server list endpoints return bare arrays; tolerate wrapped shapes too. */
export function extractList(payload: unknown, key?: string): unknown[] {
  if (Array.isArray(payload)) return payload;
  if (payload && typeof payload === 'object') {
    const obj = payload as Record<string, unknown>;
    if (key && Array.isArray(obj[key])) return obj[key] as unknown[];
    if (Array.isArray(obj.data)) return obj.data as unknown[];
    if (Array.isArray(obj.rows)) return obj.rows as unknown[];
  }
  return [];
}

export function normalizeInvestigationRow(raw: unknown): SavedInvestigation | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, any>;
  if (r.id == null || !r.title) return null;
  return {
    id: r.id, title: String(r.title),
    location_label: r.location_label ?? r.locationLabel ?? null,
    device_id: r.device_id ?? r.deviceId ?? null,
    variable: r.variable ?? null,
    status: r.status ?? 'open',
    period_start: r.period_start ?? r.periodStart ?? null,
    period_end: r.period_end ?? r.periodEnd ?? null,
    notes: r.notes ?? null,
    parameters: r.parameters ?? null,
    created_at: r.created_at, updated_at: r.updated_at,
  };
}

/** Watchlist items come from a json_agg composite: keyed by column name, or f1..f6 positionally. */
export function normalizeWatchlistItemRow(raw: unknown): WatchlistItemRow | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, any>;
  const id = r.id ?? r.f1;
  const itemType = r.item_type ?? r.f2;
  const itemRef = r.item_ref ?? r.f3;
  if (!itemRef) return null;
  return {
    id: id ?? itemRef,
    item_type: String(itemType ?? ''),
    item_ref: String(itemRef),
    label: r.label ?? r.f4 ?? null,
    created_at: r.created_at ?? r.f6,
  };
}

export function normalizeWatchlistRow(raw: unknown): Watchlist | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, any>;
  if (r.id == null || !r.name) return null;
  const items = extractList(r.items)
    .map(normalizeWatchlistItemRow)
    .filter((i): i is WatchlistItemRow => i !== null);
  return {
    id: r.id, name: String(r.name),
    description: r.description ?? null,
    items,
    created_at: r.created_at, updated_at: r.updated_at,
  };
}

/** Mirrors the backend validator (services/w7-workflows normalizeInvestigation). */
export function buildInvestigationPayload(input: {
  title?: string; locationLabel?: string; deviceId?: string; variable?: string; status?: string; notes?: string;
}): { value?: Record<string, unknown>; error?: string } {
  const title = (input.title || '').trim();
  if (!title) return { error: 'Title is required.' };
  const status = (input.status || 'open').trim() || 'open';
  if (status !== 'open' && status !== 'closed') return { error: 'Status must be open or closed.' };
  return {
    value: {
      title,
      location_label: (input.locationLabel || '').trim() || null,
      device_id: (input.deviceId || '').trim() || null,
      variable: (input.variable || '').trim() || null,
      status,
      notes: (input.notes || '').trim() || null,
    },
  };
}

/** Full-row payload for PUT (backend normalizer requires a title on update too). */
export function investigationToPayload(inv: SavedInvestigation, overrides: Partial<SavedInvestigation> = {}): Record<string, unknown> {
  const merged = { ...inv, ...overrides };
  return {
    title: merged.title,
    location_label: merged.location_label ?? null,
    device_id: merged.device_id ?? null,
    variable: merged.variable ?? null,
    period_start: merged.period_start ?? null,
    period_end: merged.period_end ?? null,
    status: merged.status ?? 'open',
    notes: merged.notes ?? null,
    parameters: merged.parameters ?? {},
  };
}

/** A watchlist tracks locations/stations/devices/variables — prefer the most specific ref an investigation carries. */
export function watchTargetForInvestigation(inv: SavedInvestigation): { item_type: string; item_ref: string; label: string } | null {
  if (inv.device_id) return { item_type: 'device', item_ref: String(inv.device_id), label: inv.location_label ? `${inv.device_id} (${inv.location_label})` : String(inv.device_id) };
  if (inv.location_label) return { item_type: 'location', item_ref: String(inv.location_label), label: String(inv.location_label) };
  return null;
}

/** Mirrors the backend validator (normalizeWatchlistItem). */
export function buildWatchlistItemPayload(input: { itemType?: string; itemRef?: string; label?: string }):
  { value?: { item_type: string; item_ref: string; label: string | null }; error?: string } {
  const itemType = (input.itemType || '').trim();
  if (!(WATCHLIST_ITEM_TYPES as readonly string[]).includes(itemType)) {
    return { error: `Item type must be one of ${WATCHLIST_ITEM_TYPES.join(', ')}.` };
  }
  const itemRef = (input.itemRef || '').trim();
  if (!itemRef) return { error: 'Item reference is required.' };
  return { value: { item_type: itemType, item_ref: itemRef, label: (input.label || '').trim() || null } };
}

const wfInput = 'w-full px-3 py-2 rounded-[var(--radius-sm)] text-sm border border-[var(--border)] bg-[var(--surface)] text-[var(--text-primary)]';

function fmtDate(v?: string | null): string {
  if (!v) return '—';
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleDateString();
}

export default function ReportsPage() {
  const { data } = useData();
  const { t } = useI18n();
  const { toast } = useToast();
  const [generating, setGenerating] = useState<string | null>(null);
  const [exported, setExported] = useState<string | null>(null);
  const [complianceStats, setComplianceStats] = useState<{ countries: number; frameworks: number; overallPct: number | null } | null>(null);
  const [complianceTrends, setComplianceTrends] = useState<Array<{ country: string; compliance: number; framework: string }>>([]);
  const [windData, setWindData] = useState<Array<{ speed: number; direction: number; time: string }>>([]);
  const [windSource, setWindSource] = useState<'open-meteo' | 'simulated' | 'unavailable' | null>(null);
  // W7 workspace state
  const [investigations, setInvestigations] = useState<SavedInvestigation[]>([]);
  const [watchlists, setWatchlists] = useState<Watchlist[]>([]);
  const [wfLoading, setWfLoading] = useState(true);
  const [wfError, setWfError] = useState<string | null>(null);
  const [invForm, setInvForm] = useState({ title: '', locationLabel: '', deviceId: '', variable: '', status: 'open' });
  const [detail, setDetail] = useState<SavedInvestigation | null>(null);
  const [watchName, setWatchName] = useState('');
  const [itemForm, setItemForm] = useState({ watchlistId: '', itemType: 'location', itemRef: '', label: '' });
  const [watchForInvId, setWatchForInvId] = useState('');
  const [wfSaving, setWfSaving] = useState<string | null>(null);
  const [scheduledBriefs, setScheduledBriefs] = useState<string>('checking…');

  const loadWorkspace = async () => {
    setWfLoading(true);
    setWfError(null);
    try {
      const [invRes, wlRes] = await Promise.all([
        apiClient.get<any>('/reports/investigations'),
        apiClient.get<any>('/reports/watchlists'),
      ]);
      setInvestigations(
        extractList(invRes, 'investigations')
          .map(normalizeInvestigationRow)
          .filter((r): r is SavedInvestigation => r !== null),
      );
      const wls = extractList(wlRes, 'watchlists')
        .map(normalizeWatchlistRow)
        .filter((r): r is Watchlist => r !== null);
      setWatchlists(wls);
      setItemForm((f) => (f.watchlistId || !wls[0] ? f : { ...f, watchlistId: String(wls[0].id) }));
    } catch {
      setWfError('Saved investigations and watchlists could not be loaded from the server. Anything already saved is stored there and will reappear once it is reachable again — nothing shown here was invented locally.');
    } finally {
      setWfLoading(false);
    }
  };

  useEffect(() => { loadWorkspace(); }, []);

  useEffect(() => {
    // Honest availability probe: the backend returns 501 with a reason when
    // no brief scheduler is wired (apiClient throws on non-2xx).
    apiClient.get<any>('/reports/scheduled-briefs')
      .then((r) => setScheduledBriefs(r && r.available ? 'available' : 'unavailable — no brief scheduler is wired; generate reports on demand instead.'))
      .catch(() => setScheduledBriefs('unavailable — no brief scheduler is wired; generate reports on demand instead.'));
  }, []);

  const createInvestigation = async () => {
    const built = buildInvestigationPayload(invForm);
    if (built.error || !built.value) { toast(built.error || 'Invalid investigation.', 'error'); return; }
    setWfSaving('investigation');
    try {
      const res = await apiClient.post<any>('/reports/investigations', built.value);
      const row = normalizeInvestigationRow(res?.investigation ?? res);
      if (row) setInvestigations((prev) => [row, ...prev]);
      setInvForm({ title: '', locationLabel: '', deviceId: '', variable: '', status: 'open' });
      toast(t('reports.wf.investigationSaved', 'Investigation saved'), 'success');
    } catch {
      toast('Investigation could not be saved — the server did not confirm the save, so it is not shown as saved.', 'error');
    } finally { setWfSaving(null); }
  };

  const openInvestigation = async (id: string | number) => {
    setWfSaving('detail');
    try {
      const res = await apiClient.get<any>(`/reports/investigations/${id}`);
      const row = normalizeInvestigationRow(res?.investigation ?? res);
      if (row) { setDetail(row); setWatchForInvId(watchlists[0] ? String(watchlists[0].id) : ''); }
      else toast('That investigation could not be read back from the server.', 'error');
    } catch {
      toast('That investigation could not be loaded — it may have been deleted or you may not own it.', 'error');
    } finally { setWfSaving(null); }
  };

  const reopenInvestigation = async () => {
    if (!detail) return;
    setWfSaving('reopen');
    try {
      const res = await apiClient.put<any>(`/reports/investigations/${detail.id}`, investigationToPayload(detail, { status: 'open' }));
      const row = normalizeInvestigationRow(res?.investigation ?? res);
      if (row) {
        setDetail(row);
        setInvestigations((prev) => prev.map((i) => (i.id === row.id ? row : i)));
        toast('Investigation reopened.', 'success');
      }
    } catch {
      toast('Reopen failed — the server did not confirm the update.', 'error');
    } finally { setWfSaving(null); }
  };

  const deleteInvestigation = async (id: string | number) => {
    setWfSaving('delete-inv');
    try {
      await apiClient.delete<any>(`/reports/investigations/${id}`);
      setInvestigations((prev) => prev.filter((i) => i.id !== id));
      if (detail?.id === id) setDetail(null);
      toast('Investigation deleted.', 'success');
    } catch {
      toast('Delete failed — deletion requires an admin or supervisor role, and only the owner (or tenant admin) can delete a saved investigation.', 'error');
    } finally { setWfSaving(null); }
  };

  const createWatchlist = async () => {
    const name = watchName.trim();
    if (!name) { toast('Watchlist name is required.', 'error'); return; }
    setWfSaving('watchlist');
    try {
      const res = await apiClient.post<any>('/reports/watchlists', { name });
      const row = normalizeWatchlistRow(res?.watchlist ?? res);
      if (row) {
        setWatchlists((prev) => [row, ...prev]);
        setItemForm((f) => (f.watchlistId ? f : { ...f, watchlistId: String(row.id) }));
      }
      setWatchName('');
      toast('Watchlist created.', 'success');
    } catch {
      toast('Watchlist could not be created — the server did not confirm it.', 'error');
    } finally { setWfSaving(null); }
  };

  const deleteWatchlist = async (id: string | number) => {
    setWfSaving('delete-watch');
    try {
      await apiClient.delete<any>(`/reports/watchlists/${id}`);
      setWatchlists((prev) => prev.filter((w) => w.id !== id));
      toast('Watchlist deleted.', 'success');
    } catch {
      toast('Delete failed — deletion requires an admin or supervisor role.', 'error');
    } finally { setWfSaving(null); }
  };

  const addWatchlistItem = async () => {
    const built = buildWatchlistItemPayload(itemForm);
    if (built.error || !built.value) { toast(built.error || 'Invalid item.', 'error'); return; }
    if (!itemForm.watchlistId) { toast('Create or select a watchlist first.', 'error'); return; }
    setWfSaving('add-item');
    try {
      await apiClient.post<any>(`/reports/watchlists/${itemForm.watchlistId}/items`, built.value);
      setItemForm((f) => ({ ...f, itemRef: '', label: '' }));
      toast('Item added to watchlist.', 'success');
      await loadWorkspace();
    } catch {
      toast('Item could not be added — the server did not confirm it.', 'error');
    } finally { setWfSaving(null); }
  };

  const removeWatchlistItem = async (watchlistId: string | number, itemId: string | number) => {
    setWfSaving('remove-item');
    try {
      await apiClient.delete<any>(`/reports/watchlists/${watchlistId}/items/${itemId}`);
      setWatchlists((prev) => prev.map((w) => (w.id === watchlistId ? { ...w, items: w.items.filter((i) => i.id !== itemId) } : w)));
    } catch {
      toast('Item could not be removed — the server did not confirm the removal.', 'error');
    } finally { setWfSaving(null); }
  };

  const addInvestigationToWatchlist = async () => {
    if (!detail) return;
    const target = watchTargetForInvestigation(detail);
    if (!target) { toast('This investigation has no device or location to watch.', 'error'); return; }
    if (!watchForInvId) { toast('Create a watchlist first, then add this investigation to it.', 'error'); return; }
    setWfSaving('watch-inv');
    try {
      await apiClient.post<any>(`/reports/watchlists/${watchForInvId}/items`, target);
      toast(`Added ${target.item_ref} to the watchlist.`, 'success');
      await loadWorkspace();
    } catch {
      toast('Could not add to the watchlist — the server did not confirm it.', 'error');
    } finally { setWfSaving(null); }
  };

  useEffect(() => {
    apiClient.get('/v3/compliance/stats').then((r: any) => {
      if (r) setComplianceStats({ countries: r.unique_countries ?? 0, frameworks: r.frameworks ?? 0, overallPct: r.overall_pct ?? null });
    }).catch(() => {});
    apiClient.get('/v3/compliance/trends').then((r: any) => {
      // Per-country rows come from the summary's `by_country` aggregation.
      if (r && Array.isArray(r.by_country)) setComplianceTrends(r.by_country);
    }).catch(() => {});
    apiClient.get('/v3/wind/forecast').then((r: any) => {
      // Only a verified upstream forecast may be presented as a forecast.
      // The engine's random fallback is marked `source:'simulated'` and must
      // never be rendered as real wind data (F-05/F-12 honesty).
      if (r && r.source === 'open-meteo' && Array.isArray(r.hourly)) {
        setWindData(r.hourly
          .filter((w: any) => Number.isFinite(Number(w.wind_speed)))
          .map((w: any) => ({ speed: Number(w.wind_speed), direction: Number(w.wind_direction) || 0, time: w.time || '' })));
        setWindSource('open-meteo');
      } else if (r && r.source === 'simulated') {
        setWindSource('simulated');
      } else {
        setWindSource('unavailable');
      }
    }).catch(() => setWindSource('unavailable'));
  }, []);

  const generatePDF = async (type: string) => {
    setGenerating(type);
    try {
      const doc = new jsPDF();
      const date = new Date().toLocaleDateString();

      doc.setFontSize(22);
      doc.text(t('reports.pdfTitle', 'PERN Environmental Report'), 20, 25);
      doc.setFontSize(12);
      doc.text(t('reports.generated', 'Generated: {date}  •  {location}', { date, location: data.location }), 20, 33);
      doc.text(t('reports.pdfReportType', 'Report Type: {type}', { type: type.toUpperCase() }), 20, 40);

      doc.setFontSize(16);
      doc.text(t('reports.pdfEhi', 'Environmental Health Index'), 20, 55);
      doc.setFontSize(32);
      doc.text(String(data.ehi), 20, 68);

      doc.setFontSize(14);
      doc.text(t('reports.pdfVirtualSensors', 'Virtual Sensors Summary'), 20, 85);

      let y = 95;
      data.virtualSensors.slice(0, 8).forEach((vs, i) => {
        doc.setFontSize(11);
        doc.text(`${vs.name}: ${vs.value} ${vs.unit} (${vs.category})`, 25, y + (i * 7));
      });

      y += 8 * 7;
      doc.setFontSize(14);
      doc.text(t('reports.pdfKeyReadings', 'Key Physical Readings'), 20, y + 10);
      y += 20;
      Object.entries(data.physical).slice(0, 6).forEach(([key, val], i) => {
        doc.setFontSize(11);
        doc.text(`${key.toUpperCase()}: ${val}`, 25, y + (i * 7));
      });

      // Type-specific sections
      if ((type === 'compliance' || type === 'comprehensive') && complianceStats) {
        y += 50;
        doc.setFontSize(14);
        doc.text(t('reports.pdfComplianceSummary', 'Compliance Summary'), 20, y);
        y += 8;
        doc.setFontSize(11);
        doc.text(t('reports.pdfCountriesMonitored', 'Countries monitored: {count}', { count: complianceStats.countries }), 25, y);
        y += 7;
        doc.text(t('reports.pdfFrameworksTracked', 'Frameworks tracked: {count}', { count: complianceStats.frameworks }), 25, y);
        y += 7;
        doc.text(t('reports.pdfAvgCompliance', 'Average Compliance: {pct}%', { pct: complianceStats.overallPct != null ? complianceStats.overallPct : '—' }), 25, y);
        y += 10;
        if (complianceTrends.length > 0) {
          doc.setFontSize(12);
          doc.text(t('reports.pdfComplianceByCountry', 'Compliance by Country:'), 20, y);
          y += 7;
          complianceTrends.forEach((ct, i) => {
            doc.setFontSize(10);
            doc.text(`${ct.country}: ${ct.compliance}% (${ct.framework})`, 25, y + (i * 6));
          });
        }
      }

      if (type === 'wind' || type === 'comprehensive') {
        if (windData.length > 0) {
          y += complianceTrends.length * 6 + 15;
          doc.setFontSize(14);
          doc.text(t('reports.pdfWindForecast', 'Wind Forecast'), 20, y);
          y += 8;
          windData.slice(0, 6).forEach((w, i) => {
            doc.setFontSize(10);
            const windTime = w.time || t('reports.period', 'Period {n}', { n: i + 1 });
            const speed = Number(w.speed);
            const direction = Number(w.direction);
            doc.text(t('reports.windEntry', '{time}: {speed} m/s, {direction}° direction', {
              time: windTime,
              speed: Number.isFinite(speed) ? speed.toFixed(1) : '—',
              direction: Number.isFinite(direction) ? direction : '—',
            }), 25, y + (i * 6));
          });
        } else if (type === 'wind') {
          y += 15;
          doc.setFontSize(14);
          doc.text(t('reports.pdfWindForecast', 'Wind Forecast'), 20, y);
          y += 8;
          doc.setFontSize(11);
          doc.text(t('reports.pdfWindUnavailable', 'Forecast unavailable — no verified forecast data was available.'), 25, y);
        }
      }

      doc.setFontSize(10);
      doc.text('STEM Gharbiya • PERN Platform v2.7 • 2026', 20, 280);

      doc.save(`PERN-${type}-Report-${date.replace(/\//g, '-')}.pdf`);
    } catch (err) {
      console.error('PDF generation failed:', err);
      toast(t('reports.pdfFailed', 'PDF generation failed — no file was downloaded.'), 'error');
    } finally {
      setGenerating(null);
    }
  };

  const downloadCSV = async (type: 'readings' | 'alerts') => {
    try {
      if (type === 'readings') {
        await apiClient.downloadCSV(apiClient.exportReadingsCSV(500), 'readings.csv');
      } else {
        await apiClient.downloadCSV(apiClient.exportAlertsCSV(200), 'alerts.csv');
      }
      setExported(type);
      setTimeout(() => setExported(null), 2000);
    } catch (err) {
      console.error('CSV export failed:', err);
      toast(err instanceof Error ? err.message : t('reports.csvFailed', 'CSV export failed — no file was downloaded.'), 'error');
    }
  };

  const reports = [
    { type: 'daily', label: t('reports.card.daily', 'Daily Summary'), desc: t('reports.card.dailyDesc', 'EHI + Key Metrics') },
    { type: 'water', label: t('reports.card.water', 'Water Quality'), desc: t('reports.card.waterDesc', 'WQI + Virtual Sensors') },
    { type: 'air', label: t('reports.card.air', 'Air Quality'), desc: t('reports.card.airDesc', 'AQI + Pollutant Analysis') },
    { type: 'compliance', label: t('reports.card.compliance', 'Compliance'), desc: complianceStats ? t('reports.compliance.countries', '{countries} countries, {frameworks} frameworks', { countries: complianceStats.countries, frameworks: complianceStats.frameworks }) : t('reports.compliance.standards', 'WHO / EPA / Egypt') },
    { type: 'wind', label: t('reports.card.wind', 'Wind Forecast'), desc: windData.length > 0 ? t('reports.wind.periods', '{count} forecast periods', { count: windData.length }) : windSource && windSource !== 'open-meteo' ? t('reports.wind.unavailable', 'Forecast unavailable') : t('reports.wind.fallback', 'Speed / Direction') },
    { type: 'risk', label: t('reports.card.risk', 'Risk Assessment'), desc: t('reports.card.riskDesc', 'Environmental Risk Score') },
    { type: 'vulnerable', label: t('reports.card.vulnerable', 'Vulnerable Groups'), desc: t('reports.card.vulnerableDesc', 'Sensitivity Analysis') },
    { type: 'comprehensive', label: t('reports.card.comprehensive', 'Comprehensive'), desc: t('reports.card.comprehensiveDesc', 'All metrics combined') },
  ];

  return (
    <div className="mx-auto max-w-[1200px]">
      <PageBar
        eyebrow="Platform"
        title={t('reports.title', 'Report Generation')}
        context={<span>{t('reports.subtitle', '{count} Virtual Sensors • 6 Report Types • CSV + PDF Export', { count: data.virtualSensors.length })}</span>}
        actions={
          <>
            <Btn variant="ghost" size="sm" onClick={() => downloadCSV('readings')}>
              {exported === 'readings' ? <Check size={14} /> : <FileSpreadsheet size={14} />}
              <span className="hidden sm:inline">{t('reports.sensorsCsv', 'Sensors CSV')}</span>
            </Btn>
            <Btn variant="ghost" size="sm" onClick={() => downloadCSV('alerts')}>
              {exported === 'alerts' ? <Check size={14} /> : <FileText size={14} />}
              <span className="hidden sm:inline">{t('reports.alertsCsv', 'Alerts CSV')}</span>
            </Btn>
          </>
        }
      />
      <PageIntro
        question="What happened, and what can I share or export?"
        detail="Use Reports to generate a summary of readings, alerts, or device activity for a time range. Pick a report type first, then export or save it for operations, compliance, or review."
        next={[{ label: 'Review alerts', to: '/alerts' }, { label: 'View analytics', to: '/analytics' }, { label: 'Check compliance', to: '/compliance' }]}
      />

      <Section className="mt-6" title={t('reports.sectionPdfReports', 'PDF Reports')} desc="Each file is generated in this browser from the current readings; nothing is uploaded.">
        <div className="grid grid-cols-1 gap-px overflow-hidden rounded-[8px] border border-[var(--border)] bg-[var(--border)] sm:grid-cols-2 lg:grid-cols-4">
          {reports.map((report) => (
            <div key={report.type} className="flex flex-col bg-[var(--bg-0)] p-4">
              <div className="mb-3 flex items-start gap-3">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[6px] bg-[var(--surface-hover)] text-[var(--emerald)]">
                  {report.type === 'compliance' ? <BarChart3 size={17} /> : report.type === 'wind' ? <Wind size={17} /> : <FileText size={17} />}
                </span>
                <div className="min-w-0">
                  <div className="text-sm font-medium text-[var(--text-primary)]">{report.label}</div>
                  <div className="mt-0.5 text-xs text-[var(--text-tertiary)]">{report.desc}</div>
                </div>
              </div>
              <Btn
                variant="primary"
                onClick={() => generatePDF(report.type)}
                disabled={generating !== null}
                className="mt-auto w-full"
              >
                {generating === report.type ? (
                  <><Loader2 size={14} className="animate-spin" /> {t('reports.generating', 'Generating...')}</>
                ) : (
                  <><Download size={14} /> {t('reports.downloadPdf', 'Download PDF')}</>
                )}
              </Btn>
            </div>
          ))}
        </div>
      </Section>

      <Section title={t('reports.csvExport', 'CSV Data Export')} desc="Raw rows for spreadsheets. Limits are enforced by the backend.">
        <div className="grid grid-cols-1 gap-x-12 gap-y-6 sm:grid-cols-2">
          <Panel>
            <div className="mb-3 flex items-start gap-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[6px] bg-[var(--emerald-dim)] text-[var(--emerald)]"><FileSpreadsheet size={17} /></span>
              <div>
                <div className="text-sm font-medium text-[var(--text-primary)]">{t('reports.sensorReadings', 'Sensor Readings')}</div>
                <div className="mt-0.5 text-xs text-[var(--text-tertiary)]">{t('reports.sensorReadingsDesc', 'All sensor data with timestamps (max 5000 rows)')}</div>
              </div>
            </div>
            <Btn variant="primary" onClick={() => downloadCSV('readings')} className="w-full">
              {exported === 'readings' ? <><Check size={14} /> {t('reports.downloaded', 'Downloaded!')}</> : <><Download size={14} /> {t('reports.downloadCsv', 'Download CSV')}</>}
            </Btn>
          </Panel>
          <Panel>
            <div className="mb-3 flex items-start gap-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[6px] bg-[var(--rose-dim)] text-[var(--rose)]"><FileText size={17} /></span>
              <div>
                <div className="text-sm font-medium text-[var(--text-primary)]">{t('reports.alertHistory', 'Alert History')}</div>
                <div className="mt-0.5 text-xs text-[var(--text-tertiary)]">{t('reports.alertHistoryDesc', 'All triggered alerts with severity (max 2000 rows)')}</div>
              </div>
            </div>
            <Btn variant="primary" onClick={() => downloadCSV('alerts')} className="w-full">
              {exported === 'alerts' ? <><Check size={14} /> {t('reports.downloaded', 'Downloaded!')}</> : <><Download size={14} /> {t('reports.downloadCsv', 'Download CSV')}</>}
            </Btn>
          </Panel>
        </div>
      </Section>

      <Section
        title="Saved investigations & watchlists"
        desc="Saved to the server for your organization and account — they survive refresh and are only visible to you (tenant admins see their whole organization). Reloading this page re-reads them from the server."
      >
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <Btn variant="ghost" size="sm" onClick={() => loadWorkspace()} disabled={wfLoading || wfSaving !== null}>
            {wfLoading ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}
            <span className="hidden sm:inline">Reload from server</span>
          </Btn>
          <Tag tone="amber">scheduled briefs: {scheduledBriefs}</Tag>
        </div>

        {wfError ? (
          <Panel>
            <div className="text-sm text-[var(--text-secondary)]">{wfError}</div>
          </Panel>
        ) : wfLoading ? (
          <div className="flex items-center gap-2 text-sm text-[var(--text-tertiary)]">
            <Loader2 size={14} className="animate-spin" /> Loading saved investigations and watchlists from the server…
          </div>
        ) : (
          <>
            <div className="grid grid-cols-1 gap-x-12 gap-y-6 lg:grid-cols-2">
              <Panel>
                <div className="mb-3 text-sm font-medium text-[var(--text-primary)]">Save an investigation</div>
                <div className="space-y-2">
                  <input data-testid="w7-inv-title" value={invForm.title} onChange={(e) => setInvForm({ ...invForm, title: e.target.value })} placeholder="Title (required) — e.g. Cairo PM₂.₅ spike, Jan 2026" className={wfInput} />
                  <input value={invForm.locationLabel} onChange={(e) => setInvForm({ ...invForm, locationLabel: e.target.value })} placeholder="Location label (optional)" className={wfInput} />
                  <div className="grid grid-cols-2 gap-2">
                    <input value={invForm.deviceId} onChange={(e) => setInvForm({ ...invForm, deviceId: e.target.value })} placeholder="Device ID (optional)" className={wfInput} />
                    <input value={invForm.variable} onChange={(e) => setInvForm({ ...invForm, variable: e.target.value })} placeholder="Variable (optional)" className={wfInput} />
                  </div>
                  <select value={invForm.status} onChange={(e) => setInvForm({ ...invForm, status: e.target.value })} className={wfInput}>
                    <option value="open">Open</option>
                    <option value="closed">Closed</option>
                  </select>
                  <Btn variant="primary" onClick={createInvestigation} disabled={!invForm.title.trim() || wfSaving !== null} className="w-full">
                    {wfSaving === 'investigation' ? <><Loader2 size={14} className="animate-spin" /> Saving…</> : 'Save investigation'}
                  </Btn>
                </div>
                <div className="mt-4 border-t border-[var(--border)] pt-3">
                  <div className="mb-2 text-sm font-medium text-[var(--text-primary)]">Your saved investigations ({investigations.length})</div>
                  {investigations.length === 0 ? (
                    <div className="text-sm text-[var(--text-tertiary)]">No saved investigations yet. Save one above — it will be stored on the server for your account and organization.</div>
                  ) : (
                    <ul className="space-y-2">
                      {investigations.map((inv) => (
                        <li key={String(inv.id)} className="flex items-start justify-between gap-2">
                          <button type="button" onClick={() => openInvestigation(inv.id)} className="min-w-0 text-left">
                            <span className="flex items-center gap-1.5 text-sm font-medium text-[var(--text-primary)]"><Eye size={13} /> <span className="truncate">{inv.title}</span></span>
                            <span className="block text-xs text-[var(--text-tertiary)]">
                              {[inv.location_label, inv.device_id ? `device ${inv.device_id}` : null, inv.variable, `updated ${fmtDate(inv.updated_at)}`].filter(Boolean).join(' · ')}
                            </span>
                          </button>
                          <span className="flex shrink-0 items-center gap-1.5">
                            <Tag tone={inv.status === 'closed' ? 'mineral' : 'accent'}>{inv.status || 'open'}</Tag>
                            <button type="button" aria-label={`Delete ${inv.title}`} onClick={() => deleteInvestigation(inv.id)} disabled={wfSaving !== null} className="text-[var(--text-tertiary)] hover:text-[var(--rose)]"><Trash2 size={14} /></button>
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </Panel>

              <Panel>
                <div className="mb-3 text-sm font-medium text-[var(--text-primary)]">Create a watchlist</div>
                <div className="flex gap-2">
                  <input data-testid="w7-watch-name" value={watchName} onChange={(e) => setWatchName(e.target.value)} placeholder="Watchlist name — e.g. Cairo air watch" className={wfInput} />
                  <Btn variant="primary" onClick={createWatchlist} disabled={!watchName.trim() || wfSaving !== null} className="shrink-0">
                    {wfSaving === 'watchlist' ? <Loader2 size={14} className="animate-spin" /> : 'Create'}
                  </Btn>
                </div>
                <div className="mt-4 border-t border-[var(--border)] pt-3">
                  <div className="mb-2 text-sm font-medium text-[var(--text-primary)]">Your watchlists ({watchlists.length})</div>
                  {watchlists.length === 0 ? (
                    <div className="text-sm text-[var(--text-tertiary)]">No watchlists yet. Create one, then add locations, stations, devices, or variables to keep an eye on.</div>
                  ) : (
                    <ul className="space-y-3">
                      {watchlists.map((wl) => (
                        <li key={String(wl.id)}>
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="text-sm font-medium text-[var(--text-primary)]">{wl.name}</div>
                              {wl.description ? <div className="text-xs text-[var(--text-tertiary)]">{wl.description}</div> : null}
                            </div>
                            <button type="button" aria-label={`Delete watchlist ${wl.name}`} onClick={() => deleteWatchlist(wl.id)} disabled={wfSaving !== null} className="text-[var(--text-tertiary)] hover:text-[var(--rose)]"><Trash2 size={14} /></button>
                          </div>
                          {wl.items.length === 0 ? (
                            <div className="mt-1 text-xs text-[var(--text-tertiary)]">Empty — add items below.</div>
                          ) : (
                            <div className="mt-1 flex flex-wrap gap-1.5">
                              {wl.items.map((item) => (
                                <span key={String(item.id)} className="inline-flex items-center gap-1 rounded-full border border-[var(--border)] px-2 py-0.5 text-xs text-[var(--text-secondary)]">
                                  {item.item_type}: {item.label || item.item_ref}
                                  <button type="button" aria-label={`Remove ${item.label || item.item_ref}`} onClick={() => removeWatchlistItem(wl.id, item.id)} disabled={wfSaving !== null} className="hover:text-[var(--rose)]"><X size={12} /></button>
                                </span>
                              ))}
                            </div>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
                <div className="mt-4 border-t border-[var(--border)] pt-3">
                  <div className="mb-2 text-sm font-medium text-[var(--text-primary)]">Add an item to a watchlist</div>
                  <div className="space-y-2">
                    <select value={itemForm.watchlistId} onChange={(e) => setItemForm({ ...itemForm, watchlistId: e.target.value })} className={wfInput} disabled={watchlists.length === 0}>
                      {watchlists.length === 0 ? <option value="">No watchlists yet</option> : watchlists.map((w) => <option key={String(w.id)} value={String(w.id)}>{w.name}</option>)}
                    </select>
                    <div className="grid grid-cols-2 gap-2">
                      <select value={itemForm.itemType} onChange={(e) => setItemForm({ ...itemForm, itemType: e.target.value })} className={wfInput}>
                        {WATCHLIST_ITEM_TYPES.map((ty) => <option key={ty} value={ty}>{ty}</option>)}
                      </select>
                      <input value={itemForm.itemRef} onChange={(e) => setItemForm({ ...itemForm, itemRef: e.target.value })} placeholder="Reference — e.g. Cairo or ESP32-Cairo-001" className={wfInput} />
                    </div>
                    <input value={itemForm.label} onChange={(e) => setItemForm({ ...itemForm, label: e.target.value })} placeholder="Label (optional)" className={wfInput} />
                    <Btn variant="primary" onClick={addWatchlistItem} disabled={!itemForm.watchlistId || !itemForm.itemRef.trim() || wfSaving !== null} className="w-full">
                      {wfSaving === 'add-item' ? <><Loader2 size={14} className="animate-spin" /> Adding…</> : 'Add item'}
                    </Btn>
                  </div>
                </div>
              </Panel>
            </div>

            {detail && (
              <Panel className="mt-4">
                <div className="mb-2 flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="text-sm font-medium text-[var(--text-primary)]">{detail.title}</div>
                    <div className="text-xs text-[var(--text-tertiary)]">
                      {[
                        detail.location_label ? `location ${detail.location_label}` : null,
                        detail.device_id ? `device ${detail.device_id}` : null,
                        detail.variable ? `variable ${detail.variable}` : null,
                        detail.period_start || detail.period_end ? `${fmtDate(detail.period_start)} → ${fmtDate(detail.period_end)}` : null,
                        `saved ${fmtDate(detail.created_at)} · updated ${fmtDate(detail.updated_at)}`,
                      ].filter(Boolean).join(' · ')}
                    </div>
                  </div>
                  <Tag tone={detail.status === 'closed' ? 'mineral' : 'accent'}>{detail.status || 'open'} — reopened from server copy</Tag>
                </div>
                {detail.notes ? <div className="mb-3 whitespace-pre-wrap text-sm text-[var(--text-secondary)]">{detail.notes}</div> : null}
                <div className="flex flex-wrap items-end gap-2">
                  {detail.status === 'closed' && (
                    <Btn variant="ghost" size="sm" onClick={reopenInvestigation} disabled={wfSaving !== null}>Reopen investigation</Btn>
                  )}
                  <label className="text-xs text-[var(--text-tertiary)]">
                    Watchlist
                    <select value={watchForInvId} onChange={(e) => setWatchForInvId(e.target.value)} className={`${wfInput} mt-1`} disabled={watchlists.length === 0}>
                      {watchlists.length === 0 ? <option value="">No watchlists yet</option> : watchlists.map((w) => <option key={String(w.id)} value={String(w.id)}>{w.name}</option>)}
                    </select>
                  </label>
                  <Btn variant="primary" size="sm" onClick={addInvestigationToWatchlist} disabled={!watchForInvId || !watchTargetForInvestigation(detail) || wfSaving !== null}>
                    {wfSaving === 'watch-inv' ? <Loader2 size={14} className="animate-spin" /> : 'Watch this investigation’s device/location'}
                  </Btn>
                </div>
                {!watchTargetForInvestigation(detail) && (
                  <div className="mt-2 text-xs text-[var(--text-tertiary)]">This investigation has no device or location recorded, so there is nothing specific to watch yet.</div>
                )}
                {watchlists.length === 0 && (
                  <div className="mt-2 text-xs text-[var(--text-tertiary)]">Create a watchlist above first — then this investigation’s device or location can be added to it.</div>
                )}
              </Panel>
            )}
          </>
        )}
      </Section>

      <Section title="Inputs used">
        <Facts items={[
          ['Virtual sensors', data.virtualSensors.length],
          ['Compliance stats', complianceStats ? `${complianceStats.countries} countries · ${complianceStats.frameworks} frameworks · ${complianceStats.overallPct ?? '—'}%` : 'unavailable'],
          ['Wind forecast', windSource === 'open-meteo' ? `${windData.length} verified periods` : windSource === 'simulated' ? 'simulated fallback withheld' : 'unavailable'],
        ]} />
        <div className="mt-2 flex flex-wrap gap-1.5">
          <Tag tone={windSource === 'open-meteo' ? 'accent' : 'amber'}>wind: {windSource ?? 'loading'}</Tag>
          <Tag>PDF built locally</Tag>
        </div>
      </Section>
    </div>
  );
}
