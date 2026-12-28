import { useEffect, useRef } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { BookOpen, Bookmark, CircleHelp, CircleUserRound, Library, ScanLine, User } from 'lucide-react';
import AuthPanel from '../components/AuthPanel.tsx';
import ThemeToggle from '../components/ThemeToggle.tsx';
import styles from '../components/App.module.css';
import { preloadHome, preloadLibrary, preloadProfile, preloadScanView, preloadScanner } from './lazyViews.ts';
import type { AppView } from './publicPages.ts';
import { isMvpMode } from '../lib/appMode.ts';
import { addBreadcrumb } from '../lib/errorMonitoring.ts';
import { isSupabaseConfigured } from '../lib/supabase.ts';
import { useAuthStore } from '../store/useAuthStore.ts';
import { useTheme } from '../hooks/useTheme.ts';
import { uiContracts } from '../testing/uiContracts.ts';

type AppHeaderProps = {
  pathname: string;
  brandingSubtitle: string;
  online: boolean;
  pendingChanges: number;
  flushing: boolean;
  lastSyncedAt: string | null;
  syncFailedRecently: boolean;
  onSyncNow: () => void;
  onOpenProfile: () => void;
  onGuide: () => void;
  onAnnounce: (message: string) => void;
};

const destinations = [
  { key: 'library', label: 'Library', Icon: Library, to: '/library' },
  { key: 'want', label: 'Wishlist', Icon: Bookmark, to: '/want' },
  { key: 'scan', label: 'Scan', Icon: ScanLine, to: '/' },
  { key: 'home', label: 'Reading', Icon: BookOpen, to: '/home' },
  { key: 'profile', label: 'Profile', Icon: User, to: '/profile' },
] as const;

function warmRoute(key: AppView) {
  if (key === 'home') void preloadHome();
  if (key === 'scan') {
    void preloadScanView();
    void preloadScanner();
  }
  if (key === 'library') void preloadLibrary();
  if (key === 'profile') void preloadProfile();
}

export default function AppHeader({
  pathname, brandingSubtitle, online, pendingChanges, flushing, lastSyncedAt,
  syncFailedRecently, onSyncNow, onOpenProfile, onGuide, onAnnounce,
}: AppHeaderProps) {
  const { user, confirmationPending, magicLinkSent, error } = useAuthStore();
  const { themePreference, toggleTheme } = useTheme();
  const account = useRef<HTMLDetailsElement>(null);
  const location = useLocation();
  const mvp = isMvpMode();
  const navItems = destinations.filter(item => !mvp || (item.key !== 'home' && item.key !== 'want'));
  const active = pathname === '/' || pathname === '/scan' ? '/' : pathname === '/data' ? '/profile'
    : ['/calendar', '/stats'].includes(pathname) ? '/home'
    : ['/recommendations', '/series'].includes(pathname) || pathname.startsWith('/friends') ? '/library' : pathname;

  useEffect(() => {
    if (account.current) account.current.open = false;
  }, [location.key]);

  useEffect(() => {
    if (account.current && (confirmationPending || magicLinkSent || (error && pathname !== '/profile'))) {
      account.current.open = true;
    }
  }, [confirmationPending, magicLinkSent, error, pathname]);

  useEffect(() => {
    const dismiss = (event: Event) => {
      const panel = account.current;
      if (panel?.open && event.target instanceof Node && !panel.contains(event.target)) panel.open = false;
    };
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('focusin', dismiss);
    return () => {
      document.removeEventListener('pointerdown', dismiss);
      document.removeEventListener('focusin', dismiss);
    };
  }, []);

  return (
    <header className={styles.header}>
      <Link to="/" className={styles.brandLinkBlock} onClick={() => onAnnounce('Scanner view')}>
        <img className={styles.logoBox} src={`${import.meta.env.BASE_URL}vite.svg`} width="38" height="38" alt="" />
        <h1 className={styles.appTitle}>Spine<span>Scanner</span></h1>
        <span className={styles.srOnly}>{brandingSubtitle}</span>
      </Link>
      <nav className={styles.nav} aria-label="Main navigation">
        {navItems.map(({ key, label, Icon, to }) => (
          <Link key={key} to={to} aria-current={active === to ? 'page' : undefined}
            onClick={() => { onAnnounce(key === 'scan' ? 'Scanner view' : `${label} view`); addBreadcrumb('navigation', 'Route changed', { path: to }); }}
            onMouseEnter={() => warmRoute(key)} onFocus={() => warmRoute(key)}
            className={`${styles.navBtn} ${key === 'scan' ? styles.navBtnScan : ''}`}
            data-testid={uiContracts.navTabTestId(key)}>
            <Icon size={key === 'scan' ? 22 : 19} strokeWidth={1.85} aria-hidden />
            {label}
          </Link>
        ))}
      </nav>
      <div className={styles.headerRight}>
        {isSupabaseConfigured() && user && pendingChanges > 0 && (
          <button type="button" className={styles.headerSyncPill} onClick={onSyncNow}
            disabled={flushing || !online}
            aria-label={pendingChanges === 1 ? 'Sync one pending change to the cloud' : `Sync ${pendingChanges} pending changes to the cloud`}>
            {flushing ? 'Syncing…' : !online ? 'Offline' : `${pendingChanges} to sync`}
          </button>
        )}
        <button className={styles.help} type="button" aria-label="How to scan" title="How to scan" onClick={onGuide}>
          <CircleHelp size={20} aria-hidden />
        </button>
        <ThemeToggle themePreference={themePreference} onToggle={toggleTheme} />
        {isSupabaseConfigured() && (
          <details className={styles.account} ref={account}
            onKeyDown={event => {
              if (event.key === 'Escape' && account.current?.open) {
                account.current.open = false;
                account.current.querySelector('summary')?.focus();
              }
            }}>
            <summary aria-label="Account and sync" title="Account and sync"><CircleUserRound size={22} aria-hidden /></summary>
            <div className={styles.accountBody} onClickCapture={() => {
              // Profile also launches the email form through its existing trigger.
              if (account.current) account.current.open = true;
            }}>
              <AuthPanel onSyncNow={onSyncNow} syncing={flushing} lastSyncedAt={lastSyncedAt} online={online}
                pendingChanges={pendingChanges} syncFailedRecently={syncFailedRecently} onOpenProfile={onOpenProfile} />
            </div>
          </details>
        )}
      </div>
    </header>
  );
}
