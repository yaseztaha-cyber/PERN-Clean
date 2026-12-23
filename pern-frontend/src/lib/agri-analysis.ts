import { cropLabel } from './agri-crops';

export type Locale = 'en' | 'ar';
export type TFunc = (key: string, fallback?: string, params?: Record<string, string | number>) => string;

export type OverallStatus =
  | 'conditions_observed'
  | 'attention_suggested'
  | 'insufficient_evidence'
  | 'historical_only'
  | 'data_unavailable';

export type Confidence = 'high' | 'medium' | 'low';
export type FreshnessLabel = 'current' | 'forecast' | 'historical' | 'stale' | 'unavailable' | 'noDate';

export interface WeatherCurrent {
  time?: string;
  temperature_2m?: number;
  relative_humidity_2m?: number;
  apparent_temperature?: number;
  precipitation?: number;
  weather_code?: number;
  wind_speed_10m?: number;
}
export interface WeatherDaily {
  time: string[];
  temperature_2m_max: number[];
  temperature_2m_min: number[];
  precipitation_sum: number[];
  weather_code: number[];
  et0_fao_evapotranspiration?: number[];
  shortwave_radiation_sum?: number[];
}
export interface WeatherHourly {
  time: string[];
  soil_temperature_0cm: number[];
  soil_moisture_0_to_1cm: number[];
}
export interface WeatherData {
  current?: WeatherCurrent;
  daily?: WeatherDaily;
  hourly?: WeatherHourly;
}

export interface NdviStats {
  min?: number;
  max?: number;
  mean?: number;
  median?: number;
  std?: number;
  valid_pixels?: number;
  nodata_pixels?: number;
  negative_pixels?: number;
  total_pixels?: number;
}
export interface NdviProduct {
  width?: number;
  height?: number;
  crs?: string;
  nodata?: number | null;
  stats?: NdviStats;
  png_base64?: string;
  bounds?: number[][];
}

export interface FieldLike {
  id: string;
  name: string;
  crop_type: string | null;
  crop_variety: string | null;
  area_hectares: number | string | null;
  planting_date: string | null;
  expected_harvest_date: string | null;
  boundary_geojson: { type: string; coordinates: number[][][] } | null;
  metadata?: Record<string, unknown> | null;
}

export interface ProductInfo {
  id: string;
  observedAt: string | null;
  createdAt?: string | null;
  resolution?: number | null;
  metadata?: Record<string, unknown> | null;
}

export interface EvidenceItem {
  label: string;
  value: string;
  source: string;
  time?: string;
}

export interface Observation {
  id: string;
  category: 'weather' | 'soil' | 'vegetation' | 'field';
  observation: string;
  interpretation: string;
  evidence: EvidenceItem[];
  confidence: Confidence;
  limitation: string;
  nextStep: string;
  freshness: FreshnessLabel;
}

export interface TemporalPoint {
  productId: string;
  observedAt: string;
  periodLabel: string;
  mean: number | null;
  validPct: number | null;
}

export interface TemporalComparison {
  points: TemporalPoint[];
  deltaMean: number | null;
}

export interface FreshnessItem {
  source: string;
  label: FreshnessLabel;
  detail: string;
}

export interface FieldReport {
  fieldId: string;
  fieldName: string;
  generatedAt: string;
  status: OverallStatus;
  summary: string;
  observations: Observation[];
  freshness: FreshnessItem[];
  temporal: TemporalComparison | null;
  investigations: string[];
  hasWeather: boolean;
  hasVegetation: boolean;
}

// ── Configurable thresholds (explicit, not authoritative agronomic limits) ──
export const THRESHOLDS = {
  weatherStaleDays: 2,
  satelliteStaleDays: 180,
  heavyRainMm: 20,
  strongWindKmh: 30,
  lowNdviMean: 0.2,
  highNdviMean: 0.6,
};

const MS_DAY = 86400000;

function daysSince(iso: string | null | undefined, now: number): number | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return null;
  return Math.floor((now - t) / MS_DAY);
}

