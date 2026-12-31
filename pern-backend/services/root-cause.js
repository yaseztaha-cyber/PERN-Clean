/**
 * PERN AI Root Cause Analysis Service
 * Analyzes sensor anomalies using LLM + historical data context
 *
 * Grounding contract: the LLM may only reason over (a) the caller-supplied
 * current value/threshold and (b) recent readings fetched from the DB (or
 * supplied as history). With neither a current value nor any readings for
 * the sensor there is no evidence to analyse, so the service returns an
 * explicit insufficient-evidence result WITHOUT calling the LLM — it must
 * never invent a confident cause for an event that has no data. When only
 * part of the evidence is present (history without a current value, or a
 * current value without history), the LLM-reported confidence is capped
 * server-side, since a lone value or a bare history cannot establish a
 * root cause on its own.
 */

const logger = require('../utils/logger');
const db = require('../db');
const aiProvider = require('./ai-provider');
const llmClient = require('./llm-client');
const { referencesForSensor } = require('./ai-references');
const interpretation = require('./environmental-interpretation');

function isFiniteNumber(v) {
  return typeof v === 'number' && Number.isFinite(v);
}

function toStringList(v, maxItems = 8, maxLen = 300) {
  if (!Array.isArray(v)) return [];
  return v
    .filter(item => typeof item === 'string' && item.trim().length > 0)
    .map(item => item.trim().slice(0, maxLen))
    .slice(0, maxItems);
}

function clampConfidence(v, cap) {
  if (!isFiniteNumber(v)) return 0;
  return Math.min(Math.max(v, 0), cap);
}

