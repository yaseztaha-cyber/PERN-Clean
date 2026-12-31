import { useState, useEffect, useRef, useMemo, useCallback, type ReactNode } from 'react';
import {
  LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend,
} from 'recharts';
import { apiClient } from '../lib/api-client';
import { useI18n } from '../lib/i18n';
import { LoadingState } from '../components/ui';
import {
  PageBar, TabBar, Section, Panel, Facts, Tag, SearchField, EmptyNote,
} from '../components/page-kit';
import { PageIntro } from '../components/ux1/PageIntro';
import {
  Button, IconButton, Select, TextField, Callout, DataTable, Menu, menuItem,
  type Col,
} from '../components/ui/ds';
import { Disclosure, FieldOutline, Metrics } from '../components/agriculture/agri-kit';
import { NdviExplainer, QualityBadge } from '../components/evidence';
import { MapContainer, TileLayer, Polygon, Marker, Popup, useMap, useMapEvents } from 'react-leaflet';
import 'leaflet/dist/leaflet.css';
import {
  Sprout, MapPin, Plus, Trash2, Satellite, Droplets, Thermometer, Wind, CloudRain,
  X, Pencil, Check, Sparkles, Send, AlertTriangle, Clock, Leaf, CheckCircle2, Cpu, Filter,
} from 'lucide-react';
import L from 'leaflet';
import { CROPS, CROP_CATEGORIES, cropLabel, categoryLabel } from '../lib/agri-crops';
import { buildFieldReport, type WeatherData, type NdviProduct, type ProductInfo, type FieldLike } from '../lib/agri-analysis';
import { answerQuestion } from '../lib/agri-assistant';
import type { FieldAssessment } from '../lib/agri-assessment-types';
import { findingTitle, findingDetail, recAction, recVerify } from '../lib/agri-assessment-types';

interface AgriField extends FieldLike {
  farm_id: string | null;
  soil_type: string | null;
  irrigation_method: string | null;
  water_source: string | null;
  owner_org: string;
  current_crop: string | null;
  // Overview enrichment from GET /agriculture/fields (latest usable NDVI +
  // published-assessment flag). Nullable when no usable product exists.
  latest_ndvi_mean?: number | string | null;
  latest_ndvi_date?: string | null;
  latest_ndvi_coverage?: number | string | null;
  latest_ndvi_quality?: string | null;
  has_assessment?: boolean;
}

interface LocationResult { lat: number; lon: number; display_name: string; }

interface ChatMessage {
  role: 'user' | 'assistant';
  text?: string;
  answer?: ReturnType<typeof answerQuestion>;
}

function weatherCodeLabel(code: number | null | undefined, locale: 'en' | 'ar'): string {
  if (code === null || code === undefined) return locale === 'ar' ? 'غير معروف' : 'Unknown';
  const en: Record<number, string> = {
    0: 'Clear sky', 1: 'Mainly clear', 2: 'Partly cloudy', 3: 'Overcast',
    45: 'Fog', 48: 'Rime fog', 51: 'Light drizzle', 53: 'Drizzle', 55: 'Dense drizzle',
    56: 'Freezing drizzle', 57: 'Freezing drizzle', 61: 'Light rain', 63: 'Rain', 65: 'Heavy rain',
    66: 'Freezing rain', 67: 'Freezing rain', 71: 'Light snow', 73: 'Snow', 75: 'Heavy snow',
    77: 'Snow grains', 80: 'Light showers', 81: 'Showers', 82: 'Violent showers',
    85: 'Snow showers', 86: 'Snow showers', 95: 'Thunderstorm', 96: 'Thunderstorm with hail', 99: 'Thunderstorm with hail',
  };
  const ar: Record<number, string> = {
    0: 'سماء صافية', 1: 'صافٍ غالبًا', 2: 'غائم جزئيًا', 3: 'ملبد بالغيوم',
    45: 'ضباب', 48: 'ضباب متجمد', 51: 'رش خفيف', 53: 'رش', 55: 'رش كثيف',
    61: 'مطر خفيف', 63: 'مطر', 65: 'مطر غزير', 71: 'ثلوج خفيفة', 73: 'ثلوج', 75: 'ثلوج كثيفة',
    80: 'زخات خفيفة', 81: 'زخات', 82: 'زخات عنيفة', 95: 'عاصفة رعدية', 96: 'عاصفة رعدية مع برد', 99: 'عاصفة رعدية مع برد',
  };
  return (locale === 'ar' ? ar[code] : en[code]) ?? `${locale === 'ar' ? 'رمز' : 'Code'} ${code}`;
}

function generateSquarePolygon(lat: number, lng: number, areaHectares: number): { type: string; coordinates: number[][][] } {
  const areaM2 = Math.max(areaHectares, 0.01) * 10000;
  const sideM = Math.sqrt(areaM2);
  const metersPerDegLat = 111320;
  const metersPerDegLng = 111320 * Math.max(0.01, Math.cos((lat * Math.PI) / 180));
  const halfLat = sideM / 2 / metersPerDegLat;
  const halfLng = sideM / 2 / metersPerDegLng;
  const ring = [
    [lng - halfLng, lat - halfLat],
    [lng + halfLng, lat - halfLat],
    [lng + halfLng, lat + halfLat],
    [lng - halfLng, lat + halfLat],
    [lng - halfLng, lat - halfLat],
  ];
  return { type: 'Polygon', coordinates: [ring] };
}

function geoJsonToLatLngs(geojson: { coordinates: number[][][] } | null | undefined): [number, number][] {
  if (!geojson?.coordinates?.[0]) return [];
  return geojson.coordinates[0].map(c => [c[1], c[0]] as [number, number]);
}

function polygonCenter(coords: [number, number][]): [number, number] | null {
  if (coords.length === 0) return null;
  const lat = coords.reduce((s, c) => s + c[0], 0) / coords.length;
  const lng = coords.reduce((s, c) => s + c[1], 0) / coords.length;
  return [lat, lng];
}

function fieldCenter(field: AgriField): [number, number] | null {
  const coords = geoJsonToLatLngs(field.boundary_geojson);
  if (coords.length > 0) return polygonCenter(coords);
  const meta = field.metadata as any;
  if (meta && typeof meta.center_lat === 'number' && typeof meta.center_lng === 'number') return [meta.center_lat, meta.center_lng];
  return null;
}

/** Fits the map to the field outline once when the workspace map mounts/swaps fields. */
function FitBoundsOnce({ coords }: { coords: [number, number][] }) {
  const map = useMap();
  const key = coords.map((c) => `${c[0]},${c[1]}`).join('|');
  useEffect(() => {
    if (coords.length >= 3) {
      try { map.fitBounds(L.latLngBounds(coords), { padding: [24, 24], maxZoom: 15 }); } catch { /* keep default center */ }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return null;
}

function isValidLat(lat: number): boolean { return Number.isFinite(lat) && lat >= -90 && lat <= 90; }
function isValidLng(lng: number): boolean { return Number.isFinite(lng) && lng >= -180 && lng <= 180; }

function MapClickCatcher({ active, onPick }: { active: boolean; onPick: (lat: number, lng: number) => void }) {
  useMapEvents({ click(e) { if (active) onPick(e.latlng.lat, e.latlng.lng); } });
  return null;
}

function fmtDate(iso: string | null | undefined, locale: 'en' | 'ar'): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString(locale === 'ar' ? 'ar-EG' : 'en-GB', { year: 'numeric', month: 'short', day: 'numeric' });
}

function FreshnessPill({ label, t }: { label: string; t: (k: string, f?: string) => string }) {
  const tone: Record<string, 'mineral' | 'accent' | 'amber' | 'alert' | undefined> = {
    current: 'mineral', forecast: 'accent', historical: 'amber', stale: 'alert', unavailable: undefined, noDate: undefined,
  };
  return <Tag tone={tone[label]}>{t(`agriculture.freshness.${label}`, label)}</Tag>;
}

/* Workspace tabs mirror the reference field page: one tab per evidence area,
   everything else stays reachable inside its tab. */
const WORKSPACE_TABS = [
  ['overview', 'Overview'],
  ['assessment', 'Assessment'],
  ['crop-health', 'Crop Health'],
  ['soil', 'Soil'],
  ['water', 'Water'],
  ['weather', 'Weather'],
  ['sensors', 'Sensors'],
  ['history', 'History'],
  ['reports', 'Reports'],
  ['assistant', 'Assistant'],
] as const;
type WorkspaceTab = (typeof WORKSPACE_TABS)[number][0];

const FIELD_FILTERS = [
  ['all', 'All fields'],
  ['usable', 'Usable observation'],
  ['partial', 'Partial observation'],
  ['no-usable', 'No usable observation'],
  ['assessment', 'Assessment available'],
  ['no-assessment', 'Assessment pending'],
] as const;

const STATUS_TONE: Record<string, 'emerald' | 'cyan' | 'amber' | 'rose' | 'slate'> = {
  healthy: 'emerald', monitor: 'cyan', warning: 'amber', critical: 'rose', insufficient_data: 'slate',
};
const SEVERITY_TONE: Record<string, 'emerald' | 'cyan' | 'amber' | 'rose' | 'slate'> = {
  good: 'emerald', monitor: 'cyan', warning: 'amber', critical: 'rose', unknown: 'slate',
};

function fmtVal(v: number | null | undefined, digits = 2): string {
  if (v === null || v === undefined) return '—';
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n.toFixed(digits) : '—';
}

function WaporSection({ field }: { field: any }) {
  const { t } = useI18n();
  const [mapsets, setMapsets] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [periods, setPeriods] = useState<any[]>([]);
  const [mapsetCode, setMapsetCode] = useState('');
  const [rasterCode, setRasterCode] = useState('');
  const [stats, setStats] = useState<any>(null);
  const [statsLoading, setStatsLoading] = useState(false);
  const [statsError, setStatsError] = useState<string | null>(null);

  const loadMapsets = async () => {
    setLoading(true); setError(null);
    try {
      const res = await fetch('/api/wapor/mapsets');
      if (!res.ok) throw new Error(t('agri.wapor.unavailable', 'WaPOR catalog unavailable'));
      const data = await res.json();
      const list = data.mapsets || [];
      setMapsets(list);
      if (list.length > 0) { setMapsetCode(list[0].code); loadPeriods(list[0].code); }
    } catch (e: any) { setError(e?.message || t('agri.wapor.unavailable', 'WaPOR unavailable')); }
    finally { setLoading(false); }
  };

  const loadPeriods = async (code: string) => {
    setMapsetCode(code); setStats(null); setStatsError(null);
    try {
      const res = await fetch(`/api/wapor/mapsets/${code}/periods`);
      const data = await res.json();
      const list = data.periods || [];
      setPeriods(list);
      if (list.length > 0) setRasterCode(list[0].code);
    } catch { setPeriods([]); }
  };

  const loadStats = async () => {
    if (!rasterCode || !mapsetCode) return;
    setStatsLoading(true); setStatsError(null); setStats(null);
    try {
      const res = await fetch(`/api/wapor/fields/${field.id}/stats`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mapsetCode, rasterCode }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'WaPOR stats failed');
      setStats(data);
    } catch (e: any) { setStatsError(e?.message || t('agri.wapor.noStats', 'No field statistics available for this period.')); }
    finally { setStatsLoading(false); }
  };


  // Auto-load WaPOR catalog on mount
  useEffect(() => { loadMapsets(); }, []);
  useEffect(() => { if (rasterCode && mapsetCode) loadStats(); }, [rasterCode, mapsetCode]);
  const productLabel = (code: string) => {
    if (code.includes('AETI')) return t('agri.wapor.aeti', 'Actual evapotranspiration (AETI)');
    if (code.includes('RSM')) return t('agri.wapor.rsm', 'Relative soil moisture (RSM)');
    if (code.includes('NPP')) return t('agri.wapor.npp', 'Net primary production (NPP)');
    return code;
  };

  return (
    <div>
      {loading && <LoadingState label={t('agri.wapor.loading', 'Loading WaPOR...')} />}
      {error && <div className="text-red-400 text-sm mb-2">{error}</div>}
      {mapsets.length === 0 && !loading && <Button variant="ghost" size="sm" onClick={loadMapsets}>{t('agri.wapor.products', 'Load WaPOR products')}</Button>}
      {mapsets.length > 0 && (
        <div className="space-y-2">
          <select value={mapsetCode} onChange={(e) => loadPeriods(e.target.value)}
            className="px-3 py-2 rounded-[var(--radius-sm)] bg-[var(--surface)] border border-[var(--border)] text-sm w-full">
            {mapsets.map((m) => <option key={m.code} value={m.code}>{productLabel(m.code)}</option>)}
          </select>
          {periods.length > 0 && (
            <div className="flex gap-2 items-center">
              <select value={rasterCode} onChange={(e) => setRasterCode(e.target.value)}
                className="px-3 py-2 rounded-[var(--radius-sm)] bg-[var(--surface)] border border-[var(--border)] text-xs flex-1">
                {periods.slice(0, 20).map((p) => <option key={p.code} value={p.code}>{p.startDate} → {p.endDate}</option>)}
              </select>
              <Button variant="primary" size="sm" onClick={loadStats} disabled={statsLoading}>{statsLoading ? '…' : t('agri.wapor.loadStats', 'Field statistics')}</Button>
            </div>
          )}
          {statsLoading && <div className="text-xs text-[var(--text-tertiary)]">{t('agri.wapor.loading', 'Loading...')}</div>}
          {statsError && <div className="text-xs text-amber-400">{statsError}</div>}
          {stats && (
            <div>
              {stats.statistics?.mean !== undefined ? (
                <div className="grid grid-cols-2 md:grid-cols-4 gap-2 mt-2">
                  <div className="p-2 rounded-[var(--radius-sm)] bg-[var(--surface)]"><div className="text-xs text-[var(--text-tertiary)]">{t('agri.wapor.mean', 'Mean')}</div><div className="text-lg font-bold" dir="ltr">{stats.statistics.mean?.toFixed(2) ?? '—'}</div><div className="text-xs text-[var(--text-tertiary)]">{stats.measureUnit}</div></div>
                  <div className="p-2 rounded-[var(--radius-sm)] bg-[var(--surface)]"><div className="text-xs text-[var(--text-tertiary)]">{t('agri.s2.fieldCoverage', 'Coverage')}</div><div className="text-lg font-bold" dir="ltr">{stats.coverage?.coveragePct?.toFixed(1) ?? '—'}%</div><div className="text-xs text-[var(--text-tertiary)]" dir="ltr">{stats.coverage?.validPixels} px</div></div>
                  <div className="p-2 rounded-[var(--radius-sm)] bg-[var(--surface)]"><div className="text-xs text-[var(--text-tertiary)]">{t('agri.wapor.resolution', 'Resolution')}</div><div className="text-lg font-bold" dir="ltr">{stats.resolution ?? '—'} m</div></div>
                  <div className="p-2 rounded-[var(--radius-sm)] bg-[var(--surface)]"><div className="text-xs text-[var(--text-tertiary)]">{t('agri.wapor.period', 'Period')}</div><div className="text-sm font-medium">{stats.period?.startDate} → {stats.period?.endDate}</div></div>
                </div>
              ) : (
                <div className="text-xs text-[var(--text-tertiary)] mt-2">{t('agri.wapor.noStats', 'No field statistics available for this period.')}</div>
              )}
              {stats?.warnings?.length > 0 && <div className="mt-2 p-2 rounded-[var(--radius-sm)] bg-amber-500/10 border border-amber-500/30 text-xs text-amber-600">{stats.warnings.map((w: string, i: number) => <div key={i}>{w}</div>)}</div>}
            </div>
          )}
          <div className="text-[10px] text-[var(--text-tertiary)] mt-2">{t('agri.wapor.statsNote', 'Field statistics can be empty where the raster does not cover the field or the period is unavailable.')}</div>
        </div>
      )}
    </div>
  );
}

function CrossSourceSection({ field, assessment }: { field: any; assessment: any }) {
  const { t } = useI18n();
  const [npp, setNpp] = useState<any>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      try {
        const ms = await fetch('/api/wapor/mapsets').then(r => r.json());
        const nppMapset = (ms.mapsets || []).find((m: any) => m.code.includes('NPP'));
        if (!nppMapset) { if (!cancelled) setNpp(null); return; }
        const per = await fetch(`/api/wapor/mapsets/${nppMapset.code}/periods`).then(r => r.json());
        const latest = (per.periods || [])[0];
        if (!latest) { if (!cancelled) setNpp(null); return; }
        const res = await fetch(`/api/wapor/fields/${field.id}/stats`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ mapsetCode: nppMapset.code, rasterCode: latest.code }),
        });
        const data = await res.json();
        if (!cancelled) setNpp(data);
      } catch { if (!cancelled) setNpp(null); }
      finally { if (!cancelled) setLoading(false); }
    }
    load();
    return () => { cancelled = true; };
  }, [field.id]);

  const ndviFinding = assessment?.findings?.find((f: any) => f.metric === 'vegetation_available');
  const ndviVal = ndviFinding?.value ?? null;
  const nppMean = npp?.statistics?.mean ?? null;

  let relation = 'notComparable';
  let detail = t('agri.cross.empty', 'No temporally compatible data from multiple sources is available for this field yet.');
  if (ndviVal !== null && nppMean !== null) {
    relation = 'partially';
    detail = t('agri.cross.note', 'Different sources measure different quantities; reported, never merged.');
  } else if (ndviVal !== null && nppMean === null) {
    detail = t('agri.wapor.noStats', 'No WaPOR NPP field statistics available for the latest period.');
  }

  const relLabel = relation === 'comparable' ? t('agri.cross.comparable', 'Comparable')
    : relation === 'partially' ? t('agri.cross.partially', 'Partially comparable')
    : t('agri.cross.notComparable', 'Not comparable');

  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <Tag tone={relation === 'comparable' ? 'mineral' : relation === 'partially' ? 'amber' : undefined}>{relLabel}</Tag>
        {loading && <span className="text-xs text-[var(--text-tertiary)]">{t('agri.wapor.loading', 'Loading...')}</span>}
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mt-2">
        <div className="p-3 rounded-[var(--radius-sm)] bg-[var(--surface)] border border-[var(--border)]">
          <div className="text-[10px] text-[var(--text-disabled)] uppercase mb-1">{t('agri.cross.ndviNpp', 'NDVI vs NPP')}</div>
          <div className="text-xs text-[var(--text-secondary)]">
            <div>{t('agri.meanNDVI', 'Mean NDVI')}: <span dir="ltr">{ndviVal !== null ? Number(ndviVal).toFixed(3) : '—'}</span></div>
            <div>{t('agri.wapor.npp', 'NPP')}: <span dir="ltr">{nppMean !== null ? Number(nppMean).toFixed(2) : '—'}</span> {npp?.measureUnit}</div>
          </div>
        </div>
        <div className="p-3 rounded-[var(--radius-sm)] bg-[var(--surface)] border border-[var(--border)]">
          <div className="text-[10px] text-[var(--text-disabled)] uppercase mb-1">{t('agri.cross.et0Aeti', 'ET₀ vs AETI')}</div>
          <div className="text-xs text-[var(--text-secondary)]">
            {t('agri.cross.note', 'Reference ET₀ and actual AETI are different quantities; a simple difference is not proof of irrigation efficiency.')}
          </div>
        </div>
      </div>
      <div className="text-[10px] text-[var(--text-tertiary)] mt-2">{detail}</div>
    </div>
  );
}

