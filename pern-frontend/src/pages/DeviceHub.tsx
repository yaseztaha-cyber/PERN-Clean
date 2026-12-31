import { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Cpu, Cable, BookOpen, Clock, Heart, Binary } from 'lucide-react';
import { useI18n } from '../lib/i18n';
import { PageBar, TabBar } from '../components/page-kit';
import { PageIntro } from '../components/ux1/PageIntro';
import DevicesPage from './Devices';
import DeviceConnection from './DeviceConnection';
import DeviceSetupGuide from './DeviceSetupGuide';
import DeviceLifecyclePage from './DeviceLifecycle';
import DeviceHealthDashboard from './DeviceHealthDashboard';
import FirmwarePage from './Firmware';

type Tab = 'devices' | 'connect' | 'guide' | 'lifecycle' | 'health' | 'firmware';

export default function DeviceHub() {
  const { t } = useI18n();
  const [activeTab, setActiveTab] = useState<Tab>('devices');

  const tabs = [
    { id: 'devices' as const, label: t('deviceHub.tab.devices', 'Devices'), icon: <Cpu size={13} /> },
    { id: 'connect' as const, label: t('deviceHub.tab.connect', 'Connect'), icon: <Cable size={13} /> },
    { id: 'guide' as const, label: t('deviceHub.tab.guide', 'Setup Guide'), icon: <BookOpen size={13} /> },
    { id: 'lifecycle' as const, label: t('deviceHub.tab.lifecycle', 'Lifecycle'), icon: <Clock size={13} /> },
    { id: 'health' as const, label: t('deviceHub.tab.health', 'Health'), icon: <Heart size={13} /> },
    { id: 'firmware' as const, label: t('deviceHub.tab.firmware', 'Firmware'), icon: <Binary size={13} /> },
  ];

  return (
    <div className="mx-auto max-w-[1200px]">
      <PageBar
        eyebrow="Monitoring"
        title={t('nav.deviceHub', 'Device Hub')}
        tabs={
          <TabBar
            label="Device views"
            current={activeTab}
            onSelect={(id) => setActiveTab(id as Tab)}
            items={tabs.map(tab => ({ id: tab.id, label: <span className="inline-flex items-center gap-1.5">{tab.icon}{tab.label}</span> }))}
          />
        }
      />
      <PageIntro
        question="What do you need to do with devices?"
        detail="This hub brings together device setup, connection, health, and management. Start with Devices to see fleet status, or use Setup/Connection when onboarding new hardware."
        next={[{ label: 'Manage devices', to: '/devices' }, { label: 'Set up a device', to: '/device-setup-guide' }, { label: 'Test connection', to: '/connection-test' }]}
      />

      <div className="mt-4">
        <AnimatePresence mode="wait">
          <motion.div key={activeTab}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.15 }}
          >
            {activeTab === 'devices' && <DevicesPage />}
            {activeTab === 'connect' && <DeviceConnection />}
            {activeTab === 'guide' && <DeviceSetupGuide />}
            {activeTab === 'lifecycle' && <DeviceLifecyclePage />}
            {activeTab === 'health' && <DeviceHealthDashboard />}
            {activeTab === 'firmware' && <FirmwarePage />}
          </motion.div>
        </AnimatePresence>
      </div>
    </div>
  );
}
