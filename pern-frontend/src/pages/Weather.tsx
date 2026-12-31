/**
 * Weather (/weather)
 * ------------------
 * Structural migration to the approved reference's WeatherMap grammar
 * (PERN-UI-Reference/pages/WeatherMap.tsx), adapted to PERN's real content:
 *   head band with place + variable-style context and controls
 *   → current-conditions band (large reading, live state, supporting facts)
 *   → main split: large hourly visual + ruled rail of conditions
 *   → secondary wind section and a closing analysis note.
 * The reference's map slot is replaced by PERN's real hourly chart because
 * this page has no map data source; no reference demo layers are copied.
 *
 * Behaviour preserved: Open-Meteo city fetch (8 cities), PERN /v3/wind
 * forecast (verified open-meteo rows only), EPA AQI from live sensors,
 * humidity correlation with the selected device, and every loading/error
 * state. No test contract depends on this page.
 */
import { useState, useEffect, useMemo } from 'react';
import { useData } from '../lib/data-provider';
import { apiClient } from '../lib/api-client';
import { useI18n } from '../lib/i18n';
import { fmt } from '../components/ui';
import { PageBar, Facts, Tag, Section } from '../components/page-kit';
import { PageIntro } from '../components/ux1/PageIntro';
import { Button, Select } from '../components/ui/ds';
import { Droplets, Wind as WindIcon, CloudRain, Sun, CloudSun, Gauge as GaugeIcon, RefreshCw } from 'lucide-react';
import {
  LineChart, Line, BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer
} from 'recharts';
import { ChartGrid, ChartTooltip, CHART_TICK, CHART_CURSOR } from '../components/charts';
import { epaAQIMulti, aqiCategory } from '../lib/epa-standards';
import type { WeatherData as WD } from '../lib/types';

interface WeatherData extends WD {}
interface WindPoint { speed: number; direction: number; time: string; }

const WMO_CODES: Record<number, { label: string; icon: string }> = {
  0: { label: 'Clear sky', icon: '☀️' },
  1: { label: 'Mainly clear', icon: '🌤' },
  2: { label: 'Partly cloudy', icon: '⛅' },
  3: { label: 'Overcast', icon: '☁️' },
  45: { label: 'Fog', icon: '🌫' },
  48: { label: 'Rime fog', icon: '🌫' },
  51: { label: 'Light drizzle', icon: '🌦' },
  53: { label: 'Moderate drizzle', icon: '🌦' },
  55: { label: 'Dense drizzle', icon: '🌧' },
  61: { label: 'Slight rain', icon: '🌧' },
  63: { label: 'Moderate rain', icon: '🌧' },
  65: { label: 'Heavy rain', icon: '🌧' },
  80: { label: 'Slight showers', icon: '🌦' },
  81: { label: 'Moderate showers', icon: '🌧' },
  82: { label: 'Violent showers', icon: '⛈' },
  95: { label: 'Thunderstorm', icon: '⛈' },
  96: { label: 'Thunderstorm with hail', icon: '⛈' },
  99: { label: 'Thunderstorm with heavy hail', icon: '⛈' },
};

function getWindDir(deg: number): string {
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  return dirs[Math.round(deg / 45) % 8];
}

const AQI_LABEL_KEYS: Record<string, string> = {
  'Good': 'weather.aqi.good',
  'Moderate': 'weather.aqi.moderate',
  'Unhealthy (SG)': 'weather.aqi.unhealthySg',
  'Unhealthy': 'weather.aqi.unhealthy',
  'Very Unhealthy': 'weather.aqi.veryUnhealthy',
  'Hazardous': 'weather.aqi.hazardous',
};

const CITIES = [
  { name: 'Cairo', lat: 30.0444, lon: 31.2357 },
  { name: 'Giza', lat: 30.0131, lon: 31.2089 },
  { name: 'Alexandria', lat: 31.2001, lon: 29.9187 },
  { name: 'Luxor', lat: 25.6872, lon: 32.6396 },
  { name: 'Aswan', lat: 24.0889, lon: 32.8998 },
  { name: 'Port Said', lat: 31.2653, lon: 32.3019 },
  { name: 'Ismailia', lat: 30.5965, lon: 32.2715 },
  { name: 'Mansoura', lat: 31.0409, lon: 31.3785 },
];

