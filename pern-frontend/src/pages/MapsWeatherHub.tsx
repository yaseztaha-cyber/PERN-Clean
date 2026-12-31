import { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Map, CloudRain, Wind, Satellite, Navigation } from 'lucide-react';
import { useI18n } from '../lib/i18n';
import { PageBar, TabBar } from '../components/page-kit';
import { PageIntro } from '../components/ux1/PageIntro';
import GlobalSensorMap from '../components/GlobalSensorMap';
import WeatherPage from './Weather';
import PlumeMap from './PlumeMap';
import GlobalSensorsV3 from './GlobalSensorsV3';
import RealSensorMap from './RealSensorMap';

type Tab = 'map' | 'weather' | 'plume' | 'globalv3' | 'realsensor';
const getTabs = (t: (key: string, fallback?: string) => string) => [
  { id: 'map' as const, label: t('nav.globalSensorMap', 'Map'), icon: <Map size={13} /> },
  { id: 'weather' as const, label: t('nav.weather', 'Weather'), icon: <CloudRain size={13} /> },
  { id: 'plume' as const, label: t('mapsWeather.tab.plume', 'Plume Tracker'), icon: <Wind size={13} /> },
  { id: 'globalv3' as const, label: t('nav.globalSensorsV3', 'Global v3'), icon: <Satellite size={13} /> },
  { id: 'realsensor' as const, label: t('nav.realSensorMap', 'Real Sensor Map'), icon: <Navigation size={13} /> },
];

export default function MapsWeatherHub() {
  const { t } = useI18n();
  const [activeTab, setActiveTab] = useState<Tab>('map');
  const tabs = getTabs(t);

  return (
    <div className="mx-auto max-w-[1200px]">
      <PageBar
        eyebrow="Monitoring"
        title={t('nav.mapsWeather', 'Maps & Weather')}
        tabs={
          <TabBar
            label="Maps and weather views"
            current={activeTab}
            onSelect={(id) => setActiveTab(id as Tab)}
            items={tabs.map(tab => ({ id: tab.id, label: <span className="inline-flex items-center gap-1.5">{tab.icon}{tab.label}</span> }))}
          />
        }
      />
      <PageIntro
        question="What are the weather and map conditions around the area I'm monitoring?"
        detail="Use this page for a quick weather-and-map view. For a deeper location investigation (air quality, land/water, nearby fields), open Earth Explorer."
        next={[{ label: 'Investigate a location', to: '/explorer' }, { label: 'Open agriculture', to: '/agriculture' }, { label: 'See alerts', to: '/alerts' }]}
      />

      <div className="mt-4">
        <AnimatePresence mode="wait">
          <motion.div key={activeTab}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.15 }}
          >
            {activeTab === 'map' && <GlobalSensorMap />}
            {activeTab === 'weather' && <WeatherPage embedded />}
            {activeTab === 'plume' && <PlumeMap embedded />}
            {activeTab === 'globalv3' && <GlobalSensorsV3 embedded />}
            {activeTab === 'realsensor' && <RealSensorMap embedded />}
          </motion.div>
        </AnimatePresence>
      </div>
    </div>
  );
}
