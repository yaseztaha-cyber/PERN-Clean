import { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { History, Activity, RadioTower } from 'lucide-react';
import { useI18n } from '../lib/i18n';
import { PageBar, TabBar } from '../components/page-kit';
import { PageIntro } from '../components/ux1/PageIntro';
import HistoryPage from './History';
import SystemStatus from './SystemStatus';
import ConnectionTest from './ConnectionTest';

type Tab = 'history' | 'status' | 'connection';
const getTabs = (t: (key: string, fallback?: string) => string) => [
  { id: 'history' as const, label: t('nav.history', 'History'), icon: <History size={13} /> },
  { id: 'status' as const, label: t('monitorHub.tab.systemStatus', 'System Status'), icon: <Activity size={13} /> },
  { id: 'connection' as const, label: t('nav.connectionTest', 'Connection Test'), icon: <RadioTower size={13} /> },
];

export default function MonitorHub() {
  const { t } = useI18n();
  const [activeTab, setActiveTab] = useState<Tab>('history');
  const tabs = getTabs(t);

  return (
    <div className="mx-auto max-w-[1200px]">
      <PageBar
        eyebrow="Monitoring"
        title={t('nav.monitorHub', 'Monitor Hub')}
        tabs={
          <TabBar
            label="Monitor views"
            current={activeTab}
            onSelect={(id) => setActiveTab(id as Tab)}
            items={tabs.map(tab => ({ id: tab.id, label: <span className="inline-flex items-center gap-1.5">{tab.icon}{tab.label}</span> }))}
          />
        }
      />
      <PageIntro
        question="Where do I go to monitor the system?"
        detail="This hub groups the main monitoring workspaces. Pick the one that matches your task: live readings, devices, locations, weather, or domain evidence."
        next={[{ label: 'Live sensors', to: '/sensors' }, { label: 'Earth Explorer', to: '/explorer' }, { label: 'Alerts', to: '/alerts' }]}
      />

      <div className="mt-4">
        <AnimatePresence mode="wait">
          <motion.div key={activeTab}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.15 }}
          >
            {activeTab === 'history' && <HistoryPage />}
            {activeTab === 'status' && <SystemStatus />}
            {activeTab === 'connection' && <ConnectionTest />}
          </motion.div>
        </AnimatePresence>
      </div>
    </div>
  );
}
