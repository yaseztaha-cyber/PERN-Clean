/**
 * Topbar + header feedback (Tidal Ink shell)
 * ------------------------------------------
 * Mirrors the approved reference: a 52px bar holding the sidebar toggle,
 * breadcrumb, search entry point and the account cluster, with PERN's real
 * controls kept: live-mode switch, organization, device, language, theme,
 * notifications and auth.
 *
 * Contract
 * - <Topbar collapsed onToggleCollapsed onOpenMobileNav /> is rendered only
 *   for authenticated sessions (unchanged App behaviour).
 * - The collapse button keeps the aria-label "Collapse sidebar" / "Expand
 *   sidebar" that e2e/auth.spec.ts waits on.
 * - <LiveStatusBar /> and <BackToTop /> keep their previous behaviour.
 */
import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { ArrowUp, Bell, ChevronRight, LogOut, Menu as MenuIcon, PanelLeftClose, PanelLeftOpen, Search, Settings } from 'lucide-react';
import { useData } from '../lib/data-provider';
import { useAuth } from '../lib/auth-context';
import { useI18n } from '../lib/i18n';
import OrganizationSwitcher from '../components/OrganizationSwitcher';
import DeviceSelector from '../components/DeviceSelector';
import LanguageSwitcher from '../components/LanguageSwitcher';
import ThemeToggle from '../components/ThemeToggle';
import { openCommandPalette } from '../components/CommandPalette';
import { IconButton, Menu, Switch, cn, menuItem } from '../components/ui/ds';
import { navGroupForPath, navItemForPath } from './nav';

function LiveModeToggle() {
  const { isLive, setLiveMode, mqttConnected } = useData();
  const { t } = useI18n();
  return (
    <div className="flex items-center gap-2 px-1">
      <span
        className={cn('size-1.5 rounded-full transition-colors duration-200', isLive && mqttConnected ? 'bg-accent-text' : 'bg-ink-3/60')}
        aria-hidden
      />
      <span className="hidden text-xs text-ink-2 sm:inline">{t('header.live', 'Live')}</span>
      <Switch checked={isLive} onChange={setLiveMode} label={t('header.liveMode', 'Live data')} hideLabel />
    </div>
  );
}