function SoilSection({ field }: { field: any }) {
  const { t } = useI18n();
  const [texture, setTexture] = useState<any>(null);
  const [properties, setProperties] = useState<Record<string, any>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showMethod, setShowMethod] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      setLoading(true); setError(null);
      setTexture(null); setProperties({});
      try {
        const [texRes, ...propRes] = await Promise.all([
          fetch(`/api/soil/fields/${field.id}/texture?depth=0-5`),
          ...['phh2o', 'nitrogen', 'bdod', 'cec'].map((k) =>
            fetch(`/api/soil/fields/${field.id}/property/${k}?depth=0-5&quantile=mean`)
          ),
        ]);
        if (cancelled) return;
        if (texRes.ok) setTexture(await texRes.json());
        const props: Record<string, any> = {};
        const keys = ['phh2o', 'nitrogen', 'bdod', 'cec'];
        for (let i = 0; i < propRes.length; i++) {
          if (propRes[i].ok) props[keys[i]] = await propRes[i].json();
        }
        if (!cancelled) setProperties(props);
      } catch (e: any) {
        if (!cancelled) setError(e?.message || 'Soil data unavailable');
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    load();
    return () => { cancelled = true; };
  }, [field.id]);

  const frac = texture?.fractions;
  const hasTexture = frac && typeof frac.sand?.mean === 'number' && typeof frac.silt?.mean === 'number' && typeof frac.clay?.mean === 'number';
  const sand = hasTexture ? frac.sand.mean : 0;
  const silt = hasTexture ? frac.silt.mean : 0;
  const clay = hasTexture ? frac.clay.mean : 0;

  const propDefs = [
    { key: 'phh2o', label: t('agri.soil.ph', 'Soil pH'), unit: 'pH', desc: t('agri.soil.phDesc', 'Acidity / alkalinity'), color: 'var(--chart-1)' },
    { key: 'nitrogen', label: t('agri.soil.nitrogen', 'Total Nitrogen'), unit: 'g/kg', desc: t('agri.soil.nitrogenDesc', 'Total N (not plant-available)'), color: 'var(--chart-2)' },
    { key: 'bdod', label: t('agri.soil.bdod', 'Bulk Density'), unit: 'kg/dm³', desc: t('agri.soil.bdodDesc', 'Dry soil mass per volume'), color: 'var(--chart-3)' },
    { key: 'cec', label: t('agri.soil.cec', 'CEC'), unit: 'cmol/kg', desc: t('agri.soil.cecDesc', 'Cation exchange capacity'), color: 'var(--chart-4)' },
  ];

  const fmt = (v: number | null | undefined, d = 2) => (typeof v === 'number' && Number.isFinite(v) ? v.toFixed(d) : '—');

  return (
    <div>
      {loading && (
        <div className="space-y-2 animate-pulse">
          <div className="h-4 bg-[var(--surface)] rounded w-1/3" />
          <div className="h-16 bg-[var(--surface)] rounded" />
          <div className="h-20 bg-[var(--surface)] rounded" />
        </div>
      )}

      {!loading && error && (
        <div className="p-3 rounded-[var(--radius-sm)] bg-red-500/10 border border-red-500/30 text-xs text-red-500">
          {error}
        </div>
      )}

      {!loading && !error && !hasTexture && Object.keys(properties).length === 0 && (
        <div className="p-6 text-center text-sm text-[var(--text-tertiary)]">
          {t('agri.soil.noData', 'No usable soil data is currently available for this field.')}
        </div>
      )}

      {!loading && !error && (hasTexture || Object.keys(properties).length > 0) && (
        <div className="space-y-5">
          {/* Texture composition */}
          {hasTexture && (
            <div>
              <div className="flex items-baseline justify-between mb-2">
                <span className="text-xs font-medium text-[var(--text-secondary)]">{t('agri.soil.texture', 'Soil Texture')}</span>
                <span className="text-[10px] text-[var(--text-tertiary)]">{t('agri.soil.depth', '0–5 cm · mean')}</span>
              </div>
              <div className="flex h-6 w-full overflow-hidden rounded-md border border-[var(--border)]" role="img" aria-label={t('agri.soil.compositionAria', 'Sand {sand}%, Silt {silt}%, Clay {clay}%', { sand: fmt(sand), silt: fmt(silt), clay: fmt(clay) })}>
                <div className="flex items-center justify-center text-[9px] font-medium text-white/90" style={{ width: `${sand}%`, background: '#d4a373' }} title={`${t('agri.soil.sand', 'Sand')} ${fmt(sand)}%`}>{fmt(sand, 0)}</div>
                <div className="flex items-center justify-center text-[9px] font-medium text-white/90" style={{ width: `${silt}%`, background: '#8a9a5b' }} title={`${t('agri.soil.silt', 'Silt')} ${fmt(silt)}%`}>{fmt(silt, 0)}</div>
                <div className="flex items-center justify-center text-[9px] font-medium text-white/90" style={{ width: `${clay}%`, background: '#a0522d' }} title={`${t('agri.soil.clay', 'Clay')} ${fmt(clay)}%`}>{fmt(clay, 0)}</div>
              </div>
              <div className="flex flex-wrap gap-x-4 gap-y-1 mt-2 text-[10px]">
                <span className="flex items-center gap-1"><span className="inline-block w-2.5 h-2.5 rounded-sm" style={{ background: '#d4a373' }} />{t('agri.soil.sand', 'Sand')} {fmt(sand)}%</span>
                <span className="flex items-center gap-1"><span className="inline-block w-2.5 h-2.5 rounded-sm" style={{ background: '#8a9a5b' }} />{t('agri.soil.silt', 'Silt')} {fmt(silt)}%</span>
                <span className="flex items-center gap-1"><span className="inline-block w-2.5 h-2.5 rounded-sm" style={{ background: '#a0522d' }} />{t('agri.soil.clay', 'Clay')} {fmt(clay)}%</span>
              </div>
              <div className="flex flex-wrap items-center gap-2 mt-3">
                <Tag tone="mineral">{t('agri.soil.derived', 'Derived USDA class')}: <strong>{texture.textureClass || '—'}</strong></Tag>
                <span className="text-[10px] text-[var(--text-tertiary)]">
                  {t('agri.soil.aggregate', 'Aggregate field-average composition')}
                  {typeof texture.sharedCoverage?.coveragePct === 'number' ? ` · ${fmt(texture.sharedCoverage.coveragePct, 1)}% ${t('agri.soil.coverage', 'coverage')}` : ''}
                </span>
              </div>
              <div className="text-[10px] text-[var(--text-tertiary)] leading-relaxed mt-1">
                {sand >= 55
                  ? 'Sand-dominated composition — typically freer-draining with lower water retention.'
                  : silt >= 55
                    ? 'Silt-dominated composition — typically moderate drainage with good moisture retention.'
                    : clay >= 40
                      ? 'Clay-rich composition — typically slower-draining with higher water retention.'
                      : 'Mixed composition — drainage and retention depend on structure and management as well as texture.'}
                {' '}SoilGrids values are modeled estimates at 250 m resolution, not laboratory measurements of this field.
              </div>
              {texture.sumValid === false && (
                <div className="mt-2 text-[10px] text-amber-500">
                  {t('agri.soil.invalidComposition', 'Composition could not be validated; texture class withheld.')}
                </div>
              )}
            </div>
          )}

          {/* Physical & chemical properties */}
          {Object.keys(properties).length > 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {propDefs.map((def) => {
                const p = properties[def.key];
                const mean = p?.statistics?.mean;
                if (!p || typeof mean !== 'number') {
                  return (
                    <div key={def.key} className="p-3 rounded-[var(--radius-sm)] bg-[var(--surface)] border border-[var(--border)]">
                      <div className="flex items-center gap-1.5 text-[11px] font-medium text-[var(--text-secondary)]">
                        <span className="inline-block w-2.5 h-2.5 rounded-full" style={{ background: def.color }} />{def.label}
                      </div>
                      <div className="text-lg font-bold text-[var(--text-disabled)] mt-1">—</div>
                      <div className="text-[9px] text-[var(--text-disabled)]">{t('agri.soil.unavailable', 'Unavailable')}</div>
                    </div>
                  );
                }
                return (
                  <div key={def.key} className="p-3 rounded-[var(--radius-sm)] bg-[var(--surface)] border border-[var(--border)]">
                    <div className="flex items-center gap-1.5 text-[11px] font-medium text-[var(--text-secondary)]">
                      <span className="inline-block w-2.5 h-2.5 rounded-full" style={{ background: def.color }} />{def.label}
                    </div>
                    <div className="text-lg font-bold tabular-nums mt-1">
                      {fmt(mean)}<span className="text-[10px] font-normal text-[var(--text-tertiary)] ml-1">{p.unit || def.unit}</span>
                    </div>
                    <div className="text-[9px] text-[var(--text-tertiary)] mt-0.5">{def.desc}</div>
                    <div className="text-[9px] text-[var(--text-disabled)] mt-1">
                      {t('agri.soil.coverage', 'Coverage')}: {fmt(p.coveragePct, 1)}% · {fmt(p.resolution, 0)} m
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Methodology disclosure */}
          <div>
            <button onClick={() => setShowMethod((v) => !v)} className="text-[10px] text-[var(--text-tertiary)] hover:text-[var(--text-secondary)] underline underline-offset-2">
              {showMethod ? t('agri.soil.hideMethod', 'Hide methodology') : t('agri.soil.showMethod', 'Methodology & provenance')}
            </button>
            {showMethod && (
              <div className="mt-2 p-3 rounded-[var(--radius-sm)] bg-black/10 text-[10px] text-[var(--text-tertiary)] leading-relaxed space-y-1">
                <div>{t('agri.soil.method1', 'Source: ISRIC SoilGrids v2.0 (250 m grid), retrieved via WCS 1.0.0 / WebDAV VRT.')}</div>
                <div>{t('agri.soil.method2', 'Values are mapped model predictions, not direct field measurements.')}</div>
                <div>{t('agri.soil.method3', 'Texture class is derived from the aggregate field-average sand/silt/clay composition using the USDA textural triangle.')}</div>
                <div>{t('agri.soil.method4', 'Coverage = valid field-intersecting pixels / total field-intersecting pixels. It is not an accuracy measure.')}</div>
                <div>{t('agri.soil.method5', 'Total nitrogen is not plant-available nitrogen. CEC and pH are not fertilizer recommendations.')}</div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function FieldSensorsSection({ field }: { field: any }) {
  const { t } = useI18n();
  const [devices, setDevices] = useState<any[]>([]);
  const [allDevices, setAllDevices] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedDevice, setSelectedDevice] = useState('');
  const [readings, setReadings] = useState<any[]>([]);

  const load = useCallback(async () => {
    setLoading(true); setError(null);
    try {
      const [fieldRes, allRes] = await Promise.all([
        fetch(`/api/field-sensors/fields/${field.id}/devices`),
        fetch('/api/field-sensors/devices'),
      ]);
      if (fieldRes.ok) { const d = await fieldRes.json(); setDevices(Array.isArray(d) ? d : (d?.devices || [])); }
      if (allRes.ok) { const d = await allRes.json(); setAllDevices(Array.isArray(d) ? d : (d?.devices || [])); }
    } catch (e: any) { setError(e?.message || 'Sensor data unavailable'); }
    finally { setLoading(false); }
  }, [field.id]);

  useEffect(() => { load(); }, [load]);

  const loadReadings = async (deviceId: string) => {
    setSelectedDevice(deviceId);
    setReadings([]);
    if (!deviceId) return;
    try {
      const res = await fetch(`/api/field-sensors/devices/${deviceId}/readings?limit=50`);
      if (res.ok) { const d = await res.json(); setReadings(Array.isArray(d) ? d : (d?.readings || [])); }
    } catch { /* optional */ }
  };

  const assign = async (deviceId: string) => {
    try {
      const res = await fetch(`/api/field-sensors/fields/${field.id}/devices/${deviceId}/assign`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({}),
      });
      if (res.ok) { await load(); }
    } catch { /* error surfaced via reload */ }
  };

  const unassign = async (deviceId: string) => {
    try {
      const res = await fetch(`/api/field-sensors/fields/${field.id}/devices/${deviceId}/unassign`, { method: 'POST' });
      if (res.ok) { await load(); setReadings([]); setSelectedDevice(''); }
    } catch { /* error surfaced via reload */ }
  };

  const fmt = (v: any) => (typeof v === 'number' && Number.isFinite(v) ? v.toFixed(2) : '—');
  const connTone = (c: string): 'mineral' | 'amber' | 'alert' | undefined => c === 'connected' ? 'mineral' : c === 'stale' ? 'amber' : c === 'offline' ? 'alert' : undefined;
  const assignedIds = new Set((devices || []).map((d: any) => d?.deviceId));
  const unassigned = (allDevices || []).filter((d: any) => !assignedIds.has(d?.id));

  return (
    <div>
      {loading && <div className="text-sm text-[var(--text-tertiary)]">{t('agri.fieldSensors.loading', 'Loading sensor network...')}</div>}
      {!loading && error && <div className="p-3 rounded-[var(--radius-sm)] bg-red-500/10 border border-red-500/30 text-xs text-red-500">{error}</div>}

      {!loading && !error && devices.length === 0 && unassigned.length === 0 && (
        <div className="p-6 text-center text-sm text-[var(--text-tertiary)]">
          {t('agri.fieldSensors.noDevices', 'No sensor devices are registered. Register a device to begin monitoring.')}
        </div>
      )}

      {!loading && !error && devices.length > 0 && (
        <div className="space-y-2 mb-4">
          {(devices || []).map((d: any) => (
            <div key={d.assignmentId} className="p-3 rounded-[var(--radius-sm)] bg-[var(--surface)] border border-[var(--border)]">
              <div className="flex items-center justify-between">
                <div>
                  <div className="font-medium text-sm">{d.name || d.deviceId}</div>
                  <div className="text-[10px] text-[var(--text-tertiary)]">{d.type || 'sensor'} · assigned {new Date(d.assignedAt).toLocaleDateString()}</div>
                </div>
                <Tag tone={connTone(d.connection)}>{d.connection}</Tag>
              </div>
              <div className="flex gap-2 mt-2">
                <Button variant="ghost" size="sm" onClick={() => loadReadings(d.deviceId)}>{t('agri.fieldSensors.viewReadings', 'View Readings')}</Button>
                <Button variant="danger" size="sm" onClick={() => unassign(d.deviceId)}>{t('agri.fieldSensors.unassign', 'Unassign')}</Button>
              </div>
            </div>
          ))}
        </div>
      )}

      {!loading && !error && unassigned.length > 0 && (
        <div className="mb-4">
          <div className="text-xs font-medium text-[var(--text-secondary)] mb-2">{t('agri.fieldSensors.assignDevice', 'Assign a device to this field')}</div>
          <div className="flex flex-wrap gap-2">
            {(unassigned || []).slice(0, 20).map((d: any) => (
              <Button key={d.id} variant="ghost" size="sm" onClick={() => assign(d.id)}>
                <Plus size={12} /> {d.name || d.id}
              </Button>
            ))}
          </div>
        </div>
      )}

      {selectedDevice && (readings || []).length > 0 && (
        <div className="mt-3">
          <div className="text-xs font-medium text-[var(--text-secondary)] mb-2">{t('agri.fieldSensors.readings', 'Recent readings')}</div>
          <div className="space-y-1 max-h-64 overflow-y-auto">
            {(readings || []).slice(0, 30).map((r: any) => (
              <div key={r.id} className="p-2 rounded bg-black/10 text-[10px] flex justify-between">
                <span className="font-mono">{JSON.stringify(r.sensors)}</span>
                <span className="text-[var(--text-tertiary)]">{new Date(r.recordedAt).toLocaleString()}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export default function AgriculturePage() {
  const { t, locale, dir } = useI18n();
  const [fields, setFields] = useState<AgriField[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedField, setSelectedField] = useState<AgriField | null>(null);
  const [tab, setTab] = useState<WorkspaceTab>('overview');

  const [showCreate, setShowCreate] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState({
    name: '', crop_type: '', crop_variety: '', lat: '', lng: '', area: '',
    planting_date: '', expected_harvest_date: '', notes: '', boundary: '',
  });
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [cropSearch, setCropSearch] = useState('');
  const [showAdvanced, setShowAdvanced] = useState(false);

  const [locQuery, setLocQuery] = useState('');
  const [locResults, setLocResults] = useState<LocationResult[]>([]);
  const [locLoading, setLocLoading] = useState(false);
  const [locError, setLocError] = useState<string | null>(null);
  const [pickedLocation, setPickedLocation] = useState<{ lat: number; lng: number; label: string } | null>(null);
  const [mapMarker, setMapMarker] = useState<[number, number] | null>(null);

  const [weather, setWeather] = useState<WeatherData | null>(null);
  const [weatherLoading, setWeatherLoading] = useState(false);
  const [weatherError, setWeatherError] = useState<string | null>(null);
  const [weatherFieldId, setWeatherFieldId] = useState<string | null>(null);
  const weatherReqRef = useRef(0);

  const [satLoading, setSatLoading] = useState(false);
  const [satError, setSatError] = useState<string | null>(null);
  const [satResults, setSatResults] = useState<any[]>([]);
  const [satDateRange, setSatDateRange] = useState({ start: '', end: '', maxCloud: '20' });

  const [products, setProducts] = useState<ProductInfo[]>([]);
  const [productsLoading, setProductsLoading] = useState(false);
  const [productsError, setProductsError] = useState<string | null>(null);
  const [selectedProductId, setSelectedProductId] = useState<string | null>(null);
  const [ndvi, setNdvi] = useState<NdviProduct | null>(null);
  const [ndviLoading, setNdviLoading] = useState(false);
  const [ndviError, setNdviError] = useState<string | null>(null);
  const [productStats, setProductStats] = useState<Record<string, NdviProduct>>({});
  const [statsLoading, setStatsLoading] = useState(false);

  const [assessment, setAssessment] = useState<any>(null);
  const [assessmentLoading, setAssessmentLoading] = useState(false);
  const [actionStates, setActionStates] = useState<Record<string, string>>(() => { try { return JSON.parse(localStorage.getItem('fdc_actions') || '{}'); } catch { return {}; } });
  const [apiAssessment, setApiAssessment] = useState<FieldAssessment | null>(null);
  const [apiAssessmentLoading, setApiAssessmentLoading] = useState(false);
  const [apiAssessmentError, setApiAssessmentError] = useState<string | null>(null);
  const [sourceHealth, setSourceHealth] = useState<any>(null);
  const [forecast, setForecast] = useState<any>(null);
  const [cropHealthFindings, setCropHealthFindings] = useState<any[]>([]);
  const [cropHealthDisclaimer, setCropHealthDisclaimer] = useState<string | null>(null);
  const [selectedCropObs, setSelectedCropObs] = useState<number | null>(null);
  const [fieldSearch, setFieldSearch] = useState('');
  const [fieldFilter, setFieldFilter] = useState<'all' | 'usable' | 'partial' | 'no-usable' | 'assessment' | 'no-assessment'>('all');
  const [seasonForecastRun, setSeasonForecastRun] = useState<any>(null);
  const [seasonForecastValues, setSeasonForecastValues] = useState<any[]>([]);
  const [annualSummaries, setAnnualSummaries] = useState<any[]>([]);
  const [simStatus, setSimStatus] = useState<any>(null);
  const [simResult, setSimResult] = useState<any>(null);
  const [simBusy, setSimBusy] = useState(false);
  const [forecastBusy, setForecastBusy] = useState(false);
  const assessmentVersionRef = useRef<string | null>(null);

  const [chat, setChat] = useState<ChatMessage[]>([]);
  const [chatInput, setChatInput] = useState('');
  const [chatBusy, setChatBusy] = useState(false);
  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const reportSectionRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => { loadFields(); }, []);
  useEffect(() => {
    if (!selectedField) {
      setProducts([]); setWeather(null); setWeatherFieldId(null); setProductStats({}); setNdvi(null); setAssessment(null);
      return;
    }
    loadProducts(selectedField.id);
    loadWeather(selectedField);
    loadAssessment(selectedField.id);
    // Fetch authoritative server assessment + source health + forecast (single source of truth)
    let cancelled = false;
    setApiAssessment(null); setApiAssessmentError(null); setApiAssessmentLoading(true);
    setSourceHealth(null); setForecast(null);
    setSeasonForecastRun(null); setSeasonForecastValues([]); setAnnualSummaries([]); setSimStatus(null); setSimResult(null);
    apiClient.get<FieldAssessment>(`/agriculture/fields/${selectedField.id}/assessment`)
      .then(d => { if (!cancelled) { setApiAssessment(d); setApiAssessmentError(null); } })
      .catch((e: any) => {
        // 404 = no published assessment yet (background generation pending),
        // which is a normal state, not a request failure.
        if (!cancelled) setApiAssessmentError(String(e?.message || '').includes('404') ? 'pending' : 'unavailable');
      })
      .finally(() => { if (!cancelled) setApiAssessmentLoading(false); });
    apiClient.getAgriSourceHealth(selectedField.id).then(d => { if (!cancelled) setSourceHealth(d); }).catch(() => {});
    apiClient.getAgriForecast(selectedField.id).then(d => { if (!cancelled) setForecast(d); }).catch(() => {});
    apiClient.get<any>(`/agriculture/fields/${selectedField.id}/crop-health`).then(d => {
      if (!cancelled) { setCropHealthFindings(d?.findings || []); setCropHealthDisclaimer(d?.disclaimer || null); }
    }).catch(() => {});
    apiClient.get<any>(`/agriculture/fields/${selectedField.id}/annual`).then(d => { if (!cancelled) setAnnualSummaries(d?.summaries || []); }).catch(() => {});
    apiClient.get<any>(`/agriculture/fields/${selectedField.id}/crop-sim/status`).then(d => { if (!cancelled) setSimStatus(d); }).catch(() => {});
    apiClient.get<any>(`/agriculture/forecasts`).then(d => {
      if (cancelled) return;
      const mine = (Array.isArray(d) ? d : []).filter((r: any) => r.field_id === selectedField.id);
      const latest = mine[0] || null;
      setSeasonForecastRun(latest); setSeasonForecastValues([]);
      if (latest) apiClient.get<any>(`/agriculture/forecasts/${latest.id}`).then(v => { if (!cancelled) setSeasonForecastValues(v?.values || []); }).catch(() => {});
    }).catch(() => {});
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedField?.id]);

  // Poll for assessment version changes (every 30s)
  useEffect(() => {
    if (!selectedField) return;
    let cancelled = false;
    const poll = async () => {
      try {
        const v = await apiClient.get<any>(`/agriculture/fields/${selectedField.id}/assessment-version`);
        if (cancelled) return;
        if (assessmentVersionRef.current && assessmentVersionRef.current !== v.version) {
          // New version available — re-fetch assessment
          const a = await apiClient.get<FieldAssessment>(`/agriculture/fields/${selectedField.id}/assessment`);
          if (!cancelled) { setApiAssessment(a); setApiAssessmentError(null); }
          apiClient.getAgriSourceHealth(selectedField.id).then(d => { if (!cancelled) setSourceHealth(d); }).catch(() => {});
        }
        if (!cancelled) assessmentVersionRef.current = v.version;
      } catch { /* ignore polling errors */ }
    };
    const interval = setInterval(poll, 30000);
    poll(); // initial check
    return () => { cancelled = true; clearInterval(interval); };
  }, [selectedField?.id]);
  useEffect(() => { setChat([]); setChatInput(''); }, [selectedField?.id]);
  useEffect(() => { chatEndRef.current?.scrollIntoView({ behavior: 'smooth' }); }, [chat, chatBusy]);

  async function runSeasonForecast() {
    if (!selectedField || forecastBusy) return;
    setForecastBusy(true);
    try {
      const r = await apiClient.post<any>(`/agriculture/fields/${selectedField.id}/forecast/run`, {});
      setSeasonForecastRun({ id: r.runId, field_id: selectedField.id });
      const v = await apiClient.get<any>(`/agriculture/forecasts/${r.runId}`);
      setSeasonForecastValues(v?.values || []);
    } catch { /* keep the honest empty/unavailable state */ }
    finally { setForecastBusy(false); }
  }

  async function runCropSim() {
    if (!selectedField || simBusy) return;
    setSimBusy(true);
    try {
      const r = await apiClient.post<any>(`/agriculture/fields/${selectedField.id}/crop-sim/run`, {});
      setSimResult(r);
      try { setSimStatus(await apiClient.get<any>(`/agriculture/fields/${selectedField.id}/crop-sim/status`)); } catch { /* ignore */ }
    } catch (e: any) {
      setSimResult({ status: 'failed', outputs: { error: String(e?.message || 'run failed') } });
    }
    finally { setSimBusy(false); }
  }

  async function loadFields() {
    setLoading(true); setError(null);
    try {
      const data = await apiClient.get<any[]>('/agriculture/fields');
      const list = Array.isArray(data) ? data : [];
      setFields(list);
      // Deep link context: #/agriculture?field=<id> (from the Atlas)
      const hashQuery = window.location.hash.split('?')[1] || '';
      const wanted = new URLSearchParams(hashQuery).get('field');
      if (wanted) {
        const match = list.find(f => f.id === wanted);
        if (match) setSelectedField(match);
      }
    } catch (e: any) { setError(e?.message || 'Failed to load fields'); }
    finally { setLoading(false); }
  }

  function openCreate() {
    setEditingId(null);
    setForm({ name: '', crop_type: '', crop_variety: '', lat: '', lng: '', area: '', planting_date: '', expected_harvest_date: '', notes: '', boundary: '' });
    setFormError(null); setPickedLocation(null); setMapMarker(null); setCropSearch(''); setShowAdvanced(false); setShowCreate(true);
  }

  function openEdit(field: AgriField) {
    setEditingId(field.id);
    const center = fieldCenter(field);
    setForm({
      name: field.name, crop_type: field.crop_type || '', crop_variety: field.crop_variety || '',
      lat: center ? String(center[0]) : '', lng: center ? String(center[1]) : '',
      area: field.area_hectares ? String(Number(field.area_hectares)) : '',
      planting_date: field.planting_date || '', expected_harvest_date: field.expected_harvest_date || '',
      notes: '', boundary: '',
    });
    setFormError(null); setPickedLocation(null); setMapMarker(center); setCropSearch(''); setShowAdvanced(false); setShowCreate(true);
  }

  async function searchLocation() {
    const q = locQuery.trim();
    if (q.length < 2) { setLocError(t('agriculture.enterTwoChars', 'Enter at least two characters')); return; }
    setLocLoading(true); setLocError(null); setLocResults([]);
    try {
      const url = `https://nominatim.openstreetmap.org/search?format=json&limit=5&accept-language=en&q=${encodeURIComponent(q)}`;
      const resp = await fetch(url, { headers: { Accept: 'application/json' } });
      if (!resp.ok) throw new Error(`Geocoder returned ${resp.status}`);
      const data = await resp.json();
      if (!Array.isArray(data) || data.length === 0) setLocError(t('agriculture.noLocations', 'No locations found. Try a different search.'));
      else setLocResults(data.map((d: any) => ({ lat: parseFloat(d.lat), lon: parseFloat(d.lon), display_name: d.display_name })));
    } catch (e: any) { setLocError(t('agriculture.locationUnavailable', 'Location search is unavailable')); }
    finally { setLocLoading(false); }
  }

  function pickLocation(r: LocationResult) {
    setForm(f => ({ ...f, lat: String(r.lat), lng: String(r.lon) }));
    setPickedLocation({ lat: r.lat, lng: r.lon, label: r.display_name });
    setMapMarker([r.lat, r.lon]); setLocResults([]); setLocQuery(r.display_name);
  }

  function handleMapPick(lat: number, lng: number) {
    if (!showCreate) return;
    setForm(f => ({ ...f, lat: lat.toFixed(6), lng: lng.toFixed(6) }));
    setMapMarker([lat, lng]);
    setPickedLocation({ lat, lng, label: t('agriculture.pinnedOnMap', 'Pinned on map') });
  }

  async function saveField() {
    setFormError(null);
    const name = form.name.trim();
    if (!name) { setFormError(t('agriculture.nameRequired', 'Field name is required')); return; }
    if (!form.crop_type) { setFormError(t('agriculture.cropRequired', 'Select a crop')); return; }
    const lat = parseFloat(form.lat), lng = parseFloat(form.lng);
    if (!isValidLat(lat) || !isValidLng(lng)) { setFormError(t('agriculture.coordsRequired', 'Valid latitude and longitude are required')); return; }
    const area = parseFloat(form.area);
    if (!Number.isFinite(area) || area <= 0) { setFormError(t('agriculture.areaRequired', 'Enter a field area greater than 0 hectares')); return; }

    let boundary: any = null;
    if (form.boundary.trim()) {
      try {
        boundary = JSON.parse(form.boundary);
        if (boundary?.type !== 'Polygon' || !Array.isArray(boundary?.coordinates?.[0]) || boundary.coordinates[0].length < 4) {
          setFormError(t('agriculture.boundaryInvalid', 'Boundary must be a closed Polygon')); return;
        }
      } catch { setFormError(t('agriculture.boundaryNotJson', 'Boundary GeoJSON is not valid JSON')); return; }
    } else {
      boundary = generateSquarePolygon(lat, lng, area);
    }

    setSaving(true);
    try {
      if (editingId) {
        await apiClient.put(`/agriculture/fields/${editingId}`, { name, crop_type: form.crop_type, crop_variety: form.crop_variety || null });
      } else {
        const id = `field-${(globalThis.crypto?.randomUUID?.() || Date.now().toString(36))}`;
        await apiClient.post('/agriculture/fields', {
          id, name, boundary_geojson: boundary, crop_type: form.crop_type, crop_variety: form.crop_variety || null,
          metadata: {
            center_lat: lat, center_lng: lng, approximate_boundary: !form.boundary.trim(),
            notes: form.notes || null, planting_date: form.planting_date || null, expected_harvest_date: form.expected_harvest_date || null,
          },
        });
      }
      setShowCreate(false); setMapMarker(null);
      await loadFields();
      if (editingId) {
        const updated = await apiClient.get<any>(`/agriculture/fields/${editingId}`).catch(() => null);
        if (updated) setSelectedField(updated);
      }
    } catch (e: any) { setFormError(e?.message || t('agriculture.saveFailed', 'Failed to save field')); }
    finally { setSaving(false); }
  }

  async function deleteField(id: string) {
    if (!confirm(t('agriculture.deleteConfirm', 'Delete this field?'))) return;
    try {
      await apiClient.delete(`/agriculture/fields/${id}`);
      if (selectedField?.id === id) setSelectedField(null);
      await loadFields();
    } catch (e: any) { setError(e?.message || t('agriculture.deleteFailed', 'Failed to delete field')); }
  }

  async function loadProducts(fieldId: string) {
    setProductsLoading(true); setProductsError(null); setProducts([]); setSelectedProductId(null); setNdvi(null); setProductStats({});
    try {
      const data = await apiClient.get<any[]>(`/agriculture/fields/${fieldId}/products`);
      const list = Array.isArray(data) ? data : [];
      setProducts(list);
      if (list.length > 0) setSelectedProductId(list[0].id);
      if (list.length > 0) loadAllStats(list);
    } catch (e: any) { setProductsError(e?.message || t('agriculture.productsError', 'Failed to load products')); }
    finally { setProductsLoading(false); }
  }

  // Load NDVI stats for every product (stats-only, lightweight) for temporal comparison.
  async function loadAllStats(list: ProductInfo[]) {
    setStatsLoading(true);
    try {
      const entries = await Promise.all(list.map(async p => {
        try {
          const data = await apiClient.get<any>(`/agriculture/satellite/products/${p.id}/png?statsOnly=1`);
          return [p.id, data] as [string, NdviProduct];
        } catch { return [p.id, {}] as [string, NdviProduct]; }
      }));
      setProductStats(Object.fromEntries(entries));
    } finally { setStatsLoading(false); }
  }

  async function loadWeather(field: AgriField) {
    const center = fieldCenter(field);
    const reqId = ++weatherReqRef.current;
    setWeatherFieldId(field.id);
    if (!center || !isValidLat(center[0]) || !isValidLng(center[1])) {
      setWeather(null); setWeatherError(t('agriculture.weatherNoLocation', 'No valid field location')); setWeatherLoading(false); return;
    }
    setWeatherLoading(true); setWeatherError(null); setWeather(null);
    try {
      const [lat, lng] = center;
      const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}` +
        `&current=temperature_2m,relative_humidity_2m,apparent_temperature,precipitation,weather_code,wind_speed_10m` +
        `&daily=temperature_2m_max,temperature_2m_min,precipitation_sum,weather_code,et0_fao_evapotranspiration,shortwave_radiation_sum` +
        `&hourly=soil_temperature_0cm,soil_moisture_0_to_1cm&timezone=auto&forecast_days=7`;
      const resp = await fetch(url);
      if (!resp.ok) throw new Error(`Weather provider returned ${resp.status}`);
      const data = await resp.json();
      if (reqId !== weatherReqRef.current) return;
      setWeather(data);
    } catch (e: any) {
      if (reqId !== weatherReqRef.current) return;
      setWeatherError(t('agriculture.weatherError', 'Weather data could not be loaded'));
    } finally { if (reqId === weatherReqRef.current) setWeatherLoading(false); }
  }

  async function loadAssessment(fieldId: string) {
    setAssessmentLoading(true);
    setAssessment(null);
    try {
      const data = await apiClient.get<any>(`/agriculture/fields/${fieldId}/assessment`);
      setAssessment(data);
    } catch { setAssessment(null); }
    finally { setAssessmentLoading(false); }
  }

  async function searchSatellite() {
    if (!selectedField?.id) return;
    setSatLoading(true); setSatError(null); setSatResults([]);
    try {
      const params = new URLSearchParams({
        fieldId: selectedField.id,
        startDate: satDateRange.start || '2024-01-01',
        endDate: satDateRange.end || '2024-12-31',
        maxCloud: satDateRange.maxCloud || '20',
      });
      const data = await apiClient.get<any>(`/agriculture/satellite/search?${params}`);
      setSatResults(Array.isArray(data?.acquisitions) ? data.acquisitions : []);
      if (data?.error && (!data.acquisitions || data.acquisitions.length === 0)) setSatError(data.error);
    } catch (e: any) { setSatError(e?.message || t('agriculture.satelliteFailed', 'Satellite search failed')); }
    finally { setSatLoading(false); }
  }

  async function loadNDVI(productId: string) {
    setNdviLoading(true); setNdviError(null); setNdvi(null);
    try {
      const data = await apiClient.get<any>(`/agriculture/satellite/products/${productId}/png`);
      setNdvi(data);
    } catch (e: any) { setNdviError(e?.message || t('agriculture.ndviError', 'Failed to load NDVI raster')); }
    finally { setNdviLoading(false); }
  }

  const report = useMemo(() => {
    if (!selectedField) return null;
    return buildFieldReport({ field: selectedField, weather, products, productStats, t, locale });
  }, [selectedField, weather, products, productStats, locale, t]);

  function askQuestion(q: string) {
    const question = q.trim();
    if (!question || !selectedField || !report) return;
    setChat(c => [...c, { role: 'user', text: question }]);
    setChatInput('');
    setChatBusy(true);
    // Rule-based, synchronous but shown with a brief thinking state for UX honesty.
    setTimeout(() => {
      try {
        const answer = answerQuestion({ question, report, field: selectedField, t, locale });
        setChat(c => [...c, { role: 'assistant', answer }]);
      } catch {
        setChat(c => [...c, { role: 'assistant', text: t('agriculture.assistant.failed', 'The request failed. Please try again.') }]);
      } finally { setChatBusy(false); }
    }, 350);
  }

  const selectedCenter = selectedField ? fieldCenter(selectedField) : null;
  const mapCenter: [number, number] = mapMarker || selectedCenter || [30.5, 31.5];

  const filteredCrops = useMemo(() => {
    const q = cropSearch.trim().toLowerCase();
    return CROPS.filter(c => !q || c.label.toLowerCase().includes(q) || c.labelAr.includes(q) || c.id.includes(q));
  }, [cropSearch]);

  const ndviTrendData = useMemo(() => {
    if (!report?.temporal) return [];
    return report.temporal.points.map(p => ({ name: p.periodLabel, mean: p.mean, validPct: p.validPct }));
  }, [report]);

  // Crop health timeline from real products + stats (chronological ascending)
  const cropTimeline = useMemo(() => {
    return [...products]
      .sort((a, b) => (Date.parse(a.observedAt || '') || 0) - (Date.parse(b.observedAt || '') || 0))
      .map(p => {
        const s = productStats[p.id]?.stats;
        const total = s?.valid_pixels != null && s?.total_pixels ? (s.valid_pixels / s.total_pixels) * 100 : null;
        return { id: p.id, date: p.observedAt, mean: s?.mean ?? null, median: s?.median ?? null, valid: s?.valid_pixels ?? null, coverage: total, resolution: p.resolution };
      });
  }, [products, productStats]);

  const cropLatest = cropTimeline.length ? cropTimeline[cropTimeline.length - 1] : null;
  const cropPrev = cropTimeline.length >= 2 ? cropTimeline[cropTimeline.length - 2] : null;
  const cropDelta = cropLatest?.mean != null && cropPrev?.mean != null ? cropLatest.mean - cropPrev.mean : null;
  const cropBaseline = useMemo(() => {
    const prevMeans = cropTimeline.slice(0, -1).map(p => p.mean).filter((m): m is number => m != null);
    if (prevMeans.length < 2) return null;
    const sorted = [...prevMeans].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  }, [cropTimeline]);

  const filteredFields = fields.filter(f => {
    const q = fieldSearch.trim().toLowerCase();
    const matchesSearch = !q || f.name.toLowerCase().includes(q) || (f.crop_type || '').toLowerCase().includes(q) || f.id.toLowerCase().includes(q);
    if (!matchesSearch) return false;
    if (fieldFilter === 'all') return true;
    if (fieldFilter === 'usable') return f.latest_ndvi_quality === 'usable';
    if (fieldFilter === 'partial') return f.latest_ndvi_quality === 'partial';
    if (fieldFilter === 'no-usable') return f.latest_ndvi_mean == null;
    if (fieldFilter === 'assessment') return !!f.has_assessment;
    if (fieldFilter === 'no-assessment') return !f.has_assessment;
    return true;
  });

  const forecastData = useMemo(() => {
    if (!weather?.daily?.time) return [];
    return weather.daily.time.slice(0, 7).map((d, i) => ({
      name: new Date(d).toLocaleDateString(locale === 'ar' ? 'ar-EG' : 'en-GB', { weekday: 'short' }),
      max: weather.daily!.temperature_2m_max[i],
      min: weather.daily!.temperature_2m_min[i],
    }));
  }, [weather, locale]);

  if (loading) return <LoadingState label={t('agriculture.loading', 'Loading agricultural data...')} />;

  const suggested: { key: string; q: string }[] = [
    { key: 'ndvi', q: t('agriculture.assistant.suggest.ndvi', 'What does the NDVI value mean?') },
    { key: 'recent', q: t('agriculture.assistant.suggest.recent', 'Is the vegetation information recent?') },
    { key: 'weather', q: t('agriculture.assistant.suggest.weather', 'What weather is expected over the next seven days?') },
    { key: 'soil', q: t('agriculture.assistant.suggest.soil', 'What soil information is available?') },
    { key: 'missing', q: t('agriculture.assistant.suggest.missing', 'What information is still missing?') },
    { key: 'change', q: t('agriculture.assistant.suggest.change', 'How did vegetation change between observations?') },
    { key: 'next', q: t('agriculture.assistant.suggest.next', 'What should I investigate next?') },
    { key: 'summary', q: t('agriculture.assistant.suggest.summary', 'Explain the current field analysis in simpler language') },
  ];

  return (
    <div dir={dir} className="agriculture-page mx-auto max-w-[1500px]">
      {selectedField && !showCreate ? (
        <PageBar
          eyebrow={t('nav.agriculture', 'Agriculture')}
          title={selectedField.name}
          context={
            <span className="flex flex-wrap items-center gap-2.5">
              <span>{cropLabel(selectedField.crop_type || selectedField.current_crop, locale)}</span>
              {selectedField.area_hectares ? <span className="num">{Number(selectedField.area_hectares).toFixed(2)} ha</span> : null}
              {selectedField.planting_date ? <span>{t('agriculture.plantingDate', 'Planting Date')}: {fmtDate(selectedField.planting_date, locale)}</span> : null}
            </span>
          }
          actions={
            <>
              <Button variant="ghost" size="sm" onClick={() => setSelectedField(null)}>{t('agriculture.allFields', 'All fields')}</Button>
              <a className="btn btn-sm btn-ghost" href={`#/atlas?field=${encodeURIComponent(selectedField.id)}`}>{t('agriculture.viewInAtlas', 'View in Atlas')}</a>
              <Button size="sm" variant="primary" onClick={() => openEdit(selectedField)}><Pencil size={13} /> {t('agriculture.edit', 'Edit')}</Button>
            </>
          }
          tabs={
            <TabBar
              label={t('agriculture.workspaceTabs', 'Field sections')}
              current={tab}
              onSelect={(id) => setTab(id as WorkspaceTab)}
              items={WORKSPACE_TABS.map(([id, label]) => ({ id, label }))}
            />
          }
        />
      ) : (
        <PageBar
          eyebrow="Monitoring"
          title={t('agriculture.title', 'Agriculture Intelligence')}
          context={<span>{t('agriculture.subtitle', 'Satellite-based agricultural monitoring and crop analysis')}</span>}
          actions={
            <Button variant="primary" onClick={showCreate ? () => setShowCreate(false) : openCreate}>
              {showCreate ? <X size={14} /> : <Plus size={14} />} {showCreate ? t('agriculture.close', 'Close') : t('agriculture.addField', 'Add Field')}
            </Button>
          }
        />
      )}

      <PageIntro
        question={selectedField && !showCreate
          ? 'Is this field healthy, what changed, and what should you do next?'
          : 'Which field needs attention, and what is the evidence behind its status?'}
        detail={selectedField && !showCreate
          ? 'Work through the tabs in order: Overview for the latest signal, Assessment for the recommendation, then Crop Health, Soil, Water, and Weather for evidence. Values are shown as measured, satellite-derived, or modeled where the source provides that.'
          : 'Select a field to see its latest vegetation, soil, water, weather, and field assessment. If you have no fields yet, add one to start monitoring.'}
        next={selectedField && !showCreate
          ? [
              { label: 'Compare on map', to: `/atlas?field=${encodeURIComponent(selectedField.id)}` },
              { label: 'See area context', to: '/explorer' },
              { label: 'Check alerts', to: '/alerts' },
            ]
          : [
              { label: 'Investigate a location first', to: '/explorer' },
              { label: 'View domain evidence', to: '/observatory' },
            ]}
      />

      {error && (
        <Callout tone="bad" className="mt-4">
          <div className="flex items-center justify-between gap-4">
            <span className="text-sm">{error}</span>
            <button type="button" className="text-xs text-ink-3 hover:text-ink" onClick={() => setError(null)}>{t('agriculture.close', 'Close')}</button>
          </div>
        </Callout>
      )}

      {showCreate ? (
        /* ---------- registration / edit workspace (reference FieldNew) ---------- */
        <div className="mt-6 grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_420px]">
          <div className="order-2 min-w-0 lg:order-1">
            <div className="overflow-hidden rounded-[8px] border border-line" style={{ height: 560 }}>
              <MapContainer center={mapCenter} zoom={12} className="h-full w-full" scrollWheelZoom={true}>
                <TileLayer url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" attribution='&copy; OpenStreetMap' />
                <MapClickCatcher active={showCreate} onPick={handleMapPick} />
                {fields.map(field => {
                  const coords = geoJsonToLatLngs(field.boundary_geojson);
                  if (coords.length === 0) return null;
                  return (
                    <Polygon key={field.id} positions={coords}
                      pathOptions={{ color: selectedField?.id === field.id ? '#10b981' : '#6366f1', fillColor: selectedField?.id === field.id ? '#10b981' : '#6366f1', fillOpacity: 0.2, weight: 2 }}
                      eventHandlers={{ click: () => { setSelectedField(field); setMapMarker(null); } }} />
                  );
                })}
                {mapMarker && (
                  <Marker position={mapMarker} icon={L.divIcon({ className: '', html: '<div style="background:#10b981;width:14px;height:14px;border-radius:50%;border:2px solid #fff;box-shadow:0 0 4px rgba(0,0,0,.5)"></div>', iconSize: [14, 14] })}>
                    <Popup>{showCreate ? t('agriculture.newFieldLocation', 'New field location') : t('agriculture.fieldCentre', 'Field centre')}</Popup>
                  </Marker>
                )}
                {selectedCenter && !mapMarker && !showCreate && (
                  <Marker position={selectedCenter} icon={L.divIcon({ className: '', html: '<div style="background:#10b981;width:14px;height:14px;border-radius:50%;border:2px solid #fff;box-shadow:0 0 4px rgba(0,0,0,.5)"></div>', iconSize: [14, 14] })}>
                    <Popup>{selectedField?.name}</Popup>
                  </Marker>
                )}
              </MapContainer>
            </div>
            <div className="mt-2 flex items-center gap-1.5 text-xs text-ink-3">
              <MapPin size={12} /> {t('agriculture.mapPickHint', 'Click the map to set the field location.')}
            </div>
          </div>

          <aside className="order-1 min-w-0 lg:order-2">
            <div className="rounded-[8px] border border-line bg-surface p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-lg font-medium text-ink">
                  <Sprout size={18} /> {editingId ? t('agriculture.editField', 'Edit Field') : t('agriculture.newField', 'Register New Field')}
                </div>
                <Tag tone="accent">{editingId ? t('agriculture.edit', 'Edit') : t('agriculture.addField', 'Add Field')}</Tag>
              </div>

              <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
                <TextField label={`${t('agriculture.fieldName', 'Field Name')} *`} value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} placeholder={locale === 'ar' ? 'مثال: الحقل الشمالي' : 'e.g. North Plot'} />
                <TextField label={t('agriculture.variety', 'Variety')} value={form.crop_variety} onChange={e => setForm({ ...form, crop_variety: e.target.value })} placeholder={t('agriculture.notes', 'Optional')} />
              </div>

              <div className="mt-4">
                <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-sm text-ink-2">{t('agriculture.crop', 'Crop')} *</span>
                  {form.crop_type && (
                    <Tag tone="mineral"><Check size={11} /> {t('agriculture.cropSelected', 'Selected')}: {cropLabel(form.crop_type, locale)}</Tag>
                  )}
                </div>
                <SearchField label={t('agriculture.searchCrops', 'Search crops...')} placeholder={t('agriculture.searchCrops', 'Search crops...')} value={cropSearch} onChange={setCropSearch} />
                <div className="mt-2 max-h-[180px] space-y-2 overflow-y-auto rounded-[6px] border border-line p-2">
                  {CROP_CATEGORIES.map(cat => {
                    const catCrops = filteredCrops.filter(c => c.category === cat.en);
                    if (catCrops.length === 0) return null;
                    return (
                      <div key={cat.en}>
                        <div className="mb-1 px-1 text-[10px] font-semibold uppercase tracking-wider text-ink-3">{categoryLabel(cat.en, locale)}</div>
                        <div className="grid grid-cols-2 gap-1.5 md:grid-cols-3">
                          {catCrops.map(crop => (
                            <button key={crop.id} onClick={() => setForm({ ...form, crop_type: crop.id })}
                              className={`rounded-[6px] border px-2.5 py-1.5 text-start text-xs transition-all ${form.crop_type === crop.id ? 'border-accent bg-wash text-accent-text' : 'border-line text-ink-2 hover:border-line-2 hover:text-ink'}`}>
                              {locale === 'ar' ? crop.labelAr : crop.label}
                            </button>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                  {filteredCrops.length === 0 && <div className="py-4 text-center text-xs text-ink-3">{t('agriculture.noCropsMatch', 'No crops match your search')}</div>}
                </div>
              </div>

              <div className="mt-4">
                <div className="mb-1.5 text-sm text-ink-2">{t('agriculture.location', 'Location')}</div>
                <div className="flex gap-2">
                  <SearchField className="min-w-0 flex-1" label={t('agriculture.location', 'Location')} placeholder={t('agriculture.locationPlaceholder', 'Search a city or place')} value={locQuery} onChange={setLocQuery} />
                  <Button onClick={searchLocation} disabled={locLoading}>{locLoading ? '…' : t('agriculture.search', 'Search')}</Button>
                </div>
                {locError && <div className="mt-1 text-xs text-[var(--ds-alert)]">{locError}</div>}
                {locResults.length > 0 && (
                  <div className="mt-1.5 max-h-[160px] overflow-y-auto rounded-[6px] border border-line">
                    {locResults.map((r, i) => (
                      <button key={i} onClick={() => pickLocation(r)} className="block w-full border-b border-line px-3 py-2 text-start text-xs last:border-0 hover:bg-hover">
                        <div className="text-ink-2">{r.display_name}</div>
                        <div className="text-[10px] text-ink-3" dir="ltr">{r.lat.toFixed(5)}, {r.lon.toFixed(5)}</div>
                      </button>
                    ))}
                  </div>
                )}
                {pickedLocation && (
                  <div className="mt-1.5 flex items-center gap-1 text-xs text-[var(--ds-mineral)]"><MapPin size={12} /> {pickedLocation.label} <span dir="ltr">({pickedLocation.lat.toFixed(5)}, {pickedLocation.lng.toFixed(5)})</span></div>
                )}
              </div>

              <div className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-4">
                <TextField label={`${t('agriculture.latitude', 'Latitude')} *`} type="number" step="any" dir="ltr" value={form.lat} onChange={e => setForm({ ...form, lat: e.target.value })} placeholder="-90..90" />
                <TextField label={`${t('agriculture.longitude', 'Longitude')} *`} type="number" step="any" dir="ltr" value={form.lng} onChange={e => setForm({ ...form, lng: e.target.value })} placeholder="-180..180" />
                <TextField label={`${t('agriculture.areaHa', 'Area (ha)')} *`} type="number" step="any" min="0" dir="ltr" value={form.area} onChange={e => setForm({ ...form, area: e.target.value })} placeholder="2.5" />
                <TextField label={t('agriculture.plantingDate', 'Planting Date')} type="date" lang={locale} value={form.planting_date} onChange={e => setForm({ ...form, planting_date: e.target.value })} />
                <TextField label={t('agriculture.expectedHarvest', 'Expected Harvest')} type="date" lang={locale} value={form.expected_harvest_date} onChange={e => setForm({ ...form, expected_harvest_date: e.target.value })} />
                <TextField className="col-span-2 md:col-span-2" label={t('agriculture.notes', 'Notes')} value={form.notes} onChange={e => setForm({ ...form, notes: e.target.value })} placeholder={t('agriculture.notes', 'Optional')} />
              </div>

              {!editingId && (
                <div className="mt-4 border-t border-line pt-3">
                  <button type="button" className="text-xs text-ink-3 hover:text-ink" onClick={() => setShowAdvanced(!showAdvanced)}>
                    {showAdvanced ? t('agriculture.hideAdvanced', 'Hide advanced boundary options') : t('agriculture.advancedBoundary', 'Show advanced boundary options')}
                  </button>
                  {showAdvanced && (
                    <div className="mt-2">
                      <label className="mb-1 block text-[10px] uppercase text-ink-3">{t('agriculture.boundaryLabel', 'Boundary GeoJSON (optional)')}</label>
                      <textarea value={form.boundary} onChange={e => setForm({ ...form, boundary: e.target.value })}
                        placeholder='{"type":"Polygon","coordinates":[[[lng,lat],...]]}' dir="ltr"
                        className="input h-20 w-full font-mono text-sm" />
                      <div className="mt-1 text-[10px] text-ink-3">{t('agriculture.boundaryHint', 'If left empty, an approximate square is generated.')}</div>
                    </div>
                  )}
                </div>
              )}

              {formError && <Callout tone="bad" className="mt-4">{formError}</Callout>}

              <div className="mt-5 flex flex-wrap gap-2">
                <Button variant="primary" onClick={saveField} disabled={saving}>
                  {saving ? t('agriculture.saving', 'Saving...') : editingId ? t('agriculture.saveChanges', 'Save Changes') : t('agriculture.createField', 'Create Field')}
                </Button>
                <Button variant="ghost" onClick={() => setShowCreate(false)}>{t('agriculture.cancel', 'Cancel')}</Button>
              </div>
            </div>
          </aside>
        </div>
      ) : selectedField ? (
        /* ---------- field workspace (reference Field page) ---------- */
        <div className="mt-6">
          <div key={tab} className="anim-fade">

            {tab === 'overview' && (
              <div className="grid items-start gap-x-16 gap-y-10 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
                <div className="min-w-0">
                  {(() => {
                    const outline = geoJsonToLatLngs(selectedField.boundary_geojson);
                    return outline.length >= 3 && selectedCenter ? (
                      <div className="overflow-hidden rounded-lg border border-line" style={{ height: 'min(420px, 52dvh)', minHeight: 280 }}>
                        <MapContainer center={selectedCenter} zoom={12} className="h-full w-full" scrollWheelZoom={true} attributionControl={true}>
                          <TileLayer url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" attribution='&copy; OpenStreetMap' />
                          <Polygon positions={outline} pathOptions={{ color: '#10b981', fillColor: '#10b981', fillOpacity: 0.25, weight: 2, dashArray: '6 4' }} />
                          <Marker position={selectedCenter} icon={L.divIcon({ className: '', html: '<div style="background:#10b981;width:14px;height:14px;border-radius:50%;border:2px solid #fff;box-shadow:0 0 4px rgba(0,0,0,.5)"></div>', iconSize: [14, 14] })}>
                            <Popup><span dir="ltr">{selectedCenter[0].toFixed(5)}, {selectedCenter[1].toFixed(5)}</span></Popup>
                          </Marker>
                          <FitBoundsOnce coords={outline} />
                        </MapContainer>
                      </div>
                    ) : (
                      <div className="grid h-[min(420px,52dvh)] min-h-[280px] place-items-center rounded-lg bg-deep p-6">
                        <FieldOutline coords={outline} size={320} className="h-auto max-w-full" />
                      </div>
                    );
                  })()}
                  <div className="mt-4 flex flex-wrap items-end justify-between gap-4">
                    <div>
                      <div className="num text-4xl leading-none text-ink" style={{ fontWeight: 340 }}>
                        {cropLatest?.mean != null ? cropLatest.mean.toFixed(2) : '—'}
                      </div>
                      <div className="num mt-1.5 text-sm text-ink-3">
                        {cropLatest?.date
                          ? `${t('agri.crop.latestObs', 'Latest observation')} · ${fmtDate(cropLatest.date, locale)}`
                          : t('agri.crop.noProducts', 'No satellite vegetation observations for this field yet.')}
                      </div>
                    </div>
                    {cropLatest && <QualityBadge pct={cropLatest.coverage != null ? Number(cropLatest.coverage) : null} />}
                  </div>
                </div>

                <div className="min-w-0 lg:pt-3">
                  <div className="flex flex-wrap items-center gap-2">
                    {apiAssessment ? (
                      <Tag tone="accent">{t(`agriculture.status.${apiAssessment.status}`, apiAssessment.status)}</Tag>
                    ) : (
                      <Tag>{apiAssessmentLoading ? t('agriculture.assistant.thinking', 'Analyzing field data...') : t('agriculture.notPublished', 'Not published yet')}</Tag>
                    )}
                    {apiAssessment && <Tag>{t('fdc.confidence', 'Confidence')}: {t(`agri.confidence.${apiAssessment.confidence}`, apiAssessment.confidence)}</Tag>}
                    {apiAssessment && <Tag>{t('fdc.dataCompleteness', 'Data completeness')}: {apiAssessment.completeness}%</Tag>}
                  </div>

                  <h2 className="mt-2 text-[2rem] leading-[1.18] text-ink" style={{ fontWeight: 430 }}>
                    {cropLatest?.mean != null
                      ? (cropDelta != null && Math.abs(cropDelta) > 0.05
                        ? (cropDelta > 0 ? `Green cover rose by ${Math.abs(cropDelta).toFixed(2)}` : `Green cover fell by ${Math.abs(cropDelta).toFixed(2)}`)
                        : `Green cover is ${cropLatest.mean.toFixed(2)}`)
                      : 'No usable vegetation observation yet'}
                  </h2>
                  <p className="mt-3 max-w-[60ch] text-md text-ink-2">
                    {apiAssessment?.summary || (apiAssessmentLoading
                      ? t('agriculture.assistant.thinking', 'Analyzing field data...')
                      : t('agriculture.assistant.pending', 'No published assessment yet. Satellite processing and assessment generation run automatically in the background; this section updates when a new version is published.'))}
                  </p>
                  <Button variant="primary" className="mt-5" onClick={() => setTab('assessment')}>{t('agriculture.openAssessment', 'Open the assessment')}</Button>

                  <Facts className="mt-8 text-base" items={[
                    [t('agriculture.crop', 'Crop'), cropLabel(selectedField.crop_type || selectedField.current_crop, locale)],
                    [t('agriculture.areaHa', 'Area (ha)'), selectedField.area_hectares ? `${Number(selectedField.area_hectares).toFixed(2)} ha` : '—'],
                    [t('agriculture.variety', 'Variety'), selectedField.crop_variety || '—'],
                    [t('agriculture.plantingDate', 'Planting Date'), selectedField.planting_date ? fmtDate(selectedField.planting_date, locale) : '—'],
                    [t('agriculture.expectedHarvest', 'Expected Harvest'), selectedField.expected_harvest_date ? fmtDate(selectedField.expected_harvest_date, locale) : '—'],
                    selectedCenter ? [t('agriculture.centre', 'Centre'), <span key="c" className="num" dir="ltr">{selectedCenter[0].toFixed(5)}, {selectedCenter[1].toFixed(5)}</span>] : null,
                  ]} />

                  <div className="mt-8 border-t border-line pt-3">
                    <div className="mb-1 text-[10px] uppercase tracking-[0.14em] text-ink-3">{t('agriculture.situation', 'Field situation')}</div>
                    <Facts items={[
                      [t('agriculture.vegetation', 'Vegetation'), cropLatest?.mean != null
                        ? <span className="num">{cropLatest.mean.toFixed(3)} · {fmtDate(cropLatest.date, locale)}</span>
                        : <span className="text-[var(--ds-amber)]">{t('agriculture.noUsableObservation', 'No usable observation')}</span>],
                      [t('agriculture.assessmentLabel', 'Assessment'), apiAssessment
                        ? <span>{apiAssessment.status}{(apiAssessment as any).version ? ` · ${(apiAssessment as any).version}` : ''}</span>
                        : <span className="text-ink-3">{apiAssessmentLoading ? t('agriculture.generating', 'Generating…') : t('agriculture.notPublished', 'Not published yet')}</span>],
                      ...(['soil', 'wapor', 'weather'] as const).map(srcKey => {
                        const src = sourceHealth?.sources?.find((s: any) => String(s.source || '').toLowerCase().includes(srcKey));
                        return [
                          srcKey === 'wapor' ? t('agriculture.water', 'Water') : srcKey === 'soil' ? t('agriculture.soilLabel', 'Soil') : t('agriculture.weather', 'Weather'),
                          !sourceHealth ? <span className="text-ink-3">{t('agriculture.checking', 'Checking…')}</span>
                            : src ? <span className={src.usable ? 'text-[var(--ds-mineral)]' : src.available ? 'text-[var(--ds-amber)]' : 'text-ink-3'}>{src.freshness}{src.observationDate ? ` · ${fmtDate(src.observationDate, locale)}` : ''}</span>
                            : <span className="text-ink-3">{t('agriculture.unavailable', 'Unavailable')}</span>,
                        ] as [ReactNode, ReactNode];
                      }),
                    ]} />
                  </div>
                </div>
              </div>
            )}

            {tab === 'assessment' && (
              <div id="ws-assessment" className="max-w-[900px]">
                {apiAssessmentLoading && (
                  <div className="space-y-2.5" aria-busy="true">
                    <div className="skeleton h-4 w-1/3" />
                    <div className="skeleton h-16" />
                    <div className="skeleton h-24" />
                  </div>
                )}

                {!apiAssessmentLoading && apiAssessmentError && (
                  <Callout tone="warn">
                    {apiAssessmentError === 'pending'
                      ? t('agriculture.assistant.pending', 'No published assessment yet. Satellite processing and assessment generation run automatically in the background; this section updates when a new version is published.')
                      : t('agriculture.assistant.failed', 'The request failed. Please try again.')}
                  </Callout>
                )}

                {apiAssessment && (
                  <div>
                    <div className="flex flex-wrap items-start justify-between gap-6">
                      <div className="min-w-0">
                        <div className="text-[10px] uppercase tracking-[0.14em] text-ink-3">{t('fdc.title', 'Field Decision Center')}</div>
                        <h2 className="mt-1 text-2xl font-medium text-ink">
                          {t(`fdc.${apiAssessment.status === 'healthy' ? 'good' : apiAssessment.status === 'monitor' ? 'needsAttention' : apiAssessment.status === 'warning' ? 'needsAttention' : apiAssessment.status === 'critical' ? 'critical' : 'insufficientData'}`, apiAssessment.status)}
                        </h2>
                        <p className="mt-2 max-w-[72ch] text-md text-ink-2">{apiAssessment.summary}</p>
                      </div>
                      <Facts className="w-full sm:w-[260px]" items={[
                        [t('fdc.confidence', 'Confidence'), t(`agri.confidence.${apiAssessment.confidence}`, apiAssessment.confidence)],
                        [t('fdc.dataCompleteness', 'Data completeness'), `${apiAssessment.completeness}%`],
                      ]} />
                    </div>

                    {apiAssessment.sourceStatus && (
                      <div className="mt-5">
                        <div className="mb-1.5 text-[10px] uppercase tracking-[0.14em] text-ink-3">{t('agriculture.sources', 'Sources')}</div>
                        <div className="flex flex-wrap gap-1.5">
                          {Object.entries(apiAssessment.sourceStatus as Record<string, string>).map(([k, v]) => (
                            <Tag key={k} tone={v === 'available' ? 'mineral' : v === 'partial' || v === 'historical' ? 'amber' : undefined}>
                              {k}: {t(`agri.sourceStatus.${v}`, v)}
                            </Tag>
                          ))}
                        </div>
                        {(() => {
                          const incomplete = Object.entries(apiAssessment.sourceStatus as Record<string, string>)
                            .filter(([, v]) => v !== 'available')
                            .map(([k]) => k);
                          if (incomplete.length === 0) return null;
                          return (
                            <div className="mt-1.5 text-xs leading-relaxed text-[var(--ds-amber)]">
                              {t('agriculture.assessment.evidenceNote', 'Evidence consumed by this assessment is incomplete')} ({incomplete.join(', ')}). Findings are limited accordingly — treat conclusions that depend on those inputs with caution.
                            </div>
                          );
                        })()}
                      </div>
                    )}

                    <div className="mt-8 border-t border-line">
                      {sourceHealth && Array.isArray(sourceHealth.sources) && (
                        <Disclosure title={t('fdc.sourceHealth', 'Source health')} aside={<span className="num">{sourceHealth.sources.length}</span>}>
                          <ul>
                            {sourceHealth.sources.map((s: any, i: number) => (
                              <li key={i} className="flex flex-wrap items-center justify-between gap-2 border-b border-line py-2 text-sm last:border-0">
                                <span className="text-ink-2">{s.source}</span>
                                <span className="flex items-center gap-2">
                                  <Tag tone={s.usable ? 'mineral' : s.available ? 'amber' : undefined}>{s.freshness}</Tag>
                                  {s.observationDate && <span className="num text-xs text-ink-3">{fmtDate(s.observationDate, locale)}</span>}
                                </span>
                              </li>
                            ))}
                          </ul>
                        </Disclosure>
                      )}

                      {forecast && forecast.horizons && (
                        <Disclosure title={t('fdc.forecast', 'Forecast horizons')}>
                          <ul>
                            {Object.entries(forecast.horizons as Record<string, any>).map(([k, v]) => (
                              <li key={k} className="flex items-center justify-between gap-3 border-b border-line py-2 text-sm last:border-0">
                                <span className="text-ink-2">{k}</span>
                                <Tag tone={v.available ? 'mineral' : undefined}>{v.available ? v.horizon : t('fdc.unavailable', 'unavailable')}</Tag>
                              </li>
                            ))}
                          </ul>
                        </Disclosure>
                      )}

                      <Disclosure title={t('agriculture.seasonOutlook', 'Full-season outlook (NDVI)')}>
                        <div className="mb-2 flex justify-end">
                          <button
                            type="button"
                            onClick={() => runSeasonForecast()}
                            disabled={forecastBusy}
                            className="rounded-full border border-line px-2 py-0.5 text-[10px] text-ink-3 hover:border-accent-text hover:text-ink disabled:opacity-50"
                          >
                            {forecastBusy ? t('agriculture.running', 'Running…') : t('agriculture.runForecast', 'Run forecast')}
                          </button>
                        </div>
                        {seasonForecastRun ? (
                          <div className="space-y-1">
                            {(() => {
                              const imm = seasonForecastValues.find((v: any) => v.horizon === 'immediate');
                              const med = seasonForecastValues.filter((v: any) => v.horizon === 'medium').length;
                              const sea = seasonForecastValues.filter((v: any) => v.horizon === 'seasonal').length;
                              const rem = seasonForecastValues.filter((v: any) => v.horizon === 'remaining_season').length;
                              return (
                                <>
                                  <div>
                                    {imm
                                      ? <>{t('agriculture.immediate7', 'Next 7 days (persistence)')}: NDVI {imm.value} · {new Date(imm.target_time).toLocaleDateString()} <span className="text-ink-3">(Forecast)</span></>
                                      : <span className="text-ink-3">{t('agriculture.immediateUnavailable', 'Immediate horizon unavailable — no usable NDVI observations.')}</span>}
                                  </div>
                                  <div className="text-[10px] text-ink-3">
                                    {t('agriculture.climatologyDays', 'Climatology days — medium: {n} · seasonal: {m} · remaining season: {k} (no value fabricated where history is missing)').replace('{n}', String(med)).replace('{m}', String(sea)).replace('{k}', String(rem))}
                                  </div>
                                </>
                              );
                            })()}
                          </div>
                        ) : (
                          <div className="text-ink-3">{t('agriculture.noForecastRun', 'No forecast run yet for this field.')}</div>
                        )}
                      </Disclosure>

                      {annualSummaries.length > 0 && (
                        <Disclosure title={t('agriculture.annualIntelligence', 'Annual intelligence')} aside={<span className="num">{annualSummaries.length}</span>}>
                          <ul>
                            {annualSummaries.map((s: any) => (
                              <li key={s.year} className="border-b border-line py-2 text-sm last:border-0">
                                <span className="font-medium text-ink">{s.year}</span>
                                {s.ndviMean != null && <span className="text-ink-2"> · NDVI mean {Number(s.ndviMean).toFixed(4)} · {s.ndviObsCount} usable obs{s.ndviValidCoverage != null ? ` · coverage ${Number(s.ndviValidCoverage).toFixed(1)}%` : ''}</span>}
                                {s.insights?.[0]?.text && <div className="text-xs text-ink-3">{s.insights[0].text}</div>}
                              </li>
                            ))}
                          </ul>
                        </Disclosure>
                      )}

                      {simStatus && (
                        <Disclosure title={t('agriculture.cropSimulation', 'Crop simulation (AquaCrop)')} aside={
                          <Tag tone={simStatus.status === 'configured_uncalibrated' ? 'accent' : simStatus.status === 'experimental' ? 'mineral' : undefined}>{simStatus.status}</Tag>
                        }>
                          {(simStatus.checks || []).filter((c: any) => !c.ok).length > 0 && (
                            <div className="mb-2 text-xs text-[var(--ds-amber)]">
                              {t('agriculture.simMissingInputs', 'Missing inputs: {(names)}').replace('{(names)}', (simStatus.checks || []).filter((c: any) => !c.ok).map((c: any) => c.name).join(', '))}
                            </div>
                          )}
                          <button onClick={runCropSim} disabled={simBusy || simStatus.status !== 'configured_uncalibrated'} className="rounded-full border border-line px-2 py-0.5 text-[10px] text-ink-3 hover:border-accent-text disabled:opacity-50">
                            {simBusy ? t('agriculture.running', 'Running…') : t('agriculture.runSimulation', 'Run simulation')}
                          </button>
                          {simResult && (
                            <div className="mt-2 text-sm text-ink-2">
                              {simResult.runId ? <>{t('agriculture.simRun', 'Run')} {simResult.runId} · {simResult.status} · </> : null}
                              {simResult.outputs?.finalStats?.[0]
                                ? <>{t('agriculture.simDryYield', 'Simulated dry yield')}: {simResult.outputs.finalStats[0].dry_yield_t_ha} t/ha <span className="text-ink-3">(Simulated, uncalibrated — not a forecast)</span></>
                                : <span className="text-ink-3">{simResult.outputs?.error || simResult.outputs?.reason || t('agriculture.simNoResult', 'No simulated harvest recorded for this run.')}</span>}
                            </div>
                          )}
                        </Disclosure>
                      )}
                    </div>

                    <Section title={t('fdc.concerns', 'Main concerns')} className="mt-10">
                      {(apiAssessment.findings || []).filter((f: any) => ['critical', 'warning', 'monitor'].includes(f.severity)).length > 0 ? (
                        <ul className="border-t border-line">
                          {(apiAssessment.findings || []).filter((f: any) => ['critical', 'warning', 'monitor'].includes(f.severity)).slice(0, 5).map((f: any, i: number) => (
                            <li key={i} className="flex items-start gap-3 border-b border-line py-2.5 text-sm">
                              <Tag tone={f.severity === 'critical' ? 'alert' : f.severity === 'warning' ? 'amber' : undefined}>{t(`agri.severity.${f.severity}`, f.severity)}</Tag>
                              <span className="min-w-0 text-ink-2">{findingTitle(f, t)}</span>
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="text-sm text-ink-3">{t('fdc.noConcerns', 'No concerning indicators detected from available evidence.')}</p>
                      )}
                    </Section>

                    <Section title={t('fdc.recommendations', 'Priority recommendations')} className="mt-10">
                      {(apiAssessment.recommendations || []).length > 0 ? (
                        <ul className="border-t border-line">
                          {(apiAssessment.recommendations || []).map((rec: any, i: number) => {
                            const key = `${selectedField.id}:${rec.metric}`;
                            const state = actionStates[key] || '';
                            return (
                              <li key={i} className="border-b border-line py-3">
                                <div className="flex flex-wrap items-start justify-between gap-2">
                                  <div className="text-sm font-medium text-ink-2">{recAction(rec, t)}</div>
                                  <Tag tone={rec.urgency === 'immediate' ? 'alert' : rec.urgency === 'within_24h' ? 'amber' : rec.urgency === 'within_3d' ? 'accent' : undefined}>
                                    {t(`agri.urgency.${rec.urgency}`, rec.urgency)}
                                  </Tag>
                                </div>
                                <div className="mt-1 text-xs text-ink-3">{t('fdc.whatToCheck', 'What to check')}: {recVerify(rec, t)}</div>
                                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                                  {['planned', 'inProgress', 'completed', 'dismissed'].map(s => (
                                    <button key={s} onClick={() => {
                                      const newState = state === s ? '' : s;
                                      setActionStates(prev => {
                                        const next = { ...prev, [key]: newState };
                                        try { localStorage.setItem('fdc_actions', JSON.stringify(next)); } catch { /* ignore */ }
                                        return next;
                                      });
                                    }}
                                      className={`rounded-full border px-2 py-0.5 text-[10px] ${state === s ? 'border-[var(--ds-accent)] bg-[var(--ds-accent)] text-[var(--ds-accent-ink)]' : 'border-line text-ink-3 hover:text-ink'}`}>
                                      {t(`fdc.action.${s}`, s)}
                                    </button>
                                  ))}
                                </div>
                              </li>
                            );
                          })}
                        </ul>
                      ) : (
                        <p className="text-sm text-ink-3">{t('fdc.noRecommendations', 'No immediate action is supported by the available evidence. Continue routine monitoring.')}</p>
                      )}
                    </Section>

                    {(apiAssessment.dataQuality?.missing?.length > 0) && (
                      <div className="mt-8 border-t border-line pt-3">
                        <div className="mb-1 text-[10px] uppercase tracking-[0.14em] text-ink-3">{t('fdc.missingInfo', 'Missing information')}</div>
                        <div className="text-sm text-ink-3">{(apiAssessment.dataQuality?.missing || []).join(' · ')}</div>
                      </div>
                    )}

                    <p className="mt-8 text-xs text-ink-3">{t('agri.report.thresholdsNote', 'Thresholds are general agronomic reference ranges and require expert validation.')}</p>
                  </div>
                )}

                {assessment && (assessment.recommendations || []).length > 0 && (
                  <Section title={t('agri.actions.title', 'Priority actions')} className="mt-12">
                    <ul className="border-t border-line">
                      {(assessment.recommendations || []).map((rec: any, i: number) => {
                        const key = `${selectedField.id}:${rec.metric}`;
                        const state = actionStates[key] || '';
                        return (
                          <li key={i} className="border-b border-line py-3">
                            <div className="flex flex-wrap items-start justify-between gap-2">
                              <div className="text-sm font-medium text-ink-2">{t(`agri.rec.${rec.metric}.action`, rec.metric)}</div>
                              <Tag tone={rec.urgency === 'immediate' ? 'alert' : rec.urgency === 'within_24h' ? 'amber' : rec.urgency === 'within_3d' ? 'accent' : undefined}>
                                {t(`agri.urgency.${rec.urgency}`, rec.urgency)}
                              </Tag>
                            </div>
                            <div className="mt-1 text-xs text-ink-3">{t('agri.actions.verify', 'Verify')}: {t(`agri.rec.${rec.metric}.verify`, '')}</div>
                            <div className="mt-2 flex flex-wrap items-center gap-1.5">
                              {['planned', 'in_progress', 'completed', 'dismissed'].map(s => (
                                <button key={s} onClick={() => setActionStates(prev => ({ ...prev, [key]: state === s ? '' : s }))}
                                  className={`rounded-full border px-2 py-0.5 text-[10px] ${state === s ? 'border-[var(--ds-accent)] bg-[var(--ds-accent)] text-[var(--ds-accent-ink)]' : 'border-line text-ink-3 hover:text-ink'}`}>
                                  {t(`agri.actions.status.${s}`, s)}
                                </button>
                              ))}
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  </Section>
                )}
              </div>
            )}

            {tab === 'crop-health' && (
              <div id="ws-vegetation" className="max-w-[1000px]">
                <Section
                  title={t('agri.crop.title', 'Crop Health & Growth')}
                  desc={<>{t('agri.crop.satelliteDerived', 'Satellite-derived NDVI observation')} · {t('agri.crop.notHealth', 'An absolute NDVI value is not a direct measurement of crop health.')}</>}
                  actions={<Tag tone="accent">{t('agri.cropHealth.source', 'Sentinel-2 NDVI')}</Tag>}
                >
                  {products.length === 0 && (
                    <EmptyNote title={t('agri.crop.noProducts', 'No satellite vegetation observations for this field yet.')}>
                      {t('agri.vegetation.unavailableDetail', 'No processed satellite vegetation product exists for this field yet.')}
                    </EmptyNote>
                  )}
                  {products.length === 1 && <Callout tone="warn" className="mt-3">{t('agri.crop.singleProduct', 'Only one observation available; more acquisitions are needed for trend analysis.')}</Callout>}

                  {cropLatest && cropLatest.mean != null && (
                    <div className="mt-5 flex flex-wrap items-end gap-x-12 gap-y-4">
                      <div>
                        <div className="num text-4xl leading-none text-ink" style={{ fontWeight: 340 }}>{cropLatest.mean.toFixed(4)}</div>
                        <div className="mt-1.5 text-sm text-ink-3">{t('agri.crop.latest', 'Latest crop condition')} · {fmtDate(cropLatest.date, locale)}</div>
                      </div>
                      <Facts className="min-w-[240px] flex-1" items={[
                        [t('agriculture.medianNDVI', 'Median'), <span key="m" className="num">{cropLatest.median?.toFixed(4) ?? '—'}</span>],
                        [t('agri.crop.validCoverage', 'Valid coverage'), cropLatest.coverage != null ? `${cropLatest.coverage.toFixed(1)}%` : '—'],
                        [t('agri.crop.resolution', 'Resolution'), `${cropLatest.resolution ?? '—'} m`],
                      ]} />
                    </div>
                  )}

                  {cropTimeline.length >= 2 && (
                    <div className="mt-8">
                      <div className="mb-2 text-[10px] uppercase tracking-[0.14em] text-ink-3">{t('agri.crop.timeline', 'NDVI growth timeline')}</div>
                      <Panel flush>
                        <div className="p-3" dir="ltr" style={{ height: 220 }}>
                          <ResponsiveContainer width="100%" height="100%">
                            <LineChart data={cropTimeline.map(p => ({ name: p.date ? new Date(p.date).toLocaleDateString(locale === 'ar' ? 'ar-EG' : 'en-GB', { month: 'short', year: '2-digit' }) : '—', mean: p.mean }))} margin={{ top: 5, right: 10, bottom: 5, left: 0 }}>
                              <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                              <XAxis dataKey="name" tick={{ fontSize: 10, fill: 'var(--text-tertiary)' }} />
                              <YAxis domain={[-1, 1]} tick={{ fontSize: 10, fill: 'var(--text-tertiary)' }} width={28} />
                              <Tooltip contentStyle={{ background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 8, fontSize: 12 }} />
                              <Legend wrapperStyle={{ fontSize: 11 }} />
                              <Line type="monotone" dataKey="mean" name={t('agriculture.meanNDVI', 'Mean NDVI')} stroke="#10b981" strokeWidth={2} dot={{ r: 3 }} />
                            </LineChart>
                          </ResponsiveContainer>
                        </div>
                      </Panel>
                      <div className="mt-1 text-[10px] text-ink-3">{cropTimeline.length} {t('agri.crop.observations', 'observations')} · {t('agri.crop.acquisitionDate', 'Acquisition date')}</div>
                      <div className="mt-2 flex flex-wrap gap-1">
                        {cropTimeline.map((o, i) => (
                          <button key={o.id} onClick={() => setSelectedCropObs(selectedCropObs === i ? null : i)}
                            className={`rounded px-2 py-1 text-[9px] transition-all ${selectedCropObs === i ? 'bg-wash ring-1 ring-accent-text' : 'bg-deep hover:bg-hover'}`}>
                            {o.date ? fmtDate(o.date, locale) : '—'}: {o.mean != null ? o.mean.toFixed(3) : 'n/a'}
                          </button>
                        ))}
                      </div>
                      {selectedCropObs !== null && cropTimeline[selectedCropObs] && (
                        <div className="mt-2 rounded-[6px] bg-deep p-2 text-[10px]">
                          <div className="text-ink-3">{cropTimeline[selectedCropObs].date ? fmtDate(cropTimeline[selectedCropObs].date, locale) : '—'}</div>
                          <div>{t('agriculture.meanNDVI', 'Mean NDVI')}: {cropTimeline[selectedCropObs].mean != null ? cropTimeline[selectedCropObs].mean.toFixed(3) : 'n/a'} · {t('agriculture.medianNDVI', 'Median')}: {cropTimeline[selectedCropObs].median?.toFixed(3) ?? '—'} · {t('agri.soil.coverage', 'Coverage')}: {cropTimeline[selectedCropObs].coverage != null ? cropTimeline[selectedCropObs].coverage.toFixed(1) : '—'}%{' '}<QualityBadge pct={cropTimeline[selectedCropObs].coverage != null ? Number(cropTimeline[selectedCropObs].coverage) : null} /></div>
                          <div className="text-ink-3">{t('agriculture.product', 'Product')}: {cropTimeline[selectedCropObs].id} · {cropTimeline[selectedCropObs].resolution ?? '—'} m · <a className="underline" href={`#/atlas?field=${encodeURIComponent(selectedField.id)}`}>{t('agriculture.viewRasterAtlas', 'View raster in Atlas')}</a></div>
                        </div>
                      )}
                    </div>
                  )}

                  {cropDelta != null && cropPrev && (
                    <div className="mt-6 border-t border-line pt-3">
                      <div className="mb-1 text-[10px] uppercase tracking-[0.14em] text-ink-3">{t('agri.crop.change', 'Vegetation change detection')}</div>
                      <div className="text-sm text-ink-2">
                        {t('agri.crop.previous', 'Previous observation')}: <span dir="ltr">{cropPrev.mean?.toFixed(4)}</span> ({fmtDate(cropPrev.date, locale)}) → {t('agri.crop.latestObs', 'Latest observation')}: <span dir="ltr">{cropLatest?.mean?.toFixed(4)}</span> ({fmtDate(cropLatest?.date, locale)})
                      </div>
                      <div className="mt-1 flex items-center gap-2">
                        <span className="text-[10px] uppercase text-ink-3">{t('agri.crop.delta', 'Change')}:</span>
                        <Tag>{cropDelta > 0.05 ? t('agri.crop.increase', 'Increase') : cropDelta < -0.05 ? t('agri.crop.decrease', 'Decrease') : t('agri.crop.stable', 'Relatively stable')}</Tag>
                        <span dir="ltr" className="num text-sm text-ink">{cropDelta >= 0 ? '+' : ''}{cropDelta.toFixed(4)}</span>
                      </div>
                      <div className="mt-1 text-[10px] text-ink-3">{t('agri.crop.provisional', 'Change thresholds are provisional and configurable.')} {t('agriculture.report.temporalNote', 'A measured difference does not by itself establish an agricultural cause.')}</div>
                    </div>
                  )}

                  <div className="mt-6 border-t border-line pt-3">
                    <div className="mb-1 text-[10px] uppercase tracking-[0.14em] text-ink-3">{t('agri.crop.baseline', 'Historical baseline')}</div>
                    {cropBaseline != null ? (
                      <div className="text-sm text-ink-2">
                        {t('agri.crop.baselineValue', 'Baseline median')}: <span dir="ltr" className="num text-ink">{cropBaseline.toFixed(4)}</span>
                        <div className="mt-0.5 text-[10px] text-ink-3">{t('agri.crop.baselineMethod', 'Baseline = median of previous compatible observations')}</div>
                      </div>
                    ) : (
                      <div className="text-sm text-ink-3">{t('agri.crop.insufficientHistory', 'Insufficient historical observations for baseline comparison.')}</div>
                    )}
                  </div>

                  {cropHealthFindings.length > 0 && (
                    <div className="mt-6 border-t border-line pt-3">
                      <div className="mb-1.5 text-[10px] uppercase tracking-[0.14em] text-ink-3">{t('agri.cropHealth.findings', 'Findings')}</div>
                      <ul>
                        {cropHealthFindings.map((f: any, i: number) => (
                          <li key={i} className={`flex items-start gap-2 border-b border-line py-2 text-sm last:border-0 ${f.severity === 'warning' ? 'text-[var(--ds-amber)]' : 'text-ink-2'}`}>
                            {f.severity === 'warning' ? <AlertTriangle size={13} className="mt-0.5 shrink-0" /> : <CheckCircle2 size={13} className="mt-0.5 shrink-0 text-[var(--ds-mineral)]" />}
                            <span>{f.detail}{f.limitation && <span className="mt-0.5 block text-[10px] text-ink-3">{f.limitation}</span>}</span>
                          </li>
                        ))}
                      </ul>
                      {cropHealthDisclaimer && <div className="mt-1 text-[10px] leading-relaxed text-ink-3">{cropHealthDisclaimer}</div>}
                    </div>
                  )}

                  <div className="mt-6 border-t border-line">
                    <Disclosure title={t('agri.crop.whatNdvi', 'What NDVI can and cannot tell you')}>
                      <NdviExplainer />
                    </Disclosure>
                  </div>
                </Section>

                <Section
                  title={t('agriculture.storedProducts', 'Stored NDVI Products')}
                  desc={t('agriculture.storedProductsDesc', 'Processed Sentinel-2 products stored for this field, with their raster statistics.')}
                  actions={statsLoading ? <Tag>{t('agriculture.productsLoading', 'Loading...')}</Tag> : undefined}
                  className="mt-12"
                >
                  {productsLoading && <div className="text-sm text-ink-3">{t('agriculture.productsLoading', 'Loading products...')}</div>}
                  {!productsLoading && productsError && <Callout tone="bad">{productsError}</Callout>}
                  {!productsLoading && !productsError && products.length === 0 && (
                    <div className="space-y-1 text-sm text-ink-3">
                      <div className="font-medium text-ink-2">{t('agri.vegetation.unavailable', 'Satellite vegetation analysis unavailable')}</div>
                      <div>{t('agri.vegetation.unavailableDetail', 'No processed satellite vegetation product exists for this field yet.')}</div>
                      <div className="text-ink-3">{t('agri.vegetation.action', 'Process satellite imagery')}: {t('agri.vegetation.actionDetail', 'Processing Sentinel-2 imagery produces an NDVI baseline and statistics for this field.')}</div>
                    </div>
                  )}
                  {!productsLoading && products.length > 0 && (
                    <div className="flex flex-wrap items-end gap-2">
                      <Select
                        stacked
                        label={t('agriculture.product', 'Product')}
                        className="min-w-[240px] flex-1"
                        value={selectedProductId || ''}
                        onChange={(v) => { setSelectedProductId(v); setNdvi(null); }}
                        options={[
                          { value: '', label: t('agriculture.selectProduct', 'Select product...') },
                          ...products.map(p => ({ value: p.id, label: `${p.id} (${p.observedAt ? fmtDate(p.observedAt, locale) : '—'})` })),
                        ]}
                      />
                      <Button variant="primary" onClick={() => selectedProductId && loadNDVI(selectedProductId)} disabled={ndviLoading || !selectedProductId}>
                        {ndviLoading ? t('agriculture.loadingNDVI', 'Loading...') : t('agriculture.loadNDVI', 'Load NDVI')}
                      </Button>
                    </div>
                  )}
                  {ndviError && <Callout tone="bad" className="mt-2">{ndviError}</Callout>}
                  {ndvi && (
                    <div className="mt-4">
                      <Metrics items={[
                        [t('agriculture.meanNDVI', 'Mean NDVI'), ndvi.stats?.mean?.toFixed(4) ?? '—'],
                        [t('agriculture.minMax', 'Min / Max'), `${ndvi.stats?.min?.toFixed(3) ?? '—'} / ${ndvi.stats?.max?.toFixed(3) ?? '—'}`],
                        [t('agriculture.validPixels', 'Valid Pixels'), ndvi.stats?.valid_pixels?.toLocaleString() ?? '—'],
                        [t('agriculture.resolution', 'Resolution'), `${ndvi.width} × ${ndvi.height}`],
                      ]} />
                      {ndvi.png_base64 && <img src={`data:image/png;base64,${ndvi.png_base64}`} alt="NDVI Raster" className="mt-4 w-full rounded-lg border border-line" style={{ maxHeight: '400px', objectFit: 'contain' }} />}
                    </div>
                  )}
                </Section>

                <Section
                  title={t('agriculture.satellite', 'Satellite & Vegetation')}
                  desc={t('agriculture.satelliteDesc', 'Search the satellite archive for acquisitions over this field')}
                  className="mt-12"
                >
                  <div className="flex flex-wrap items-end gap-2">
                    <TextField label={t('agriculture.startDate', 'Start date')} type="date" lang={locale} className="w-[150px]" value={satDateRange.start} onChange={e => setSatDateRange({ ...satDateRange, start: e.target.value })} />
                    <TextField label={t('agriculture.endDate', 'End date')} type="date" lang={locale} className="w-[150px]" value={satDateRange.end} onChange={e => setSatDateRange({ ...satDateRange, end: e.target.value })} />
                    <TextField label={t('agriculture.maxCloud', 'Max cloud %')} type="number" className="w-[130px]" value={satDateRange.maxCloud} onChange={e => setSatDateRange({ ...satDateRange, maxCloud: e.target.value })} />
                    <Button variant="primary" onClick={searchSatellite} disabled={satLoading}>{satLoading ? t('agriculture.searching', 'Searching...') : t('agriculture.search', 'Search')}</Button>
                  </div>
                  {satError && <Callout tone="warn" className="mt-3">{satError}</Callout>}
                  {satResults.length === 0 && !satLoading && !satError && <p className="mt-3 text-sm text-ink-3">{t('agriculture.noSearchYet', 'No search performed yet.')}</p>}
                  {satResults.length > 0 && (
                    <div className="mt-3 max-h-[300px] overflow-y-auto border-t border-line">
                      <div className="py-2 text-xs text-ink-3">{satResults.length} {t('agriculture.acquisitionsFound', 'acquisitions found')}</div>
                      {satResults.map((acq: any, i: number) => (
                        <div key={i} className="flex items-center justify-between gap-3 border-b border-line py-2">
                          <div className="min-w-0">
                            <div className="truncate text-sm text-ink" dir="ltr">{acq.productId?.substring(0, 40)}...</div>
                            <div className="text-[10px] text-ink-3">{new Date(acq.acquisitionDate).toLocaleDateString(locale === 'ar' ? 'ar-EG' : 'en-GB')} · <span dir="ltr">{acq.cloudCover?.toFixed(1)}%</span></div>
                          </div>
                          <Tag tone={acq.cloudCover < 10 ? 'mineral' : acq.cloudCover < 30 ? 'amber' : 'alert'}>
                            {acq.cloudCover < 10 ? t('agriculture.clear', 'clear') : acq.cloudCover < 30 ? t('agriculture.partial', 'partial') : t('agriculture.cloudy', 'cloudy')}
                          </Tag>
                        </div>
                      ))}
                    </div>
                  )}
                </Section>
              </div>
            )}

            {tab === 'soil' && (
              <div id="ws-soil" className="max-w-[900px]">
                <Section
                  title={t('agri.soil.title', 'Soil Intelligence')}
                  desc={t('agri.soil.subtitle', 'Mapped predictive soil properties (ISRIC SoilGrids). These are spatial model estimates, not laboratory samples from this field.')}
                  actions={<Tag>{t('agri.soil.source', 'SoilGrids · 250 m')}</Tag>}
                >
                  <SoilSection field={selectedField} />
                </Section>
              </div>
            )}

            {tab === 'water' && (
              <div id="ws-water" className="max-w-[900px]">
                <Section
                  title={t('agri.wapor.title', 'Water & productivity (FAO WaPOR)')}
                  desc={t('agri.wapor.subtitle', 'Remote-sensing water and productivity products — model estimates, not direct field measurements.')}
                  actions={<Tag tone="accent">FAO</Tag>}
                >
                  <WaporSection field={selectedField} />
                </Section>
                <Section title={t('agri.cross.title', 'Cross-source analysis')} className="mt-12">
                  <CrossSourceSection field={selectedField} assessment={assessment} />
                </Section>
              </div>
            )}

            {tab === 'weather' && (
              <div className="max-w-[900px]">
                <Section
                  title={t('agriculture.weather', 'Weather')}
                  desc={t('agriculture.weatherDesc', 'Current conditions and the seven-day forecast at the field centre')}
                  actions={weatherFieldId === selectedField.id && !weatherLoading && !weatherError && weather ? <Tag>{t('agriculture.modelData', 'Open-Meteo · model data')}</Tag> : undefined}
                >
                  {weatherLoading && <div className="text-sm text-ink-3">{t('agriculture.weatherLoading', 'Loading weather...')}</div>}
                  {!weatherLoading && weatherError && <Callout tone="warn">{weatherError}</Callout>}
                  {!weatherLoading && !weatherError && weather && weatherFieldId === selectedField.id && (
                    <div>
                      <div className="flex flex-wrap items-end gap-x-12 gap-y-4">
                        <div>
                          <div className="num text-5xl leading-none text-ink" style={{ fontWeight: 320 }}>
                            {weather.current?.temperature_2m?.toFixed(1) ?? '—'}<span className="text-lg text-ink-3"> °C</span>
                          </div>
                          <div className="mt-2 text-sm text-ink-2">{weatherCodeLabel(weather.current?.weather_code, locale)}</div>
                        </div>
                        <Metrics className="min-w-[280px] flex-1" items={[
                          [<span key="h" className="inline-flex items-center gap-1"><Droplets size={11} />{t('agriculture.humidity', 'Humidity')}</span>, `${weather.current?.relative_humidity_2m?.toFixed(0) ?? '—'} %`],
                          [<span key="w" className="inline-flex items-center gap-1"><Wind size={11} />{t('agriculture.wind', 'Wind')}</span>, `${weather.current?.wind_speed_10m?.toFixed(1) ?? '—'} km/h`],
                          [<span key="p" className="inline-flex items-center gap-1"><CloudRain size={11} />{t('agriculture.precipitation', 'Precipitation')}</span>, `${weather.current?.precipitation?.toFixed(1) ?? '—'} mm`],
                          [<span key="t" className="inline-flex items-center gap-1"><Thermometer size={11} />{t('agriculture.apparent', 'Feels like')}</span>, `${weather.current?.apparent_temperature?.toFixed(1) ?? '—'} °C`],
                        ]} />
                      </div>
                      {forecastData.length > 0 && (
                        <div className="mt-8">
                          <div className="mb-2 text-[10px] uppercase tracking-[0.14em] text-ink-3">{t('agriculture.forecast7', '7-day forecast')}</div>
                          <Panel flush>
                            <div className="p-3" dir="ltr" style={{ height: 200 }}>
                              <ResponsiveContainer width="100%" height="100%">
                                <LineChart data={forecastData} margin={{ top: 5, right: 10, bottom: 5, left: 0 }}>
                                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                                  <XAxis dataKey="name" tick={{ fontSize: 10, fill: 'var(--text-tertiary)' }} />
                                  <YAxis tick={{ fontSize: 10, fill: 'var(--text-tertiary)' }} width={28} />
                                  <Tooltip contentStyle={{ background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 8, fontSize: 12 }} />
                                  <Legend wrapperStyle={{ fontSize: 11 }} />
                                  <Line type="monotone" dataKey="max" name={t('agriculture.temperature', 'Temperature') + ' ↑'} stroke="#f59e0b" strokeWidth={2} dot={false} />
                                  <Line type="monotone" dataKey="min" name={t('agriculture.temperature', 'Temperature') + ' ↓'} stroke="#38bdf8" strokeWidth={2} dot={false} />
                                </LineChart>
                              </ResponsiveContainer>
                            </div>
                          </Panel>
                        </div>
                      )}
                      {weather.hourly?.soil_temperature_0cm?.[0] !== undefined && (
                        <div className="mt-8 border-t border-line pt-3">
                          <div className="mb-1 text-[10px] uppercase tracking-[0.14em] text-ink-3">{t('agriculture.soilModel', 'Soil (model-estimated)')}</div>
                          <Facts items={[
                            [t('agriculture.soilTemp', 'Temp'), <span key="t" className="num" dir="ltr">{weather.hourly.soil_temperature_0cm[0]?.toFixed(1)} °C</span>],
                            [t('agriculture.soilMoisture', 'Moisture'), <span key="m" className="num" dir="ltr">{weather.hourly.soil_moisture_0_to_1cm[0]?.toFixed(3)} m³/m³</span>],
                          ]} />
                        </div>
                      )}
                    </div>
                  )}
                </Section>
              </div>
            )}

            {tab === 'sensors' && (
              <div className="max-w-[900px]">
                <Section
                  title={<span className="inline-flex items-center gap-2"><Cpu size={16} /> {t('agri.fieldSensors.title', 'Field Sensor Network')}</span>}
                  desc={t('agri.fieldSensors.subtitle', 'Physical IoT sensor devices assigned to this field. Readings are genuine device measurements.')}
                  actions={<Tag>{t('agri.fieldSensors.badge', 'IOT DEVICES')}</Tag>}
                >
                  <FieldSensorsSection field={selectedField} />
                </Section>
              </div>
            )}

            {tab === 'history' && (
              <div id="ws-history" className="max-w-[900px]">
                <Section title={t('agriculture.history', 'History')} desc={t('agriculture.historyDesc', 'Recorded events for this field, newest first')}>
                  {(() => {
                    const events: { date: string; kind: string; detail: string; badge?: number | null }[] = [];
                    for (const p of cropTimeline) {
                      if (!p.date) continue;
                      events.push({ date: String(p.date), kind: 'NDVI observation', detail: p.mean != null ? `mean ${p.mean.toFixed(3)} · coverage ${p.coverage != null ? p.coverage.toFixed(1) + '%' : 'n/a'}` : 'no valid mean', badge: p.coverage != null ? Number(p.coverage) : null });
                    }
                    const ga = (apiAssessment as any)?.generatedAt;
                    if (ga) events.push({ date: String(ga), kind: 'Assessment published', detail: `${apiAssessment?.status || ''}${(apiAssessment as any)?.version ? ' · ' + (apiAssessment as any).version : ''}` });
                    if ((selectedField as any).planting_date) events.push({ date: String((selectedField as any).planting_date), kind: 'Season planted (recorded)', detail: `${(selectedField as any).current_crop || selectedField.crop_type || ''}` });
                    if ((selectedField as any).expected_harvest_date) events.push({ date: String((selectedField as any).expected_harvest_date), kind: 'Expected harvest (recorded)', detail: '' });
                    events.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
                    if (events.length === 0) return <EmptyNote title={t('agriculture.noEvents', 'No recorded events for this field yet.')} />;
                    const shown = events.slice(0, 12);
                    const groups = new Map<string, typeof shown>();
                    for (const e of shown) {
                      const key = new Date(e.date).toLocaleDateString(locale === 'ar' ? 'ar-EG' : 'en-GB', { month: 'long', year: 'numeric' });
                      groups.set(key, [...(groups.get(key) || []), e]);
                    }
                    return (
                      <div>
                        {[...groups.entries()].map(([month, list]) => (
                          <section key={month} className="grid gap-x-6 border-t border-line pb-7 pt-4 sm:grid-cols-[120px_minmax(0,1fr)]">
                            <h3 className="text-base text-ink-2 sm:sticky sm:top-2 sm:self-start">{month}</h3>
                            <ul>
                              {list.map((e, i) => (
                                <li key={i} className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-line py-2.5 text-sm last:border-0">
                                  <span className="num w-[86px] shrink-0 text-ink-3">{fmtDate(e.date, locale)}</span>
                                  <span className="min-w-0 flex-1">
                                    <span className="block text-ink">{e.kind}</span>
                                    {e.detail && <span className="block text-ink-3">{e.detail}</span>}
                                  </span>
                                  {e.badge != null && <QualityBadge pct={e.badge} />}
                                </li>
                              ))}
                            </ul>
                          </section>
                        ))}
                      </div>
                    );
                  })()}
                </Section>
              </div>
            )}

            {tab === 'reports' && (
              <div ref={reportSectionRef} className="max-w-[860px]">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h2 className="text-xl text-ink">{t('agriculture.report.title', 'Field Intelligence Report')}</h2>
                  {apiAssessment && <Tag tone="accent">{t(`agriculture.status.${apiAssessment.status}`, apiAssessment.status)}</Tag>}
                </div>
                <div className="mt-1 flex items-center gap-1.5 text-xs text-ink-3">
                  <Clock size={11} /> {t('agriculture.report.generated', 'Generated')}: {apiAssessment ? fmtDate(apiAssessment.generatedAt, locale) : '—'}
                </div>

                {apiAssessmentLoading && <p className="mt-4 text-sm text-ink-3">{t('agriculture.assistant.thinking', 'Analyzing field data...')}</p>}
                {!apiAssessmentLoading && apiAssessmentError && (
                  <Callout tone="warn" className="mt-4">
                    {apiAssessmentError === 'pending'
                      ? t('agriculture.assistant.pending', 'No published assessment yet. Satellite processing and assessment generation run automatically in the background; this section updates when a new version is published.')
                      : t('agriculture.assistant.failed', 'The request failed. Please try again.')}
                  </Callout>
                )}

                {apiAssessment && (
                  <>
                    {apiAssessment.sourceStatus && (
                      <div className="mt-4 flex flex-wrap gap-1.5">
                        {Object.entries(apiAssessment.sourceStatus).map(([k, v]) => (
                          <Tag key={k} tone={v === 'available' ? 'mineral' : v === 'partial' || v === 'historical' ? 'amber' : undefined}>
                            {k}: {t(`agri.sourceStatus.${v}`, v)}
                          </Tag>
                        ))}
                      </div>
                    )}

                    <p className="mt-4 max-w-[72ch] text-md text-ink-2">{apiAssessment.summary}</p>

                    {(apiAssessment.findings || []).length > 0 && (
                      <Section title={t('agriculture.report.keyObservations', 'Key observations')} actions={<span className="num text-sm text-ink-3">{(apiAssessment.findings || []).length}</span>} className="mt-10">
                        <div className="border-t border-line">
                          {(apiAssessment.findings || []).map((f, i) => (
                            <Disclosure
                              key={`${f.metric}-${i}`}
                              title={<span className="inline-flex items-center gap-2"><Leaf size={12} className="text-[var(--ds-accent-text)]" />{findingTitle(f, t)}</span>}
                              aside={<FreshnessPill label={f.freshness} t={t} />}
                            >
                              <div className="space-y-1.5">
                                <p>{findingDetail(f, t, cropLabel(selectedField.crop_type, locale))}</p>
                                {(f.evidence || []).length > 0 && <p><span className="text-ink-3">{t('agriculture.report.evidence', 'Evidence')}:</span> {f.evidence.map(e => `${e.label}: ${e.value} (${e.source}${e.time ? ', ' + e.time : ''})`).join(' · ')}</p>}
                                <p><span className="text-ink-3">{t('agriculture.report.confidence', 'Confidence')}:</span> {t(`agriculture.report.${f.confidence}`, f.confidence)}</p>
                                <p><span className="text-ink-3">{t('agriculture.report.limitation', 'Limitation')}:</span> {f.limitation}</p>
                                <p><span className="text-ink-3">{t('agriculture.report.nextStep', 'Next step')}:</span> {f.nextStep}</p>
                              </div>
                            </Disclosure>
                          ))}
                        </div>
                      </Section>
                    )}

                    {ndviTrendData.length >= 2 && (
                      <Section
                        title={t('agriculture.report.temporalTitle', 'Satellite observations over time')}
                        desc={t('agriculture.report.temporalNote', 'A measured difference does not by itself establish an agricultural cause.')}
                        className="mt-10"
                      >
                        <Panel flush>
                          <div className="p-3" dir="ltr" style={{ height: 200 }}>
                            <ResponsiveContainer width="100%" height="100%">
                              <LineChart data={ndviTrendData} margin={{ top: 5, right: 10, bottom: 5, left: 0 }}>
                                <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                                <XAxis dataKey="name" tick={{ fontSize: 10, fill: 'var(--text-tertiary)' }} />
                                <YAxis domain={[-1, 1]} tick={{ fontSize: 10, fill: 'var(--text-tertiary)' }} width={28} />
                                <Tooltip contentStyle={{ background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 8, fontSize: 12 }} />
                                <Legend wrapperStyle={{ fontSize: 11 }} />
                                <Line type="monotone" dataKey="mean" name={t('agriculture.meanNDVI', 'Mean NDVI')} stroke="#10b981" strokeWidth={2} dot={{ r: 3 }} />
                              </LineChart>
                            </ResponsiveContainer>
                          </div>
                        </Panel>
                      </Section>
                    )}

                    {(apiAssessment.recommendations || []).length > 0 && (
                      <Section title={t('agriculture.report.investigations', 'Recommended investigations')} className="mt-10">
                        <ul className="border-t border-line">
                          {(apiAssessment.recommendations || []).map((rec, i) => (
                            <li key={i} className="border-b border-line py-2.5 text-sm">
                              <div className="text-ink-2">{recAction(rec, t)}</div>
                              <div className="mt-0.5 text-xs text-ink-3">{t('agri.actions.verify', 'Verify')}: {recVerify(rec, t)}</div>
                            </li>
                          ))}
                        </ul>
                      </Section>
                    )}

                    <div className="mt-10 border-t border-line">
                      <Disclosure title={t('agriculture.report.methodology', 'Methodology & thresholds')}>
                        <div className="space-y-0.5 text-xs">
                          <div>{apiAssessment.methodology.thresholdsSource}</div>
                          <div>{t('agri.overview.completeness', 'Data completeness')}: {apiAssessment.completeness}%</div>
                          {(apiAssessment.dataQuality?.missing || []).length > 0 && <div>{t('agri.report.limitationTitle', 'Data limitations')}: {(apiAssessment.dataQuality?.missing || []).join(', ')}</div>}
                        </div>
                      </Disclosure>
                    </div>
                  </>
                )}
              </div>
            )}

            {tab === 'assistant' && (
              <div className="max-w-[820px]">
                <Section
                  title={<span className="inline-flex items-center gap-2"><Sparkles size={16} className="text-[var(--ds-accent-text)]" /> {t('agriculture.assistant.title', 'Ask Agriculture')}</span>}
                  desc={<>{t('agriculture.assistant.subtitle', "Answers grounded in this field's available data")} · {t('agriculture.assistant.ruleBased', 'Rule-based analysis (no AI model)')}</>}
                  actions={<Tag tone="accent">{t('agriculture.assistant.clearContext', 'Context: {field}').replace('{field}', selectedField.name)}</Tag>}
                >
                  {chat.length === 0 && (
                    <div className="mb-3 flex flex-wrap gap-1.5">
                      {suggested.map(s => (
                        <button key={s.key} onClick={() => askQuestion(s.q)} className="rounded-full border border-line px-2.5 py-1 text-[11px] text-ink-2 hover:border-accent-text hover:text-accent-text">
                          {s.q}
                        </button>
                      ))}
                    </div>
                  )}

                  <div className="max-h-[420px] space-y-3 overflow-y-auto border-t border-line pt-3">
                    {chat.map((m, i) => (
                      <div key={i} className={`text-xs ${m.role === 'user' ? 'text-end' : ''}`}>
                        {m.role === 'user' ? (
                          <span className="inline-block rounded-[6px] bg-wash px-3 py-1.5 text-accent-text">{m.text}</span>
                        ) : m.answer ? (
                          <div className="space-y-1.5 rounded-[6px] border border-line bg-deep p-2.5">
                            <div><span className="text-ink-3">{t('agriculture.assistant.finding', 'Finding')}:</span> <span className="text-ink-2">{m.answer.finding}</span></div>
                            {(m.answer?.evidence || []).length > 0 && <div><span className="text-ink-3">{t('agriculture.assistant.evidence', 'Evidence')}:</span> <span className="text-ink-3">{m.answer.evidence.join(' · ')}</span></div>}
                            <div><span className="text-ink-3">{t('agriculture.assistant.interpretation', 'Interpretation')}:</span> <span className="text-ink-2">{m.answer.interpretation}</span></div>
                            <div><span className="text-ink-3">{t('agriculture.assistant.limitations', 'Limitations')}:</span> <span className="text-ink-3">{m.answer.limitations}</span></div>
                            <div><span className="text-ink-3">{t('agriculture.assistant.nextInvestigation', 'Next investigation')}:</span> <span className="text-ink-2">{m.answer.nextInvestigation}</span></div>
                          </div>
                        ) : (
                          <span className="inline-block rounded-[6px] border border-line px-3 py-1.5 text-ink-3">{m.text}</span>
                        )}
                      </div>
                    ))}
                    {chatBusy && <div className="flex items-center gap-1 text-xs text-ink-3"><span className="animate-pulse">●</span> {t('agriculture.assistant.thinking', 'Analyzing field data...')}</div>}
                    <div ref={chatEndRef} />
                  </div>

                  <div className="mt-3 flex gap-2">
                    <TextField
                      className="min-w-0 flex-1"
                      hideLabel
                      label={t('agriculture.assistant.placeholder', 'Ask about this field...')}
                      placeholder={t('agriculture.assistant.placeholder', 'Ask about this field...')}
                      value={chatInput}
                      onChange={e => setChatInput(e.target.value)}
                      onKeyDown={e => { if (e.key === 'Enter') askQuestion(chatInput); }}
                    />
                    <Button variant="primary" onClick={() => askQuestion(chatInput)} disabled={chatBusy || !chatInput.trim()}><Send size={14} /> {t('agriculture.assistant.send', 'Send')}</Button>
                  </div>
                </Section>
              </div>
            )}

          </div>
        </div>
      ) : (
        /* ---------- field directory (reference Fields page) ---------- */
        <div className="mt-6">
          <div className="mb-2 flex items-baseline justify-between gap-3">
            <div className="text-sm font-medium text-ink-2">
              {t('agriculture.registeredFields', 'Registered Fields')} <span className="num text-ink-3">({fields.length})</span>
            </div>
          </div>

          <div className="mb-4 flex flex-wrap items-center gap-2.5">
            <SearchField
              className="w-full sm:w-[300px]"
              label={t('agriculture.searchFields', 'Search fields')}
              placeholder={t('agriculture.searchFields', 'Search fields by name or crop…')}
              value={fieldSearch}
              onChange={setFieldSearch}
            />
            <Menu
              label={t('agriculture.filterFields', 'Filter fields')}
              width={230}
              align="start"
              trigger={(p) => (
                <Button {...p} icon={<Filter size={14} />}>
                  {t('agriculture.filter', 'Filter')}
                  {fieldFilter !== 'all' && <span className="grid h-4 min-w-4 place-items-center rounded-full bg-accent px-1 text-[10px] text-accent-ink">1</span>}
                </Button>
              )}
            >
              {(close) => (
                <>
                  {FIELD_FILTERS.map(([key, label]) => (
                    <button key={key} type="button" className={menuItem} aria-pressed={fieldFilter === key} onClick={() => { setFieldFilter(key); close(); }}>
                      <span className="w-3.5 text-accent-text">{fieldFilter === key ? <Check size={13} /> : null}</span>
                      {label}
                    </button>
                  ))}
                </>
              )}
            </Menu>
            <span className="ms-auto text-sm text-ink-3">{filteredFields.length} / {fields.length}</span>
          </div>

          {fields.length === 0 ? (
            <EmptyNote icon={<Sprout size={22} />} title={t('agriculture.noFields', 'No fields registered yet')} action={<Button size="sm" onClick={openCreate}>{t('agriculture.addField', 'Add Field')}</Button>}>
              {t('agriculture.noFieldsHint', 'Click "Add Field" to register your first field')}
            </EmptyNote>
          ) : (
            <DataTable
              label={t('agriculture.registeredFields', 'Registered Fields')}
              rows={filteredFields}
              cols={[
                {
                  key: 'name', header: t('agriculture.fieldName', 'Field'), sort: (f) => f.name,
                  cell: (f) => (
                    <span className="block min-w-0">
                      <span className="block truncate text-md text-ink">{f.name}</span>
                      <span className="block truncate text-sm text-ink-3">
                        {cropLabel(f.crop_type || f.current_crop, locale)}
                        {f.area_hectares ? ` · ${Number(f.area_hectares).toFixed(2)} ha` : ''}
                        {f.planting_date ? ` · ${t('agriculture.plantingDate', 'Planting Date')} ${fmtDate(f.planting_date, locale)}` : ''}
                      </span>
                    </span>
                  ),
                },
                {
                  key: 'assessment', header: t('agriculture.assessmentLabel', 'Assessment'), sort: (f) => (f.has_assessment ? 1 : 0),
                  cell: (f) => f.has_assessment
                    ? <Tag tone="mineral">{t('agriculture.assessmentAvailable', 'Assessment available')}</Tag>
                    : <Tag>{t('agriculture.assessmentPending', 'Assessment pending')}</Tag>,
                },
                {
                  key: 'ndvi', header: t('agriculture.meanNDVI', 'Mean NDVI'), end: true, sort: (f) => (f.latest_ndvi_mean == null ? -1 : Number(f.latest_ndvi_mean)),
                  cell: (f) => f.latest_ndvi_mean != null
                    ? <span className="num">{Number(f.latest_ndvi_mean).toFixed(3)} <span className="text-ink-3">{fmtDate(f.latest_ndvi_date, locale)}</span></span>
                    : <span className="text-[var(--ds-amber)]">{t('agriculture.noUsableObservation', 'No usable observation')}</span>,
                },
                {
                  key: 'quality', header: t('agri.soil.coverage', 'Coverage'), from: 'lg', end: true,
                  cell: (f) => f.latest_ndvi_mean != null
                    ? <QualityBadge pct={f.latest_ndvi_coverage != null ? Number(f.latest_ndvi_coverage) : null} />
                    : <span className="text-ink-3">—</span>,
                },
                {
                  key: 'actions', header: '', end: true,
                  cell: (f) => (
                    <span className="flex justify-end">
                      <IconButton label={t('agriculture.delete', 'Delete')} onClick={(e) => { e.stopPropagation(); deleteField(f.id); }}>
                        <Trash2 size={14} />
                      </IconButton>
                    </span>
                  ),
                },
              ] as Col<AgriField>[]}
              rowKey={(f) => f.id}
              selected={selectedField?.id ?? null}
              onRow={(f) => { setSelectedField(f); setMapMarker(null); }}
              empty={
                <EmptyNote title={t('agriculture.noMatch', 'No fields match the current filter.')} action={<Button size="sm" onClick={() => { setFieldSearch(''); setFieldFilter('all'); }}>{t('agriculture.clearFilters', 'Clear filters')}</Button>} />
              }
            />
          )}

          <Section
            title={t('agriculture.fieldMap', 'Field map')}
            desc={t('agriculture.fieldMapDesc', 'Click a field outline to open its workspace. Register a field to pin a location.')}
            className="mt-12"
          >
            <div className="overflow-hidden rounded-[8px] border border-line" style={{ height: 420 }}>
              <MapContainer center={mapCenter} zoom={5} className="h-full w-full" scrollWheelZoom={true}>
                <TileLayer url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" attribution='&copy; OpenStreetMap' />
                <MapClickCatcher active={false} onPick={handleMapPick} />
                {fields.map(field => {
                  const coords = geoJsonToLatLngs(field.boundary_geojson);
                  if (coords.length === 0) return null;
                  return (
                    <Polygon key={field.id} positions={coords}
                      pathOptions={{ color: selectedField?.id === field.id ? '#10b981' : '#6366f1', fillColor: selectedField?.id === field.id ? '#10b981' : '#6366f1', fillOpacity: 0.2, weight: 2 }}
                      eventHandlers={{ click: () => { setSelectedField(field); setMapMarker(null); } }} />
                  );
                })}
                {mapMarker && (
                  <Marker position={mapMarker} icon={L.divIcon({ className: '', html: '<div style="background:#10b981;width:14px;height:14px;border-radius:50%;border:2px solid #fff;box-shadow:0 0 4px rgba(0,0,0,.5)"></div>', iconSize: [14, 14] })}>
                    <Popup>{showCreate ? t('agriculture.newFieldLocation', 'New field location') : t('agriculture.fieldCentre', 'Field centre')}</Popup>
                  </Marker>
                )}
                {selectedCenter && !mapMarker && !showCreate && (
                  <Marker position={selectedCenter} icon={L.divIcon({ className: '', html: '<div style="background:#10b981;width:14px;height:14px;border-radius:50%;border:2px solid #fff;box-shadow:0 0 4px rgba(0,0,0,.5)"></div>', iconSize: [14, 14] })}>
                    <Popup>{selectedField?.name}</Popup>
                  </Marker>
                )}
              </MapContainer>
            </div>
          </Section>
        </div>
      )}
    </div>
  );
}
