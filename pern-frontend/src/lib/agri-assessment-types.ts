import type { Locale } from './agri-analysis';

export type AssessmentStatus = 'healthy' | 'monitor' | 'warning' | 'critical' | 'insufficient_data';
export type FindingSeverity = 'good' | 'monitor' | 'warning' | 'critical' | 'unknown';
export type FreshnessLabel = 'current' | 'forecast' | 'historical' | 'stale' | 'unavailable' | 'noDate';
export type SourceStatusValue = 'available' | 'partial' | 'historical' | 'stale' | 'unavailable' | 'failed' | 'not_configured' | 'unknown';

export interface AssessmentEvidence {
  label: string;
  value: string;
  source: string;
  time?: string;
}

export interface AssessmentFinding {
  metric: string;
  severity: FindingSeverity;
  category: string;
  value: number | null;
  unit: string | null;
  threshold?: number | null;
  time?: string;
  freshness: FreshnessLabel;
  confidence: 'high' | 'medium' | 'low';
  evidence: AssessmentEvidence[];
  limitation: string;
  nextStep: string;
  [key: string]: unknown;
}

export interface AssessmentRecommendation {
  metric: string;
  urgency: string;
  confidence: string;
}

export interface AssessmentDataQuality {
  completeness: number;
  confidence: string;
  missing: string[];
  notes: string[];
  checks: { key: string; ok: boolean }[];
}

export interface FieldAssessment {
  field: {
    id: string;
    name: string;
    crop: string | null;
    cropVariety: string | null;
    areaHectares: number | null;
    hasBoundary: boolean;
    plantingDate: string | null;
  };
  status: AssessmentStatus;
  confidence: 'high' | 'medium' | 'low';
  completeness: number;
  cropProfile: { label: string; validationStatus: string; source: string; version: string } | null;
  summary: string;
  findings: AssessmentFinding[];
  recommendations: AssessmentRecommendation[];
  dataQuality: AssessmentDataQuality;
  methodology: { thresholdsSource: string; validationStatus: string; version: string };
  generatedAt: string;
  sourceStatus?: Record<string, SourceStatusValue>;
  dataFreshness?: { weather: string; weatherTime?: string; vegetation: string };
}

export function findingTitle(f: AssessmentFinding, t: (k: string, fb?: string) => string): string {
  return t(`agri.metric.${f.metric}.title`, f.metric);
}

export function findingDetail(f: AssessmentFinding, t: (k: string, fb?: string, p?: Record<string, string | number>) => string, crop: string): string {
  return t(`agri.metric.${f.metric}.detail`, '', {
    value: f.value ?? '—', unit: f.unit || '', threshold: f.threshold ?? '—',
    crop, textureClass: String((f as any).textureClass ?? '—'),
    sand: (f as any).sand ?? '—', silt: (f as any).silt ?? '—', clay: (f as any).clay ?? '—',
    from: (f as any).from ?? '—', to: (f as any).to ?? '—',
  });
}

export function recAction(rec: AssessmentRecommendation, t: (k: string, fb?: string) => string): string {
  return t(`agri.rec.${rec.metric}.action`, rec.metric);
}

export function recVerify(rec: AssessmentRecommendation, t: (k: string, fb?: string) => string): string {
  return t(`agri.rec.${rec.metric}.verify`, '');
}

export type { Locale };