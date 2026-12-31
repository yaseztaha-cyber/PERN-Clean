/**
 * Application sidebar (Tidal Ink shell)
 * -------------------------------------
 * Mirrors the approved reference: a 242px grouped navigation column that
 * collapses to an 88px icon rail, with the brand block on top and a quiet
 * footer. All entries come from `layouts/nav.ts` (PERN's real navigation).
 *
 * Contract
 * - <Sidebar collapsed /> is desktop-only (md and up); the parent owns the
 *   collapsed state and toggles it from the topbar.
 * - <ShellNav onNavigate /> is the full grouped list, reused by the mobile
 *   navigation sheet.
 */
import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router';
import { ChevronDown } from 'lucide-react';
import { PernLogo } from '../components/PernLogo';
import { useI18n } from '../lib/i18n';
import { cn } from '../components/ui/ds';
import { ALL_NAV_GROUPS, MORE_GROUP, NAV_GROUPS, navItemForPath, type ShellNavGroup } from './nav';

function useNavLabels() {
  const { t } = useI18n();
  return {
    group: (g: ShellNavGroup) => t(g.labelKey, g.fallback),
    item: (labelKey: string, fallback: string) => t(labelKey, fallback),
  };
}

/** The active group for the current path, or null. */
function useActiveGroupId() {
  const { pathname } = useLocation();
  return navItemForPath(pathname)?.group.id ?? null;
}

/**
 * Full grouped navigation used by the expanded sidebar and the mobile sheet.
 * Only one group is open at a time, like the reference; the active group
 * opens automatically when the route changes.
 */
