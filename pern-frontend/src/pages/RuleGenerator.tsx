import { useState } from 'react';
import { Zap, CheckCircle, AlertCircle, Loader2 } from 'lucide-react';
import { apiClient } from '../lib/api-client';
import { useI18n } from '../lib/i18n';
import { Badge, Btn } from '../components/ui';
import { PageBar, Section, Panel, Facts, EmptyNote, Tag } from '../components/page-kit';

interface GeneratedRule {
  name: string;
  sensor: string;
  operator: string;
  threshold: number;
  action: { device: string; actuator: string; command: string };
  priority: number;
  enabled: boolean;
}

export default function RuleGenerator() {
  const { t } = useI18n();
  const [input, setInput] = useState('');
  const [rule, setRule] = useState<GeneratedRule | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [saved, setSaved] = useState(false);

  const examples = [
    t('ruleGen.ex.0', 'If PM2.5 goes above 50, turn on the fan on device esp32-cario-001'),
    t('ruleGen.ex.1', 'When pH drops below 6.5, activate the water pump'),
    t('ruleGen.ex.2', 'If humidity is above 80%, send an alert notification'),
    t('ruleGen.ex.3', 'When CO2 exceeds 1000 ppm, turn on the ventilation'),
    t('ruleGen.ex.4', 'If water temperature goes above 30°C, activate cooling'),
  ];

  const generate = async () => {
    if (input.length < 10) return;
    setLoading(true);
    setError('');
    setRule(null);
    setSaved(false);

    try {
      const result = await apiClient.post<{ success?: boolean; rule?: GeneratedRule; error?: string }>(
        '/ai-tools/generate-rule',
        { text: input }
      );

      if (result.success && result.rule) {
        setRule(result.rule);
      } else {
        setError(result.error || t('ruleGen.errorGenerate', 'Failed to generate rule'));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : t('ruleGen.errorRequest', 'Request failed'));
    } finally {
      setLoading(false);
    }
  };

  const saveRule = async () => {
    if (!rule) return;
    try {
      await apiClient.post('/automation/rules', rule);
      setSaved(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('ruleGen.errorSave', 'Failed to save rule'));
    }
  };

  const inputCls = 'w-full rounded-[6px] border border-[var(--border-hover)] bg-[var(--surface)] px-3 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-tertiary)] focus:border-[var(--border-focus)] focus:outline-none';

  return (
    <div className="mx-auto max-w-[1100px]">
      <PageBar
        eyebrow="Automation"
        title={t('ruleGen.title', 'AI Rule Generator')}
        context={<span>{t('ruleGen.subtitle', 'Describe an automation rule in natural language and let AI convert it to a structured rule.')}</span>}
      />

      <div className="mt-6 grid gap-x-14 gap-y-9 lg:grid-cols-[380px_minmax(0,1fr)]">
        <form className="space-y-5" onSubmit={(e) => { e.preventDefault(); generate(); }}>
          <div>
            <label htmlFor="rulegen-input" className="mb-1.5 block text-sm font-medium text-[var(--text-secondary)]">
              {t('ruleGen.describeRule', 'Describe your rule')}
            </label>
            <textarea
              id="rulegen-input"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder={t('ruleGen.inputPlaceholder', 'e.g. When PM2.5 exceeds 50 µg/m³, turn on the fan')}
              className={`${inputCls} h-28 resize-none py-3`}
            />
            <div className="mt-1 flex justify-between text-[11px] text-[var(--text-tertiary)]">
              <span>Natural language, then reviewed before saving.</span>
              <span className="num">{input.length}</span>
            </div>
          </div>

          <Btn
            variant="primary"
            type="submit"
            onClick={generate}
            disabled={loading || input.length < 10}
            loading={loading}
            className="w-full"
          >
            {loading ? <Loader2 size={16} className="animate-spin" /> : <Zap size={16} />}
            {loading ? t('ruleGen.generating', 'Generating...') : t('ruleGen.generateRule', 'Generate Rule')}
          </Btn>

          <div className="border-t border-[var(--border)] pt-4">
            <div className="mb-1 text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--text-tertiary)]">
              {t('ruleGen.examples', 'Example prompts')}
            </div>
            <ul>
              {examples.map((ex) => (
                <li key={ex} className="border-b border-[var(--border)] last:border-0">
                  <button
                    type="button"
                    onClick={() => setInput(ex)}
                    className="w-full py-2 text-left text-xs text-[var(--text-secondary)] transition-colors hover:text-[var(--emerald)] rtl:text-right"
                  >
                    {ex}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </form>

        <section aria-live="polite" className="min-w-0">
          <h2 className="max-w-[30ch] text-[1.7rem] font-medium leading-tight text-[var(--text-primary)]">
            {rule
              ? rule.name
              : error
                ? t('ruleGen.previewFailed', 'The rule could not be generated')
                : t('ruleGen.previewTitle', 'The structured rule will appear here')}
          </h2>
          <p className="mt-1.5 text-sm text-[var(--text-tertiary)]">
            {rule
              ? t('ruleGen.previewHint', 'Check the condition and action, then save it to Automation Rules.')
              : t('ruleGen.previewIdle', 'Nothing is saved until you confirm. The generator reads your sentence; it does not run the rule.')}
          </p>

          {error && (
            <div className="mt-5 flex items-start gap-3 rounded-[8px] border border-[var(--rose)]/20 bg-[var(--rose-dim)] p-4">
              <AlertCircle size={18} className="mt-0.5 shrink-0 text-[var(--rose)]" />
              <div className="text-sm text-[var(--rose)]">{error}</div>
            </div>
          )}

          {rule && (
            <div className="anim-fade mt-5">
              <Facts items={[
                [t('ruleGen.name', 'Name'), rule.name],
                [t('ruleGen.condition', 'Condition'), <span key="c" className="font-mono">{rule.sensor} {rule.operator} {rule.threshold}</span>],
                [t('ruleGen.action', 'Action'), <span key="a">{rule.action.actuator} → {rule.action.command} {t('ruleGen.onDevice', 'on {device}', { device: rule.action.device })}</span>],
                [t('ruleGen.priority', 'Priority'), <Badge key="p" variant={rule.priority >= 7 ? 'error' : rule.priority >= 4 ? 'warning' : 'success'}>{rule.priority}/10</Badge>],
                ['Enabled', rule.enabled ? 'Yes' : 'No'],
              ]} />
              <div className="mt-4 flex items-center gap-3">
                {!saved ? (
                  <Btn variant="primary" size="sm" onClick={saveRule}>
                    <Zap size={14} /> {t('ruleGen.saveRule', 'Save Rule')}
                  </Btn>
                ) : (
                  <Badge variant="success">
                    <CheckCircle size={12} className="mr-1 rtl:ml-1" /> {t('ruleGen.saved', 'Saved to Automation Rules')}
                  </Badge>
                )}
                {saved && <a href="#/automation" className="text-xs text-[var(--emerald)] hover:underline">Open Automation</a>}
              </div>
            </div>
          )}

          {!rule && !error && (
            <div className="mt-6">
              <EmptyNote title={t('ruleGen.emptyTitle', 'Ready when you are')}>
                {t('ruleGen.emptyBody', 'Write a sentence or pick an example. The generated rule is shown with every field before it can be saved.')}
              </EmptyNote>
            </div>
          )}

          <Section title="How this works" className="mt-10">
            <ol className="border-t border-[var(--border)]">
              {[
                ['Describe', 'You write the rule in plain language.'],
                ['Generate', 'The AI tool returns a structured rule: sensor, operator, threshold and action.'],
                ['Review', 'Every returned field is shown above. Nothing is executed.'],
                ['Save', 'Saving posts the rule to Automation Rules, where it is evaluated.'],
              ].map(([title, body], i) => (
                <li key={title} className="flex gap-4 border-b border-[var(--border)] py-3">
                  <span className="num w-6 shrink-0 text-sm text-[var(--text-tertiary)]">{i + 1}</span>
                  <span>
                    <span className="block text-sm text-[var(--text-primary)]">{title}</span>
                    <span className="block text-sm text-[var(--text-tertiary)]">{body}</span>
                  </span>
                </li>
              ))}
            </ol>
            <div className="mt-2 flex flex-wrap gap-1.5">
              <Tag tone="amber">reviewed before saving</Tag>
              <Tag>no rule runs from this page</Tag>
            </div>
          </Section>
        </section>
      </div>
    </div>
  );
}
