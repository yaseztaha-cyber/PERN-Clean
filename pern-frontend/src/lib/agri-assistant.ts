import type { FieldReport, Locale, TFunc, Observation } from './agri-analysis';
import { cropLabel } from './agri-crops';
import type { FieldLike } from './agri-analysis';

export interface AssistantAnswer {
  finding: string;
  evidence: string[];
  interpretation: string;
  limitations: string;
  nextInvestigation: string;
}

type Intent =
  | 'ndvi'
  | 'recency'
  | 'weather'
  | 'soil'
  | 'missing'
  | 'change'
  | 'next'
  | 'summary';

function detectIntent(q: string): Intent {
  const s = q.toLowerCase();
  const has = (arr: string[]) => arr.some(k => s.includes(k));
  if (has(['ndvi', 'غطاء', 'نباتي', 'vegetation'])) return 'ndvi';
  if (has(['recent', 'قديم', 'حديث', 'how old', 'تاريخ', 'current condition', 'الراهنة', 'الحالة'])) return 'recency';
  if (has(['weather', 'forecast', 'طقس', 'توقع', 'rain', 'ممطر', 'wind', 'رياح', 'temperature', 'حرارة'])) return 'weather';
  if (has(['soil', 'تربة', 'رطوبة', 'moisture'])) return 'soil';
  if (has(['missing', 'مفقود', 'نقص', 'not available', 'غير متاح', 'information still', 'معلومات'])) return 'missing';
  if (has(['change', 'تغير', 'تطور', 'trend', 'between', 'بين', 'compare', 'مقارن'])) return 'change';
  if (has(['investigate', 'next', 'تحقيق', 'تالي', 'أنظر', 'خطوة', 'next step'])) return 'next';
  return 'summary';
}

function findObs(report: FieldReport, id: string): Observation | undefined {
  return report.observations.find(o => o.id === id);
}

function evLine(o: Observation | undefined, locale: Locale): string | null {
  if (!o || o.evidence.length === 0) return null;
  const e = o.evidence[0];
  const timePart = e.time ? (locale === 'ar' ? `، ${e.time}` : `, ${e.time}`) : '';
  return `${e.label}: ${e.value} — ${e.source}${timePart}`;
}

