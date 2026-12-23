const LAYERS = [
  { id: 'base-street', name: 'Street basemap', category: 'basemap', provider: 'OpenStreetMap', vizType: 'xyz', url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', attribution: 'Ã‚Â© OpenStreetMap contributors', status: 'operational', coverage: 'global', resolution: null, updateFreq: 'continuous', defaultVisible: true, legend: { type: 'none' } },
  { id: 'base-satellite', name: 'Satellite imagery', category: 'basemap', provider: 'Esri', vizType: 'xyz', url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', attribution: 'Ã‚Â© Esri', status: 'operational', coverage: 'global', resolution: null, updateFreq: 'static', defaultVisible: false, legend: { type: 'none' } },
  { id: 'sensors-live', name: 'Physical sensors (live)', category: 'sensors', provider: 'PERN', vizType: 'geojson-points', endpoint: '/api/devices/locations/all', status: 'operational', coverage: 'registered devices', resolution: 'point', updateFreq: 'realtime', units: 'varies', defaultVisible: true, attribution: 'PERN device registry', legend: { type: 'categorical', items: [{ label: 'Online', color: '#10b981' }, { label: 'Offline', color: '#6b7280' }] } },
  { id: 'water-stations', name: 'Water monitoring stations', category: 'water', provider: 'PERN/USGS', vizType: 'geojson-points', endpoint: null, status: 'not_configured', coverage: 'configured stations', resolution: 'point', updateFreq: 'hourly', units: 'mg/L, pH, NTU', defaultVisible: false, attribution: 'USGS NWIS / PERN', legend: { type: 'categorical', items: [{ label: 'Deployed', color: '#06b6d4' }] } },
  { id: 'air-quality-openaq', name: 'Air quality (OpenAQ v3)', category: 'air', provider: 'OpenAQ', vizType: 'geojson-points', endpoint: '/api/environmental/readings?source=openaq', status: 'operational', coverage: 'global', resolution: 'point', updateFreq: 'hourly', units: 'ug/m3', defaultVisible: false, attribution: 'OpenAQ', legend: { type: 'gradient', min: 0, max: 100, stops: ['#10b981', '#f59e0b', '#ef4444'], label: 'AQI' } },
  { id: 'weather-current', name: 'Current weather', category: 'weather', provider: 'Open-Meteo', vizType: 'geojson-points', endpoint: '/api/v3/wind/forecast', status: 'operational', coverage: 'global', resolution: 'grid ~1km', updateFreq: 'hourly', units: 'deg C, %, mm', defaultVisible: false, attribution: 'Open-Meteo', legend: { type: 'gradient', min: -10, max: 40, stops: ['#3b82f6', '#10b981', '#ef4444'], label: 'Temp (Ã‚Â°C)' } },
  { id: 'soil-properties', name: 'Soil properties (SoilGrids)', category: 'soil', provider: 'ISRIC SoilGrids', vizType: 'wms', url: 'https://maps.isric.org/mapserv?map=/map/sg20.vrt', wmsLayers: 'sand_0-5cm_mean', status: 'operational', coverage: 'global', resolution: '250m', updateFreq: 'static', units: 'g/kg', defaultVisible: false, attribution: 'ISRIC', legend: { type: 'gradient', min: 0, max: 100, stops: ['#f5e6d3', '#8b5a2b'], label: 'Sand %' } },
  { id: 'land-cover', name: 'Land cover (ESA WorldCover)', category: 'land', provider: 'ESA WorldCover', vizType: 'wms', url: 'https://services.terrascope.be/wms/v2', wmsLayers: 'WORLDCOVER_2021_MAP', status: 'operational', coverage: 'global', resolution: '10m', updateFreq: 'annual', units: 'class', defaultVisible: false, attribution: 'ESA', legend: { type: 'categorical', items: [{ label: 'Tree cover', color: '#006400' }, { label: 'Shrubland', color: '#ffbb22' }, { label: 'Grassland', color: '#ffff4c' }, { label: 'Cropland', color: '#f096ff' }, { label: 'Built-up', color: '#fa0000' }, { label: 'Water', color: '#0064ff' }] } },
  { id: 'water-quality-index', name: 'Water Quality Index', category: 'water', provider: 'PERN', vizType: 'geojson-points', endpoint: null, status: 'not_configured', coverage: 'configured stations', resolution: 'point', updateFreq: 'hourly', units: 'index 0-100', defaultVisible: false, attribution: 'PERN water intelligence', legend: { type: 'gradient', min: 0, max: 100, stops: ['#ef4444', '#f59e0b', '#10b981'], label: 'WQI' } },
  { id: 'sentinel2-ndvi', name: 'Sentinel-2 NDVI (field)', category: 'vegetation', provider: 'Copernicus/Sentinel Hub', vizType: 'geotiff', endpoint: '/api/agriculture/satellite/sentinelhub/process', status: 'credentials_required', coverage: 'field polygon', resolution: '10m', updateFreq: '5-day revisit', units: 'index -1..1', defaultVisible: false, attribution: 'Copernicus Sentinel-2 L2A', requiresCredentials: ['COPERNICUS_SH_CLIENT_ID', 'COPERNICUS_SH_CLIENT_SECRET'], legend: { type: 'gradient', min: -1, max: 1, stops: ['#8b4513', '#ffff00', '#006400'], label: 'NDVI' } },
  { id: 'agriculture-fields', name: 'Agricultural fields', category: 'agriculture', provider: 'PERN', vizType: 'geojson-polygons', endpoint: '/api/atlas/fields', status: 'operational', coverage: 'registered fields', resolution: 'polygon', updateFreq: 'on registration', units: 'ha', defaultVisible: false, attribution: 'PERN field registry', legend: { type: 'categorical', items: [{ label: 'Field boundary', color: '#f59e0b' }] } },
  { id: 'ndvi-raster', name: 'Sentinel-2 NDVI raster', category: 'vegetation', provider: 'Copernicus/Sentinel Hub', vizType: 'raster-image', endpoint: '/api/atlas/raster/{id}/preview', status: 'operational', coverage: 'field extent', resolution: '10m', updateFreq: '5-day revisit', units: 'index -1..1', defaultVisible: false, attribution: 'Copernicus Sentinel-2 L2A', legend: { type: 'gradient', min: -1, max: 1, stops: ['#8b4513', '#ffff00', '#006400'], label: 'NDVI' } },
  { id: 'wildfire-firms', name: 'Active fires (NASA FIRMS)', category: 'hazards', provider: 'NASA FIRMS', vizType: 'geojson-points', endpoint: null, status: 'credentials_required', coverage: 'global', resolution: 'point', updateFreq: 'daily', units: 'FRP', defaultVisible: false, attribution: 'NASA FIRMS', requiresCredentials: ['FIRMS_API_KEY'], legend: { type: 'categorical', items: [{ label: 'Fire hotspot', color: '#ff4500' }] } },
  { id: 'evidence-graph', name: 'Environmental evidence records', category: 'evidence', provider: 'PERN', vizType: 'geojson-points', endpoint: '/api/environmental/events', status: 'operational', coverage: 'registered', resolution: 'point', updateFreq: 'realtime', units: 'n/a', defaultVisible: false, attribution: 'PERN evidence graph', legend: { type: 'categorical', items: [{ label: 'Evidence record', color: '#8b5cf6' }] } },
];

function listLayers(filters) {
  let out = LAYERS.slice();
  if (filters && filters.category) out = out.filter(l => l.category === filters.category);
  if (filters && filters.status) out = out.filter(l => l.status === filters.status);
  if (filters && filters.available !== undefined) {
    const want = filters.available === 'true' || filters.available === true;
    out = out.filter(l => (l.status === 'operational') === want);
  }
  return out;
}

function getLayer(id) { return LAYERS.find(l => l.id === id) || null; }

function categories() {
  const set = new Set(LAYERS.map(l => l.category));
  return [...set].sort();
}

function statusSummary() {
  const s = {};
  for (const l of LAYERS) s[l.status] = (s[l.status] || 0) + 1;
  return s;
}

module.exports = { LAYERS, listLayers, getLayer, categories, statusSummary };