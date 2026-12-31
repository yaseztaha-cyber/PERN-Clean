import { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { BookOpen, FolderKanban, Quote } from 'lucide-react';
import { useI18n } from '../lib/i18n';
import { PageBar, TabBar } from '../components/page-kit';
import { PageIntro } from '../components/ux1/PageIntro';
import Knowledge from './Knowledge';
import ResourcesPage from './Resources';
import ReferencesPage from './References';

type Tab = 'articles' | 'resources' | 'references';

export default function KnowledgeHub() {
  const { t } = useI18n();
  const [activeTab, setActiveTab] = useState<Tab>('articles');

  const tabs = [
    { id: 'articles' as const, label: t('knowledge.tabs.articles', 'Articles'), icon: <BookOpen size={13} /> },
    { id: 'resources' as const, label: t('knowledge.tabs.resources', 'Resources'), icon: <FolderKanban size={13} /> },
    { id: 'references' as const, label: t('knowledge.tabs.references', 'References'), icon: <Quote size={13} /> },
  ];

  return (
    <div className="mx-auto max-w-[1100px]">
      <PageBar
        eyebrow="Knowledge"
        title="Knowledge Hub"
        context={<span>Articles, resources and peer-reviewed references behind PERN's methods.</span>}
        tabs={
          <TabBar
            label="Knowledge sections"
            current={activeTab}
            onSelect={(id) => setActiveTab(id as Tab)}
            items={tabs.map(tab => ({ id: tab.id, label: <span className="inline-flex items-center gap-1.5">{tab.icon}{tab.label}</span> }))}
          />
        }
      />
      <PageIntro
        question="How do I understand PERN's concepts and evidence?"
        detail="Use Knowledge Hub for guides and reference material. When you need live evidence instead of documentation, jump to Observatory or Explorer."
        next={[{ label: 'Open Observatory', to: '/observatory' }, { label: 'Open Earth Explorer', to: '/explorer' }, { label: 'Get support', to: '/support' }]}
      />

      <div className="mt-5">
        <AnimatePresence mode="wait">
          <motion.div key={activeTab}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.15 }}
          >
            {activeTab === 'articles' && <Knowledge />}
            {activeTab === 'resources' && <ResourcesPage />}
            {activeTab === 'references' && <ReferencesPage />}
          </motion.div>
        </AnimatePresence>
      </div>
    </div>
  );
}
