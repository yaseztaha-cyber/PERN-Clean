import { useState } from 'react';
import { useData } from '../lib/data-provider';
import { fetchOpenAQData } from '../lib/openaq-service';
import { getAverageReading } from '../lib/sensor-community-service';
import { Btn } from '../components/ui';
import { PageBar, Section, Panel, Facts, EmptyNote, Tag } from '../components/page-kit';
import { showToast } from '../components/Toast';
import { useI18n } from '../lib/i18n';

export default function CompareVirtualSensors() {
  const { t } = useI18n();
  const { data, hasRealData } = useData();
  const [city, setCity] = useState('Cairo');
  const [countryCode, setCountryCode] = useState('EG');
  const [comparison, setComparison] = useState<any>(null);
  const [loading, setLoading] = useState(false);

  const runComparison = async () => {
    setLoading(true);
    try {
      const [openaq, sensorCommunity] = await Promise.all([
        fetchOpenAQData(city),
        getAverageReading(countryCode)
      ]);

      const virtualAQI = data.virtualSensors.find(vs => vs.name.includes('Air Quality'));
      const virtualWQI = data.virtualSensors.find(vs => vs.name.includes('Water Quality'));

      setComparison({
        city,
        timestamp: new Date().toISOString(),
        pern: {
           ehi: data.ehi,
           aqi: virtualAQI?.value ?? null,
           wqi: virtualWQI?.value ?? null,
           pm25: data.physical.pm25
        },
        openaq: openaq,
        sensorCommunity: sensorCommunity
      });
    } catch (error) {
      console.error('Comparison failed:', error);
      showToast(t('compareVirtual.toastFetchFailed', 'Failed to fetch comparison data. Check your network and try again.'), 'error');
    } finally {
      setLoading(false);
    }
  };

  const inputCls = 'h-[38px] rounded-[6px] border border-[var(--border-hover)] bg-[var(--surface)] px-3 text-sm text-[var(--text-primary)]';

  return (
    <div className="mx-auto max-w-[1100px]">
      <PageBar
        eyebrow="Intelligence"
        title={t('nav.virtualCompare', 'Compare Virtual Sensors')}
        context={<span>{t('compareVirtual.subtitle', 'PERN virtual sensors vs Real-world data')}</span>}
        actions={<Tag tone={hasRealData ? 'accent' : 'amber'}>{hasRealData ? 'live data available' : 'no live data'}</Tag>}
      />

      <Panel className="mt-6">
        <div className="flex flex-wrap gap-3">
          <input
            type="text"
            aria-label={t('compareVirtual.cityPlaceholder', 'City name (OpenAQ)')}
            value={city}
            onChange={e => setCity(e.target.value)}
            className={`${inputCls} min-w-[200px] flex-1`}
            placeholder={t('compareVirtual.cityPlaceholder', 'City name (OpenAQ)')}
          />
          <input
            type="text"
            aria-label={t('compareVirtual.countryPlaceholder', 'Country')}
            value={countryCode}
            onChange={e => setCountryCode(e.target.value.toUpperCase())}
            className={`${inputCls} w-24`}
            placeholder={t('compareVirtual.countryPlaceholder', 'Country')}
            maxLength={2}
          />
          <Btn variant="primary" onClick={runComparison} disabled={loading || !hasRealData}>
            {loading ? t('compareVirtual.comparing', 'Comparing...') : t('compareVirtual.compare', 'Compare')}
          </Btn>
        </div>
      </Panel>

      {!hasRealData && (
        <div className="mt-6">
          <EmptyNote title={t('compareVirtual.noLiveData', 'No live sensor data')}>
            {t('compareVirtual.noLiveDataMsg', 'Connect a device and enter Live Mode to compare virtual sensor values with real-world data.')}
          </EmptyNote>
        </div>
      )}

      {comparison && (
        <div className="mt-10 grid gap-x-12 gap-y-10 md:grid-cols-2">
          <Section title={t('compareVirtual.pernVirtual', 'PERN Virtual Sensors')} desc={`Compared at ${new Date(comparison.timestamp).toLocaleTimeString()} · ${comparison.city}`}>
            <Facts items={[
               ['EHI', comparison.pern.ehi],
               [<span key="aqi">{t('compareVirtual.aqi', 'Air Quality Index')} <span className="text-[10px] text-[var(--text-tertiary)]">{t('compareVirtual.aqiSuffix', '(composite 0-500)')}</span></span>, comparison.pern.aqi != null ? comparison.pern.aqi : 'N/A'],
               [<span key="wqi">{t('compareVirtual.wqi', 'Water Quality Index')} <span className="text-[10px] text-[var(--text-tertiary)]">{t('compareVirtual.wqiSuffix', '(penalty 0-100)')}</span></span>, comparison.pern.wqi != null ? comparison.pern.wqi : 'N/A'],
               ['PM2.5', comparison.pern.pm25 != null ? `${comparison.pern.pm25} µg/m³` : 'N/A'],
            ]} />
          </Section>

          <Section title={t('compareVirtual.realWorld', 'Real-World Data')} desc="External networks, shown with their own units.">
            {!comparison.openaq && !comparison.sensorCommunity ? (
              <EmptyNote title="No external readings returned">OpenAQ and Sensor.Community did not answer for this city and country.</EmptyNote>
            ) : (
              <Facts items={[
                comparison.openaq ? [<span key="o" className="font-medium">OpenAQ</span>, `${comparison.openaq.pm25} µg/m³ PM2.5`] : null,
                comparison.sensorCommunity ? [<span key="s" className="font-medium">Sensor.Community</span>, `${comparison.sensorCommunity.avgPM25} µg/m³ ${t('compareVirtual.avgPm25', 'Avg PM2.5')}`] : null,
              ]} />
            )}
            <div className="mt-2 flex flex-wrap gap-1.5">
              <Tag>OpenAQ</Tag>
              <Tag>Sensor.Community</Tag>
              <Tag tone="amber">external networks are not calibrated against PERN</Tag>
            </div>
          </Section>
        </div>
      )}

      {!comparison && hasRealData && (
        <div className="mt-10">
          <EmptyNote title="Nothing compared yet" action={<Btn variant="ghost" onClick={runComparison} disabled={loading}>Run comparison</Btn>}>
            Choose a city and country, then compare PERN virtual sensors with OpenAQ and Sensor.Community.
          </EmptyNote>
        </div>
      )}
    </div>
  );
}
