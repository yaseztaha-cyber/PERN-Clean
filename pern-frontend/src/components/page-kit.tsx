/**
 * Page-level composition kit for the UI migration.
 *
 * Mirrors the reference product's page language (one heading band, tabbed
 * views, generous sections, flat panels, fact lists). Shared primitives are
 * re-exported from the design system (`components/ui/ds`) rather than
 * duplicated; only page scaffolding that the design system does not provide
 * (PageBar, TabBar, Section, Panel) lives here.
 */
import { useId, type ReactNode } from 'react';

/* ---------- shared design-system primitives ---------- */
export { Facts, Tag, Segmented, Empty as EmptyNote } from './ui/ds';
export { SearchInput as SearchField } from './ui/ds';

/* ---------- heading band ---------- */

export function PageBar({
  title,
  eyebrow,
  context,
  actions,
  tabs,
  className = '',
}: {
  title: ReactNode;
  eyebrow?: ReactNode;
  context?: ReactNode;
  actions?: ReactNode;
  tabs?: ReactNode;
  className?: string;
}) {
  return (
    <header className={`shrink-0 border-b border-line pb-0 ${className}`}>
      <div className="flex min-h-[60px] flex-wrap items-center gap-x-5 gap-y-2 py-3">
        <div className="min-w-0">
          {eyebrow && (
            <div className="mb-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-accent-text">
              {eyebrow}
            </div>
          )}
          <h1 className="max-w-full truncate text-xl font-medium tracking-tight text-ink">
            {title}
          </h1>
        </div>
        {context && (
          <div className="flex min-w-0 flex-wrap items-center gap-2.5 text-sm text-ink-3">
            {context}
          </div>
        )}
        {actions && <div className="ms-auto flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
      {tabs && <div className="-mt-1 min-w-0">{tabs}</div>}
    </header>
  );
}

/* ---------- tabs ---------- */

export type TabItem = { id: string; label: ReactNode; count?: number };

export function TabBar({
  items,
  current,
  onSelect,
  label,
}: {
  items: TabItem[];
  current: string;
  onSelect: (id: string) => void;
  label: string;
}) {
  const id = useId();
  return (
    <nav aria-label={label} className="-mx-1 flex min-w-0 max-w-full overflow-x-auto">
      {items.map((t) => {
        const on = t.id === current;
        return (
          <button
            key={t.id}
            type="button"
            data-on={on}
            aria-pressed={on}
            onClick={() => onSelect(t.id)}
            className={`relative inline-flex h-[46px] shrink-0 items-center whitespace-nowrap px-2.5 text-sm transition-colors ${
              on ? 'text-ink' : 'text-ink-3 hover:text-ink'
            }`}
          >
            {t.label}
            {t.count !== undefined && <span className="ms-1.5 text-xs tabular-nums text-ink-3">{t.count}</span>}
            {on && <span aria-hidden className="absolute inset-x-2.5 bottom-0 h-[2px] rounded-full bg-accent-text" data-tab-underline={id} />}
          </button>
        );
      })}
    </nav>
  );
}

/* ---------- sections ---------- */

export function Section({
  title,
  desc,
  actions,
  children,
  className = '',
  id,
}: {
  title: ReactNode;
  desc?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  id?: string;
}) {
  return (
    <section id={id} className={`mt-12 first:mt-0 ${className}`}>
      <div className="mb-4 flex flex-wrap items-end justify-between gap-x-8 gap-y-2">
        <div className="min-w-0">
          <h2 className="text-lg font-medium text-ink">{title}</h2>
          {desc && <div className="mt-0.5 max-w-[72ch] text-sm text-ink-3">{desc}</div>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
      {children}
    </section>
  );
}

/* ---------- flat panel ---------- */

export function Panel({ children, className = '', flush = false }: { children: ReactNode; className?: string; flush?: boolean }) {
  return (
    <div className={`rounded-[8px] border border-line bg-surface ${flush ? 'overflow-hidden' : 'p-5'} ${className}`}>
      {children}
    </div>
  );
}
