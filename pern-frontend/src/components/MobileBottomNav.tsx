/**
 * MobileBottomNav (Tidal Ink shell)
 * ---------------------------------
 * The reference's small-screen pattern: a 58px quick-access bar in normal
 * flow plus a full-height navigation sheet. Quick links are PERN's real ones
 * (Dashboard, Sensors, Alerts, AI) followed by a Menu button that opens the
 * complete grouped navigation from layouts/nav.ts.
 */
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, useLocation } from 'react-router';
import { AnimatePresence, motion } from 'framer-motion';
import { Menu, X } from 'lucide-react';
import { useI18n } from '../lib/i18n';
import { PernLogo } from './PernLogo';
import { ShellNav } from '../layouts/Sidebar';
import { MOBILE_QUICK_PATHS, navItemByPath, type ShellNavItem } from '../layouts/nav';
import { cn } from './ui/ds';

const QUICK: ShellNavItem[] = MOBILE_QUICK_PATHS.map((p) => navItemByPath(p)).filter((i): i is ShellNavItem => Boolean(i));

/** Lets the topbar's menu button open this sheet without prop drilling. */
export const OPEN_MOBILE_NAV_EVENT = 'pern:open-mobile-nav';

export default function MobileBottomNav() {
  const [open, setOpen] = useState(false);
  const { pathname } = useLocation();
  const { t } = useI18n();

  // Close on navigation and when the viewport leaves the small-screen range.
  useEffect(() => setOpen(false), [pathname]);
  useEffect(() => {
    const openSheet = () => setOpen(true);
    window.addEventListener(OPEN_MOBILE_NAV_EVENT, openSheet);
    return () => window.removeEventListener(OPEN_MOBILE_NAV_EVENT, openSheet);
  }, []);
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 768px)');
    const onChange = () => mq.matches && setOpen(false);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const isActive = (path: string) => (path === '/' ? pathname === '/' : pathname === path || pathname.startsWith(`${path}/`));

  return (
    <>
      <nav aria-label="Quick access" className="pern-mobilebar no-print">
        {QUICK.map((item) => {
          const Icon = item.icon;
          const on = isActive(item.path);
          return (
            <Link
              key={item.path}
              to={item.path}
              aria-current={on ? 'page' : undefined}
              className={cn('relative flex flex-1 flex-col items-center justify-center gap-0.5 text-xs transition-colors', on ? 'text-ink' : 'text-ink-3')}
            >
              {on && <span className="absolute top-0 h-[2px] w-8 rounded-full bg-accent-text" />}
              <Icon size={20} className={on ? 'text-accent-text' : undefined} />
              {t(item.labelKey, item.fallback)}
            </Link>
          );
        })}
        <button type="button" onClick={() => setOpen(true)} className="flex flex-1 flex-col items-center justify-center gap-0.5 text-xs text-ink-3">
          <Menu size={20} />
          {t('nav.menu', 'Menu')}
        </button>
      </nav>

      {createPortal(
        <AnimatePresence>
          {open && (
            <>
              <motion.div
                key="scrim"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                className="fixed inset-0 z-[1290] md:hidden"
                style={{ background: 'var(--ds-scrim)' }}
                onClick={() => setOpen(false)}
              />
              <motion.div
                key="sheet"
                role="dialog"
                aria-label="Navigation"
                initial={{ opacity: 0, y: 24 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 24 }}
                transition={{ type: 'spring', bounce: 0, duration: 0.32 }}
                className="fixed inset-x-0 bottom-0 top-10 z-[1291] flex flex-col rounded-t-xl border-t border-line-2 bg-deep md:hidden"
              >
                <div className="flex h-[52px] items-center justify-between px-4 py-2">
                  <span className="flex items-center gap-2.5 text-md font-semibold">
                    <PernLogo size={22} /> PERN
                  </span>
                  <button type="button" className="icon-btn" aria-label="Close navigation" onClick={() => setOpen(false)}>
                    <X size={18} />
                  </button>
                </div>
                <ShellNav onNavigate={() => setOpen(false)} />
              </motion.div>
            </>
          )}
        </AnimatePresence>,
        document.body,
      )}
    </>
  );
}