function AuthMenu() {
  const { user, isAuthenticated, logout } = useAuth();
  const navigate = useNavigate();
  const { t } = useI18n();
  if (!isAuthenticated) {
    return (
      <button type="button" onClick={() => navigate('/login')} className="btn btn-secondary btn-sm">
        {t('header.signIn', 'Sign in')}
      </button>
    );
  }
  const name = user?.name || user?.email || 'PERN';
  const initials = name
    .split(/[\s@._-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((s) => s[0]?.toUpperCase())
    .join('');
  return (
    <Menu
      label="Account"
      width={240}
      trigger={(p) => (
        <button
          type="button"
          aria-label="Account and settings"
          className="ms-0.5 grid size-8 place-items-center rounded-full bg-hover text-xs font-medium text-ink ring-1 ring-line-2 transition-shadow hover:ring-ink-3"
          {...p}
        >
          {initials || 'P'}
        </button>
      )}
    >
      {(close) => (
        <>
          <div className="border-b border-line px-2.5 pb-2 pt-1">
            <div className="truncate text-sm text-ink">{name}</div>
            <div className="truncate text-xs text-ink-3">{user?.email}</div>
          </div>
          <div className="pt-1">
            <button
              type="button"
              className={menuItem}
              onClick={() => {
                close();
                navigate('/settings');
              }}
            >
              <Settings size={16} /> {t('nav.settings', 'Settings')}
            </button>
            <button
              type="button"
              className={menuItem}
              onClick={() => {
                close();
                logout();
                navigate('/login');
              }}
            >
              <LogOut size={16} /> {t('header.signOut', 'Sign out')}
            </button>
          </div>
        </>
      )}
    </Menu>
  );
}

export function Topbar({
  collapsed,
  onToggleCollapsed,
  onOpenMobileNav,
}: {
  collapsed: boolean;
  onToggleCollapsed: () => void;
  onOpenMobileNav: () => void;
}) {
  const { t } = useI18n();
  const { pathname } = useLocation();
  const group = navGroupForPath(pathname);
  const item = navItemForPath(pathname);
  return (
    <header className="pern-topbar no-print">
      <IconButton label={t('nav.openMenu', 'Open navigation')} className="md:hidden" onClick={onOpenMobileNav}>
        <MenuIcon size={20} />
      </IconButton>

      <span className="hidden md:block">
        <IconButton label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} aria-expanded={!collapsed} onClick={onToggleCollapsed}>
          {collapsed ? <PanelLeftOpen size={18} className="rtl:-scale-x-100" /> : <PanelLeftClose size={18} className="rtl:-scale-x-100" />}
        </IconButton>
      </span>

      <nav aria-label="Breadcrumb" className="flex min-w-0 flex-1 items-center gap-1.5 text-sm text-ink-3">
        <span className="truncate">{group ? t(group.labelKey, group.fallback) : 'PERN'}</span>
        {item && (
          <>
            <ChevronRight size={11} className="shrink-0 rtl:rotate-180" />
            <span className="truncate text-ink-2">{t(item.labelKey, item.fallback)}</span>
          </>
        )}
      </nav>

      <div className="flex shrink-0 items-center gap-1">
        <LiveModeToggle />
        <div className="mx-1 hidden h-4 w-px bg-line sm:block" />

        <button
          type="button"
          onClick={openCommandPalette}
          className="hidden h-[34px] w-[210px] items-center gap-2 rounded-md bg-deep px-2.5 text-sm text-ink-3 ring-1 ring-line transition-colors hover:text-ink hover:ring-line-2 lg:flex xl:w-[248px]"
        >
          <Search size={15} />
          <span className="flex-1 truncate text-start">{t('commandPalette.placeholder', 'Search PERN')}</span>
          <kbd className="font-sans text-xs" dir="ltr">
            Ctrl K
          </kbd>
        </button>
        <IconButton label={t('commandPalette.placeholder', 'Search PERN')} className="lg:hidden" onClick={openCommandPalette}>
          <Search size={18} />
        </IconButton>

        <ThemeToggle />
        <LanguageSwitcher />
        <span className="hidden xl:block">
          <DeviceSelector />
        </span>
        <span className="hidden lg:block">
          <OrganizationSwitcher />
        </span>
        <Link to="/notifications" aria-label={t('nav.notifications', 'Notifications')} className="icon-btn hidden sm:grid">
          <Bell size={18} />
        </Link>
        <AuthMenu />
      </div>
    </header>
  );
}

export function LiveStatusBar() {
  const { isLive, mqttConnected, reconnecting, lastUpdate, liveDevice } = useData();
  if (!isLive) return null;

  let label: string;
  let tone: string;
  if (mqttConnected) {
    label = `LIVE — ${liveDevice ? `${liveDevice} · ` : ''}Streaming via MQTT${lastUpdate ? ` · ${new Date(lastUpdate).toLocaleTimeString()}` : ''}`;
    tone = 'bg-wash text-accent-text border-b border-line';
  } else if (reconnecting) {
    label = 'Reconnecting to MQTT broker…';
    tone = 'bg-[var(--ds-amber-wash)] text-[var(--ds-amber)] border-b border-line';
  } else {
    label = 'Connecting to MQTT broker…';
    tone = 'bg-[var(--ds-amber-wash)] text-[var(--ds-amber)] border-b border-line';
  }

  return (
    <div className={cn('no-print py-1.5 text-center text-[11px] font-medium tracking-wide', tone)} role="status">
      {label}
    </div>
  );
}

export function BackToTop() {
  const [visible, setVisible] = useState(false);
  const mainRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    mainRef.current = document.getElementById('main-content');
    const el = mainRef.current;
    if (!el) return;
    const onScroll = () => setVisible(el.scrollTop > 400);
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => el.removeEventListener('scroll', onScroll);
  }, []);

  if (!visible) return null;
  return (
    <button
      type="button"
      onClick={() => {
        mainRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
      }}
      className="float anim-fade fixed bottom-20 end-5 z-40 grid size-10 place-items-center rounded-full text-ink-2 transition-colors hover:text-accent-text md:bottom-6"
      aria-label="Back to top"
      title="Back to top"
    >
      <ArrowUp size={18} />
    </button>
  );
}