export function ShellNav({ onNavigate, className }: { onNavigate?: () => void; className?: string }) {
  const { pathname } = useLocation();
  const activeGroup = useActiveGroupId();
  const activeItem = navItemForPath(pathname);
  const [open, setOpen] = useState<string | null>(activeGroup);
  const labels = useNavLabels();

  useEffect(() => {
    if (activeGroup) setOpen(activeGroup);
  }, [activeGroup]);

  return (
    <nav aria-label="Primary" className={cn('min-h-0 flex-1 overflow-y-auto px-2.5 pb-4 pt-1', className)}>
      {[...NAV_GROUPS, MORE_GROUP].map((g) => {
        const isOpen = open === g.id;
        const isActiveGroup = activeGroup === g.id;
        const Icon = g.icon;
        return (
          <div key={g.id} className="mb-0.5">
            <button
              type="button"
              aria-expanded={isOpen}
              onClick={() => setOpen(isOpen ? null : g.id)}
              className={cn(
                'flex h-9 w-full items-center gap-2.5 rounded-[5px] px-2 text-start text-base transition-colors hover:bg-hover',
                isActiveGroup ? 'text-ink' : 'text-ink-2 hover:text-ink',
              )}
            >
              <Icon size={18} className={isActiveGroup ? 'text-accent-text' : 'text-ink-3'} />
              <span className="flex-1 truncate">{labels.group(g)}</span>
              <ChevronDown size={12} className={cn('text-ink-3 transition-transform duration-200', !isOpen && '-rotate-90 rtl:rotate-90')} />
            </button>
            <div className="pern-nav-collapse" style={{ gridTemplateRows: isOpen ? '1fr' : '0fr' }}>
              <div inert={!isOpen}>
                <div className="ms-[17px] border-s border-line py-1 ps-1.5">
                  <ul className="space-y-0.5">
                    {g.items.map((item) => {
                      const on = activeItem?.path === item.path;
                      const ItemIcon = item.icon;
                      return (
                        <li key={item.path}>
                          <Link
                            to={item.path}
                            onClick={onNavigate}
                            aria-current={on ? 'page' : undefined}
                            className={cn(
                              'relative flex h-8 items-center justify-between gap-2 rounded-[6px] pe-2 ps-3 text-sm transition-colors',
                              on ? 'bg-wash font-medium text-ink' : 'text-ink-2 hover:bg-hover hover:text-ink',
                            )}
                          >
                            {on && <span className="absolute -start-px inset-y-2 w-[3px] rounded-full bg-accent-text" />}
                            <span className="flex min-w-0 items-center gap-2.5">
                              <ItemIcon size={15} className={cn('shrink-0', on ? 'text-accent-text' : 'text-ink-3')} />
                              <span className="truncate">{labels.item(item.labelKey, item.fallback)}</span>
                            </span>
                          </Link>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              </div>
            </div>
          </div>
        );
      })}
    </nav>
  );
}

/**
 * Rail navigation: group icons with an on-hover flyout of that group's items.
 * Used when the sidebar is collapsed to 88px.
 */
function RailNav() {
  const { pathname } = useLocation();
  const activeGroup = useActiveGroupId();
  const activeItem = navItemForPath(pathname);
  const labels = useNavLabels();
  return (
    <div className="min-h-0 flex-1 overflow-visible px-1.5 py-2">
      {ALL_NAV_GROUPS.map((g) => {
        const Icon = g.icon;
        const on = activeGroup === g.id;
        return (
          <div key={g.id} className="pern-rail-item relative">
            <Link
              to={g.items[0].path}
              aria-label={labels.group(g)}
              aria-current={on ? 'page' : undefined}
              className={cn(
                'relative mb-1 flex flex-col items-center gap-1 rounded-md px-0.5 py-2 text-xs transition-colors hover:bg-hover hover:text-ink',
                on ? 'bg-hover text-ink' : 'text-ink-3',
              )}
            >
              {on && <span className="absolute -start-1.5 inset-y-3 w-[3px] rounded-full bg-accent-text" />}
              <Icon size={20} className={on ? 'text-accent-text' : undefined} />
              <span className="max-w-full truncate">{labels.group(g).split(' ')[0]}</span>
            </Link>
            <div className="pern-rail-flyout float" role="group" aria-label={labels.group(g)}>
              <div className="px-2 pb-1 pt-1 text-xs text-ink-3">{labels.group(g)}</div>
              <ul className="space-y-0.5">
                {g.items.map((item) => {
                  const itemOn = activeItem?.path === item.path;
                  const ItemIcon = item.icon;
                  return (
                    <li key={item.path}>
                      <Link
                        to={item.path}
                        aria-current={itemOn ? 'page' : undefined}
                        className={cn('flex h-8 items-center gap-2.5 rounded-[5px] px-2 text-sm transition-colors', itemOn ? 'bg-wash text-ink' : 'text-ink-2 hover:bg-hover hover:text-ink')}
                      >
                        <ItemIcon size={15} className="shrink-0 text-ink-3" />
                        <span className="truncate">{labels.item(item.labelKey, item.fallback)}</span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function Sidebar({ collapsed }: { collapsed: boolean }) {
  const { t } = useI18n();
  return (
    <aside
      className={cn(
        'no-print hidden shrink-0 flex-col overflow-visible border-e border-line bg-deep transition-[width] duration-300 ease-out md:flex',
        collapsed ? 'w-[88px]' : 'w-[242px]',
      )}
      aria-label="Primary"
    >
      <Link
        to="/"
        aria-label="PERN, go to Dashboard"
        className={cn('flex h-[52px] shrink-0 items-center gap-2.5 border-b border-line', collapsed ? 'justify-center' : 'px-4')}
      >
        <PernLogo size={26} />
        {!collapsed && (
          <span className="min-w-0 leading-tight">
            <span className="block text-md font-semibold tracking-[0.02em]">PERN</span>
            <span className="block truncate text-xs text-ink-3">{t('header.platformShort', 'EIQ Platform')}</span>
          </span>
        )}
      </Link>

      {collapsed ? <RailNav /> : <ShellNav />}

      <div className={cn('shrink-0 border-t border-line p-2.5', collapsed && 'flex flex-col items-center gap-1')}>
        {!collapsed ? (
          <div className="flex items-center justify-between px-1 text-xs text-ink-3">
            <span>STEM Gharbiya 2026</span>
            <span className="num rounded bg-raised px-1.5 py-0.5 text-[10px] text-ink-2 ring-1 ring-line">v3.1</span>
          </div>
        ) : (
          <span className="num text-[10px] text-ink-3">v3.1</span>
        )}
      </div>
    </aside>
  );
}
