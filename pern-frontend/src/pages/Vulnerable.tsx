import { PageBar } from '../components/page-kit';
import { PageIntro, ContinueTo } from '../components/ux1/PageIntro';
import VulnerablePanel from '../components/ux1/VulnerablePanel';
import { useI18n } from '../lib/i18n';

/**
 * /vulnerable — thin shell over the shared VulnerablePanel (also used by
 * the Compliance tab) so both surfaces stay consistent. The panel itself
 * owns the data fetch and the no-measurement / unknown-risk states.
 */
export default function VulnerablePage() {
  const { t } = useI18n();
  return (
    <div className="max-w-[1200px] mx-auto">
      <PageBar
        eyebrow="Understand"
        title={t('vulnerable.title', 'Vulnerable Population Protection')}
        context={<span>{t('vulnerable.subtitle', 'Dynamic risk assessment for {count} risk groups based on real sensor data', { count: 7 })}</span>}
      />
      <PageIntro
        question="What is the risk for a specific group right now?"
        detail="Pick a group to compare the latest stored measurements against stricter thresholds. If a parameter has no measurement it is shown as such — missing data is never presented as safe."
        next={[{ label: 'Live Sensors', to: '/sensors' }, { label: 'Compliance', to: '/compliance' }, { label: 'Alerts', to: '/alerts' }]}
      />
      <div className="mt-5">
        <VulnerablePanel />
      </div>
      <ContinueTo steps={[{ label: 'See live readings', to: '/sensors' }, { label: 'Check alerts', to: '/alerts' }, { label: 'Review compliance standards', to: '/compliance' }]} />
    </div>
  );
}
