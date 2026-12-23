// Crop simulation via AquaCropOSPy (FAO AquaCrop model), experimental and
// uncalibrated. Outputs are Simulated values from a process-based model fed
// with observed weather (Open-Meteo archive) and the recorded crop season;
// they are never presented as Observed or Forecast values.
//
// Engine execution: pern-ai/crop_sim/run_aquacrop.py run under a dedicated
// venv interpreter (aquacrop 3.1.2 + pandas 2.x). The main pern-ai env
// (pandas 3.x) silently yields zero outputs with aquacrop, so the caller
// must select the venv interpreter (AQUACROP_PYTHON env, then
// pern-ai/.aqua-venv, then the host venv used during verification).
// When no interpreter is available the service reports 'not_configured'.

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const logger = require('../utils/logger');

const ENGINE = 'AquaCropOSPy';
const ENGINE_VERSION = '3.1.2';

const CROP_MAP = {
  wheat: 'Wheat',
  maize: 'Maize', corn: 'Maize',
  rice: 'PaddyRice', paddy: 'PaddyRice', paddy_rice: 'PaddyRice',
  barley: 'Barley',
  potato: 'Potato',
  soybean: 'Soybean', soy: 'Soybean', soya: 'Soybean',
  cotton: 'Cotton',
  sorghum: 'Sorghum',
  sunflower: 'Sunflower',
  tomato: 'Tomato',
  sugarbeet: 'SugarBeet', sugar_beet: 'SugarBeet',
  drybean: 'DryBean', beans: 'DryBean', bean: 'DryBean',
  quinoa: 'Quinoa',
  sugarcane: 'SugarCane', sugar_cane: 'SugarCane',
  alfalfa: 'AlfalfaGDD',
  teff: 'Tef',
  cassava: 'Cassava',
};

function mapCrop(cropType) {
  if (!cropType) return null;
  return CROP_MAP[String(cropType).trim().toLowerCase()] || null;
}

