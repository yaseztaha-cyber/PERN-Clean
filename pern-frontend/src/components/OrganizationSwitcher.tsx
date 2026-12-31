import { useOrganization } from '../lib/organization-context';
import { useState, useEffect, useRef, useCallback } from 'react';
import { useI18n } from '../lib/i18n';
import { ChevronDown } from 'lucide-react';

/**
 * Organization picker (Tidal Ink shell).
 * Same context contract as before; only the presentation moved to the
 * reference's compact trigger + floating panel grammar.
 */
export default function OrganizationSwitcher() {
  const { t } = useI18n();
  const { currentOrganization, organizations, switchOrganization } = useOrganization();
  const [isOpen, setIsOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  const close = useCallback(() => setIsOpen(false), []);

  useEffect(() => {
    if (!isOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) close();
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [isOpen, close]);

  if (!currentOrganization) return null;

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => setIsOpen(!isOpen)}
        aria-expanded={isOpen}
        aria-haspopup="true"
        className="flex h-8 max-w-[12rem] items-center gap-1.5 rounded-md bg-deep px-2 text-xs text-ink-2 ring-1 ring-line transition-colors hover:text-ink hover:ring-line-2"
      >
        <span className="size-1.5 shrink-0 rounded-full bg-accent-text" aria-hidden />
        <span className="truncate font-medium">{currentOrganization.name}</span>
        <span className="hidden text-[10px] uppercase tracking-wide text-ink-3 xl:inline">{currentOrganization.plan}</span>
        <ChevronDown size={12} className="shrink-0 text-ink-3" />
      </button>

      {isOpen && (
        <div className="float anim-fade absolute end-0 z-[1300] mt-1.5 w-72 p-1.5">
          <div className="px-2.5 py-1.5 text-xs text-ink-3">{t('organization.switch', 'Switch Organization')}</div>
          {organizations.map((org) => (
            <button
              key={org.id}
              type="button"
              onClick={() => {
                switchOrganization(org);
                close();
              }}
              className={`flex w-full items-center justify-between gap-3 rounded-[5px] px-2.5 py-2 text-start text-sm transition-colors hover:bg-hover ${
                currentOrganization.id === org.id ? 'bg-wash text-ink' : 'text-ink-2 hover:text-ink'
              }`}
            >
              <span className="min-w-0">
                <span className="block truncate">{org.name}</span>
                <span className="block truncate text-xs text-ink-3">{org.slug}</span>
              </span>
              <span className="shrink-0 rounded bg-raised px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-ink-2 ring-1 ring-line">{org.plan}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
