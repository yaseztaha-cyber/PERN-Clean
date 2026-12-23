import { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import {
  LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend,
} from 'recharts';
import { apiClient } from '../lib/api-client';
import { useI18n } from '../lib/i18n';
import { PageHeader, Card, Btn, Pill, LoadingState } from '../components/ui';
import { NdviExplainer, QualityBadge } from '../components/evidence';
import { MapContainer, TileLayer, Polygon, Marker, Popup, useMapEvents } from 'react-leaflet';
import 'leaflet/dist/leaflet.css';
import {
  Sprout, MapPin, Plus, Trash2, Satellite, Droplets, Thermometer, Wind, CloudRain,
  Search, X, Pencil, Check, Sparkles, Send, AlertTriangle, Clock, Leaf, CheckCircle2, Cpu,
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
  const tone: Record<string, 'emerald' | 'cyan' | 'amber' | 'rose' | 'slate'> = {
    current: 'emerald', forecast: 'cyan', historical: 'amber', stale: 'rose', unavailable: 'slate', noDate: 'slate',
  };
  return <Pill tone={tone[label] || 'slate'}>{t(`agriculture.freshness.${label}`, label)}</Pill>;
}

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
    <Card>
      <div className="font-semibold mb-2 flex items-center gap-2">
        <Droplets size={16} className="text-[var(--cyan)]" /> {t('agri.wapor.title', 'Water & productivity (FAO WaPOR)')}
        <Pill tone="cyan">FAO</Pill>
      </div>
      <div className="text-xs text-[var(--text-tertiary)] mb-3">{t('agri.wapor.subtitle', 'Remote-sensing water and productivity products — model estimates, not direct field measurements.')}</div>
      {loading && <LoadingState label={t('agri.wapor.loading', 'Loading WaPOR...')} />}
      {error && <div className="text-red-400 text-sm mb-2">{error}</div>}
      {mapsets.length === 0 && !loading && <Btn variant="ghost" size="sm" onClick={loadMapsets}>{t('agri.wapor.products', 'Load WaPOR products')}</Btn>}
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
              <Btn variant="primary" size="sm" onClick={loadStats} disabled={statsLoading}>{statsLoading ? '…' : t('agri.wapor.loadStats', 'Field statistics')}</Btn>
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
    </Card>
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
  const relTone = relation === 'comparable' ? 'emerald' : relation === 'partially' ? 'amber' : 'slate';

  return (
    <Card>
      <div className="font-semibold mb-2 flex items-center gap-2">
        <Sparkles size={16} className="text-[var(--emerald)]" /> {t('agri.cross.title', 'Cross-source analysis')}
        <span className="ms-auto"><Pill tone={relTone as any}>{relLabel}</Pill></span>
      </div>
      {loading && <div className="text-xs text-[var(--text-tertiary)]">{t('agri.wapor.loading', 'Loading...')}</div>}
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
    </Card>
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
    <Card>
      <div className="flex items-center justify-between mb-1">
        <div className="font-semibold flex items-center gap-2">
          <Sprout size={16} className="text-[var(--emerald)]" /> {t('agri.soil.title', 'Soil Intelligence')}
        </div>
        <Pill tone="cyan">{t('agri.soil.source', 'SoilGrids · 250 m')}</Pill>
      </div>
      <div className="text-[11px] text-[var(--text-tertiary)] mb-4 leading-relaxed">
        {t('agri.soil.subtitle', 'Mapped predictive soil properties (ISRIC SoilGrids). These are spatial model estimates, not laboratory samples from this field.')}
      </div>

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
                <Pill tone="emerald">{t('agri.soil.derived', 'Derived USDA class')}: <strong>{texture.textureClass || '—'}</strong></Pill>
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
    </Card>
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
  const connTone = (c: string) => c === 'connected' ? 'emerald' : c === 'stale' ? 'amber' : c === 'offline' ? 'rose' : 'slate';
  const assignedIds = new Set((devices || []).map((d: any) => d?.deviceId));
  const unassigned = (allDevices || []).filter((d: any) => !assignedIds.has(d?.id));

  return (
    <Card>
      <div className="flex items-center justify-between mb-1">
        <div className="font-semibold flex items-center gap-2">
          <Cpu size={16} className="text-[var(--emerald)]" /> {t('agri.fieldSensors.title', 'Field Sensor Network')}
        </div>
        <Pill tone="cyan">{t('agri.fieldSensors.badge', 'IOT DEVICES')}</Pill>
      </div>
      <div className="text-[11px] text-[var(--text-tertiary)] mb-4 leading-relaxed">
        {t('agri.fieldSensors.subtitle', 'Physical IoT sensor devices assigned to this field. Readings are genuine device measurements.')}
      </div>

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
                <Pill tone={connTone(d.connection)}>{d.connection}</Pill>
              </div>
              <div className="flex gap-2 mt-2">
                <Btn variant="ghost" size="sm" onClick={() => loadReadings(d.deviceId)}>{t('agri.fieldSensors.viewReadings', 'View Readings')}</Btn>
                <Btn variant="danger" size="sm" onClick={() => unassign(d.deviceId)}>{t('agri.fieldSensors.unassign', 'Unassign')}</Btn>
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
              <Btn key={d.id} variant="ghost" size="sm" onClick={() => assign(d.id)}>
                <Plus size={12} /> {d.name || d.id}
              </Btn>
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
    </Card>
  );
}

export default function AgriculturePage() {
  const { t, locale, dir } = useI18n();
  const [fields, setFields] = useState<AgriField[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedField, setSelectedField] = useState<AgriField | null>(null);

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

  const statusTone: Record<string, 'emerald' | 'amber' | 'rose' | 'slate' | 'cyan'> = {
    conditions_observed: 'emerald', attention_suggested: 'amber', insufficient_evidence: 'slate',
    historical_only: 'amber', data_unavailable: 'rose',
  };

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
    <div dir={dir} className="max-w-[1400px] mx-auto space-y-6 agriculture-page">
      <PageHeader
        title={t('agriculture.title', 'Agriculture Intelligence')}
        subtitle={t('agriculture.subtitle', 'Satellite-based agricultural monitoring and crop analysis')}
        right={
          <Btn variant="primary" onClick={showCreate ? () => setShowCreate(false) : openCreate}>
            {showCreate ? <X size={14} /> : <Plus size={14} />} {showCreate ? t('agriculture.close', 'Close') : t('agriculture.addField', 'Add Field')}
          </Btn>
        }
      />

      {error && (
        <Card className="border-red-500/30 bg-red-500/5">
          <div className="flex items-center justify-between">
            <div className="text-red-400 text-sm">{error}</div>
            <button className="text-xs text-[var(--text-tertiary)] hover:text-red-400" onClick={() => setError(null)}>{t('agriculture.close', 'Close')}</button>
          </div>
        </Card>
      )}

      {showCreate && (
        <Card>
          <div className="font-semibold mb-3 flex items-center gap-2">
            <Sprout size={16} /> {editingId ? t('agriculture.editField', 'Edit Field') : t('agriculture.newField', 'Register New Field')}
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mb-3">
            <div>
              <label className="text-[10px] text-[var(--text-disabled)] uppercase block mb-1">{t('agriculture.fieldName', 'Field Name')} *</label>
              <input value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} placeholder={locale === 'ar' ? 'مثال: الحقل الشمالي' : 'e.g. North Plot'}
                className="w-full px-3 py-2 rounded-[var(--radius-sm)] bg-[var(--surface)] border border-[var(--border)] text-sm" />
            </div>
            <div>
              <label className="text-[10px] text-[var(--text-disabled)] uppercase block mb-1">{t('agriculture.variety', 'Variety')}</label>
              <input value={form.crop_variety} onChange={e => setForm({ ...form, crop_variety: e.target.value })} placeholder={t('agriculture.notes', 'Optional')}
                className="w-full px-3 py-2 rounded-[var(--radius-sm)] bg-[var(--surface)] border border-[var(--border)] text-sm" />
            </div>
          </div>

          <div className="mb-3">
            <label className="text-[10px] text-[var(--text-disabled)] uppercase block mb-1">{t('agriculture.crop', 'Crop')} *</label>
            <div className="relative">
              <Search size={14} className="absolute text-[var(--text-disabled)]" style={{ insetInlineStart: '0.625rem', top: '0.625rem' }} />
              <input type="text" placeholder={t('agriculture.searchCrops', 'Search crops...')} value={cropSearch}
                onChange={e => setCropSearch(e.target.value)} style={{ paddingInlineStart: '2rem' }}
                className="w-full px-3 py-2 rounded-[var(--radius-sm)] bg-[var(--surface)] border border-[var(--border)] text-sm" />
            </div>
            {form.crop_type && (
              <div className="mt-1.5 text-xs text-[var(--emerald)] flex items-center gap-1"><Check size={12} /> {t('agriculture.cropSelected', 'Selected')}: {cropLabel(form.crop_type, locale)}</div>
            )}
            <div className="mt-2 max-h-[180px] overflow-y-auto space-y-2 border border-[var(--border)] rounded-[var(--radius-sm)] p-2">
              {CROP_CATEGORIES.map(cat => {
                const catCrops = filteredCrops.filter(c => c.category === cat.en);
                if (catCrops.length === 0) return null;
                return (
                  <div key={cat.en}>
                    <div className="text-[10px] font-semibold text-[var(--text-disabled)] uppercase tracking-wider mb-1 px-1">{categoryLabel(cat.en, locale)}</div>
                    <div className="grid grid-cols-2 md:grid-cols-3 gap-1.5">
                      {catCrops.map(crop => (
                        <button key={crop.id} onClick={() => setForm({ ...form, crop_type: crop.id })}
                          className={`px-2.5 py-1.5 rounded-[var(--radius-sm)] border text-xs text-start transition-all ${form.crop_type === crop.id ? 'border-[var(--emerald)] bg-[var(--emerald)]/10 text-[var(--emerald)]' : 'border-[var(--border)] hover:border-[var(--text-tertiary)] text-[var(--text-secondary)]'}`}>
                          {locale === 'ar' ? crop.labelAr : crop.label}
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })}
              {filteredCrops.length === 0 && <div className="text-xs text-[var(--text-disabled)] text-center py-4">{t('agriculture.noCropsMatch', 'No crops match your search')}</div>}
            </div>
          </div>

          <div className="mb-3">
            <label className="text-[10px] text-[var(--text-disabled)] uppercase block mb-1">{t('agriculture.location', 'Location')}</label>
            <div className="flex gap-2">
              <input type="text" placeholder={t('agriculture.locationPlaceholder', 'Search a city or place')} value={locQuery}
                onChange={e => setLocQuery(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') searchLocation(); }}
                className="flex-1 px-3 py-2 rounded-[var(--radius-sm)] bg-[var(--surface)] border border-[var(--border)] text-sm" />
              <Btn variant="ghost" onClick={searchLocation} disabled={locLoading}>{locLoading ? '...' : t('agriculture.search', 'Search')}</Btn>
            </div>
            {locError && <div className="text-xs text-red-400 mt-1">{locError}</div>}
            {locResults.length > 0 && (
              <div className="mt-1.5 border border-[var(--border)] rounded-[var(--radius-sm)] max-h-[160px] overflow-y-auto">
                {locResults.map((r, i) => (
                  <button key={i} onClick={() => pickLocation(r)} className="w-full text-start px-3 py-2 text-xs hover:bg-[var(--surface)] border-b border-[var(--border)] last:border-0">
                    <div className="text-[var(--text-secondary)]">{r.display_name}</div>
                    <div className="text-[10px] text-[var(--text-disabled)]" dir="ltr">{r.lat.toFixed(5)}, {r.lon.toFixed(5)}</div>
                  </button>
                ))}
              </div>
            )}
            {pickedLocation && (
              <div className="mt-1.5 text-xs text-[var(--emerald)] flex items-center gap-1"><MapPin size={12} /> {pickedLocation.label} <span dir="ltr">({pickedLocation.lat.toFixed(5)}, {pickedLocation.lng.toFixed(5)})</span></div>
            )}
          </div>

          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-3">
            <div>
              <label className="text-[10px] text-[var(--text-disabled)] uppercase block mb-1">{t('agriculture.latitude', 'Latitude')} *</label>
              <input type="number" step="any" value={form.lat} onChange={e => setForm({ ...form, lat: e.target.value })} placeholder="-90..90" dir="ltr"
                className="w-full px-3 py-2 rounded-[var(--radius-sm)] bg-[var(--surface)] border border-[var(--border)] text-sm" />
            </div>
            <div>
              <label className="text-[10px] text-[var(--text-disabled)] uppercase block mb-1">{t('agriculture.longitude', 'Longitude')} *</label>
              <input type="number" step="any" value={form.lng} onChange={e => setForm({ ...form, lng: e.target.value })} placeholder="-180..180" dir="ltr"
                className="w-full px-3 py-2 rounded-[var(--radius-sm)] bg-[var(--surface)] border border-[var(--border)] text-sm" />
            </div>
            <div>
              <label className="text-[10px] text-[var(--text-disabled)] uppercase block mb-1">{t('agriculture.areaHa', 'Area (ha)')} *</label>
              <input type="number" step="any" min="0" value={form.area} onChange={e => setForm({ ...form, area: e.target.value })} placeholder="2.5" dir="ltr"
                className="w-full px-3 py-2 rounded-[var(--radius-sm)] bg-[var(--surface)] border border-[var(--border)] text-sm" />
            </div>
            <div>
              <label className="text-[10px] text-[var(--text-disabled)] uppercase block mb-1">{t('agriculture.plantingDate', 'Planting Date')}</label>
              <input type="date" lang={locale} value={form.planting_date} onChange={e => setForm({ ...form, planting_date: e.target.value })}
                className="w-full px-3 py-2 rounded-[var(--radius-sm)] bg-[var(--surface)] border border-[var(--border)] text-sm" />
            </div>
            <div>
              <label className="text-[10px] text-[var(--text-disabled)] uppercase block mb-1">{t('agriculture.expectedHarvest', 'Expected Harvest')}</label>
              <input type="date" lang={locale} value={form.expected_harvest_date} onChange={e => setForm({ ...form, expected_harvest_date: e.target.value })}
                className="w-full px-3 py-2 rounded-[var(--radius-sm)] bg-[var(--surface)] border border-[var(--border)] text-sm" />
            </div>
            <div className="md:col-span-3">
              <label className="text-[10px] text-[var(--text-disabled)] uppercase block mb-1">{t('agriculture.notes', 'Notes')}</label>
              <input type="text" value={form.notes} onChange={e => setForm({ ...form, notes: e.target.value })} placeholder={t('agriculture.notes', 'Optional')}
                className="w-full px-3 py-2 rounded-[var(--radius-sm)] bg-[var(--surface)] border border-[var(--border)] text-sm" />
            </div>
          </div>

          {!editingId && (
            <div className="mb-3">
              <button className="text-xs text-[var(--text-tertiary)] hover:text-[var(--text-secondary)]" onClick={() => setShowAdvanced(!showAdvanced)}>
                {showAdvanced ? t('agriculture.hideAdvanced', 'Hide advanced') : t('agriculture.advancedBoundary', 'Show advanced boundary options')}
              </button>
              {showAdvanced && (
                <div className="mt-2">
                  <label className="text-[10px] text-[var(--text-disabled)] uppercase block mb-1">{t('agriculture.boundaryLabel', 'Boundary GeoJSON (optional)')}</label>
                  <textarea value={form.boundary} onChange={e => setForm({ ...form, boundary: e.target.value })}
                    placeholder='{"type":"Polygon","coordinates":[[[lng,lat],...]]}' dir="ltr"
                    className="w-full px-3 py-2 rounded-[var(--radius-sm)] bg-[var(--surface)] border border-[var(--border)] text-sm font-mono h-20" />
                  <div className="text-[10px] text-[var(--text-disabled)] mt-1">{t('agriculture.boundaryHint', 'If left empty, an approximate square is generated.')}</div>
                </div>
              )}
            </div>
          )}

          {formError && <div className="mb-3 text-sm text-red-400 bg-red-500/10 border border-red-500/30 rounded-[var(--radius-sm)] px-3 py-2">{formError}</div>}

          <div className="flex gap-2">
            <Btn variant="primary" onClick={saveField} disabled={saving}>{saving ? t('agriculture.saving', 'Saving...') : editingId ? t('agriculture.saveChanges', 'Save Changes') : t('agriculture.createField', 'Create Field')}</Btn>
            <Btn variant="ghost" onClick={() => setShowCreate(false)}>{t('agriculture.cancel', 'Cancel')}</Btn>
          </div>
        </Card>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="lg:col-span-1 space-y-3">
          <div className="text-sm font-semibold text-[var(--text-secondary)]">{t('agriculture.registeredFields', 'Registered Fields')} ({fields.length})</div>
          {fields.length > 1 && (
            <div className="space-y-2">
              <input type="search" value={fieldSearch} onChange={e => setFieldSearch(e.target.value)}
                placeholder={t('agriculture.searchFields', 'Search fields by name or crop…')}
                className="w-full px-3 py-2 rounded-[var(--radius-sm)] bg-[var(--surface)] border border-[var(--border)] text-sm" />
              <div className="flex flex-wrap gap-1">
                {([
                  ['all', 'All fields'],
                  ['usable', 'Usable observation'],
                  ['partial', 'Partial observation'],
                  ['no-usable', 'No usable observation'],
                  ['assessment', 'Assessment available'],
                  ['no-assessment', 'Assessment pending'],
                ] as const).map(([key, label]) => (
                  <button key={key} onClick={() => setFieldFilter(key)}
                    className={`px-2 py-1 rounded-full text-[10px] border ${fieldFilter === key ? 'bg-[var(--emerald)]/15 border-[var(--emerald)] text-[var(--emerald)]' : 'border-[var(--border)] text-[var(--text-tertiary)] hover:text-[var(--text-secondary)]'}`}>
                    {label}
                  </button>
                ))}
              </div>
            </div>
          )}
          {fields.length === 0 ? (
            <Card className="text-center py-8 text-[var(--text-disabled)]">
              <Sprout size={32} className="mx-auto mb-2 opacity-50" />
              <div className="text-sm">{t('agriculture.noFields', 'No fields registered yet')}</div>
              <div className="text-xs mt-1">{t('agriculture.noFieldsHint', 'Click "Add Field" to register your first field')}</div>
            </Card>
          ) : filteredFields.length === 0 ? (
            <Card className="text-center py-6 text-[var(--text-disabled)]">
              <div className="text-sm">No fields match the current filter.</div>
            </Card>
          ) : (
            filteredFields.map(field => (
              <Card key={field.id}
                className={`cursor-pointer transition-all ${selectedField?.id === field.id ? 'ring-1 ring-[var(--emerald)]' : 'hover:bg-[var(--surface)]'}`}
                onClick={() => { setSelectedField(field); setMapMarker(null); }}>
                <div className="flex items-center justify-between">
                  <div>
                    <div className="font-medium text-sm">{field.name}</div>
                    <div className="text-xs text-[var(--text-tertiary)]">{cropLabel(field.crop_type || field.current_crop, locale)} · {field.area_hectares ? Number(field.area_hectares).toFixed(2) + ' ha' : '—'}{field.planting_date ? ` · planted ${fmtDate(field.planting_date, locale)}` : ''}</div>
                  </div>
                  <button onClick={(e) => { e.stopPropagation(); deleteField(field.id); }} className="p-1 rounded hover:bg-red-500/20 text-red-400"><Trash2 size={14} /></button>
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  {field.crop_type && <Pill tone="emerald">{cropLabel(field.crop_type, locale)}</Pill>}
                  {field.latest_ndvi_mean != null ? (
                    <>
                      <span className="text-[10px] text-[var(--text-tertiary)]">NDVI {Number(field.latest_ndvi_mean).toFixed(3)} · {fmtDate(field.latest_ndvi_date, locale)}</span>
                      <QualityBadge pct={field.latest_ndvi_coverage != null ? Number(field.latest_ndvi_coverage) : null} />
                    </>
                  ) : (
                    <span className="text-[10px] text-amber-500">No usable recent observation</span>
                  )}
                  {field.has_assessment
                    ? <Pill tone="emerald">Assessment available</Pill>
                    : <Pill tone="slate">Assessment pending</Pill>}
                </div>
              </Card>
            ))
          )}
        </div>

        <div className="lg:col-span-2">
          <Card className="h-[500px] p-0 overflow-hidden">
            <MapContainer center={mapCenter} zoom={showCreate ? 12 : 5} className="h-full w-full" scrollWheelZoom={true}>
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
          </Card>
        </div>
      </div>

      {selectedField && report && (
        <Card>
          <div className="flex items-center justify-between mb-4 flex-wrap gap-2">
            <div className="font-semibold text-lg flex items-center gap-2"><Sprout size={18} /> {selectedField.name}</div>
            <div className="flex items-center gap-2">
              <Pill tone="emerald">{cropLabel(selectedField.crop_type, locale)}</Pill>
              <a href={`#/atlas?field=${encodeURIComponent(selectedField.id)}`} className="text-xs text-[var(--emerald)] hover:underline">{t('agriculture.viewInAtlas', 'View in Atlas')}</a>
              <Btn variant="ghost" onClick={() => openEdit(selectedField)}><Pencil size={13} /> {t('agriculture.edit', 'Edit')}</Btn>
            </div>
          </div>

          {/* In-workspace navigation */}
          <div className="flex flex-wrap gap-1.5 mb-4">
            {([
              ['ws-assessment', 'Assessment'],
              ['ws-vegetation', 'Vegetation'],
              ['ws-soil', 'Soil'],
              ['ws-water', 'Water'],
              ['ws-history', 'History'],
            ] as const).map(([id, label]) => (
              <button key={id} onClick={() => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
                className="px-2.5 py-1 rounded-full text-[10px] border border-[var(--border)] text-[var(--text-tertiary)] hover:text-[var(--emerald)] hover:border-[var(--emerald)]">
                {label}
              </button>
            ))}
          </div>

          {/* Field situation overview — current evidence at a glance */}
          <div className="mb-4 p-3 rounded-lg bg-[var(--background)] border border-[var(--border)]">
            <div className="text-[10px] text-[var(--text-disabled)] uppercase mb-2">{t('agriculture.situation', 'Field situation')}</div>
            <div className="grid grid-cols-2 md:grid-cols-5 gap-3 text-[11px]">
              <div>
                <div className="text-[9px] uppercase text-[var(--text-disabled)]">Vegetation</div>
                {cropLatest && cropLatest.mean != null ? (
                  <div className="mt-0.5">NDVI {cropLatest.mean.toFixed(3)} · {fmtDate(cropLatest.date, locale)}<div style={{ marginTop: 2 }}><QualityBadge pct={cropLatest.coverage != null ? Number(cropLatest.coverage) : null} /></div></div>
                ) : <div className="mt-0.5 text-amber-500">No usable observation</div>}
              </div>
              <div>
                <div className="text-[9px] uppercase text-[var(--text-disabled)]">Assessment</div>
                {apiAssessment ? (
                  <div className="mt-0.5">{apiAssessment.status}{(apiAssessment as any).version ? ` · ${(apiAssessment as any).version}` : ''}</div>
                ) : <div className="mt-0.5 text-[var(--text-tertiary)]">{apiAssessmentLoading ? 'Generating…' : 'Not published yet'}</div>}
              </div>
              {(['soil', 'wapor', 'weather'] as const).map(srcKey => {
                const src = sourceHealth?.sources?.find((s: any) => String(s.source || '').toLowerCase().includes(srcKey));
                return (
                  <div key={srcKey}>
                    <div className="text-[9px] uppercase text-[var(--text-disabled)]">{srcKey === 'wapor' ? 'Water' : srcKey[0].toUpperCase() + srcKey.slice(1)}</div>
                    <div className="mt-0.5">
                      {!sourceHealth ? <span className="text-[var(--text-tertiary)]">Checking…</span>
                        : src ? <span className={src.usable ? 'text-[var(--emerald)]' : src.available ? 'text-amber-500' : 'text-[var(--text-disabled)]'}>{src.freshness}{src.observationDate ? ` · ${fmtDate(src.observationDate, locale)}` : ''}</span>
                        : <span className="text-[var(--text-disabled)]">Unavailable</span>}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Field Decision Center — authoritative backend assessment */}
          {apiAssessmentLoading && (
            <div className="mb-4 p-4 rounded-lg bg-[var(--surface)] border border-[var(--border)] animate-pulse">
              <div className="h-4 bg-[var(--surface)] rounded w-1/3 mb-2" />
              <div className="h-16 bg-[var(--surface)] rounded" />
            </div>
          )}
          {apiAssessment && (
            <div id="ws-assessment" className="mb-4 p-4 rounded-lg bg-[var(--surface)] border border-[var(--border)]">
              <div className="flex items-start justify-between gap-3 flex-wrap mb-3">
                <div>
                  <div className="text-[10px] text-[var(--text-disabled)] uppercase mb-1">{t('fdc.title', 'Field Decision Center')}</div>
                  <Pill tone={STATUS_TONE[apiAssessment.status] || 'slate'}>
                    {t(`fdc.${apiAssessment.status === 'healthy' ? 'good' : apiAssessment.status === 'monitor' ? 'needsAttention' : apiAssessment.status === 'warning' ? 'needsAttention' : apiAssessment.status === 'critical' ? 'critical' : 'insufficientData'}`, apiAssessment.status)}
                  </Pill>
                </div>
                <div className="text-[10px] text-[var(--text-tertiary)] text-end">
                  <div>{t('fdc.confidence', 'Confidence')}: {t(`agri.confidence.${apiAssessment.confidence}`, apiAssessment.confidence)}</div>
                  <div>{t('fdc.dataCompleteness', 'Data completeness')}: {apiAssessment.completeness}%</div>
                </div>
              </div>

              <div className="text-xs text-[var(--text-secondary)] mb-3 leading-relaxed">{apiAssessment.summary}</div>

              {/* Source availability */}
              {apiAssessment.sourceStatus && (
                <div className="mb-3">
                  <div className="flex flex-wrap gap-1.5">
                    {Object.entries(apiAssessment.sourceStatus as Record<string, string>).map(([k, v]) => (
                      <span key={k} className="flex items-center gap-1 text-[10px] text-[var(--text-tertiary)] border border-[var(--border)] rounded-full px-2 py-0.5">
                        {k}: <span className={`font-medium ${v === 'available' ? 'text-[var(--emerald)]' : v === 'partial' || v === 'historical' ? 'text-amber-500' : 'text-[var(--text-disabled)]'}`}>{t(`agri.sourceStatus.${v}`, v)}</span>
                      </span>
                    ))}
                  </div>
                  {(() => {
                    const incomplete = Object.entries(apiAssessment.sourceStatus as Record<string, string>)
                      .filter(([, v]) => v !== 'available')
                      .map(([k]) => k);
                    if (incomplete.length === 0) return null;
                    return (
                      <div className="text-[10px] text-amber-500 mt-1.5 leading-relaxed">
                        {t('agriculture.assessment.evidenceNote', 'Evidence consumed by this assessment is incomplete')} ({incomplete.join(', ')}). Findings are limited accordingly — treat conclusions that depend on those inputs with caution.
                      </div>
                    );
                  })()}
                </div>
              )}

              {/* Source health detail (cached background snapshot) */}
              {sourceHealth && Array.isArray(sourceHealth.sources) && (
                <div className="mb-3 pt-2 border-t border-[var(--border)]">
                  <div className="text-[10px] text-[var(--text-disabled)] uppercase mb-1.5">{t('fdc.sourceHealth', 'Source health')}</div>
                  <div className="flex flex-wrap gap-1.5">
                    {sourceHealth.sources.map((s: any, i: number) => (
                      <span key={i} className="flex items-center gap-1 text-[10px] text-[var(--text-tertiary)] border border-[var(--border)] rounded-full px-2 py-0.5">
                        {s.source}: <span className={`font-medium ${s.usable ? 'text-[var(--emerald)]' : s.available ? 'text-amber-500' : 'text-[var(--text-disabled)]'}`}>{s.freshness}</span>
                        {s.observationDate && <span className="text-[var(--text-disabled)]">· {new Date(s.observationDate).toLocaleDateString()}</span>}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {/* Forecast horizons */}
              {forecast && forecast.horizons && (
                <div className="mb-3 pt-2 border-t border-[var(--border)]">
                  <div className="text-[10px] text-[var(--text-disabled)] uppercase mb-1.5">{t('fdc.forecast', 'Forecast horizons')}</div>
                  <div className="flex flex-wrap gap-1.5">
                    {Object.entries(forecast.horizons as Record<string, any>).map(([k, v]) => (
                      <span key={k} className="flex items-center gap-1 text-[10px] text-[var(--text-tertiary)] border border-[var(--border)] rounded-full px-2 py-0.5">
                        {k}: <span className={`font-medium ${v.available ? 'text-[var(--emerald)]' : 'text-[var(--text-disabled)]'}`}>{v.available ? v.horizon : t('fdc.unavailable', 'unavailable')}</span>
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {/* Full-season outlook (persisted NDVI forecast runs) */}
              <div className="mb-3 pt-2 border-t border-[var(--border)]">
                <div className="flex items-center justify-between mb-1.5">
                  <div className="text-[10px] text-[var(--text-disabled)] uppercase">{t('agriculture.seasonOutlook', 'Full-season outlook (NDVI)')}</div>
                  <button onClick={runSeasonForecast} disabled={forecastBusy} className="text-[10px] px-2 py-0.5 rounded-full border border-[var(--border)] text-[var(--text-tertiary)] hover:border-[var(--emerald)] disabled:opacity-50">
                    {forecastBusy ? t('agriculture.running', 'Running…') : t('agriculture.runForecast', 'Run forecast')}
                  </button>
                </div>
                {seasonForecastRun ? (
                  <div className="text-xs text-[var(--text-secondary)] space-y-1">
                    {(() => {
                      const imm = seasonForecastValues.find((v: any) => v.horizon === 'immediate');
                      const med = seasonForecastValues.filter((v: any) => v.horizon === 'medium').length;
                      const sea = seasonForecastValues.filter((v: any) => v.horizon === 'seasonal').length;
                      const rem = seasonForecastValues.filter((v: any) => v.horizon === 'remaining_season').length;
                      return (
                        <>
                          <div>
                            {imm
                              ? <>{t('agriculture.immediate7', 'Next 7 days (persistence)')}: NDVI {imm.value} · {new Date(imm.target_time).toLocaleDateString()} <span className="text-[var(--text-disabled)]">(Forecast)</span></>
                              : <span className="text-[var(--text-disabled)]">{t('agriculture.immediateUnavailable', 'Immediate horizon unavailable — no usable NDVI observations.')}</span>}
                          </div>
                          <div className="text-[10px] text-[var(--text-disabled)]">
                            {t('agriculture.climatologyDays', 'Climatology days — medium: {n} · seasonal: {m} · remaining season: {k} (no value fabricated where history is missing)').replace('{n}', String(med)).replace('{m}', String(sea)).replace('{k}', String(rem))}
                          </div>
                        </>
                      );
                    })()}
                  </div>
                ) : (
                  <div className="text-xs text-[var(--text-tertiary)]">{t('agriculture.noForecastRun', 'No forecast run yet for this field.')}</div>
                )}
              </div>

              {/* Annual intelligence (persisted-evidence summaries) */}
              {annualSummaries.length > 0 && (
                <div className="mb-3 pt-2 border-t border-[var(--border)]">
                  <div className="text-[10px] text-[var(--text-disabled)] uppercase mb-1.5">{t('agriculture.annualIntelligence', 'Annual intelligence')}</div>
                  <div className="space-y-1">
                    {annualSummaries.map((s: any) => (
                      <div key={s.year} className="text-xs text-[var(--text-secondary)]">
                        <span className="font-medium">{s.year}</span>
                        {s.ndviMean != null && <> · NDVI mean {Number(s.ndviMean).toFixed(4)} · {s.ndviObsCount} usable obs{s.ndviValidCoverage != null ? ` · coverage ${Number(s.ndviValidCoverage).toFixed(1)}%` : ''}</>}
                        {s.insights?.[0]?.text && <div className="text-[10px] text-[var(--text-tertiary)]">{s.insights[0].text}</div>}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Crop simulation (AquaCrop — Simulated, experimental, uncalibrated) */}
              {simStatus && (
                <div className="mb-3 pt-2 border-t border-[var(--border)]">
                  <div className="flex items-center justify-between mb-1.5">
                    <div className="text-[10px] text-[var(--text-disabled)] uppercase">{t('agriculture.cropSimulation', 'Crop simulation (AquaCrop)')}</div>
                    <Pill tone={simStatus.status === 'configured_uncalibrated' ? 'cyan' : simStatus.status === 'experimental' ? 'emerald' : 'slate'}>{simStatus.status}</Pill>
                  </div>
                  {(simStatus.checks || []).filter((c: any) => !c.ok).length > 0 && (
                    <div className="text-[10px] text-amber-500 mb-1">
                      {t('agriculture.simMissingInputs', 'Missing inputs: {(names)}').replace('{(names)}', (simStatus.checks || []).filter((c: any) => !c.ok).map((c: any) => c.name).join(', '))}
                    </div>
                  )}
                  <button onClick={runCropSim} disabled={simBusy || simStatus.status !== 'configured_uncalibrated'} className="text-[10px] px-2 py-0.5 rounded-full border border-[var(--border)] text-[var(--text-tertiary)] hover:border-[var(--emerald)] disabled:opacity-50">
                    {simBusy ? t('agriculture.running', 'Running…') : t('agriculture.runSimulation', 'Run simulation')}
                  </button>
                  {simResult && (
                    <div className="text-xs text-[var(--text-secondary)] mt-1.5">
                      {simResult.runId ? <>{t('agriculture.simRun', 'Run')} {simResult.runId} · {simResult.status} · </> : null}
                      {simResult.outputs?.finalStats?.[0]
                        ? <>{t('agriculture.simDryYield', 'Simulated dry yield')}: {simResult.outputs.finalStats[0].dry_yield_t_ha} t/ha <span className="text-[var(--text-disabled)]">(Simulated, uncalibrated — not a forecast)</span></>
                        : <span className="text-[var(--text-tertiary)]">{simResult.outputs?.error || simResult.outputs?.reason || t('agriculture.simNoResult', 'No simulated harvest recorded for this run.')}</span>}
                    </div>
                  )}
                </div>
              )}

              {/* Main concerns */}
              {(apiAssessment.findings || []).filter((f: any) => f.severity === 'critical' || f.severity === 'warning' || f.severity === 'monitor').length > 0 && (
                <div className="mb-3">
                  <div className="text-[10px] text-[var(--text-disabled)] uppercase mb-1.5">{t('fdc.concerns', 'Main concerns')}</div>
                  <div className="space-y-1.5">
                    {(apiAssessment.findings || []).filter((f: any) => ['critical', 'warning', 'monitor'].includes(f.severity)).slice(0, 5).map((f: any, i: number) => (
                      <div key={i} className="flex items-start gap-2 text-xs">
                        <span className="mt-0.5"><Pill tone={SEVERITY_TONE[f.severity] || 'slate'}>{t(`agri.severity.${f.severity}`, f.severity)}</Pill></span>
                        <span className="text-[var(--text-secondary)]">{findingTitle(f, t)}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
              {(apiAssessment.findings || []).filter((f: any) => ['critical', 'warning', 'monitor'].includes(f.severity)).length === 0 && (
                <div className="text-xs text-[var(--text-tertiary)] mb-3">{t('fdc.noConcerns', 'No concerning indicators detected from available evidence.')}</div>
              )}

              {/* Priority recommendations */}
              {(apiAssessment.recommendations || []).length > 0 && (
                <div className="mb-3">
                  <div className="text-[10px] text-[var(--text-disabled)] uppercase mb-1.5">{t('fdc.recommendations', 'Priority recommendations')}</div>
                  <div className="space-y-2">
                    {(apiAssessment.recommendations || []).map((rec: any, i: number) => {
                      const key = `${selectedField.id}:${rec.metric}`;
                      const state = actionStates[key] || '';
                      return (
                        <div key={i} className="border border-[var(--border)] rounded-[var(--radius-sm)] p-2.5">
                          <div className="flex items-start justify-between gap-2">
                            <div className="text-xs font-medium text-[var(--text-secondary)]">{recAction(rec, t)}</div>
                            <Pill tone={rec.urgency === 'immediate' ? 'rose' : rec.urgency === 'within_24h' ? 'amber' : rec.urgency === 'within_3d' ? 'cyan' : 'slate'}>
                              {t(`agri.urgency.${rec.urgency}`, rec.urgency)}
                            </Pill>
                          </div>
                          <div className="text-[10px] text-[var(--text-tertiary)] mt-1">{t('fdc.whatToCheck', 'What to check')}: {recVerify(rec, t)}</div>
                          <div className="flex items-center gap-1.5 mt-1.5 flex-wrap">
                            {['planned', 'inProgress', 'completed', 'dismissed'].map(s => (
                              <button key={s} onClick={() => {
                                const newState = state === s ? '' : s;
                                setActionStates(prev => {
                                  const next = { ...prev, [key]: newState };
                                  try { localStorage.setItem('fdc_actions', JSON.stringify(next)); } catch {}
                                  return next;
                                });
                              }}
                                className={`text-[10px] px-2 py-0.5 rounded-full border ${state === s ? 'bg-[var(--emerald)] text-white border-[var(--emerald)]' : 'border-[var(--border)] text-[var(--text-tertiary)]'}`}>
                                {t(`fdc.action.${s}`, s)}
                              </button>
                            ))}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
              {(apiAssessment.recommendations || []).length === 0 && (
                <div className="text-xs text-[var(--text-tertiary)] mb-3">{t('fdc.noRecommendations', 'No immediate action is supported by the available evidence. Continue routine monitoring.')}</div>
              )}

              {/* Missing information */}
              {(apiAssessment.dataQuality?.missing?.length > 0) && (
                <div className="mb-3 pt-2 border-t border-[var(--border)]">
                  <div className="text-[10px] text-[var(--text-disabled)] uppercase mb-1.5">{t('fdc.missingInfo', 'Missing information')}</div>
                  <div className="text-[11px] text-[var(--text-tertiary)]">{(apiAssessment.dataQuality?.missing || []).join(' · ')}</div>
                </div>
              )}

              <div className="text-[10px] text-[var(--text-disabled)]">{t('agri.report.thresholdsNote', 'Thresholds are general agronomic reference ranges and require expert validation.')}</div>
            </div>
          )}

          {/* Priority actions */}
          {assessment && (assessment.recommendations || []).length > 0 && (
            <div className="mb-4 p-4 rounded-lg bg-[var(--surface)] border border-[var(--border)]">
              <div className="text-[10px] text-[var(--text-disabled)] uppercase mb-2">{t('agri.actions.title', 'Priority actions')}</div>
              <div className="space-y-2">
                {(assessment.recommendations || []).map((rec: any, i: number) => {
                  const key = `${selectedField.id}:${rec.metric}`;
                  const state = actionStates[key] || '';
                  return (
                    <div key={i} className="border border-[var(--border)] rounded-[var(--radius-sm)] p-2.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="text-xs font-medium text-[var(--text-secondary)]">{t(`agri.rec.${rec.metric}.action`, rec.metric)}</div>
                        <Pill tone={rec.urgency === 'immediate' ? 'rose' : rec.urgency === 'within_24h' ? 'amber' : rec.urgency === 'within_3d' ? 'cyan' : 'slate'}>
                          {t(`agri.urgency.${rec.urgency}`, rec.urgency)}
                        </Pill>
                      </div>
                      <div className="text-[10px] text-[var(--text-tertiary)] mt-1">{t('agri.actions.verify', 'Verify')}: {t(`agri.rec.${rec.metric}.verify`, '')}</div>
                      <div className="flex items-center gap-1.5 mt-1.5 flex-wrap">
                        {['planned', 'in_progress', 'completed', 'dismissed'].map(s => (
                          <button key={s} onClick={() => setActionStates(prev => ({ ...prev, [key]: state === s ? '' : s }))}
                            className={`text-[10px] px-2 py-0.5 rounded-full border ${state === s ? 'bg-[var(--emerald)] text-white border-[var(--emerald)]' : 'border-[var(--border)] text-[var(--text-tertiary)]'}`}>
                            {t(`agri.actions.status.${s}`, s)}
                          </button>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-4">
            <div><div className="text-[10px] text-[var(--text-disabled)] uppercase mb-1">{t('agriculture.areaHa', 'Area (ha)')}</div><div className="font-semibold text-sm">{selectedField.area_hectares ? Number(selectedField.area_hectares).toFixed(2) + ' ha' : '—'}</div></div>
            <div><div className="text-[10px] text-[var(--text-disabled)] uppercase mb-1">{t('agriculture.variety', 'Variety')}</div><div className="font-semibold text-sm">{selectedField.crop_variety || '—'}</div></div>
            <div><div className="text-[10px] text-[var(--text-disabled)] uppercase mb-1">{t('agriculture.plantingDate', 'Planting Date')}</div><div className="font-semibold text-sm">{selectedField.planting_date ? fmtDate(selectedField.planting_date, locale) : '—'}</div></div>
            <div><div className="text-[10px] text-[var(--text-disabled)] uppercase mb-1">{t('agriculture.expectedHarvest', 'Expected Harvest')}</div><div className="font-semibold text-sm">{selectedField.expected_harvest_date ? fmtDate(selectedField.expected_harvest_date, locale) : '—'}</div></div>
          </div>

          {/* Weather */}
          <div className="mt-4 p-4 rounded-lg bg-[var(--surface)] border border-[var(--border)]">
            <div className="flex items-center gap-2 text-sm font-medium mb-3 flex-wrap">
              <Thermometer size={16} className="text-[var(--cyan)]" /> {t('agriculture.weather', 'Weather')}
              {weatherFieldId === selectedField.id && !weatherLoading && !weatherError && weather && <span className="text-[10px] text-[var(--text-disabled)] ms-auto">{t('agriculture.modelData', 'Open-Meteo · model data')}</span>}
            </div>
            {weatherLoading && <div className="text-xs text-[var(--text-tertiary)]">{t('agriculture.weatherLoading', 'Loading weather...')}</div>}
            {!weatherLoading && weatherError && <div className="text-xs text-amber-400">{weatherError}</div>}
            {!weatherLoading && !weatherError && weather && weatherFieldId === selectedField.id && (
              <div className="space-y-3">
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                  <div><div className="text-[10px] text-[var(--text-disabled)] uppercase mb-1 flex items-center gap-1"><Thermometer size={11} /> {t('agriculture.temperature', 'Temperature')}</div><div className="font-semibold text-sm" dir="ltr">{weather.current?.temperature_2m?.toFixed(1) ?? '—'} °C</div><div className="text-[10px] text-[var(--text-tertiary)]">{weatherCodeLabel(weather.current?.weather_code, locale)}</div></div>
                  <div><div className="text-[10px] text-[var(--text-disabled)] uppercase mb-1 flex items-center gap-1"><Droplets size={11} /> {t('agriculture.humidity', 'Humidity')}</div><div className="font-semibold text-sm" dir="ltr">{weather.current?.relative_humidity_2m?.toFixed(0) ?? '—'} %</div></div>
                  <div><div className="text-[10px] text-[var(--text-disabled)] uppercase mb-1 flex items-center gap-1"><Wind size={11} /> {t('agriculture.wind', 'Wind')}</div><div className="font-semibold text-sm" dir="ltr">{weather.current?.wind_speed_10m?.toFixed(1) ?? '—'} km/h</div></div>
                  <div><div className="text-[10px] text-[var(--text-disabled)] uppercase mb-1 flex items-center gap-1"><CloudRain size={11} /> {t('agriculture.precipitation', 'Precipitation')}</div><div className="font-semibold text-sm" dir="ltr">{weather.current?.precipitation?.toFixed(1) ?? '—'} mm</div></div>
                </div>
                {forecastData.length > 0 && (
                  <div>
                    <div className="text-[10px] text-[var(--text-disabled)] uppercase mb-1.5">{t('agriculture.forecast7', '7-day forecast')}</div>
                    <div dir="ltr" style={{ height: 160 }}>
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
                  </div>
                )}
                {weather.hourly?.soil_temperature_0cm?.[0] !== undefined && (
                  <div className="flex flex-wrap gap-4 text-xs text-[var(--text-secondary)] border-t border-[var(--border)] pt-2">
                    <span className="text-[10px] text-[var(--text-disabled)] uppercase">{t('agriculture.soilModel', 'Soil (model-estimated)')}:</span>
                    <span dir="ltr">{t('agriculture.soilTemp', 'Temp')} {weather.hourly.soil_temperature_0cm[0]?.toFixed(1)} °C</span>
                    <span dir="ltr">{t('agriculture.soilMoisture', 'Moisture')} {weather.hourly.soil_moisture_0_to_1cm[0]?.toFixed(3)} m³/m³</span>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Field Intelligence Report — authoritative backend assessment */}
          <div ref={reportSectionRef} className="mt-4 p-4 rounded-lg bg-[var(--surface)] border border-[var(--border)]">
            <div className="flex items-center gap-2 text-sm font-medium mb-1 flex-wrap">
              <Sparkles size={16} className="text-[var(--emerald)]" /> {t('agriculture.report.title', 'Field Intelligence Report')}
              {apiAssessment && <span className="ms-auto"><Pill tone={statusTone[apiAssessment.status] || 'slate'}>{t(`agriculture.status.${apiAssessment.status}`, apiAssessment.status)}</Pill></span>}
            </div>

            {apiAssessmentLoading && <div className="text-xs text-[var(--text-tertiary)] py-3">{t('agriculture.assistant.thinking', 'Analyzing field data...')}</div>}
            {!apiAssessmentLoading && apiAssessmentError && (
              <div className="text-xs text-amber-400 py-2">
                {apiAssessmentError === 'pending'
                  ? t('agriculture.assistant.pending', 'No published assessment yet. Satellite processing and assessment generation run automatically in the background; this section updates when a new version is published.')
                  : t('agriculture.assistant.failed', 'The request failed. Please try again.')}
              </div>
            )}

            {apiAssessment && (
              <>
                <div className="text-[10px] text-[var(--text-disabled)] mb-3 flex items-center gap-1"><Clock size={11} /> {t('agriculture.report.generated', 'Generated')}: {fmtDate(apiAssessment.generatedAt, locale)}</div>

                {apiAssessment.sourceStatus && (
                  <div className="flex flex-wrap gap-1.5 mb-3">
                    {Object.entries(apiAssessment.sourceStatus).map(([k, v]) => (
                      <span key={k} className="flex items-center gap-1 text-[10px] text-[var(--text-tertiary)] border border-[var(--border)] rounded-full px-2 py-0.5">
                        {k}: <span className={`font-medium ${v === 'available' ? 'text-[var(--emerald)]' : v === 'partial' || v === 'historical' ? 'text-amber-500' : 'text-[var(--text-disabled)]'}`}>{t(`agri.sourceStatus.${v}`, v)}</span>
                      </span>
                    ))}
                  </div>
                )}

                <div className="text-xs text-[var(--text-secondary)] mb-3 leading-relaxed">{apiAssessment.summary}</div>

                {/* Findings */}
                {(apiAssessment.findings || []).length > 0 && (
                  <div className="mb-3">
                    <div className="text-[10px] text-[var(--text-disabled)] uppercase mb-1.5">{t('agriculture.report.keyObservations', 'Key observations')}</div>
                    <div className="space-y-2">
                      {(apiAssessment.findings || []).map((f, i) => (
                        <details key={`${f.metric}-${i}`} className="border border-[var(--border)] rounded-[var(--radius-sm)] p-2">
                          <summary className="text-xs font-medium cursor-pointer flex items-center gap-2">
                            <Leaf size={12} className="text-[var(--emerald)]" />
                            <span className="flex-1">{findingTitle(f, t)}</span>
                            <FreshnessPill label={f.freshness} t={t} />
                          </summary>
                          <div className="mt-2 space-y-1.5 text-[11px] text-[var(--text-secondary)] ps-4">
                            <div>{findingDetail(f, t, cropLabel(selectedField.crop_type, locale))}</div>
                            {(f.evidence || []).length > 0 && <div><span className="text-[var(--text-disabled)]">{t('agriculture.report.evidence', 'Evidence')}:</span> {f.evidence.map(e => `${e.label}: ${e.value} (${e.source}${e.time ? ', ' + e.time : ''})`).join(' · ')}</div>}
                            <div><span className="text-[var(--text-disabled)]">{t('agriculture.report.confidence', 'Confidence')}:</span> {t(`agriculture.report.${f.confidence}`, f.confidence)}</div>
                            <div><span className="text-[var(--text-disabled)]">{t('agriculture.report.limitation', 'Limitation')}:</span> {f.limitation}</div>
                            <div><span className="text-[var(--text-disabled)]">{t('agriculture.report.nextStep', 'Next step')}:</span> {f.nextStep}</div>
                          </div>
                        </details>
                      ))}
                    </div>
                  </div>
                )}

                {/* NDVI temporal chart (presentation of real products) */}
                {ndviTrendData.length >= 2 && (
                  <div className="mb-3">
                    <div className="text-[10px] text-[var(--text-disabled)] uppercase mb-1.5">{t('agriculture.report.temporalTitle', 'Satellite observations over time')}</div>
                    <div dir="ltr" style={{ height: 180 }}>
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
                  </div>
                )}

                {/* Recommendations */}
                {(apiAssessment.recommendations || []).length > 0 && (
                  <div>
                    <div className="text-[10px] text-[var(--text-disabled)] uppercase mb-1.5">{t('agriculture.report.investigations', 'Recommended investigations')}</div>
                    <div className="space-y-1.5">
                      {(apiAssessment.recommendations || []).map((rec, i) => (
                        <div key={i} className="text-[11px] text-[var(--text-secondary)] border border-[var(--border)] rounded-[var(--radius-sm)] p-2">
                          <div>{recAction(rec, t)}</div>
                          <div className="text-[10px] text-[var(--text-disabled)] mt-0.5">{t('agri.actions.verify', 'Verify')}: {recVerify(rec, t)}</div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <details className="mt-3 text-[10px] text-[var(--text-disabled)]">
                  <summary className="cursor-pointer">{t('agriculture.report.methodology', 'Methodology & thresholds')}</summary>
                  <div className="mt-1 ps-3 space-y-0.5">
                    <div>{apiAssessment.methodology.thresholdsSource}</div>
                    <div>{t('agri.overview.completeness', 'Data completeness')}: {apiAssessment.completeness}%</div>
                    {(apiAssessment.dataQuality?.missing || []).length > 0 && <div>{t('agri.report.limitationTitle', 'Data limitations')}: {(apiAssessment.dataQuality?.missing || []).join(', ')}</div>}
                  </div>
                </details>
              </>
            )}
          </div>

          {/* Crop Health & Growth */}
          <div id="ws-vegetation" className="mt-4 p-4 rounded-lg bg-[var(--surface)] border border-[var(--border)]">
            <div className="flex items-center gap-2 text-sm font-medium mb-1">
              <Leaf size={16} className="text-[var(--emerald)]" /> {t('agri.crop.title', 'Crop Health & Growth')}
            </div>
            <div className="text-[10px] text-[var(--text-disabled)] mb-3">{t('agri.crop.satelliteDerived', 'Satellite-derived NDVI observation')} · {t('agri.crop.notHealth', 'An absolute NDVI value is not a direct measurement of crop health.')}
              <NdviExplainer />
            </div>

            {products.length === 0 && (
              <div className="text-xs text-[var(--text-tertiary)] py-2">{t('agri.crop.noProducts', 'No satellite vegetation observations for this field yet.')}</div>
            )}

            {products.length === 1 && (
              <div className="text-xs text-amber-500 py-2">{t('agri.crop.singleProduct', 'Only one observation available; more acquisitions are needed for trend analysis.')}</div>
            )}

            {/* Latest condition */}
            {cropLatest && cropLatest.mean != null && (
              <div className="mb-3">
                <div className="text-[10px] text-[var(--text-disabled)] uppercase mb-1.5">{t('agri.crop.latest', 'Latest crop condition')}</div>
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                  <div><div className="text-[10px] text-[var(--text-disabled)] uppercase mb-1">{t('agri.crop.latestObs', 'Latest observation')}</div><div className="font-semibold text-sm" dir="ltr">{cropLatest.mean.toFixed(4)}</div><div className="text-[10px] text-[var(--text-tertiary)]">{fmtDate(cropLatest.date, locale)}</div></div>
                  <div><div className="text-[10px] text-[var(--text-disabled)] uppercase mb-1">{t('agriculture.medianNDVI', 'Median')}</div><div className="font-semibold text-sm" dir="ltr">{cropLatest.median?.toFixed(4) ?? '—'}</div></div>
                  <div><div className="text-[10px] text-[var(--text-disabled)] uppercase mb-1">{t('agri.crop.validCoverage', 'Valid coverage')}</div><div className="font-semibold text-sm" dir="ltr">{cropLatest.coverage != null ? cropLatest.coverage.toFixed(1) + '%' : '—'}</div><div style={{ marginTop: 2 }}><QualityBadge pct={cropLatest.coverage != null ? Number(cropLatest.coverage) : null} /></div></div>
                  <div><div className="text-[10px] text-[var(--text-disabled)] uppercase mb-1">{t('agri.crop.resolution', 'Resolution')}</div><div className="font-semibold text-sm" dir="ltr">{cropLatest.resolution ?? '—'} m</div></div>
                </div>
              </div>
            )}

            {/* Timeline chart */}
            {cropTimeline.length >= 2 && (
              <div className="mb-3">
                <div className="text-[10px] text-[var(--text-disabled)] uppercase mb-1.5">{t('agri.crop.timeline', 'NDVI growth timeline')}</div>
                <div dir="ltr" style={{ height: 200 }}>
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
                <div className="text-[10px] text-[var(--text-disabled)] mt-1">{cropTimeline.length} {t('agri.crop.observations', 'observations')} · {t('agri.crop.acquisitionDate', 'Acquisition date')}</div>
                <div className="flex flex-wrap gap-1 mt-2">
                  {cropTimeline.map((o: any, i: number) => (
                    <button key={o.id} onClick={() => setSelectedCropObs(selectedCropObs === i ? null : i)}
                      className={`px-2 py-1 rounded text-[9px] transition-all ${selectedCropObs === i ? 'bg-[var(--emerald)]/20 ring-1 ring-[var(--emerald)]' : 'bg-[var(--surface)] hover:bg-[var(--surface-hover)]'}`}>
                      {o.date ? fmtDate(o.date, locale) : '—'}: {o.mean != null ? o.mean.toFixed(3) : 'n/a'}
                    </button>
                  ))}
                </div>
                {selectedCropObs !== null && cropTimeline[selectedCropObs] && (
                  <div className="mt-2 p-2 rounded-[var(--radius-sm)] bg-black/10 text-[10px]">
                    <div className="text-[var(--text-tertiary)]">{cropTimeline[selectedCropObs].date ? fmtDate(cropTimeline[selectedCropObs].date, locale) : '—'}</div>
                    <div>Mean NDVI: {cropTimeline[selectedCropObs].mean != null ? cropTimeline[selectedCropObs].mean.toFixed(3) : 'n/a'} · Median: {cropTimeline[selectedCropObs].median?.toFixed(3) ?? '—'} · Coverage: {cropTimeline[selectedCropObs].coverage != null ? cropTimeline[selectedCropObs].coverage.toFixed(1) : '—'}%{' '}<QualityBadge pct={cropTimeline[selectedCropObs].coverage != null ? Number(cropTimeline[selectedCropObs].coverage) : null} /></div>
                    <div className="text-[var(--text-disabled)]">Product: {cropTimeline[selectedCropObs].id} · {cropTimeline[selectedCropObs].resolution ?? '—'} m · <a className="underline" href={`#/atlas?field=${encodeURIComponent(selectedField.id)}`}>View raster in Atlas</a></div>
                  </div>
                )}
              </div>
            )}

            {/* Change detection */}
            {cropDelta != null && cropPrev && (
              <div className="mb-3 p-3 rounded-[var(--radius-sm)] bg-[var(--background)] border border-[var(--border)]">
                <div className="text-[10px] text-[var(--text-disabled)] uppercase mb-1.5">{t('agri.crop.change', 'Vegetation change detection')}</div>
                <div className="text-xs text-[var(--text-secondary)]">
                  {t('agri.crop.previous', 'Previous observation')}: <span dir="ltr">{cropPrev.mean?.toFixed(4)}</span> ({fmtDate(cropPrev.date, locale)}) → {t('agri.crop.latestObs', 'Latest observation')}: <span dir="ltr">{cropLatest?.mean?.toFixed(4)}</span> ({fmtDate(cropLatest?.date, locale)})
                </div>
                <div className="mt-1 flex items-center gap-2">
                  <span className="text-[10px] text-[var(--text-disabled)] uppercase">{t('agri.crop.delta', 'Change')}:</span>
                  <Pill tone="slate">
                    {cropDelta > 0.05 ? t('agri.crop.increase', 'Increase') : cropDelta < -0.05 ? t('agri.crop.decrease', 'Decrease') : t('agri.crop.stable', 'Relatively stable')}
                  </Pill>
                  <span dir="ltr" className="text-xs font-medium">{cropDelta >= 0 ? '+' : ''}{cropDelta.toFixed(4)}</span>
                </div>
                <div className="text-[10px] text-[var(--text-disabled)] mt-1">{t('agri.crop.provisional', 'Change thresholds are provisional and configurable. Direction only — an NDVI change alone does not establish its cause or a change in crop condition.')}</div>
              </div>
            )}

            {/* Baseline */}
            <div className="p-3 rounded-[var(--radius-sm)] bg-[var(--background)] border border-[var(--border)]">
              <div className="text-[10px] text-[var(--text-disabled)] uppercase mb-1.5">{t('agri.crop.baseline', 'Historical baseline')}</div>
              {cropBaseline != null ? (
                <div className="text-xs text-[var(--text-secondary)]">
                  {t('agri.crop.baselineValue', 'Baseline median')}: <span dir="ltr" className="font-medium">{cropBaseline.toFixed(4)}</span>
                  <div className="text-[10px] text-[var(--text-disabled)] mt-0.5">{t('agri.crop.baselineMethod', 'Baseline = median of previous compatible observations')}</div>
                </div>
              ) : (
                <div className="text-xs text-[var(--text-tertiary)]">{t('agri.crop.insufficientHistory', 'Insufficient historical observations for baseline comparison.')}</div>
              )}
            </div>

            {/* Evidence-linked findings from the crop-health rules (single fetch) */}
            {cropHealthFindings.length > 0 && (
              <div className="mt-3 space-y-1.5">
                <div className="text-[10px] text-[var(--text-disabled)] uppercase mb-1.5">{t('agri.cropHealth.findings', 'Findings')}</div>
                {cropHealthFindings.map((f: any, i: number) => (
                  <div key={i} className={`flex items-start gap-2 text-[11px] ${f.severity === 'warning' ? 'text-amber-500' : 'text-[var(--text-secondary)]'}`}>
                    {f.severity === 'warning' ? <AlertTriangle size={13} className="mt-0.5 shrink-0" /> : <CheckCircle2 size={13} className="mt-0.5 shrink-0 text-[var(--emerald)]" />}
                    <span>{f.detail}{f.limitation && <span className="block text-[9px] text-[var(--text-disabled)] mt-0.5">{f.limitation}</span>}</span>
                  </div>
                ))}
                {cropHealthDisclaimer && <div className="text-[9px] text-[var(--text-disabled)] leading-relaxed">{cropHealthDisclaimer}</div>}
              </div>
            )}
          </div>

          {/* History — actual recorded events for this field */}
          <div id="ws-history" className="mt-4 p-4 rounded-lg bg-[var(--surface)] border border-[var(--border)]">
            <div className="text-[10px] text-[var(--text-disabled)] uppercase mb-2">{t('agriculture.history', 'History')}</div>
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
              if (events.length === 0) return <div className="text-xs text-[var(--text-tertiary)]">No recorded events for this field yet.</div>;
              return (
                <div className="space-y-1.5">
                  {events.slice(0, 12).map((e, i) => (
                    <div key={i} className="flex items-center gap-3 text-[11px]">
                      <span className="text-[var(--text-tertiary)] tabular-nums" style={{ minWidth: 86 }}>{fmtDate(e.date, locale)}</span>
                      <span className="font-medium text-[var(--text-secondary)]">{e.kind}</span>
                      <span className="text-[var(--text-tertiary)]">{e.detail}</span>
                      {e.badge != null && <QualityBadge pct={e.badge} />}
                    </div>
                  ))}
                </div>
              );
            })()}
          </div>

          {/* Ask Agriculture */}
          <div className="mt-4 p-4 rounded-lg bg-[var(--surface)] border border-[var(--border)]">
            <div className="flex items-center gap-2 text-sm font-medium mb-1">
              <Sparkles size={16} className="text-[var(--emerald)]" /> {t('agriculture.assistant.title', 'Ask Agriculture')}
            </div>
            <div className="text-[10px] text-[var(--text-disabled)] mb-2">{t('agriculture.assistant.subtitle', 'Answers grounded in this field\'s available data')} · {t('agriculture.assistant.ruleBased', 'Rule-based analysis (no AI model)')}</div>
            <div className="text-[10px] text-[var(--emerald)] mb-2">{t('agriculture.assistant.clearContext', 'Context: {field}').replace('{field}', selectedField.name)}</div>

            {chat.length === 0 && (
              <div className="flex flex-wrap gap-1.5 mb-3">
                {suggested.map(s => (
                  <button key={s.key} onClick={() => askQuestion(s.q)} className="text-[11px] px-2.5 py-1 rounded-full border border-[var(--border)] text-[var(--text-secondary)] hover:border-[var(--emerald)] hover:text-[var(--emerald)]">
                    {s.q}
                  </button>
                ))}
              </div>
            )}

            <div className="space-y-2 max-h-[360px] overflow-y-auto mb-2">
              {chat.map((m, i) => (
                <div key={i} className={`text-xs ${m.role === 'user' ? 'text-end' : ''}`}>
                  {m.role === 'user' ? (
                    <span className="inline-block bg-[var(--emerald)]/15 text-[var(--emerald)] rounded-[var(--radius-sm)] px-3 py-1.5">{m.text}</span>
                  ) : m.answer ? (
                    <div className="border border-[var(--border)] rounded-[var(--radius-sm)] p-2.5 space-y-1.5 bg-[var(--background)]">
                      <div><span className="text-[var(--text-disabled)]">{t('agriculture.assistant.finding', 'Finding')}:</span> <span className="text-[var(--text-secondary)]">{m.answer.finding}</span></div>
                      {(m.answer?.evidence || []).length > 0 && <div><span className="text-[var(--text-disabled)]">{t('agriculture.assistant.evidence', 'Evidence')}:</span> <span className="text-[var(--text-tertiary)]">{m.answer.evidence.join(' · ')}</span></div>}
                      <div><span className="text-[var(--text-disabled)]">{t('agriculture.assistant.interpretation', 'Interpretation')}:</span> <span className="text-[var(--text-secondary)]">{m.answer.interpretation}</span></div>
                      <div><span className="text-[var(--text-disabled)]">{t('agriculture.assistant.limitations', 'Limitations')}:</span> <span className="text-[var(--text-tertiary)]">{m.answer.limitations}</span></div>
                      <div><span className="text-[var(--text-disabled)]">{t('agriculture.assistant.nextInvestigation', 'Next investigation')}:</span> <span className="text-[var(--text-secondary)]">{m.answer.nextInvestigation}</span></div>
                    </div>
                  ) : (
                    <span className="inline-block text-[var(--text-tertiary)] border border-[var(--border)] rounded-[var(--radius-sm)] px-3 py-1.5">{m.text}</span>
                  )}
                </div>
              ))}
              {chatBusy && <div className="text-xs text-[var(--text-tertiary)] flex items-center gap-1"><span className="animate-pulse">●</span> {t('agriculture.assistant.thinking', 'Analyzing field data...')}</div>}
              <div ref={chatEndRef} />
            </div>

            <div className="flex gap-2">
              <input value={chatInput} onChange={e => setChatInput(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') askQuestion(chatInput); }}
                placeholder={t('agriculture.assistant.placeholder', 'Ask about this field...')}
                className="flex-1 px-3 py-2 rounded-[var(--radius-sm)] bg-[var(--surface)] border border-[var(--border)] text-sm" />
              <Btn variant="primary" onClick={() => askQuestion(chatInput)} disabled={chatBusy || !chatInput.trim()}><Send size={14} /> {t('agriculture.assistant.send', 'Send')}</Btn>
            </div>
          </div>

          {/* Satellite search */}
          <div className="mt-4 p-4 rounded-lg bg-[var(--surface)] border border-[var(--border)]">
            <div className="flex items-center gap-2 text-sm font-medium mb-3"><Satellite size={16} className="text-[var(--cyan)]" /> {t('agriculture.satellite', 'Satellite & Vegetation')}</div>
            <div className="grid grid-cols-1 md:grid-cols-4 gap-2 mb-3">
              <input type="date" lang={locale} value={satDateRange.start} onChange={e => setSatDateRange({ ...satDateRange, start: e.target.value })} className="px-2 py-1.5 rounded-[var(--radius-sm)] bg-[var(--surface)] border border-[var(--border)] text-xs" />
              <input type="date" lang={locale} value={satDateRange.end} onChange={e => setSatDateRange({ ...satDateRange, end: e.target.value })} className="px-2 py-1.5 rounded-[var(--radius-sm)] bg-[var(--surface)] border border-[var(--border)] text-xs" />
              <input type="number" value={satDateRange.maxCloud} onChange={e => setSatDateRange({ ...satDateRange, maxCloud: e.target.value })} placeholder={t('agriculture.maxCloud', 'Max cloud %')} className="px-2 py-1.5 rounded-[var(--radius-sm)] bg-[var(--surface)] border border-[var(--border)] text-xs" />
              <Btn variant="primary" onClick={searchSatellite} disabled={satLoading}>{satLoading ? t('agriculture.searching', 'Searching...') : t('agriculture.search', 'Search')}</Btn>
            </div>
            {satError && <div className="text-xs text-amber-400 mb-2">{satError}</div>}
            {satResults.length === 0 && !satLoading && !satError && <div className="text-xs text-[var(--text-tertiary)]">{t('agriculture.noSearchYet', 'No search performed yet.')}</div>}
            {satResults.length > 0 && (
              <div className="space-y-2 max-h-[300px] overflow-y-auto">
                <div className="text-xs text-[var(--text-tertiary)] mb-1">{satResults.length} {t('agriculture.acquisitionsFound', 'acquisitions found')}</div>
                {satResults.map((acq: any, i: number) => (
                  <div key={i} className="flex items-center justify-between p-2 rounded-[var(--radius-sm)] bg-[var(--surface)] border border-[var(--border)]">
                    <div>
                      <div className="text-xs font-medium" dir="ltr">{acq.productId?.substring(0, 40)}...</div>
                      <div className="text-[10px] text-[var(--text-tertiary)]">{new Date(acq.acquisitionDate).toLocaleDateString(locale === 'ar' ? 'ar-EG' : 'en-GB')} · <span dir="ltr">{acq.cloudCover?.toFixed(1)}%</span></div>
                    </div>
                    <Pill tone={acq.cloudCover < 10 ? 'emerald' : acq.cloudCover < 30 ? 'amber' : 'rose'}>{acq.cloudCover < 10 ? t('agriculture.clear', 'clear') : acq.cloudCover < 30 ? t('agriculture.partial', 'partial') : t('agriculture.cloudy', 'cloudy')}</Pill>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Stored products + NDVI */}
          <div className="mt-4 p-4 rounded-lg bg-[var(--surface)] border border-[var(--border)]">
            <div className="flex items-center gap-2 text-sm font-medium mb-3"><Satellite size={16} className="text-[var(--cyan)]" /> {t('agriculture.storedProducts', 'Stored NDVI Products')}{statsLoading && <span className="text-[10px] text-[var(--text-disabled)]">· {t('agriculture.productsLoading', 'Loading...')}</span>}</div>
            {productsLoading && <div className="text-xs text-[var(--text-tertiary)]">{t('agriculture.productsLoading', 'Loading products...')}</div>}
            {!productsLoading && productsError && <div className="text-xs text-amber-400">{productsError}</div>}
            {!productsLoading && !productsError && products.length === 0 && (
              <div className="text-xs text-[var(--text-tertiary)] space-y-1">
                <div className="font-medium text-[var(--text-secondary)]">{t('agri.vegetation.unavailable', 'Satellite vegetation analysis unavailable')}</div>
                <div>{t('agri.vegetation.unavailableDetail', 'No processed satellite vegetation product exists for this field yet.')}</div>
                <div className="text-[var(--text-disabled)]">{t('agri.vegetation.action', 'Process satellite imagery')}: {t('agri.vegetation.actionDetail', 'Processing Sentinel-2 imagery produces an NDVI baseline and statistics for this field.')}</div>
              </div>
            )}
            {!productsLoading && products.length > 0 && (
              <div className="flex items-center gap-2">
                <select value={selectedProductId || ''} onChange={e => { setSelectedProductId(e.target.value); setNdvi(null); }} className="px-2 py-1.5 rounded-[var(--radius-sm)] bg-[var(--surface)] border border-[var(--border)] text-xs flex-1">
                  <option value="">{t('agriculture.selectProduct', 'Select product...')}</option>
                  {products.map(p => <option key={p.id} value={p.id}>{p.id} ({p.observedAt ? fmtDate(p.observedAt, locale) : '—'})</option>)}
                </select>
                <Btn variant="primary" onClick={() => selectedProductId && loadNDVI(selectedProductId)} disabled={ndviLoading || !selectedProductId}>{ndviLoading ? t('agriculture.loadingNDVI', 'Loading...') : t('agriculture.loadNDVI', 'Load NDVI')}</Btn>
              </div>
            )}
            {ndviError && <div className="text-xs text-red-400 mt-2">{ndviError}</div>}
            {ndvi && (
              <div className="mt-3">
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-3">
                  <div><div className="text-[10px] text-[var(--text-disabled)] uppercase mb-1">{t('agriculture.meanNDVI', 'Mean NDVI')}</div><div className="font-semibold text-sm" dir="ltr">{ndvi.stats?.mean?.toFixed(4) ?? '—'}</div></div>
                  <div><div className="text-[10px] text-[var(--text-disabled)] uppercase mb-1">{t('agriculture.minMax', 'Min / Max')}</div><div className="font-semibold text-sm" dir="ltr">{ndvi.stats?.min?.toFixed(3) ?? '—'} / {ndvi.stats?.max?.toFixed(3) ?? '—'}</div></div>
                  <div><div className="text-[10px] text-[var(--text-disabled)] uppercase mb-1">{t('agriculture.validPixels', 'Valid Pixels')}</div><div className="font-semibold text-sm" dir="ltr">{ndvi.stats?.valid_pixels?.toLocaleString() ?? '—'}</div></div>
                  <div><div className="text-[10px] text-[var(--text-disabled)] uppercase mb-1">{t('agriculture.resolution', 'Resolution')}</div><div className="font-semibold text-sm" dir="ltr">{ndvi.width} × {ndvi.height}</div></div>
                </div>
                {ndvi.png_base64 && <img src={`data:image/png;base64,${ndvi.png_base64}`} alt="NDVI Raster" className="w-full rounded-lg border border-[var(--border)]" style={{ maxHeight: '400px', objectFit: 'contain' }} />}
              </div>
            )}
          </div>
        </Card>
      )}

      {/* WaPOR v3 — FAO Remote Sensing Water Productivity */}
      {selectedField && <div id="ws-water"><WaporSection field={selectedField} /></div>}
      {selectedField && <div id="ws-soil"><SoilSection field={selectedField} /></div>}
      {selectedField && <FieldSensorsSection field={selectedField} />}
      {selectedField && assessment && <CrossSourceSection field={selectedField} assessment={assessment} />}
    </div>
  );
}