function localDate(iso) {
  if (!iso) return null;
  if (iso instanceof Date) {
    const y = iso.getFullYear();
    const m = String(iso.getMonth() + 1).padStart(2, '0');
    const d = String(iso.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  return String(iso).slice(0, 10);
}

function datePlusDays(dateStr, n) {
  const d = new Date(dateStr + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function centroidOf(boundary) {
  const coords = boundary && boundary.coordinates && boundary.coordinates[0];
  if (!Array.isArray(coords) || coords.length === 0) return null;
  let lng = 0;
  let lat = 0;
  for (const c of coords) { lng += c[0]; lat += c[1]; }
  return { lat: lat / coords.length, lng: lng / coords.length };
}

function findAquacropPython() {
  const root = path.resolve(__dirname, '..', '..');
  const candidates = [
    process.env.AQUACROP_PYTHON,
    path.join(root, 'pern-ai', '.aqua-venv', 'Scripts', 'python.exe'),
    path.join(root, 'pern-ai', '.aqua-venv', 'bin', 'python'),
    'C:\\Users\\DELL\\AppData\\Local\\Temp\\opencode\\aqua-venv\\Scripts\\python.exe',
  ].filter(Boolean);
  for (const c of candidates) {
    try { if (fs.existsSync(c)) return c; } catch { /* ignore */ }
  }
  return null;
}

function runnerScriptPath() {
  return path.resolve(__dirname, '..', '..', 'pern-ai', 'crop_sim', 'run_aquacrop.py');
}

// Input completeness assessment. `ready` means every hard requirement for a
// run is met; the checks are returned verbatim so callers can show exactly
// what is missing instead of a fabricated result.
function assessInputs({ field, season, pythonPath }) {
  const checks = [];
  const centroid = field ? centroidOf(field.boundary_geojson) : null;
  checks.push({
    name: 'field_centroid',
    ok: !!centroid,
    detail: centroid ? `centroid ${centroid.lat.toFixed(4)}, ${centroid.lng.toFixed(4)}` : 'field boundary missing or invalid',
  });
  checks.push({
    name: 'crop_season',
    ok: !!season,
    detail: season ? `season ${season.id}` : 'no crop season recorded for this field',
  });
  const planting = season ? localDate(season.planting_date) : null;
  checks.push({
    name: 'planting_date',
    ok: !!planting,
    detail: planting || 'planting_date missing',
  });
  const harvestEnd = season ? (localDate(season.actual_harvest_date) || localDate(season.expected_harvest_date)) : null;
  checks.push({
    name: 'harvest_end_date',
    ok: !!harvestEnd,
    detail: harvestEnd || 'expected_harvest_date (or actual_harvest_date) missing',
  });
  const aqCrop = season ? mapCrop(season.crop_type) : null;
  checks.push({
    name: 'crop_mapping',
    ok: !!aqCrop,
    detail: aqCrop ? `${season.crop_type} -> AquaCrop ${aqCrop}` : `crop_type '${season ? season.crop_type : ''}' has no AquaCrop mapping`,
  });
  checks.push({
    name: 'simulation_engine',
    ok: !!pythonPath,
    detail: pythonPath ? `interpreter: ${pythonPath}` : 'no AquaCrop venv interpreter found (set AQUACROP_PYTHON)',
  });
  return {
    ready: checks.every((c) => c.ok),
    checks,
    centroid,
    plantingDate: planting,
    harvestEndDate: harvestEnd,
    aquacropCrop: aqCrop,
  };
}

async function fetchWeatherArchive({ lat, lng, startDate, endDate }) {
  const url = 'https://archive-api.open-meteo.com/v1/archive'
    + `?latitude=${lat}&longitude=${lng}`
    + `&start_date=${startDate}&end_date=${endDate}`
    + '&daily=temperature_2m_max,temperature_2m_min,precipitation_sum,et0_fao_evapotranspiration'
    + '&timezone=UTC';
  const resp = await fetch(url, { signal: AbortSignal.timeout(30000) });
  if (!resp.ok) throw new Error(`Open-Meteo archive HTTP ${resp.status}`);
  const data = await resp.json();
  const daily = data.daily || {};
  const weather = (daily.time || []).map((t, i) => ({
    date: t,
    tmin: daily.temperature_2m_min[i],
    tmax: daily.temperature_2m_max[i],
    prec: daily.precipitation_sum[i],
    eto: daily.et0_fao_evapotranspiration[i],
  })).filter((r) => r.tmin !== null && r.tmax !== null && r.prec !== null && r.eto !== null);
  return weather;
}

function runAquacropProcess({ pythonPath, payload }) {
  return new Promise((resolve, reject) => {
    const child = spawn(pythonPath, [runnerScriptPath()], { stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch { /* ignore */ }
      reject(new Error('AquaCrop run timed out after 180s'));
    }, 180000);
    child.stdout.on('data', (d) => { stdout += d.toString(); });
    child.stderr.on('data', (d) => { stderr += d.toString(); });
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        reject(new Error(`AquaCrop runner exited ${code}: ${stderr.slice(-500)}`));
        return;
      }
      try { resolve(JSON.parse(stdout)); }
      catch (e) { reject(new Error(`AquaCrop runner output not JSON: ${e.message}`)); }
    });
    child.stdin.write(JSON.stringify(payload));
    child.stdin.end();
  });
}

async function loadFieldAndSeason({ fieldId, pool, seasonId }) {
  const fieldRes = await pool.query('SELECT * FROM agri_fields WHERE id = $1', [fieldId]);
  if (fieldRes.rows.length === 0) return { field: null, season: null };
  const field = fieldRes.rows[0];
  let season = null;
  if (seasonId) {
    const sRes = await pool.query('SELECT * FROM agri_crop_seasons WHERE id = $1 AND field_id = $2', [seasonId, fieldId]);
    season = sRes.rows[0] || null;
  } else {
    const sRes = await pool.query('SELECT * FROM agri_crop_seasons WHERE field_id = $1 ORDER BY planting_date DESC LIMIT 1', [fieldId]);
    season = sRes.rows[0] || null;
  }
  return { field, season };
}

// Read-only lifecycle status (no simulation executed).
async function getSimulationStatus({ fieldId, pool }) {
  const { field, season } = await loadFieldAndSeason({ fieldId, pool });
  if (!field) return null;
  const pythonPath = findAquacropPython();
  const assessment = assessInputs({ field, season, pythonPath });
  let status;
  if (!pythonPath) status = 'not_configured';
  else if (!assessment.ready) status = 'insufficient_inputs';
  else status = 'configured_uncalibrated';
  return {
    fieldId,
    engine: ENGINE,
    engineVersion: ENGINE_VERSION,
    status,
    ready: assessment.ready,
    checks: assessment.checks,
    seasonId: season ? season.id : null,
    note: 'Simulations are experimental and uncalibrated (no field calibration data recorded).',
  };
}

async function runSimulation({ fieldId, pool, seasonId, scenario }) {
  const { field, season } = await loadFieldAndSeason({ fieldId, pool, seasonId });
  if (!field) return null;

  const pythonPath = findAquacropPython();
  const assessment = assessInputs({ field, season, pythonPath });
  const scen = scenario || {};
  const soilType = scen.soil_type || 'SandyLoam';

  const now = new Date();
  const runId = 'sim-' + fieldId + '-' + now.getTime();
  const baseInputs = {
    fieldId,
    seasonId: season ? season.id : null,
    cropType: season ? season.crop_type : null,
    aquacropCrop: assessment.aquacropCrop,
    plantingDate: assessment.plantingDate,
    harvestEndDate: assessment.harvestEndDate,
    soilType,
    soilAssumption: scen.soil_type ? 'scenario override' : 'default SandyLoam (no field soil texture recorded in season data)',
    scenario: scen.name || 'baseline',
    checks: assessment.checks,
  };

  let status;
  let outputs = {};
  let daily = [];

  if (!pythonPath) {
    status = 'not_configured';
    outputs = { reason: 'no AquaCrop venv interpreter found (set AQUACROP_PYTHON)' };
  } else if (!assessment.ready) {
    status = 'insufficient_inputs';
    outputs = { reason: 'input completeness checks failed', failedChecks: assessment.checks.filter((c) => !c.ok).map((c) => c.name) };
  } else {
    try {
      const weatherStart = datePlusDays(assessment.plantingDate, -60);
      const today = now.toISOString().slice(0, 10);
      const weatherEnd = assessment.harvestEndDate < today ? assessment.harvestEndDate : today;
      const weather = await fetchWeatherArchive({
        lat: assessment.centroid.lat, lng: assessment.centroid.lng,
        startDate: weatherStart, endDate: weatherEnd,
      });
      if (weather.length === 0) {
        status = 'insufficient_inputs';
        outputs = { reason: 'no weather data returned by Open-Meteo archive for the season window' };
      } else {
        const simStart = assessment.plantingDate;
        const simEnd = weatherEnd;
        const payload = {
          weather,
          soil_type: soilType,
          crop_name: assessment.aquacropCrop,
          planting_date: simStart.slice(5),
          sim_start: simStart.replace(/-/g, '/'),
          sim_end: simEnd.replace(/-/g, '/'),
        };
        const result = await runAquacropProcess({ pythonPath, payload });
        if (result.status !== 'ok') {
          status = 'failed';
          outputs = { error: result.error || 'AquaCrop runner reported an error' };
        } else {
          status = 'experimental';
          daily = result.crop_growth || [];
          outputs = {
            finalStats: result.final_stats || [],
            weatherSource: 'Open-Meteo archive (observed weather)',
            weatherRows: weather.length,
            weatherStart,
            weatherEnd,
            simStart,
            simEnd,
          };
          baseInputs.engineVersion = result.engine_version || ENGINE_VERSION;
        }
      }
    } catch (e) {
      logger.warn('[AgriSim] run failed', { error: e.message });
      status = 'failed';
      outputs = { error: e.message };
    }
  }

  await pool.query(
    'INSERT INTO agri_sim_runs (id, field_id, season_id, engine, engine_version, scenario, status, inputs, outputs) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)',
    [runId, fieldId, season ? season.id : null, ENGINE, ENGINE_VERSION, baseInputs.scenario, status, JSON.stringify(baseInputs), JSON.stringify(outputs)]
  );

  for (const r of daily) {
    await pool.query(
      'INSERT INTO agri_sim_daily (id, run_id, dap, sim_date, canopy_cover, biomass, dry_yield) VALUES ($1, $2, $3, $4, $5, $6, $7)',
      [runId + '-' + r.dap, runId, r.dap, datePlusDays(assessment.plantingDate, r.dap), r.canopy_cover, r.biomass, r.dry_yield]
    );
  }

  return {
    runId,
    fieldId,
    seasonId: season ? season.id : null,
    engine: ENGINE,
    engineVersion: ENGINE_VERSION,
    scenario: baseInputs.scenario,
    status,
    inputs: baseInputs,
    outputs,
    dailyCount: daily.length,
  };
}

module.exports = {
  ENGINE,
  ENGINE_VERSION,
  CROP_MAP,
  mapCrop,
  localDate,
  centroidOf,
  findAquacropPython,
  assessInputs,
  getSimulationStatus,
  runSimulation,
};
