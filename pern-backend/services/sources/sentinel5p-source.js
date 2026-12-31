/**
 * Sentinel-5P source adapter — satellite-derived air quality (CAMS reanalysis)
 * via the Open-Meteo Air Quality API. Falls back to deterministic simulation
 * when the live endpoint is unavailable or ENABLE_REAL_DATA=false.
 */

const logger = require('../../utils/logger');

const ENDPOINT = 'https://air-quality-api.open-meteo.com/v1/air-quality';

const VARIABLES = [
  'nitrogen_dioxide', 'ozone', 'sulphur_dioxide', 'carbon_monoxide',
  'methane', 'pm2_5', 'pm10', 'aerosol_optical_depth',
];

function simulate(lat, lng) {
  const urbanFactor = Math.min(1, Math.max(0.1,
    (Math.abs(lat - 30) < 5 && Math.abs(lng - 31) < 3) ? 0.9 : 0.5
  ));
  return {
    simulated: true,
    pm25: 12 + urbanFactor * 30,
    pm10: 20 + urbanFactor * 50,
    no2: 15 + urbanFactor * 30,
    o3: 30 + (1 - urbanFactor) * 40,
    so2: 2 + urbanFactor * 12,
    co: 150 + urbanFactor * 200,
    ch4: 1400 + urbanFactor * 200,
    aerosol_index: urbanFactor * 1.2,
  };
}

function configStatus() {
  // Keyless CAMS air-quality feed via Open-Meteo; no credential is required
  // and none is claimed. This adapter is NOT a TROPOMI/Sentinel-5P retrieval.
  return { configured: true, apiKeyEnv: null, mode: 'open_meteo_cams_aq', note: 'CAMS modeled AQ via Open-Meteo, not Sentinel-5P TROPOMI retrievals' };
}

async function fetchSatelliteData(lat, lng) {
  if (process.env.ENABLE_REAL_DATA === 'false') return { ...simulate(lat, lng), simulation_reason: 'ENABLE_REAL_DATA=false' };
  try {
    const params = new URLSearchParams({
      latitude: String(lat),
      longitude: String(lng),
      hourly: VARIABLES.join(','),
      past_days: '1',
      forecast_days: '1',
      timezone: 'UTC',
    });
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    try {
      const res = await fetch(`${ENDPOINT}?${params.toString()}`, { signal: controller.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = await res.json();
      const hourly = body?.hourly;
      if (!hourly || !Array.isArray(hourly.time) || hourly.time.length === 0) {
        throw new Error('empty response');
      }
      // The payload spans past_days + forecast_days: the LAST element is a
      // forecast target, not an observation. Select the newest hourly slot
      // at or before now so a future prediction is never stored as observed.
      const nowMs = Date.now();
      let idx = -1;
      for (let i = hourly.time.length - 1; i >= 0; i--) {
        const raw = String(hourly.time[i]);
        const normalized = /[zZ]|[+-]\d{2}:?\d{2}$/.test(raw) ? raw : `${raw}:00Z`;
        const slotMs = Date.parse(normalized);
        if (Number.isFinite(slotMs) && slotMs <= nowMs) { idx = i; break; }
      }
      if (idx < 0) throw new Error('Open-Meteo AQ: no hourly slot at or before now');
      const rawSlot = String(hourly.time[idx]);
      const slotIso = new Date(
        /[zZ]|[+-]\d{2}:?\d{2}$/.test(rawSlot) ? rawSlot : `${rawSlot}:00Z`
      ).toISOString();
      const out = { timestamp: slotIso, observed_at: slotIso, time_precision: 'hour', latitude: lat, longitude: lng };
      const map = {
        nitrogen_dioxide: 'no2', ozone: 'o3', sulphur_dioxide: 'so2',
        carbon_monoxide: 'co', methane: 'ch4', pm2_5: 'pm25', pm10: 'pm10',
        aerosol_optical_depth: 'aerosol_index',
      };
      for (const [apiKey, shortKey] of Object.entries(map)) {
        const val = hourly[apiKey]?.[idx];
        if (typeof val !== 'number' || !Number.isFinite(val)) continue;
        // The Open-Meteo air-quality endpoint reports pollutant fields as
        // mass concentrations in µg/m³; the AOD index is unitless.
        out[shortKey] = shortKey === 'aerosol_index' ? val : { value: val, unit: 'ug/m3' };
      }
      return out;
    } finally {
      clearTimeout(timer);
    }
  } catch (err) {
    logger.warn(`[Sentinel-5P] fetch failed, falling back to simulation: ${err.message}`);
    return { ...simulate(lat, lng), simulation_reason: err.message };
  }
}

module.exports = {
  id: 'sentinel_5p',
  baseTrust: 0.90,
  frequencyMinutes: 360,
  configStatus,
  isConfigured: () => true,
  fetchSatelliteData,
  simulate,
};