export function answerQuestion(args: {
  question: string;
  report: FieldReport;
  field: FieldLike;
  t: TFunc;
  locale: Locale;
}): AssistantAnswer {
  const { question, report, field, t, locale } = args;
  const ar = locale === 'ar';
  const intent = detectIntent(question);
  const crop = cropLabel(field.crop_type, locale);

  const noData = ar
    ? 'لا تتوفر بيانات كافية لهذا الحقل للإجابة على هذا السؤال.'
    : 'There is not enough data for this field to answer that question.';
  const needData = ar
    ? 'المعلومات المطلوبة: بيانات طقس حديثة أو منتج NDVI مخزن لهذا الحقل.'
    : 'Information needed: recent weather data or a stored NDVI product for this field.';

  if (!report.hasWeather && !report.hasVegetation) {
    return {
      finding: noData,
      evidence: [],
      interpretation: ar ? 'لم يتم العثور على أي مصدر بيانات مرتبط بهذا الحقل.' : 'No data source is associated with this field yet.',
      limitations: ar ? 'لا يمكن تقديم أي استنتاج دون بيانات.' : 'No conclusion can be drawn without data.',
      nextInvestigation: needData,
    };
  }

  switch (intent) {
    case 'ndvi': {
      const o = findObs(report, 'ndvi-mean');
      if (!o) {
        return {
          finding: ar ? 'لا توجد منتجات NDVI مخزنة لهذا الحقل.' : 'No stored NDVI products exist for this field.',
          evidence: [],
          interpretation: ar ? 'لا يمكن تفسير مؤشر NDVI دون بيانات طيفية.' : 'NDVI cannot be interpreted without spectral data.',
          limitations: ar ? 'لا توجد صور أقمار صناعية معالجة.' : 'No processed satellite imagery is available.',
          nextInvestigation: ar ? 'عالج صور Sentinel-2 لهذا الحقل.' : 'Process Sentinel-2 imagery for this field.',
        };
      }
      const rangeO = findObs(report, 'ndvi-range');
      return {
        finding: `${t('agriculture.meanNDVI', 'Mean NDVI')}: ${o.evidence[0]?.value ?? '—'}`,
        evidence: [evLine(o, locale), evLine(rangeO, locale)].filter(Boolean) as string[],
        interpretation: o.interpretation,
        limitations: o.limitation,
        nextInvestigation: o.nextStep,
      };
    }
    case 'recency': {
      const vegFresh = report.freshness.find(f => f.source === t('agriculture.source.storedProduct', 'Stored NDVI product'));
      const weatherFresh = report.freshness.find(f => f.source === t('agriculture.source.openMeteo', 'Open-Meteo weather model'));
      const parts: string[] = [];
      if (vegFresh) {
        const label = t(`agriculture.freshness.${vegFresh.label}`, vegFresh.label);
        parts.push(ar ? `الغطاء النباتي: ${label}${vegFresh.detail ? ' — ' + vegFresh.detail : ''}` : `Vegetation: ${label}${vegFresh.detail ? ' — ' + vegFresh.detail : ''}`);
      }
      if (weatherFresh) {
        const label = t(`agriculture.freshness.${weatherFresh.label}`, weatherFresh.label);
        parts.push(ar ? `الطقس: ${label}` : `Weather: ${label}`);
      }
      const staleVeg = vegFresh && (vegFresh.label === 'stale' || vegFresh.label === 'historical');
      return {
        finding: parts.join(' · ') || noData,
        evidence: parts,
        interpretation: staleVeg
          ? (ar ? 'البيانات النباتية تاريخية ولا يمكنها إثبات الحالة الراهنة للحقل.' : 'Vegetation data is historical and cannot establish the present condition of the field.')
          : (ar ? 'البيانات الحديثة متاحة للعرض، لكنها لا تُثبت الحالة الزراعية بالكامل.' : 'Recent data is available for display, but does not fully establish agronomic status.'),
        limitations: ar ? 'لا يمكن الخلط بين بيانات الطقس الحالية وصور الأقمار الصناعية التاريخية.' : 'Current weather must not be conflated with historical satellite imagery.',
        nextInvestigation: staleVeg
          ? (ar ? 'احصل على صور Sentinel-2 حديثة.' : 'Acquire recent Sentinel-2 imagery.')
          : (ar ? 'راقب حداثة البيانات دوريًا.' : 'Monitor data freshness periodically.'),
      };
    }
    case 'weather': {
      const tempO = findObs(report, 'weather-temp');
      const rainO = findObs(report, 'weather-rain');
      if (!tempO && !rainO) {
        return {
          finding: ar ? 'لا تتوفر بيانات طقس لهذا الحقل.' : 'No weather data is available for this field.',
          evidence: [],
          interpretation: ar ? 'تعذّر تحميل بيانات النموذج.' : 'Model data could not be loaded.',
          limitations: ar ? 'لا يمكن تقديم توقعات دون بيانات.' : 'No forecast can be given without data.',
          nextInvestigation: ar ? 'حدّد موقعًا صالحًا للحقل.' : 'Set a valid field location.',
        };
      }
      return {
        finding: [tempO?.observation, rainO?.observation].filter(Boolean).join(' · '),
        evidence: [evLine(tempO, locale), evLine(rainO, locale)].filter(Boolean) as string[],
        interpretation: ar ? 'هذه بيانات نموذجية للطقس، وليست قياسات مادية.' : 'These are model weather data, not physical measurements.',
        limitations: ar ? 'لا يمكن استنتاج صحة المحصول أو الري من الطقس وحده.' : 'Crop health or irrigation cannot be inferred from weather alone.',
        nextInvestigation: ar ? 'تحقق من الأمطار والحرارة الفعلية.' : 'Verify actual rainfall and temperature.',
      };
    }
    case 'soil': {
      const o = findObs(report, 'soil-moisture') || findObs(report, 'soil-temp');
      if (!o) {
        return {
          finding: ar ? 'لا تتوفر بيانات تربة لهذا الحقل.' : 'No soil data is available for this field.',
          evidence: [],
          interpretation: ar ? 'لا يوجد تقدير نموذجي أو قياس مادي.' : 'No model estimate or physical measurement exists.',
          limitations: ar ? 'لا يمكن تقييم التربة دون بيانات.' : 'Soil cannot be assessed without data.',
          nextInvestigation: ar ? 'أضف مجس رطوبة تربة ماديًا.' : 'Add a physical soil moisture sensor.',
        };
      }
      return {
        finding: o.observation,
        evidence: [evLine(o, locale)].filter(Boolean) as string[],
        interpretation: o.interpretation,
        limitations: o.limitation,
        nextInvestigation: o.nextStep,
      };
    }
    case 'missing': {
      return {
        finding: report.investigations.join(' · '),
        evidence: report.freshness.filter(f => f.label === 'unavailable' || f.label === 'stale').map(f => `${f.source}: ${t(`agriculture.freshness.${f.label}`, f.label)}`),
        interpretation: ar ? 'تشير الفجوات إلى البيانات التي ينبغي استكمالها.' : 'The gaps indicate the data that should be completed.',
        limitations: ar ? 'لا يمكن سد الفجوات دون جمع بيانات جديدة.' : 'Gaps cannot be closed without collecting new data.',
        nextInvestigation: report.investigations[0] || needData,
      };
    }
    case 'change': {
      if (!report.temporal || report.temporal.points.length < 2) {
        return {
          finding: ar ? 'لا توجد منتجات NDVI متعددة متوافقة للمقارنة.' : 'No multiple compatible NDVI products exist to compare.',
          evidence: [],
          interpretation: ar ? 'يلزم منتجان على الأقل.' : 'At least two products are required.',
          limitations: ar ? 'لا يمكن حساب تغير دون بيانات متعددة.' : 'Change cannot be computed without multiple data points.',
          nextInvestigation: ar ? 'احصل على مشاهدات إضافية عبر الزمن.' : 'Acquire additional observations over time.',
        };
      }
      const pts = report.temporal.points;
      const first = pts[0];
      const last = pts[pts.length - 1];
      const delta = report.temporal.deltaMean;
      return {
        finding: ar
          ? `تغير متوسط NDVI من ${first.mean?.toFixed(3)} (${first.periodLabel}) إلى ${last.mean?.toFixed(3)} (${last.periodLabel})، بفارق ${delta !== null ? delta.toFixed(3) : '—'}.`
          : `Mean NDVI changed from ${first.mean?.toFixed(3)} (${first.periodLabel}) to ${last.mean?.toFixed(3)} (${last.periodLabel}), a difference of ${delta !== null ? delta.toFixed(3) : '—'}.`,
        evidence: pts.map(p => `${p.periodLabel}: ${p.mean?.toFixed(3) ?? '—'}`),
        interpretation: ar ? 'الفرق المُقاس لا يُثبت سببًا زراعيًا؛ قد يعكس اختلاف الموسم أو الغطاء السحابي أو المرحلة.' : 'A measured difference does not establish an agricultural cause; it may reflect season, cloud cover or growth stage differences.',
        limitations: ar ? 'لا يمكن مقارنة حقول أو حدود غير متوافقة.' : 'Incompatible fields or boundaries cannot be compared.',
        nextInvestigation: ar ? 'تحقق من تواريخ المشاهدات وظروفها قبل أي استنتاج.' : 'Verify acquisition dates and conditions before any conclusion.',
      };
    }
    case 'next': {
      return {
        finding: report.investigations.join(' · '),
        evidence: [],
        interpretation: ar ? 'هذه خطوات تحقيق عملية، وليست تعليمات زراعية ملزمة.' : 'These are practical investigation steps, not binding agronomic instructions.',
        limitations: ar ? 'لا تُغني عن استشارة خبير زراعي.' : 'They do not replace consultation with an agronomist.',
        nextInvestigation: report.investigations[0] || needData,
      };
    }
    case 'summary':
    default: {
      return {
        finding: report.summary,
        evidence: report.observations.slice(0, 3).map(o => evLine(o, locale)).filter(Boolean) as string[],
        interpretation: ar ? `الحالة العامة: ${t(`agriculture.status.${report.status}`, report.status)}.` : `Overall status: ${t(`agriculture.status.${report.status}`, report.status)}.`,
        limitations: ar ? 'هذا التحليل قائم على البيانات المتاحة فقط، وقد يتغير عند تحديث المصادر.' : 'This analysis is based only on available data and may change as sources update.',
        nextInvestigation: report.investigations[0] || needData,
      };
    }
  }
}