class RootCauseAnalyzer {
  async analyze({ alertId, sensor, value, threshold, history, deviceId }) {
    if (typeof sensor !== 'string' || sensor.trim().length === 0) throw new Error('sensor is required');
    // Sensor keys are identifiers, not free text, and are interpolated into
    // the LLM prompt. Keep only identifier characters so a crafted "sensor"
    // cannot inject extra prompt lines (e.g. a fake readings block) or
    // instructions. Unknown-but-clean names still pass through so the
    // service can honestly answer "insufficient evidence" for them.
    const sensorKey = sensor.trim().replace(/[^A-Za-z0-9_.:-]/g, '').slice(0, 64);
    if (!sensorKey) throw new Error('sensor is required');
    const references = referencesForSensor(sensorKey);
    if (!aiProvider.isConfigured()) {
      const keyName = aiProvider.apiKeyVar || (aiProvider.provider === 'groq' ? 'GROQ_API_KEY' : 'OPENROUTER_API_KEY');
      return { rootCause: `AI analysis unavailable — ${keyName} not configured`, factors: [], confidence: 0, recommendations: [], references, grounded: false, evidence: { sensor: sensorKey, currentValue: null, threshold: null, readingCount: 0, recentReadings: [], source: 'none' } };
    }

    const readingValue = (r) => {
      if (isFiniteNumber(r)) return r;
      if (!r || typeof r !== 'object') return undefined;
      const v = r.sensors?.[sensorKey] ?? r[sensorKey];
      return isFiniteNumber(v) ? v : undefined;
    };

    // Caller-supplied history is evidence only when it actually carries
    // values for this sensor. A non-empty but unusable history must not
    // suppress the DB lookup: that would silently discard the real
    // measurements the analysis is supposed to be grounded in.
    let values = (Array.isArray(history) ? history : [])
      .map(readingValue)
      .filter(isFiniteNumber)
      .slice(-10);
    let evidenceSource = values.length > 0 ? 'caller' : 'none';

    if (values.length === 0) {
      try {
        const rows = deviceId
          ? await db.getDeviceReadings(deviceId, 50)
          : await db.getRecentReadings(50);
        values = (Array.isArray(rows) ? rows : [])
          .map(readingValue)
          .filter(isFiniteNumber)
          .slice(-10);
        if (values.length > 0) evidenceSource = 'database';
      } catch { /* no evidence available */ }
    }

    const hasCurrentValue = isFiniteNumber(value);
    const hasThreshold = isFiniteNumber(threshold);
    const evidence = {
      sensor: sensorKey,
      currentValue: hasCurrentValue ? value : null,
      threshold: hasThreshold ? threshold : null,
      readingCount: values.length,
      recentReadings: values,
      source: evidenceSource,
    };

    // No current value and no readings: nothing to ground an explanation
    // in. Do not ask the LLM to speculate — it fabricates confident causes
    // for sensor-less events (observed live: confidence 0.95, sensor
    // unknown to the platform, zero readings fetched).
    if (!hasCurrentValue && values.length === 0) {
      return {
        rootCause: `Insufficient evidence for ${sensorKey}: no current value was supplied and no recent readings for this sensor are available. No root cause can be determined without measurements.`,
        factors: [],
        confidence: 0,
        recommendations: [],
        references,
        grounded: false,
        evidence,
        model: null,
      };
    }

    // Confidence ceiling imposed by the evidence actually present. A full
    // picture (current value + a usable history) allows 1.0; either half
    // on its own caps at 0.4 because a single reading or a history with no
    // anomalous value cannot establish causation.
    const confidenceCap = hasCurrentValue && values.length >= 3 ? 1 : 0.4;

    const systemPrompt = `You are a root cause analysis expert for environmental sensors.
Given a sensor anomaly, analyze potential causes based ONLY on the numbers supplied in the user message:
- Sensor behavior patterns in the supplied recent readings
- Environmental factors explicitly stated in the supplied data
- Equipment issues

Strict grounding rules:
- Never invent measurements, timestamps, locations, device ids, weather conditions, or standards that are not in the supplied data. Refer to values exactly as given.
- Causes are hypotheses, not established facts. Phrase them as possibilities ("consistent with ...", "could indicate ...").
- If the current value is stated as unknown, do not diagnose sensor, hardware, power, or communication failure from its absence — a missing value is missing data, not evidence of a fault.
- If the supplied evidence is insufficient to support a cause, say so in "rootCause" and keep "confidence" at or below 0.3.

Return a JSON object:
{
  "rootCause": "primary cause explanation, referencing only supplied values",
  "factors": ["factor1", "factor2", ...],
  "confidence": 0.0-1.0,
  "recommendations": ["action1", "action2"]
}`;

    const userPrompt = `Anomaly detected:
- Sensor: ${sensorKey}
- Current value: ${hasCurrentValue ? value : 'unknown (not supplied)'}
- Threshold: ${hasThreshold ? threshold : 'unknown (not supplied)'}
- Recent readings: ${JSON.stringify(values)}${values.length === 0 ? '\nNo recent readings are available for this sensor; base any analysis solely on the current value and threshold above, and treat every cause as unconfirmed.' : ''}

Provide root cause analysis grounded in these readings.`;

    // A provider/transport failure must degrade to an error result, never
    // reject the request: callers (and the /root-cause route) expect a
    // structured answer with confidence 0 and the evidence attached.
    let llmResult;
    try {
      llmResult = await llmClient.callJSON({ system: systemPrompt, user: userPrompt, temperature: 0.3, maxTokens: 500 });
    } catch (error) {
      llmResult = { data: null, meta: { error: error.message || 'LLM call failed', model: null } };
    }
    const { data, meta } = llmResult;

    if (!data || meta.error) {
      return {
        rootCause: meta.error ? `AI analysis failed: ${meta.error}` : 'Unable to determine root cause',
        factors: [],
        confidence: 0,
        recommendations: [],
        references,
        grounded: values.length > 0 || hasCurrentValue,
        evidence,
        model: meta?.model || null,
      };
    }

    const rootCause = typeof data.rootCause === 'string' && data.rootCause.trim().length > 0
      ? data.rootCause.trim().slice(0, 1000)
      : 'Unable to determine root cause from the supplied readings';
    const factors = toStringList(data.factors);
    const recommendations = toStringList(data.recommendations);

    // Evidence guard: the LLM may only quote numbers that were supplied
    // (current value, threshold, recent readings, reading count). Prose
    // carrying an invented measurement/threshold/timestamp is rejected
    // wholesale and replaced with an honest insufficient-attribution
    // result — causes stay hypotheses over the supplied readings only.
    const allowedNumbers = [
      ...(hasCurrentValue ? [value] : []),
      ...(hasThreshold ? [threshold] : []),
      ...values,
      values.length,
    ];
    const unbacked = interpretation.unbackedNumbers(
      [rootCause, ...factors, ...recommendations].join('\n'),
      allowedNumbers,
    );
    if (unbacked.length) {
      return {
        rootCause: `Insufficient grounded evidence to determine a root cause for ${sensorKey} from the supplied readings; no causal attribution is made. The generated explanation was rejected because it quoted numbers absent from the supplied evidence.`,
        factors: [],
        confidence: 0,
        recommendations: ['Inspect the referenced readings and neighbouring records before attributing a cause.'],
        references,
        grounded: values.length > 0 || hasCurrentValue,
        evidence,
        model: meta?.model || null,
        llm_rejected: true,
        unbacked_numbers: unbacked,
      };
    }

    return {
      rootCause,
      factors,
      confidence: clampConfidence(data.confidence, confidenceCap),
      recommendations,
      references,
      grounded: values.length > 0 || hasCurrentValue,
      evidence,
      model: meta?.model || null,
      llm_rejected: false,
    };
  }
}

module.exports = new RootCauseAnalyzer();
