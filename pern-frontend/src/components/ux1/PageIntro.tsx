/**
 * UX-1 page comprehension kit
 * ---------------------------
 * Small, quiet building blocks that answer the questions a first-time user
 * asks about a page - what is it for, what should I look at first, where do I
 * go next - without adding tutorial cards or extra chrome.
 *
 * They render as plain ruled text under the existing PageBar, so the approved
 * Tidal Ink composition is preserved.
 */
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { HelpCircle } from 'lucide-react';
import { cn, Tip } from '../ui/ds';
import { useI18n } from '../../lib/i18n';

export interface NextStep {
  /** Link label, already translated by the page. */
  label: string;
  /** App path (hash router), e.g. /observatory. */
  to: string;
}

/**
 * One-line page framing: the question the page answers, optional context,
 * and optional next-step links. Use directly below <PageBar />.
 */
export function PageIntro({
  question,
  detail,
  next,
  className,
}: {
  question: ReactNode;
  detail?: ReactNode;
  next?: NextStep[];
  className?: string;
}) {
  const { t } = useI18n();
  return (
    <div className={cn('mt-3 flex flex-wrap items-baseline gap-x-8 gap-y-1.5', className)}>
      <p className="max-w-[92ch] text-sm leading-relaxed text-ink-3">
        <span className="text-ink-2">{question}</span>
        {detail != null && <> {detail}</>}
      </p>
      {next && next.length > 0 && (
        <nav aria-label={t('ux.nextSteps', 'Next steps')} className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
          <span className="text-ink-3">{t('ux.next', 'Next')}:</span>
          {next.map((n) => (
            <Link key={`${n.to}-${n.label}`} to={n.to} className="link">
              {n.label}
            </Link>
          ))}
        </nav>
      )}
    </div>
  );
}

/**
 * Inline definition for a metric or term: renders the label with a dotted
 * underline and explains it on hover/focus. Keeps jargon out of the main
 * reading flow while staying discoverable.
 */
export function Def({ term, children, className }: { term: ReactNode; children: ReactNode; className?: string }) {
  return (
    <Tip label={children}>
      <span
        tabIndex={0}
        className={cn(
          'inline-flex cursor-help items-center gap-0.5 underline decoration-dotted underline-offset-4',
          className,
        )}
      >
        {term}
        <HelpCircle size={11} className="shrink-0 text-ink-3" aria-hidden />
      </span>
    </Tip>
  );
}

/**
 * Bottom-of-page continuation strip: where to go once this page has answered
 * its question. Renders as a ruled footer line, not a card.
 */
export function ContinueTo({ steps, className }: { steps: NextStep[]; className?: string }) {
  const { t } = useI18n();
  if (steps.length === 0) return null;
  return (
    <nav
      aria-label={t('ux.continue', 'Continue')}
      className={cn('mt-10 flex flex-wrap items-center gap-x-5 gap-y-1.5 border-t border-line pt-3 text-sm', className)}
    >
      <span className="text-xs uppercase tracking-[0.12em] text-ink-3">{t('ux.continue', 'Continue')}</span>
      {steps.map((s) => (
        <Link key={`${s.to}-${s.label}`} to={s.to} className="link inline-flex items-center gap-1">
          {s.label}
        </Link>
      ))}
    </nav>
  );
}