function Verdict({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <div className="min-w-0 border-b border-line py-2 last:border-0">
      <div className="text-xs text-ink-3">{label}</div>
      <div className={`mt-0.5 truncate text-md ${tone ?? 'text-ink'}`}>{value}</div>
    </div>
  );
}

export default function WeatherPage({ embedded = false }: { embedded?: boolean } = {}) {
  const { t } = useI18n();
  const { data } = useData();
  const [weather, setWeather] = useState<WeatherData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [city, setCity] = useState(CITIES[0]);
  const [windForecast, setWindForecast] = useState<WindPoint[]>([]);

  const fetchWeather = async (c: typeof CITIES[0]) => {
    setLoading(true);
    setError(null);
    try {
      const url = `https://api.open-meteo.com/v1/forecast?latitude=${c.lat}&longitude=${c.lon}&current=temperature_2m,relative_humidity_2m,apparent_temperature,precipitation,weather_code,wind_speed_10m,wind_direction_10m&hourly=temperature_2m,relative_humidity_2m,precipitation_probability,wind_speed_10m&timezone=Africa/Cairo&forecast_days=2`;
      const res = await fetch(url);
      if (!res.ok) throw new Error(t('weather.apiUnavailable', 'Weather API unavailable'));
      const json = await res.json();

      const hourlyCount = 24;
      const hourly = {
        time: json.hourly.time.slice(0, hourlyCount).map((t: string) => {
          const d = new Date(t);
          return `${d.getHours().toString().padStart(2, '0')}:00`;
        }),
        temperature: json.hourly.temperature_2m.slice(0, hourlyCount),
        humidity: json.hourly.relative_humidity_2m.slice(0, hourlyCount),
        precipitationProbability: json.hourly.precipitation_probability.slice(0, hourlyCount),
        windSpeed: json.hourly.wind_speed_10m.slice(0, hourlyCount),
      };

      setWeather({
        current: {
          temperature: json.current.temperature_2m,
          humidity: json.current.relative_humidity_2m,
          windSpeed: json.current.wind_speed_10m,
          windDirection: json.current.wind_direction_10m,
          weatherCode: json.current.weather_code,
          apparentTemperature: json.current.apparent_temperature,
          precipitation: json.current.precipitation,
        },
        hourly,
        location: { name: c.name, lat: c.lat, lon: c.lon },
      });
    } catch (err: any) {
      setError(err.message || t('weather.fetchFailed', 'Failed to fetch weather data'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { fetchWeather(city); }, [city]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    apiClient.get('/v3/wind/forecast').then((r: any) => {
      // Only verified open-meteo forecast rows may be shown; simulated
      // fallback data is never presented as a forecast.
      if (r && r.source === 'open-meteo' && Array.isArray(r.hourly)) {
        setWindForecast(r.hourly
          .filter((w: any) => Number.isFinite(Number(w.wind_speed)))
          .map((w: any) => ({ speed: Number(w.wind_speed), direction: Number(w.wind_direction) || 0, time: w.time || '' })));
      }
    }).catch(() => {});
  }, []);

  const aqi = useMemo<number | null>(() => {
    const p = data.physical;
    // AQI is null with zero pollutant inputs — shown as "—", never a fake 0.
    if (!['pm25', 'pm10', 'no2', 'o3', 'so2', 'co'].some(k => p[k] !== undefined)) return null;
    // CO arrives ppb-canonical (lib/units.ts) and the EPA CO table is ppm.
    return epaAQIMulti({
      pm25: p.pm25, pm10: p.pm10, no2: p.no2, o3: p.o3, so2: p.so2,
      co: p.co != null ? p.co / 1000 : undefined,
    });
  }, [data.physical]);
  const aqiCat = useMemo(() => (aqi != null ? aqiCategory(aqi) : null), [aqi]);

  const wmo = weather ? WMO_CODES[weather.current.weatherCode] || { label: t('weather.wmo.unknown', 'Unknown'), icon: '❓' } : null;

  // Correlation with sensor data
  const sensorHumidity = data.physical.hum;
  const weatherHumidity = weather?.current.humidity;
  const humidityDelta = sensorHumidity != null && weatherHumidity != null
    ? Math.round(sensorHumidity - weatherHumidity)
    : null;

  const windEffect = weather
    ? weather.current.windSpeed > 15
      ? t('weather.windEffect.dispersing', 'Dispersing')
      : weather.current.windSpeed > 5
        ? t('weather.windEffect.moderate', 'Moderate')
        : t('weather.windEffect.stagnant', 'Stagnant')
    : '—';
  const tempImpact = weather
    ? weather.current.temperature > 35
      ? t('weather.tempImpact.highRisk', 'High risk')
      : weather.current.temperature > 25
        ? t('weather.tempImpact.elevated', 'Elevated')
        : t('weather.tempImpact.normal', 'Normal')
    : '—';
  const humidityVerdict = weather
    ? weather.current.humidity > 70
      ? t('weather.humidity.damp', 'Damp')
      : weather.current.humidity > 40
        ? t('weather.humidity.comfortable', 'Comfortable')
        : t('weather.humidity.dry', 'Dry')
    : '—';

  return (
    <div className="mx-auto max-w-[1400px]">
      {!embedded && (
        <>
        <PageBar
          eyebrow={t('header.platform')}
          title={t('weather.title', 'Weather Integration')}
          context={
            <>
              <span className="truncate">{weather?.location.name ?? city.name}</span>
              {wmo && <Tag>{wmo.icon} {weather ? t(`weather.wmo.${weather.current.weatherCode}`, wmo.label) : wmo.label}</Tag>}
              {aqi != null && aqiCat && <Tag tone="accent">AQI {aqi}</Tag>}
            </>
          }
          actions={
            <>
              <Select
                hideLabel
                label="City"
                className="w-[150px]"
                value={city.name}
                onChange={n => setCity(CITIES.find(c => c.name === n) || CITIES[0])}
                options={CITIES.map(c => ({ value: c.name, label: c.name }))}
              />
              <Button size="sm" onClick={() => fetchWeather(city)} disabled={loading}>
                <RefreshCw size={13} className={loading ? 'animate-spin' : undefined} /> {t('weather.refresh', 'Refresh')}
              </Button>
            </>
          }
        />
        <PageIntro
          question="What are the current and upcoming weather conditions?"
          detail="Use this view for weather context. For map-based investigation or to connect weather to air/land/field evidence, open Earth Explorer or Weather & Map."
          next={[{ label: 'Weather & Map', to: '/maps-weather' }, { label: 'Earth Explorer', to: '/explorer' }, { label: 'Agriculture', to: '/agriculture' }]}
        />
        </>
      )}

      {loading ? (
        <div className="mt-7 max-w-[900px]" aria-busy="true" aria-label={t('weather.loading', 'Fetching weather data…')}>
          <div className="skeleton h-8 w-64" />
          <div className="skeleton mt-5 h-56 w-full" />
          <p className="mt-3 text-sm text-ink-3">{t('weather.loading', 'Fetching weather data…')}</p>
        </div>
      ) : error ? (
        <div className="mt-7 rounded-md bg-deep px-3.5 py-2.5 text-sm text-ink-2">
          <div className="mb-0.5 font-medium text-ink">{t('weather.unavailable', 'Weather unavailable')}</div>
          {error}
          <div className="mt-2"><Button size="sm" onClick={() => fetchWeather(city)}>{t('weather.retry', 'Try again')}</Button></div>
        </div>
      ) : weather ? (
        <>
          {/* Current-conditions band */}
          <section aria-label="Current conditions" className="mt-7 flex flex-wrap items-end gap-x-10 gap-y-4 border-b border-line pb-5">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-sm text-ink-3">
                <CloudSun size={14} /> {t('weather.currentConditions', 'Current conditions')}
              </div>
              <h2 className="mt-1 flex flex-wrap items-baseline gap-x-3 text-[2.1rem] leading-[1.16] [font-weight:430]">
                <span className="num">{fmt(weather.current.temperature)}°C</span>
                <span className="text-md text-ink-2">{wmo ? t(`weather.wmo.${weather.current.weatherCode}`, wmo.label) : ''}</span>
              </h2>
              <p className="mt-1 text-sm text-ink-3">
                {t('weather.feelsLike', 'Feels like {temp}°C', { temp: fmt(weather.current.apparentTemperature) })} · {t('weather.location', '{city}, Egypt', { city: weather.location.name })}
              </p>
            </div>
            <dl className="ms-auto grid min-w-[240px] flex-1 grid-cols-2 gap-x-8 sm:max-w-[430px] sm:grid-cols-4">
              {[
                { icon: Droplets, label: t('weather.humidity', 'Humidity'), value: `${fmt(weather.current.humidity)}%` },
                { icon: WindIcon, label: t('weather.wind', 'Wind'), value: `${fmt(weather.current.windSpeed)} km/h`, sub: getWindDir(weather.current.windDirection) },
                { icon: CloudRain, label: t('weather.precipitation', 'Precipitation'), value: `${fmt(weather.current.precipitation)} mm` },
                { icon: Sun, label: t('weather.uvIndex', 'UV Index'), value: '—' },
              ].map(({ icon: Icon, label, value, sub }) => (
                <div key={label} className="min-w-0">
                  <dt className="flex items-center gap-1 text-xs text-ink-3"><Icon size={13} /> {label}</dt>
                  <dd className="num mt-0.5 truncate text-md text-ink">{value}{sub && <span className="ms-1 text-xs text-ink-3">{sub}</span>}</dd>
                </div>
              ))}
            </dl>
          </section>

          <div className="mt-6 grid gap-x-14 gap-y-11 xl:grid-cols-[minmax(0,1fr)_296px]">
            <div className="min-w-0">
              {/* Hourly visual */}
              <section aria-labelledby="hourly">
                <div className="mb-2 flex flex-wrap items-end justify-between gap-2">
                  <div>
                    <h2 id="hourly" className="text-md">{t('weather.hourlyForecast', '24-Hour Forecast')}</h2>
                    <p className="mt-0.5 text-xs text-ink-3">temperature · humidity · rain chance</p>
                  </div>
                </div>
                <div className="h-64 border-t border-line pt-4">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={weather.hourly.time.map((time, i) => ({
                      time,
                      temp: weather.hourly.temperature[i],
                      humidity: weather.hourly.humidity[i],
                      precip: weather.hourly.precipitationProbability[i],
                    }))}>
                      <ChartGrid />
                      <XAxis dataKey="time" tick={CHART_TICK} axisLine={false} tickLine={false} interval={3} />
                      <YAxis yAxisId="temp" tick={CHART_TICK} axisLine={false} tickLine={false} domain={['auto', 'auto']} />
                      <YAxis yAxisId="humidity" orientation="right" tick={CHART_TICK} axisLine={false} tickLine={false} domain={[0, 100]} />
                      <Tooltip content={<ChartTooltip />} cursor={CHART_CURSOR} />
                      <Line yAxisId="temp" type="monotone" dataKey="temp" stroke="var(--ds-s1)" strokeWidth={2} dot={false} name={t('weather.chart.temp', 'Temp (°C)')} />
                      <Line yAxisId="humidity" type="monotone" dataKey="humidity" stroke="var(--ds-s5)" strokeWidth={2} dot={false} name={t('weather.chart.humidity', 'Humidity (%)')} />
                      <Line yAxisId="humidity" type="monotone" dataKey="precip" stroke="var(--ds-s6)" strokeWidth={1.5} dot={false} strokeDasharray="4 4" name={t('weather.chart.rainProb', 'Rain prob (%)')} />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </section>

              {/* Wind forecast from the PERN engine */}
              {windForecast.length > 0 && (
                <section aria-labelledby="wind" className="mt-10">
                  <div className="mb-2 flex flex-wrap items-end justify-between gap-2">
                    <h2 id="wind" className="flex items-center gap-2 text-md">
                      <WindIcon size={16} className="text-[var(--ds-amber)]" />{t('weather.windForecast', 'Wind Forecast (PERN v3)')}
                    </h2>
                    <span className="num text-xs text-ink-3">
                      {t('weather.avgDirection', 'Avg direction: {dir}', { dir: getWindDir(windForecast.reduce((s, w) => s + w.direction, 0) / windForecast.length) })}
                    </span>
                  </div>
                  <div className="h-48 border-t border-line pt-4">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={windForecast.map(w => ({ ...w, label: w.time ? new Date(w.time).getHours().toString().padStart(2, '0') + ':00' : '' }))}>
                        <ChartGrid />
                        <XAxis dataKey="label" tick={CHART_TICK} axisLine={false} tickLine={false} />
                        <YAxis tick={CHART_TICK} axisLine={false} tickLine={false} width={34} />
                        <Tooltip content={<ChartTooltip />} cursor={CHART_CURSOR} />
                        <Bar dataKey="speed" fill="var(--ds-amber)" radius={[3, 3, 0, 0]} name={t('weather.chart.speed', 'Speed (m/s)')} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </section>
              )}
            </div>

            {/* Ruled rail */}
            <aside className="min-w-0">
              <section aria-labelledby="conditions">
                <h2 id="conditions" className="mb-1.5 text-md">{t('weather.conditions', 'Conditions')}</h2>
                <Facts
                  items={[
                    ['Humidity', `${fmt(weather.current.humidity)}%`],
                    ['Wind', `${fmt(weather.current.windSpeed)} km/h ${getWindDir(weather.current.windDirection)}`],
                    ['Rain now', `${fmt(weather.current.precipitation)} mm`],
                    ['Outdoor temp', `${fmt(weather.current.temperature)} °C`],
                  ]}
                />
              </section>

              {humidityDelta !== null && (
                <section aria-labelledby="indoor" className="mt-8">
                  <h2 id="indoor" className="mb-1.5 text-md">{t('weather.indoorVsOutdoor', 'Indoor vs Outdoor Humidity')}</h2>
                  <p className="text-sm text-ink-2">
                    {t('weather.sensorReads', 'Your sensor reads ')}<span className="num text-accent-text">{fmt(sensorHumidity)}%</span>{t('weather.vsOutdoor', ' vs outdoor ')}<span className="num">{fmt(weatherHumidity)}%</span>
                    {Math.abs(humidityDelta) > 10
                      ? <> — <span className="text-[var(--ds-amber)]">{t('weather.significantDifference', 'significant difference ({delta}%)', { delta: `${humidityDelta > 0 ? '+' : ''}${humidityDelta}` })}</span></>
                      : ` — ${t('weather.consistent', 'consistent')}`}
                  </p>
                  <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-raised" aria-hidden>
                    <div className="h-full rounded-full bg-accent-text" style={{ width: `${Math.min(100, Math.abs(humidityDelta) * 4)}%` }} />
                  </div>
                </section>
              )}

              <section aria-labelledby="airweather" className="mt-8">
                <h2 id="airweather" className="mb-1.5 flex items-center gap-2 text-md">
                  <GaugeIcon size={14} className="text-ink-3" /> {t('weather.aqiCorrelation', 'AQI & Weather Correlation')}
                </h2>
                <div>
                  <Verdict label={t('weather.epaAqi', 'EPA AQI')} value={aqi != null ? String(aqi) : '—'} tone={aqiCat != null ? undefined : 'text-ink-3'} />
                  <Verdict label={t('weather.windEffect', 'Wind Effect')} value={windEffect} />
                  <Verdict label={t('weather.tempImpact', 'Temp Impact')} value={tempImpact} />
                  <Verdict label={t('weather.humidity', 'Humidity')} value={humidityVerdict} />
                </div>
                <p className="mt-1.5 text-xs text-ink-3">
                  {aqiCat ? t(AQI_LABEL_KEYS[aqiCat.label] ?? '', aqiCat.label) : t('weather.aqi.acquiring', 'Acquiring sensor data…')}
                </p>
              </section>
            </aside>
          </div>

          {/* Environmental analysis */}
          <Section title={t('weather.environmentalAnalysis', 'Environmental Analysis')} className="mt-10 border-t border-line pt-6">
            <p className="max-w-[72ch] text-sm leading-relaxed text-ink-2">
              {weather.current.temperature > 35
                ? t('weather.analysis.highTemp', 'High outdoor temperature detected. Elevated PM2.5 and ozone levels are common in these conditions. Monitor air quality closely.')
                : weather.current.humidity > 80
                  ? t('weather.analysis.highHumidity', 'High humidity may affect water quality sensors. pH and dissolved oxygen readings can be influenced by atmospheric moisture.')
                  : weather.current.windSpeed > 30
                    ? t('weather.analysis.strongWind', 'Strong winds can disperse airborne pollutants but may also carry dust and particulate matter from surrounding areas.')
                    : t('weather.analysis.moderate', 'Current weather conditions are moderate. No significant environmental impact expected from weather patterns.')}
            </p>
          </Section>
        </>
      ) : null}
    </div>
  );
}