function fmtNum(v: number | null | undefined, digits = 2): string {
  if (v === null || v === undefined) return '—';
  const n = typeof v === 'number' ? v : Number(v);
  if (Number.isNaN(n)) return '—';
  return n.toFixed(digits);
}

function fmtDate(iso: string | null | undefined, locale: Locale): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString(locale === 'ar' ? 'ar-EG' : 'en-GB', { year: 'numeric', month: 'short', day: 'numeric' });
}

function freshnessForAge(days: number | null, staleDays: number): FreshnessLabel {
  if (days === null) return 'noDate';
  if (days <= 1) return 'current';
  if (days > staleDays) return 'stale';
  return 'historical';
}

function periodLabel(iso: string | null, locale: Locale): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString(locale === 'ar' ? 'ar-EG' : 'en-GB', { month: 'short', year: 'numeric' });
}

export function buildFieldReport(args: {
  field: FieldLike;
  weather: WeatherData | null;
  products: ProductInfo[];
  productStats: Record<string, NdviProduct>;
  t: TFunc;
  locale: Locale;
  now?: number;
}): FieldReport {
  const { field, weather, products, productStats, t, locale } = args;
  const now = args.now ?? Date.now();
  const observations: Observation[] = [];
  const freshness: FreshnessItem[] = [];
  const investigations: string[] = [];

  const crop = cropLabel(field.crop_type, locale);
  const hasWeather = !!weather?.current;
  const hasSoil = !!(weather?.hourly?.soil_temperature_0cm?.[0] !== undefined || weather?.hourly?.soil_moisture_0_to_1cm?.[0] !== undefined);

  // Product stats map → temporal points (chronological ascending)
  const withStats = products
    .map(p => ({ p, stats: productStats[p.id]?.stats }))
    .filter(x => x.stats && typeof x.stats.mean === 'number')
    .sort((a, b) => (Date.parse(a.p.observedAt || '') || 0) - (Date.parse(b.p.observedAt || '') || 0));

  const hasVegetation = withStats.length > 0;
  const latestProduct = products[0] || null;
  const latestStats = latestProduct ? productStats[latestProduct.id]?.stats : undefined;

  // ── Field metadata observation ──
  if (field.crop_type || field.area_hectares || field.planting_date) {
    const bits: string[] = [];
    if (field.crop_type) bits.push(t('agriculture.crop', 'Crop') + ': ' + crop);
    if (field.area_hectares) bits.push(t('agriculture.areaHa', 'Area (ha)') + ': ' + fmtNum(Number(field.area_hectares), 2));
    if (field.planting_date) bits.push(t('agriculture.plantingDate', 'Planting Date') + ': ' + fmtDate(field.planting_date, locale));
    observations.push({
      id: 'field-meta',
      category: 'field',
      observation: bits.join(' · '),
      interpretation: locale === 'ar'
        ? 'هذه بيانات وُصف الحقل كما أدخلها المستخدم، وتوفر سياقًا عامًا فقط.'
        : 'These are user-provided field descriptors and provide general context only.',
      evidence: [{ label: t('agriculture.report.source', 'Source'), value: t('agriculture.source.userMetadata', 'User-provided field metadata'), source: t('agriculture.source.userMetadata', 'User-provided field metadata') }],
      confidence: 'high',
      limitation: locale === 'ar' ? 'لا تُثبت هذه البيانات الحالة الفعلية للمحصول أو النمو.' : 'These do not establish the actual crop or growth condition.',
      nextStep: locale === 'ar' ? 'تحقق من صحة بيانات الحقل المسجلة.' : 'Verify the registered field details are accurate.',
      freshness: 'current',
    });
    freshness.push({ source: t('agriculture.source.userMetadata', 'User-provided field metadata'), label: 'current', detail: field.name });
  }

  // ── Weather observations ──
  if (hasWeather && weather?.current) {
    const c = weather.current;
    const ageDays = daysSince(c.time, now);
    const fLabel = freshnessForAge(ageDays, THRESHOLDS.weatherStaleDays);
    freshness.push({ source: t('agriculture.source.openMeteo', 'Open-Meteo weather model'), label: fLabel === 'noDate' ? 'current' : fLabel, detail: c.time ? fmtDate(c.time, locale) : '' });

    const tempBits = [`${fmtNum(c.temperature_2m, 1)} °C`];
    if (c.apparent_temperature !== undefined) tempBits.push(`${t('agriculture.apparent', 'Feels like')} ${fmtNum(c.apparent_temperature, 1)} °C`);
    observations.push({
      id: 'weather-temp',
      category: 'weather',
      observation: tempBits.join(' · '),
      interpretation: locale === 'ar'
        ? 'درجة الحرارة الحالية تقيس الظروف الجوية اللحظية، ولا تُثبت حالة المحصول.'
        : 'Current temperature measures the instantaneous atmospheric condition and does not establish crop status.',
      evidence: [
        { label: t('agriculture.temperature', 'Temperature'), value: `${fmtNum(c.temperature_2m, 1)} °C`, source: t('agriculture.source.openMeteo', 'Open-Meteo weather model'), time: c.time ? fmtDate(c.time, locale) : undefined },
      ],
      confidence: 'high',
      limitation: locale === 'ar' ? 'لا يمكن استنتاج إجهاد مائي أو مرض من درجة الحرارة وحدها.' : 'Water stress or disease cannot be inferred from temperature alone.',
      nextStep: locale === 'ar' ? 'راقب التغيرات الحرارية خلال اليوم.' : 'Monitor temperature changes through the day.',
      freshness: fLabel,
    });

    if (c.relative_humidity_2m !== undefined) {
      observations.push({
        id: 'weather-humidity',
        category: 'weather',
        observation: `${t('agriculture.humidity', 'Humidity')}: ${fmtNum(c.relative_humidity_2m, 0)} %`,
        interpretation: locale === 'ar' ? 'الرطوبة النسبية تصف محتوى بخار الماء في الهواء.' : 'Relative humidity describes atmospheric water vapour content.',
        evidence: [{ label: t('agriculture.humidity', 'Humidity'), value: `${fmtNum(c.relative_humidity_2m, 0)} %`, source: t('agriculture.source.openMeteo', 'Open-Meteo weather model') }],
        confidence: 'high',
        limitation: locale === 'ar' ? 'الرطوبة الجوية لا تقيس رطوبة التربة.' : 'Atmospheric humidity does not measure soil moisture.',
        nextStep: locale === 'ar' ? 'اقرنها بقراءة رطوبة التربة.' : 'Compare with a soil moisture reading.',
        freshness: fLabel,
      });
    }

    if (c.wind_speed_10m !== undefined) {
      const strong = c.wind_speed_10m >= THRESHOLDS.strongWindKmh;
      observations.push({
        id: 'weather-wind',
        category: 'weather',
        observation: `${t('agriculture.wind', 'Wind')}: ${fmtNum(c.wind_speed_10m, 1)} km/h`,
        interpretation: strong
          ? (locale === 'ar' ? 'الرياح قوية نسبيًا وقد تؤثر على عمليات الحقل.' : 'Wind is relatively strong and may affect field operations.')
          : (locale === 'ar' ? 'الرياح معتدلة.' : 'Wind conditions are moderate.'),
        evidence: [{ label: t('agriculture.wind', 'Wind'), value: `${fmtNum(c.wind_speed_10m, 1)} km/h`, source: t('agriculture.source.openMeteo', 'Open-Meteo weather model') }],
        confidence: 'medium',
        limitation: locale === 'ar' ? 'لا تُترجم الرياح إلى متطلبات ري أو صحة محصول.' : 'Wind does not translate into irrigation or crop-health requirements.',
        nextStep: locale === 'ar' ? 'خطط لعمليات الرش أو الري وفقًا للرياح.' : 'Plan spraying or irrigation around wind conditions.',
        freshness: fLabel,
      });
    }

    // Forecast precipitation
    if (weather.daily?.precipitation_sum?.length) {
      const total = weather.daily.precipitation_sum.reduce((s, v) => s + (v || 0), 0);
      const heavy = total >= THRESHOLDS.heavyRainMm;
      observations.push({
        id: 'weather-rain',
        category: 'weather',
        observation: `${t('agriculture.precipitation', 'Precipitation')}: ${fmtNum(total, 1)} mm (${t('agriculture.forecast7', '7-day forecast')})`,
        interpretation: heavy
          ? (locale === 'ar' ? 'يُتوقع هطول أمطار غزيرة خلال فترة التوقعات.' : 'Heavy rainfall is expected during the forecast period.')
          : (locale === 'ar' ? 'كمية الأمطار المتوقعة ضمن النطاق المعتاد.' : 'Forecast rainfall is within a typical range.'),
        evidence: [{ label: t('agriculture.precipitation', 'Precipitation'), value: `${fmtNum(total, 1)} mm`, source: t('agriculture.source.openMeteo', 'Open-Meteo weather model'), time: t('agriculture.freshness.forecast', 'Forecast') }],
        confidence: 'medium',
        limitation: locale === 'ar' ? 'التوقعات النموذجية ليست قياسًا فعليًا.' : 'Model forecasts are not actual measurements.',
        nextStep: locale === 'ar' ? 'تحقق من الأمطار الفعلية بعد وقوعها.' : 'Verify actual rainfall after the event.',
        freshness: 'forecast',
      });
      freshness.push({ source: t('agriculture.source.openMeteo', 'Open-Meteo weather model'), label: 'forecast', detail: t('agriculture.forecast7', '7-day forecast') });
    }

    // ET0 / radiation if present
    if (weather.daily?.et0_fao_evapotranspiration?.length) {
      const etSum = weather.daily.et0_fao_evapotranspiration.reduce((s, v) => s + (v || 0), 0);
      observations.push({
        id: 'weather-et0',
        category: 'weather',
        observation: `${t('agriculture.etr0', 'Evapotranspiration')}: ${fmtNum(etSum, 1)} mm`,
        interpretation: locale === 'ar' ? 'البخر والنتح المرجعي (ET0) يصف الطلب الجوي على الماء.' : 'Reference evapotranspiration (ET0) describes atmospheric water demand.',
        evidence: [{ label: t('agriculture.etr0', 'Evapotranspiration'), value: `${fmtNum(etSum, 1)} mm`, source: t('agriculture.source.openMeteo', 'Open-Meteo weather model') }],
        confidence: 'medium',
        limitation: locale === 'ar' ? 'لا يُترجم إلى حجم ري دون نموذج توازن مائي ومعاملات محصول.' : 'Not convertible to irrigation volume without a validated soil-water balance and crop coefficients.',
        nextStep: locale === 'ar' ? 'استخدم ET0 مع بيانات المحصول والتربة لتقدير الاحتياج المائي.' : 'Combine ET0 with crop and soil data to estimate water demand.',
        freshness: 'forecast',
      });
    }
    if (ageDays !== null && ageDays > THRESHOLDS.weatherStaleDays) {
      investigations.push(locale === 'ar' ? 'بيانات الطقس قديمة؛ أعد تحميل أحدث بيانات النموذج.' : 'Weather data is stale; reload the latest model data.');
    }
  } else {
    freshness.push({ source: t('agriculture.source.openMeteo', 'Open-Meteo weather model'), label: 'unavailable', detail: '' });
    investigations.push(locale === 'ar' ? 'حدّد موقعًا صالحًا للحقل لتحميل بيانات الطقس.' : 'Set a valid field location to load weather data.');
  }

  // ── Soil observations (model-estimated) ──
  if (hasSoil && weather?.hourly) {
    const st = weather.hourly.soil_temperature_0cm?.[0];
    const sm = weather.hourly.soil_moisture_0_to_1cm?.[0];
    if (st !== undefined && st !== null) {
      observations.push({
        id: 'soil-temp',
        category: 'soil',
        observation: `${t('agriculture.soilTemp', 'Temp')}: ${fmtNum(st, 1)} °C`,
        interpretation: locale === 'ar' ? 'درجة حرارة التربة تقدير نموذجي على عمق 0 سم.' : 'Soil temperature is a model estimate at 0 cm depth.',
        evidence: [{ label: t('agriculture.soilTemp', 'Temp'), value: `${fmtNum(st, 1)} °C`, source: t('agriculture.source.openMeteo', 'Open-Meteo weather model') }],
        confidence: 'medium',
        limitation: locale === 'ar' ? 'لا يوجد مقياس مادي لدرجة حرارة التربة لهذا الحقل.' : 'No physical soil temperature sensor is available for this field.',
        nextStep: locale === 'ar' ? 'قارن بقياس ميداني لدرجة حرارة التربة.' : 'Compare with a field soil temperature measurement.',
        freshness: 'current',
      });
    }
    if (sm !== undefined && sm !== null) {
      observations.push({
        id: 'soil-moisture',
        category: 'soil',
        observation: `${t('agriculture.soilMoisture', 'Moisture')}: ${fmtNum(sm, 3)} m³/m³`,
        interpretation: locale === 'ar' ? 'رطوبة التربة تقدير نموذجي على عمق 0–1 سم، وليست قياسًا فعليًا لكامل الحقل.' : 'Soil moisture is a model estimate at 0–1 cm depth, not an actual measurement across the whole field.',
        evidence: [{ label: t('agriculture.soilMoisture', 'Moisture'), value: `${fmtNum(sm, 3)} m³/m³`, source: t('agriculture.source.openMeteo', 'Open-Meteo weather model') }],
        confidence: 'low',
        limitation: locale === 'ar' ? 'لا يوجد مجس رطوبة تربة مادي، ولا يمكن تقدير حجم الري.' : 'No physical soil moisture sensor exists, and irrigation volume cannot be derived.',
        nextStep: locale === 'ar' ? 'قارن هذا التقدير بقياس ميداني للرطوبة قبل قرارات الري.' : 'Compare this estimate with a field moisture measurement before irrigation decisions.',
        freshness: 'current',
      });
    }
    freshness.push({ source: t('agriculture.soilModel', 'Soil (model-estimated)'), label: 'current', detail: t('agriculture.source.openMeteo', 'Open-Meteo weather model') });
  }

  // ── Vegetation / NDVI observations ──
  if (hasVegetation && latestStats && latestProduct) {
    const ageDays = daysSince(latestProduct.observedAt, now);
    const fLabel = freshnessForAge(ageDays, THRESHOLDS.satelliteStaleDays);
    freshness.push({ source: t('agriculture.source.storedProduct', 'Stored NDVI product'), label: fLabel, detail: fmtDate(latestProduct.observedAt, locale) });

    const mean = latestStats.mean;
    observations.push({
      id: 'ndvi-mean',
      category: 'vegetation',
      observation: `${t('agriculture.meanNDVI', 'Mean NDVI')}: ${fmtNum(mean, 4)}`,
      interpretation: locale === 'ar'
        ? 'متوسط NDVI مقياس لمؤشر الغطاء النباتي، ومعناه يعتمد على نوع المحصول ومرحلة النمو والتاريخ والموسم والتغطية المكانية.'
        : 'Mean NDVI is a vegetation-index measurement whose meaning depends on crop type, growth stage, acquisition date, season and spatial coverage.',
      evidence: [{ label: t('agriculture.meanNDVI', 'Mean NDVI'), value: fmtNum(mean, 4), source: t('agriculture.source.storedProduct', 'Stored NDVI product'), time: fmtDate(latestProduct.observedAt, locale) }],
      confidence: 'medium',
      limitation: locale === 'ar' ? 'لا يمكن تصنيف متوسط NDVI كصحي أو غير صحي دون معايير مُتحقق منها.' : 'A single mean NDVI cannot be classified healthy or unhealthy without validated criteria.',
      nextStep: locale === 'ar' ? 'قارن القيم عبر الزمن ومع محصول مرجعي.' : 'Compare values over time and against a reference crop.',
      freshness: fLabel,
    });

    if (latestStats.min !== undefined || latestStats.max !== undefined) {
      observations.push({
        id: 'ndvi-range',
        category: 'vegetation',
        observation: `${t('agriculture.minMax', 'Min / Max')}: ${fmtNum(latestStats.min, 3)} / ${fmtNum(latestStats.max, 3)}`,
        interpretation: locale === 'ar' ? 'القيم القصوى وحدها لا تصف التوزيع المكاني للغطاء النباتي.' : 'Extreme values alone do not describe the spatial distribution of vegetation.',
        evidence: [{ label: t('agriculture.minMax', 'Min / Max'), value: `${fmtNum(latestStats.min, 3)} / ${fmtNum(latestStats.max, 3)}`, source: t('agriculture.source.storedProduct', 'Stored NDVI product') }],
        confidence: 'medium',
        limitation: locale === 'ar' ? 'لا توجد خريطة تصنيف مكاني موثقة من الإحصاءات الملخصة.' : 'No documented spatial classification is derived from summary statistics alone.',
        nextStep: locale === 'ar' ? 'افحص الصورة النقطية لتحديد المناطق المختلفة.' : 'Inspect the raster to identify differing zones.',
        freshness: fLabel,
      });
    }

    if (latestStats.valid_pixels !== undefined && latestStats.total_pixels) {
      const pct = (latestStats.valid_pixels / latestStats.total_pixels) * 100;
      observations.push({
        id: 'ndvi-valid',
        category: 'vegetation',
        observation: `${t('agriculture.validPixels', 'Valid Pixels')}: ${latestStats.valid_pixels.toLocaleString()} (${fmtNum(pct, 1)}%)`,
        interpretation: locale === 'ar' ? 'عدد البكسلات الصالحة يؤثر على موثوقية التفسير.' : 'Valid pixel count affects interpretation confidence.',
        evidence: [{ label: t('agriculture.validPixels', 'Valid Pixels'), value: `${latestStats.valid_pixels.toLocaleString()} (${fmtNum(pct, 1)}%)`, source: t('agriculture.source.storedProduct', 'Stored NDVI product') }],
        confidence: 'high',
        limitation: locale === 'ar' ? 'التغطية المكانية التفصيلية غير مؤكدة من الملخص.' : 'Detailed spatial coverage is not confirmed from the summary.',
        nextStep: locale === 'ar' ? 'تحقق من نسبة السحب التي قد تحجب الرؤية.' : 'Check cloud cover that may obscure visibility.',
        freshness: fLabel,
      });
    }
    const res = latestProduct.resolution;
    if (res) {
      observations.push({
        id: 'ndvi-resolution',
        category: 'vegetation',
        observation: `${t('agriculture.resolution', 'Resolution')}: ${fmtNum(res, 1)} m`,
        interpretation: locale === 'ar' ? 'الدقة الأرضية الفعلية من بيانات المنتج، وليست عدد البكسلات.' : 'Actual ground resolution from product metadata, not the pixel count.',
        evidence: [{ label: t('agriculture.resolution', 'Resolution'), value: `${fmtNum(res, 1)} m`, source: t('agriculture.source.storedProduct', 'Stored NDVI product') }],
        confidence: 'high',
        limitation: locale === 'ar' ? 'الدقة لا تصف دقة التصنيف الزراعي.' : 'Resolution does not describe agronomic classification accuracy.',
        nextStep: locale === 'ar' ? 'استخدم الدقة لتقدير التفاصيل المكانية.' : 'Use resolution to gauge spatial detail.',
        freshness: fLabel,
      });
    }
    if (ageDays !== null && ageDays > THRESHOLDS.satelliteStaleDays) {
      investigations.push(locale === 'ar' ? 'صور الأقمار الصناعية قديمة ولا تُثبت الحالة الراهنة؛ احصل على صور Sentinel-2 حديثة.' : 'Satellite imagery is old and cannot establish present condition; acquire recent Sentinel-2 imagery.');
    }
  } else {
    freshness.push({ source: t('agriculture.source.storedProduct', 'Stored NDVI product'), label: products.length ? 'historical' : 'unavailable', detail: products.length ? fmtDate(latestProduct?.observedAt, locale) : '' });
    if (products.length === 0) {
      investigations.push(locale === 'ar' ? 'عالج صور الأقمار الصناعية لهذا الحقل لإنتاج منتجات NDVI.' : 'Process satellite imagery for this field to produce NDVI products.');
    }
  }

  // ── Temporal comparison ──
  let temporal: TemporalComparison | null = null;
  if (withStats.length >= 2) {
    const points: TemporalPoint[] = withStats.map(x => ({
      productId: x.p.id,
      observedAt: x.p.observedAt || '',
      periodLabel: periodLabel(x.p.observedAt, locale),
      mean: typeof x.stats!.mean === 'number' ? x.stats!.mean : null,
      validPct: x.stats!.valid_pixels && x.stats!.total_pixels ? (x.stats!.valid_pixels / x.stats!.total_pixels) * 100 : null,
    }));
    const first = points[0].mean;
    const last = points[points.length - 1].mean;
    const deltaMean = first !== null && last !== null ? last - first : null;
    temporal = { points, deltaMean };
  }

  // ── Overall status ──
  let status: OverallStatus;
  const hasCurrentWeather = hasWeather && freshness.some(f => f.source === t('agriculture.source.openMeteo', 'Open-Meteo weather model') && (f.label === 'current' || f.label === 'forecast'));
  if (!hasWeather && !hasVegetation) {
    status = products.length > 0 || hasSoil ? 'insufficient_evidence' : 'data_unavailable';
  } else if (!hasCurrentWeather && hasVegetation) {
    status = 'historical_only';
  } else if (investigations.length > 0 && (hasVegetation || hasWeather)) {
    status = 'attention_suggested';
  } else {
    status = 'conditions_observed';
  }

  // ── Summary ──
  const summaryParts: string[] = [];
  summaryParts.push(locale === 'ar'
    ? `الحقل «${field.name}» (${crop}).`
    : `Field "${field.name}" (${crop}).`);
  if (hasWeather) summaryParts.push(locale === 'ar' ? ' تتوفر بيانات طقس حديثة.' : ' Current weather data is available.');
  else summaryParts.push(locale === 'ar' ? ' لا تتوفر بيانات طقس.' : ' No weather data is available.');
  if (hasVegetation) summaryParts.push(locale === 'ar' ? ` تتوفر ${withStats.length} منتجات NDVI تاريخية.` : ` ${withStats.length} historical NDVI product(s) are available.`);
  else summaryParts.push(locale === 'ar' ? ' لا توجد منتجات NDVI.' : ' No NDVI products are available.');
  if (status === 'historical_only') summaryParts.push(locale === 'ar' ? ' البيانات النباتية تاريخية ولا تُثبت الحالة الراهنة.' : ' Vegetation data is historical and cannot establish present condition.');

  // De-duplicate investigations
  const uniqInvestigations = Array.from(new Set(investigations));
  if (uniqInvestigations.length === 0) {
    uniqInvestigations.push(locale === 'ar' ? 'أكمل بيانات الحقل (المحصول، الموقع، المساحة) لتحسين التحليل.' : 'Complete field details (crop, location, area) to improve the analysis.');
  }

  return {
    fieldId: field.id,
    fieldName: field.name,
    generatedAt: new Date(now).toISOString(),
    status,
    summary: summaryParts.join(''),
    observations,
    freshness,
    temporal,
    investigations: uniqInvestigations,
    hasWeather,
    hasVegetation,
  };
}