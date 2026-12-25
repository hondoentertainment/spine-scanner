import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuthStore } from '../store/useAuthStore.ts';
import { useBookStore } from '../store/useBookStore.ts';
import { useSyncQueue } from '../store/useSyncQueue.ts';
import { useProfileStore } from '../store/useProfileStore.ts';
import { useAnalyticsStore, summarizeAnalyticsEvents } from '../store/useAnalyticsStore.ts';
import { useTheme } from '../hooks/useTheme.ts';
import { useFocusTrap } from '../hooks/useFocusTrap.ts';
import { isSupabaseConfigured } from '../lib/supabase.ts';
import { isMvpMode } from '../lib/appMode.ts';
import { accountIdentity } from '../lib/accountIdentity.ts';
import { INSTALLED_PWA_HINT, isInstalledPwa } from '../lib/googleAuth.ts';
import { useOnlineStatus } from '../hooks/useOnlineStatus.ts';
import GoogleSignInButton from './GoogleSignInButton.tsx';
import {
  X, User, Sun, Moon, Monitor, Contrast, LayoutGrid, List, ArrowUpDown, Columns2, Library,
  CheckCircle, Layers, BarChart3, Tag, BookOpen, Clock3, Bookmark, Flame, ScanLine,
  Database, Share2, Target, Download, Eraser, ScrollText, Bug, ShieldCheck, Trash2, LogOut, Upload, CalendarDays,
} from 'lucide-react';
import type { BookEntry, ProfilePreferences } from '../types.ts';
import { formatLocaleDate, formatLocaleDateTime } from '../utils/formatDate.ts';
import { pluralize } from '../utils/plural.ts';
import { getShareBaseUrl } from '../utils/shareBook.ts';
import { recordBackupExport } from '../utils/backupReminder.ts';
import { exportAccountSnapshot } from '../utils/exportFormats.ts';
import LibraryExportButtons from './LibraryExportButtons.tsx';
import { downloadDiagnosticsBundle } from '../utils/supportDiagnostics.ts';
import { readClientAppMeta } from '../lib/appRelease.ts';
import { useToast } from './Toast.tsx';
import ChangelogModal from './ChangelogModal.tsx';
import BookCover from './BookCover.tsx';
import s from './ProfileSettings.module.css';

const { release: appRelease, environment: appEnvironment } = readClientAppMeta();

interface ProfileSettingsProps {
  onClose?: () => void;
  inline?: boolean;
}

const themeOptions: { value: ProfilePreferences['theme']; label: string; icon: React.ReactNode }[] = [
  { value: 'dark', label: 'Dark', icon: <Moon size={16} /> },
  { value: 'light', label: 'Light', icon: <Sun size={16} /> },
  { value: 'system', label: 'System', icon: <Monitor size={16} /> },
  { value: 'high-contrast', label: 'High contrast', icon: <Contrast size={16} /> },
];

const sortOptions: { value: ProfilePreferences['librarySortBy']; label: string }[] = [
  { value: 'dateAdded', label: 'Date added' },
  { value: 'title', label: 'Title' },
  { value: 'author', label: 'Author' },
  { value: 'pageCount', label: 'Pages' },
  { value: 'rating', label: 'Rating' },
];

const viewOptions: { value: ProfilePreferences['libraryViewMode']; label: string; icon: React.ReactNode }[] = [
  { value: 'grid', label: 'Grid', icon: <LayoutGrid size={16} /> },
  { value: 'masonry', label: 'Covers', icon: <Columns2 size={16} /> },
  { value: 'list', label: 'List', icon: <List size={16} /> },
  { value: 'bookshelf', label: 'Bookshelf', icon: <Library size={16} /> },
];

const statusOptions: { value: ProfilePreferences['libraryStatusFilter']; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'to-read', label: 'Want to read' },
  { value: 'reading', label: 'Reading' },
  { value: 'read', label: 'Read' },
  { value: 'dnf', label: 'DNF' },
];

const statusSummary = [
  { key: 'read', label: 'Read', accent: '#22c55e' },
  { key: 'reading', label: 'Reading', accent: '#a855f7' },
  { key: 'to-read', label: 'Want to read', accent: '#38bdf8' },
  { key: 'dnf', label: 'DNF', accent: '#ef4444' },
] as const;

const SUPPORT_EMAIL_ENV = (import.meta.env.VITE_SUPPORT_EMAIL as string | undefined)?.trim();
const ACTIVITY_PAGE_SIZE = 20;

function activityTime(book: BookEntry): number {
  const raw = book.finishedAt || book.startedAt || book.dateAdded;
  const time = new Date(raw ?? '').getTime();
  return Number.isFinite(time) ? time : 0;
}

const ProfileSettings: React.FC<ProfileSettingsProps> = ({ onClose, inline = false }) => {
  const [changelogOpen, setChangelogOpen] = useState(false);
  const [activityPages, setActivityPages] = useState(1);
  const navigate = useNavigate();
  const { toast, confirm } = useToast();
  const { user, profile, loading, error, signInWithGoogle, signOut } = useAuthStore();
  const { online } = useOnlineStatus();
  const { books, shelves, updateBook } = useBookStore();
  const { preferences, updatePreferences } = useProfileStore();
  const { setTheme } = useTheme();
  const focusTrapRef = useFocusTrap<HTMLDivElement>();
  const analyticsEvents = useAnalyticsStore((s) => s.events);
  const scanStats = useMemo(() => summarizeAnalyticsEvents(analyticsEvents), [analyticsEvents]);
  const {
    pendingChanges, lastSyncedAt, lastSyncFailedAt, flushing,
    lastGoodSnapshot, lastGoodSnapshotAt, hadConflictLastSync,
    lastConflictBookIds, bookConflicts, syncHistory, pendingMutations,
    clearSnapshot, markConflict, resolveBookConflict,
  } = useSyncQueue();
  const conflictedBooks = useMemo(
    () =>
      lastConflictBookIds
        .map((id) => books.find((b) => b.id === id))
        .filter((b): b is import('../types.ts').BookEntry => Boolean(b)),
    [lastConflictBookIds, books],
  );
  const identity = accountIdentity(user, profile);
  const displayName = user ? identity.name : 'Local reader';
  const avatarUrl = user ? identity.avatarUrl : null;
  const joinedLabel = user?.created_at
    ? formatLocaleDate(user.created_at, { month: 'long', year: 'numeric' })
    : 'This device';

  const summary = useMemo(() => {
    const total = books.length;
    const reading = books.filter((book) => book.status === 'reading').length;
    const read = books.filter((book) => book.status === 'read').length;
    const toRead = books.filter((book) => book.status === 'to-read').length;
    const dnf = books.filter((book) => book.status === 'dnf').length;
    const totalPages = books.reduce((sum, book) => sum + (book.pageCount || 0), 0);
    const readPages = books
      .filter((book) => book.status === 'read')
      .reduce((sum, book) => sum + (book.pageCount || 0), 0);
    const shelfCount = shelves.length;
    const completionRate = total > 0 ? Math.round((read / total) * 100) : 0;
    const recentBooks = [...books]
      .sort((a, b) => new Date(b.dateAdded).getTime() - new Date(a.dateAdded).getTime())
      .slice(0, 4);
    const activity = [...books].sort((a, b) => activityTime(b) - activityTime(a));

    return {
      total,
      reading,
      read,
      toRead,
      dnf,
      totalPages,
      readPages,
      shelfCount,
      completionRate,
      recentBooks,
      activity,
    };
  }, [books, shelves]);

  const accountControls = !user && !isSupabaseConfigured() ? (
    <div className={s.localBadge} role="status">
      <User size={16} /> Cloud sign-in isn&apos;t set up for this install. Your library stays on this device.
    </div>
  ) : !user ? (
    <div className={s.accountActions}>
      <GoogleSignInButton
        fullWidth
        disabled={!online || loading}
        busy={loading}
        onClick={() => void signInWithGoogle()}
      />
      {isInstalledPwa() && <p className={s.sectionHint}>{INSTALLED_PWA_HINT}</p>}
      {!online && (
        <p className={s.sectionHint}>You&apos;re offline. Continue with Google when you&apos;re connected.</p>
      )}
      {error && <p className={s.authError} role="alert">{error}</p>}
      <button
        type="button"
        className={s.textLink}
        onClick={() => document.getElementById('account-email-sign-in')?.click()}
      >
        Use email instead
      </button>
    </div>
  ) : (
    <button type="button" className={s.optBtn} onClick={() => void signOut()}>
      <LogOut size={16} aria-hidden /> Sign out
    </button>
  );

  const content = (
    <div
      ref={inline ? undefined : focusTrapRef}
      className={`glass ${inline ? s.page : s.modal}`}
      onClick={(e) => !inline && e.stopPropagation()}
    >
      {!inline && onClose && (
        <button onClick={onClose} className={s.closeBtn} aria-label="Close settings">
          <X size={20} />
        </button>
      )}

      <div className={s.titleRow}>
        <h2 id="profile-settings-title" className={s.title}>Profile & Settings</h2>
        <button
          type="button"
          className={s.optBtn}
          onClick={() => setChangelogOpen(true)}
        >
          <ScrollText size={15} aria-hidden />
          What's new
        </button>
      </div>
      <p className={s.subtitle}>
        {isMvpMode()
          ? 'Essentials only: theme, data, and export. Use the full build for the home feed and advanced preferences.'
          : 'Your preferences are saved locally and synced when you sign in.'}
      </p>
      <div className={s.accountSlot}>{accountControls}</div>
      <nav className={s.sectionNav} aria-label="On this page">
        {!isMvpMode() && <a href="#reading-activity">Reading activity</a>}
        {!isMvpMode() && <a href="#reading-goals">Goals</a>}
        <a href="#theme">Theme</a>
        {!isMvpMode() && <a href="#library-defaults">Defaults</a>}
        {!isMvpMode() && <a href="#scanner-settings">Scanner</a>}
        {!isMvpMode() && <a href="#library-shortcuts">Shortcuts</a>}
        <a href="#library-data">Library data</a>
        {user !== null && <a href="#sync-status">Sync</a>}
        <a href="#support">Support</a>
        <a href="#privacy">Privacy</a>
        <a href="#danger-zone">Danger zone</a>
      </nav>

      {!isMvpMode() && (
      <>
      <div className={s.profileHero}>
        <div className={s.profileIdentity}>
          <div className={s.profileAvatarLarge}>
            {avatarUrl ? (
              <img src={avatarUrl} alt="" width={72} height={72} />
            ) : <User size={34} />}
          </div>
          <div className={s.profileMeta}>
            <div className={s.profileEyebrow}>Reader profile</div>
            <div className={s.profileDisplayName}>{displayName}</div>
            <div className={s.profileSubline}>
              {user ? (identity.email || 'Signed in') : 'Saved locally on this device'}
            </div>
            <div className={s.profileBadges}>
              <span className={s.profileBadge}>
                <BookOpen size={14} />
                {pluralize(summary.total, 'book')}
              </span>
              <span className={s.profileBadge}>
                <Clock3 size={14} />
                {summary.reading} reading
              </span>
              <span className={s.profileBadge}>
                <Bookmark size={14} />
                {user?.created_at ? `Since ${joinedLabel}` : 'On this device'}
              </span>
            </div>
          </div>
        </div>
        <div className={s.profileSpotlight}>
          <div className={s.spotlightLabel}>Library summary</div>
          <div className={s.spotlightValue}>{summary.completionRate}% finished</div>
          <div className={s.spotlightText}>
            {summary.read.toLocaleString()} read, {summary.toRead.toLocaleString()} want to read, {summary.readPages.toLocaleString()} pages completed.
          </div>
        </div>
      </div>

      <div className={s.summaryGrid}>
        <div className={s.summaryCard}>
          <div className={s.summaryLabel}>Library</div>
          <div className={s.summaryValue}>{summary.total}</div>
          <div className={s.summaryMeta}>books tracked</div>
        </div>
        <div className={s.summaryCard}>
          <div className={s.summaryLabel}>Completed</div>
          <div className={s.summaryValue}>{summary.read}</div>
          <div className={s.summaryMeta}>{summary.completionRate}% of library</div>
        </div>
        <div className={s.summaryCard}>
          <div className={s.summaryLabel}>Pages read</div>
          <div className={s.summaryValue}>{summary.readPages.toLocaleString()}</div>
          <div className={s.summaryMeta}>{summary.totalPages.toLocaleString()} total pages</div>
        </div>
        <div className={s.summaryCard}>
          <div className={s.summaryLabel}>Shelves</div>
          <div className={s.summaryValue}>{summary.shelfCount}</div>
          <div className={s.summaryMeta}>custom collections</div>
        </div>
      </div>

      <div className={s.letterboxdPanel}>
        <div className={s.panelHeader}>
          <div>
            <h3 className={s.panelTitle}>Reading stats and series</h3>
            <p className={s.panelSubtitle}>Year heatmap, monthly totals, and every tagged series.</p>
          </div>
          <div className={s.panelIcon}>
            <BarChart3 size={16} />
          </div>
        </div>
        <div className={s.profileBadges}>
          <button type="button" className={s.profileBadge} onClick={() => navigate('/stats')}>
            Open reading stats
          </button>
          <button type="button" className={s.profileBadge} onClick={() => navigate('/series')}>
            Open series shelf
          </button>
          <button type="button" className={s.profileBadge} onClick={() => navigate('/friends')}>
            Open friends' shelves
          </button>
        </div>
      </div>

      <div className={s.letterboxdPanel}>
        <div className={s.panelHeader}>
          <div>
            <h3 id="reading-activity" className={s.panelTitle}>Reading activity</h3>
            <p className={s.panelSubtitle}>Newest first. Long histories load a page at a time.</p>
          </div>
          <div className={s.panelIcon}>
            <Flame size={16} />
          </div>
        </div>
        <div className={s.statusBar} aria-hidden="true">
          {statusSummary.map((item) => {
            const count = item.key === 'read'
              ? summary.read
              : item.key === 'reading'
                ? summary.reading
                : item.key === 'to-read'
                  ? summary.toRead
                  : summary.dnf;
            const width = summary.total > 0 ? `${Math.max((count / summary.total) * 100, count > 0 ? 8 : 0)}%` : '0%';
            return (
              <span
                key={item.key}
                className={s.statusBarSegment}
                style={{ width, background: item.accent }}
              />
            );
          })}
        </div>
        <div className={s.statusSummaryGrid}>
          {statusSummary.map((item) => {
            const count = item.key === 'read'
              ? summary.read
              : item.key === 'reading'
                ? summary.reading
                : item.key === 'to-read'
                  ? summary.toRead
                  : summary.dnf;
            return (
              <div key={item.key} className={s.statusSummaryCard}>
                <span className={s.statusDot} style={{ background: item.accent }} />
                <div className={s.statusSummaryValue}>{count}</div>
                <div className={s.statusSummaryLabel}>{item.label}</div>
              </div>
            );
          })}
        </div>
        {summary.activity.length > 0 && (
          <>
            <ul className={s.activityList} aria-label="Reading history" data-testid="reading-activity-list">
              {summary.activity.slice(0, activityPages * ACTIVITY_PAGE_SIZE).map((book) => {
                const when = book.finishedAt || book.startedAt || book.dateAdded;
                const statusLabel = statusOptions.find((option) => option.value === book.status)?.label ?? book.status;
                return (
                  <li key={book.id} className={s.activityItem}>
                    <div className={s.activityTitle}>{book.title}</div>
                    <div className={s.activityAuthor}>{book.author}</div>
                    <div className={s.activityMeta}>{statusLabel} · {formatLocaleDate(when)}</div>
                  </li>
                );
              })}
            </ul>
            {summary.activity.length > activityPages * ACTIVITY_PAGE_SIZE && (
              <button
                type="button"
                className={s.activityMore}
                aria-label="Show more reading activity"
                onClick={() => setActivityPages((page) => page + 1)}
              >
                Show more
              </button>
            )}
          </>
        )}
        <div className={s.optionRow} style={{ marginTop: '0.85rem' }}>
          <button
            type="button"
            className={s.optBtn}
            onClick={() => navigate('/calendar')}
          >
            <CalendarDays size={16} aria-hidden />
            Open reading calendar
          </button>
        </div>
      </div>

      <div className={s.letterboxdPanel}>
        <div className={s.panelHeader}>
          <div>
            <h3 className={s.panelTitle}>Recent additions</h3>
            <p className={s.panelSubtitle}>Newest books in your library, Letterboxd-card style.</p>
          </div>
        </div>
        {summary.recentBooks.length > 0 ? (
          <div className={s.recentGrid}>
            {summary.recentBooks.map((book) => (
              <article key={book.id} className={s.recentCard}>
                <div className={s.recentCover}>
                  <BookCover
                    coverImg={book.coverImg}
                    title={book.title}
                    author={book.author}
                    alt=""
                    className={s.recentCoverArt}
                  />
                </div>
                <div className={s.recentInfo}>
                  <div className={s.recentTitle}>{book.title}</div>
                  <div className={s.recentAuthor}>{book.author}</div>
                  <div className={s.recentMeta}>
                    {statusOptions.find((option) => option.value === book.status)?.label ?? book.status}
                  </div>
                </div>
              </article>
            ))}
          </div>
        ) : (
          <div className={s.emptyState}>
            Scan a few books to build your profile stats and recent activity.
          </div>
        )}
      </div>

      {scanStats.totalScans > 0 && (
        <div className={s.letterboxdPanel}>
          <div className={s.panelHeader}>
            <div>
              <h3 className={s.panelTitle}>Scan statistics</h3>
              <p className={s.panelSubtitle}>How your scanner has performed across all sessions.</p>
            </div>
            <div className={s.panelIcon}>
              <ScanLine size={16} />
            </div>
          </div>
          <div className={s.scanStatsGrid}>
            <div className={s.scanStatCard}>
              <div className={s.scanStatValue}>{scanStats.totalScans}</div>
              <div className={s.scanStatLabel}>Total scans</div>
            </div>
            <div className={s.scanStatCard}>
              <div className={s.scanStatValue} style={{ color: scanStats.successRate >= 75 ? '#22c55e' : scanStats.successRate >= 50 ? '#f59e0b' : '#ef4444' }}>
                {scanStats.successRate}%
              </div>
              <div className={s.scanStatLabel}>Success rate</div>
            </div>
            <div className={s.scanStatCard}>
              <div className={s.scanStatValue}>{scanStats.barcodeSuccesses}</div>
              <div className={s.scanStatLabel}>Barcode hits</div>
            </div>
            <div className={s.scanStatCard}>
              <div className={s.scanStatValue}>{scanStats.ocrSuccesses}</div>
              <div className={s.scanStatLabel}>OCR hits</div>
            </div>
          </div>
          {scanStats.barcodeSuccesses + scanStats.ocrSuccesses > 0 && (
            <div className={s.methodBar} aria-label={`Scan method split: ${scanStats.barcodeVsOcrRatio}`}>
              <div
                className={s.methodBarBarcode}
                style={{ width: `${Math.round((scanStats.barcodeSuccesses / (scanStats.barcodeSuccesses + scanStats.ocrSuccesses)) * 100)}%` }}
              />
            </div>
          )}
          {scanStats.barcodeSuccesses + scanStats.ocrSuccesses > 0 && (
            <p className={s.methodLabel}>{scanStats.barcodeVsOcrRatio}</p>
          )}
        </div>
      )}
      </>
      )}

      {isMvpMode() && (
        <div className={s.letterboxdPanel}>
          <div className={s.panelHeader}>
            <div>
              <h3 className={s.panelTitle}>Friends</h3>
              <p className={s.panelSubtitle}>Follow a public share link and browse that shelf on this device.</p>
            </div>
          </div>
          <div className={s.profileBadges}>
            <button type="button" className={s.profileBadge} onClick={() => navigate('/friends')}>
              Open friends' shelves
            </button>
          </div>
        </div>
      )}

      {user !== null && (
        <div className={s.syncSection}>
          <h3 id="sync-status" className={s.sectionTitle}>Sync status</h3>
          <div className={s.syncRow}>
            <span>Last synced:</span>
            <span>
              {lastSyncedAt === null
                ? 'Never'
                : (() => {
                    const diffSec = Math.floor((Date.now() - new Date(lastSyncedAt).getTime()) / 1000);
                    if (diffSec < 60) return 'Just now';
                    if (diffSec < 3600) return `${Math.floor(diffSec / 60)} minutes ago`;
                    return formatLocaleDate(lastSyncedAt);
                  })()}
            </span>
          </div>
          {flushing ? (
            <div className={s.syncRow}>
              <span className={s.syncMuted}>Syncing…</span>
            </div>
          ) : pendingChanges > 0 ? (
            <div className={s.syncRow}>
              <span className={s.syncMuted}>{pendingChanges} change{pendingChanges !== 1 ? 's' : ''} pending</span>
            </div>
          ) : null}
          {pendingMutations.length > 0 && (
            <details style={{ fontSize: '0.78rem' }}>
              <summary style={{ cursor: 'pointer' }}>Offline queue ({pendingMutations.length})</summary>
              <ul style={{ listStyle: 'none', padding: '0.4rem 0 0', margin: 0 }}>
                {pendingMutations.slice(-8).map((mutation) => (
                  <li key={mutation.id} style={{ color: 'var(--text-muted)' }}>{mutation.label}</li>
                ))}
              </ul>
            </details>
          )}
          {syncHistory.length > 0 && (
            <details style={{ fontSize: '0.78rem' }}>
              <summary style={{ cursor: 'pointer' }}>Sync history</summary>
              <ul style={{ listStyle: 'none', padding: '0.4rem 0 0', margin: 0 }}>
                {syncHistory.slice(0, 8).map((entry) => (
                  <li key={entry.id} style={{ color: 'var(--text-muted)' }}>
                    {entry.outcome === 'synced' ? 'Synced' : 'Failed'}
                    {' · '}
                    {formatLocaleDateTime(entry.at)}
                    {entry.pendingChanges > 0 ? ` · ${entry.pendingChanges} pending` : ''}
                    {entry.conflictCount > 0 ? ` · ${entry.conflictCount} conflict${entry.conflictCount === 1 ? '' : 's'}` : ''}
                  </li>
                ))}
              </ul>
            </details>
          )}
          {lastSyncFailedAt !== null && (
            <div className={s.syncWarningRow}>
              <span>Sync failed — check your connection</span>
              <button
                type="button"
                className={s.retryBtn}
                onClick={() => window.location.reload()}
              >
                Retry
              </button>
            </div>
          )}
          {hadConflictLastSync && (
            <div className={s.syncWarningRow}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem', flex: 1, minWidth: 0 }}>
                <span>
                  Last sync detected conflicting edits on another device
                  {conflictedBooks.length > 0 ? ` for ${conflictedBooks.length} book${conflictedBooks.length === 1 ? '' : 's'}` : ''}
                  . Last write won.
                </span>
                {conflictedBooks.length > 0 && (
                  <details style={{ fontSize: '0.78rem' }}>
                    <summary style={{ cursor: 'pointer', color: '#f59e0b' }}>
                      Which books?
                    </summary>
                    <ul style={{ listStyle: 'none', padding: '0.4rem 0 0', margin: 0, display: 'flex', flexDirection: 'column', gap: '0.25rem' }}>
                      {conflictedBooks.slice(0, 20).map((book) => {
                        const snapshot = bookConflicts.find((conflict) => conflict.bookId === book.id);
                        return (
                        <li key={book.id} style={{ display: 'flex', justifyContent: 'space-between', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap' }}>
                          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {book.title} <span style={{ color: 'var(--text-muted)' }}>— {book.author}</span>
                          </span>
                          <span style={{ display: 'flex', gap: '0.35rem', flexWrap: 'wrap' }}>
                            {snapshot && (
                              <>
                                <button
                                  type="button"
                                  className={s.retryBtn}
                                  onClick={() => resolveBookConflict(book.id)}
                                >
                                  Keep this device
                                </button>
                                <button
                                  type="button"
                                  className={s.retryBtn}
                                  onClick={() => {
                                    const { id, ...remote } = snapshot.remote;
                                    updateBook(id, remote);
                                    resolveBookConflict(book.id);
                                    toast('Kept the other device copy', 'success');
                                  }}
                                >
                                  Use other device
                                </button>
                              </>
                            )}
                            <button
                              type="button"
                              className={s.retryBtn}
                              onClick={() => navigate(`/library?isbn=${encodeURIComponent(book.isbn)}`)}
                            >
                              Open
                            </button>
                          </span>
                        </li>
                        );
                      })}
                      {conflictedBooks.length > 20 && (
                        <li style={{ color: 'var(--text-muted)' }}>
                          + {conflictedBooks.length - 20} more…
                        </li>
                      )}
                    </ul>
                  </details>
                )}
              </div>
              <button
                type="button"
                className={s.retryBtn}
                onClick={() => markConflict(false)}
                style={{ alignSelf: 'flex-start' }}
              >
                Dismiss
              </button>
            </div>
          )}
          {lastGoodSnapshot !== null && (
            <div className={s.syncRow}>
              <button
                type="button"
                className={s.optBtn}
                onClick={() => {
                  try {
                    const parsed = JSON.parse(lastGoodSnapshot) as import('../types.ts').BookEntry[];
                    useBookStore.getState().setBooks(parsed);
                    clearSnapshot();
                    toast('Library restored from snapshot', 'success');
                  } catch {
                    toast('Failed to restore snapshot', 'error');
                  }
                }}
              >
                Restore from snapshot
                {lastGoodSnapshotAt !== null && (
                  <span style={{ fontWeight: 400, color: 'var(--text-muted)', marginLeft: '0.25rem' }}>
                    (taken {formatLocaleDateTime(lastGoodSnapshotAt)})
                  </span>
                )}
              </button>
            </div>
          )}
        </div>
      )}


      <div className={s.section}>
        <h3 className={s.sectionTitle}>Cloud account & deletion</h3>
        <p className={s.sectionHint}>
          Use Sign out on this page to stop syncing on this device. When you are signed in, Delete account in the danger zone removes this account and its cloud library after you confirm. Export anything you want to keep first.
          {SUPPORT_EMAIL_ENV ? (
            <>
              {' '}If deletion is unavailable, contact
              {' '}
              <a href={`mailto:${SUPPORT_EMAIL_ENV}`} className={s.inlineSupportLink}>
                {SUPPORT_EMAIL_ENV}
              </a>
              .
            </>
          ) : (
            ' If deletion is unavailable, contact the site operator.'
          )}
        </p>
      </div>

      <div className={s.section}>
        <h3 id="library-data" className={s.sectionTitle}>Library data & sharing</h3>
        <p className={s.sectionHint}>Import, export, backups, and a link that opens your library in the browser.</p>
        <div className={s.optionRow}>
          <button
            type="button"
            className={s.optBtn}
            onClick={() => navigate('/data')}
          >
            <Database size={16} aria-hidden />
            Import & export
          </button>
          <button
            type="button"
            className={s.optBtn}
            onClick={() => navigate('/data#catalog-import')}
          >
            <Upload size={16} aria-hidden />
            Import from Goodreads or StoryGraph
          </button>
          <LibraryExportButtons books={books} shelves={shelves} className={s.optBtn} showIcon />
          <button
            type="button"
            className={s.optBtn}
            onClick={async () => {
              const url = `${getShareBaseUrl()}/library`;
              try {
                await navigator.clipboard.writeText(url);
                toast('Library link copied', 'success');
              } catch {
                toast('Could not copy link', 'error');
              }
            }}
          >
            <Share2 size={16} aria-hidden />
            Copy library link
          </button>
          <button
            type="button"
            className={s.optBtn}
            onClick={() => {
              const json = exportAccountSnapshot(books, shelves, preferences);
              const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
              const u = URL.createObjectURL(blob);
              const a = document.createElement('a');
              const date = new Date().toISOString().slice(0, 10);
              a.href = u;
              a.download = `spinescanner_account_${date}.json`;
              a.click();
              URL.revokeObjectURL(u);
              recordBackupExport('json');
              toast('Account data downloaded', 'success');
            }}
          >
            <Download size={16} aria-hidden />
            Download my data (JSON)
          </button>
        </div>
      </div>

      <div className={s.section}>
        <h3 id="support" className={s.sectionTitle}>Support</h3>
        <p className={s.sectionHint}>
          Download a diagnostics bundle to help report issues. The file includes your book count, preferences, recent analytics events, and app storage — passwords, tokens, and keys are excluded.
        </p>
        <dl className={s.diagnostics}>
          <dt>Release</dt>
          <dd>{appRelease || 'Not set'}</dd>
          <dt>Environment</dt>
          <dd>{appEnvironment || 'Not set'}</dd>
        </dl>
        <button
          type="button"
          className={s.optBtn}
          onClick={() => {
            downloadDiagnosticsBundle(books, preferences, analyticsEvents);
            toast('Diagnostics downloaded', 'success');
          }}
        >
          <Bug size={16} aria-hidden />
          Download diagnostics
        </button>
      </div>

      <div className={s.section}>
        <h3 id="privacy" className={s.sectionTitle}>
          <ShieldCheck size={14} style={{ verticalAlign: 'middle', marginRight: 4 }} aria-hidden />
          Privacy
        </h3>
        <button
          type="button"
          onClick={() => updatePreferences({ analyticsOptIn: !preferences.analyticsOptIn })}
          className={`${s.toggleRow} ${preferences.analyticsOptIn ? s.toggleRowActive : ''}`}
          aria-pressed={preferences.analyticsOptIn}
        >
          <BarChart3 size={18} />
          <div className={s.toggleLabel}>
            <span>Anonymous usage analytics</span>
            <span className={s.toggleHint}>
              Help improve SpineScanner by sharing anonymized usage data. No book content is collected. You can turn this off any time.
            </span>
          </div>
          {preferences.analyticsOptIn && <CheckCircle size={18} className={s.check} />}
        </button>
      </div>

      {!isMvpMode() && (
      <div className={s.section}>
        <h3 id="reading-goals" className={s.sectionTitle}>
          <Target size={18} style={{ verticalAlign: 'middle', marginRight: 6 }} aria-hidden />
          Reading goals ({new Date().getFullYear()})
        </h3>
        <p className={s.sectionHint}>Optional targets for books and pages finished this calendar year. Shown on Home when set.</p>
        <div className={s.field}>
          <label className={s.label} htmlFor="goal-books">Books finished (year)</label>
          <input
            id="goal-books"
            className={s.textInput}
            type="number"
            min={0}
            inputMode="numeric"
            placeholder="Off"
            value={preferences.readingGoalBooksPerYear ?? ''}
            onChange={(e) => {
              const v = e.target.value;
              updatePreferences({ readingGoalBooksPerYear: v === '' ? null : Math.max(0, parseInt(v, 10) || 0) });
            }}
          />
        </div>
        <div className={s.field}>
          <label className={s.label} htmlFor="goal-pages">Pages finished (year)</label>
          <input
            id="goal-pages"
            className={s.textInput}
            type="number"
            min={0}
            inputMode="numeric"
            placeholder="Off"
            value={preferences.readingGoalPagesPerYear ?? ''}
            onChange={(e) => {
              const v = e.target.value;
              updatePreferences({ readingGoalPagesPerYear: v === '' ? null : Math.max(0, parseInt(v, 10) || 0) });
            }}
          />
        </div>
      </div>
      )}

      <div className={s.section}>
        <h3 id="theme" className={s.sectionTitle}>Theme</h3>
        <div className={s.optionRow}>
          {themeOptions.map((opt) => (
            <button
              key={opt.value}
              type="button"
              onClick={() => { updatePreferences({ theme: opt.value }); setTheme(opt.value); }}
              className={`${s.optBtn} ${preferences.theme === opt.value ? s.optBtnActive : ''}`}
              aria-pressed={preferences.theme === opt.value}
            >
              {opt.icon}
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {!isMvpMode() && (
      <>
      <div className={s.section}>
        <h3 id="library-defaults" className={s.sectionTitle}>Library defaults</h3>
        <div className={s.field}>
          <label className={s.label}>Sort by</label>
          <div className={s.optionRow}>
            {sortOptions.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => updatePreferences({ librarySortBy: opt.value })}
                className={`${s.optBtn} ${s.optBtnSmall} ${preferences.librarySortBy === opt.value ? s.optBtnActive : ''}`}
                aria-pressed={preferences.librarySortBy === opt.value}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
        <div className={s.field}>
          <label className={s.label}>Sort order</label>
          <button
            type="button"
            onClick={() => updatePreferences({ librarySortAsc: !preferences.librarySortAsc })}
            className={`${s.optBtn} ${s.optBtnSmall}`}
          >
            <ArrowUpDown size={14} />
            {preferences.librarySortAsc ? 'A to Z' : 'Z to A'}
          </button>
        </div>
        <div className={s.field}>
          <label className={s.label}>Default view</label>
          <div className={s.optionRow}>
            {viewOptions.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => updatePreferences({ libraryViewMode: opt.value })}
                className={`${s.optBtn} ${preferences.libraryViewMode === opt.value ? s.optBtnActive : ''}`}
                aria-pressed={preferences.libraryViewMode === opt.value}
              >
                {opt.icon}
                {opt.label}
              </button>
            ))}
          </div>
        </div>
        <div className={s.field}>
          <label className={s.label}>Default status filter</label>
          <div className={s.optionRow}>
            {statusOptions.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => updatePreferences({ libraryStatusFilter: opt.value })}
                className={`${s.optBtn} ${s.optBtnSmall} ${preferences.libraryStatusFilter === opt.value ? s.optBtnActive : ''}`}
                aria-pressed={preferences.libraryStatusFilter === opt.value}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className={s.section}>
        <h3 id="scanner-settings" className={s.sectionTitle}>Scanner</h3>
        <button
          type="button"
          onClick={() => updatePreferences({ batchModeDefault: !preferences.batchModeDefault })}
          className={`${s.toggleRow} ${preferences.batchModeDefault ? s.toggleRowActive : ''}`}
        >
          <Layers size={18} />
          <div className={s.toggleLabel}>
            <span>Start in batch mode</span>
            <span className={s.toggleHint}>Stay on scanner after each add</span>
          </div>
          {preferences.batchModeDefault && <CheckCircle size={18} className={s.check} />}
        </button>
        <button
          type="button"
          onClick={() => updatePreferences({ warnOnDuplicateIsbn: !preferences.warnOnDuplicateIsbn })}
          className={`${s.toggleRow} ${preferences.warnOnDuplicateIsbn ? s.toggleRowActive : ''}`}
        >
          <BookOpen size={18} />
          <div className={s.toggleLabel}>
            <span>Warn on duplicate ISBN</span>
            <span className={s.toggleHint}>Turn off only if you intentionally keep multiple copies</span>
          </div>
          {preferences.warnOnDuplicateIsbn && <CheckCircle size={18} className={s.check} />}
        </button>
      </div>

      <div className={s.section}>
        <h3 id="library-shortcuts" className={s.sectionTitle}>Library shortcuts</h3>
        <button
          type="button"
          onClick={() => updatePreferences({ showStatsDefault: !preferences.showStatsDefault })}
          className={`${s.toggleRow} ${preferences.showStatsDefault ? s.toggleRowActive : ''}`}
        >
          <BarChart3 size={18} />
          <div className={s.toggleLabel}>
            <span>Show stats by default</span>
          </div>
          {preferences.showStatsDefault && <CheckCircle size={18} className={s.check} />}
        </button>
        <button
          type="button"
          onClick={() => updatePreferences({ showShelvesDefault: !preferences.showShelvesDefault })}
          className={`${s.toggleRow} ${preferences.showShelvesDefault ? s.toggleRowActive : ''}`}
        >
          <Tag size={18} />
          <div className={s.toggleLabel}>
            <span>Show shelves by default</span>
          </div>
          {preferences.showShelvesDefault && <CheckCircle size={18} className={s.check} />}
        </button>
        <button
          type="button"
          onClick={() => updatePreferences({ onboardingCompleted: false })}
          className={s.toggleRow}
        >
          <Bookmark size={18} />
          <div className={s.toggleLabel}>
            <span>Replay first-run tour</span>
            <span className={s.toggleHint}>Show the onboarding checklist again on next visit</span>
          </div>
        </button>
      </div>
      </>
      )}

      <div className={`${s.section} ${s.dangerZone}`} id="danger-zone">
        <h3 className={s.sectionTitle}>Danger zone</h3>
        <p className={s.sectionHint}>
          Clear all local data removes books, shelves, preferences, and sync state from this browser only. It does not delete a cloud account. Download a JSON backup first if you want to keep a copy.
        </p>
        <button
          type="button"
          className={s.dangerOutlineBtn}
          onClick={async () => {
            const ok = await confirm({
              title: 'Clear all local data?',
              message: 'This removes your library and settings from this browser. It does not delete your cloud account. This cannot be undone.',
              confirmLabel: 'Clear local data',
              danger: true,
            });
            if (!ok) return;
            const { clearLocalAppData } = await import('../utils/clearLocalAppData.ts');
            clearLocalAppData();
            toast('Local data cleared', 'success');
          }}
        >
          <Eraser size={16} aria-hidden />
          Clear all local data
        </button>
        <p className={s.sectionHint}>
          Delete all my data does the same on this device. When you are signed in, it also deletes your cloud library, want-to-read list, and share links, then signs you out.
        </p>
        <button
          type="button"
          className={s.dangerOutlineBtn}
          onClick={async () => {
            const ok = await confirm({
              title: 'Delete all your data?',
              message:
                "This permanently deletes your entire library, shelves, want-to-read list, share links, preferences, and analytics from this device. If you're signed in, your cloud data will also be deleted. This cannot be undone.",
              confirmLabel: 'Delete all my data',
              danger: true,
            });
            if (!ok) return;

            const signedIn = user !== null;
            if (signedIn && user) {
              const { deleteAllCloudData } = await import('../lib/syncBooks.ts');
              await deleteAllCloudData(user.id);
            }

            const { clearLocalAppData } = await import('../utils/clearLocalAppData.ts');
            clearLocalAppData();

            if (signedIn) {
              await useAuthStore.getState().signOut();
            }

            toast('All data deleted', 'success');
            setTimeout(() => window.location.reload(), 1500);
          }}
        >
          <Trash2 size={16} aria-hidden />
          Delete all my data
        </button>
        {user !== null && (
          <>
            <p className={s.sectionHint}>
              Delete account permanently removes this signed-in account and its cloud library, want-to-read list, share links, and profile. This device then clears that account’s local copy and signs you out. Another account cannot be deleted from here.
            </p>
            <button
              type="button"
              className={s.dangerOutlineBtn}
              onClick={async () => {
                const accountId = user.id;
                const ok = await confirm({
                  title: 'Delete this account?',
                  message:
                    'This permanently deletes your signed-in account and its cloud data. This device will clear that account’s local library and sign you out. This cannot be undone.',
                  confirmLabel: 'Delete my account',
                  danger: true,
                });
                if (!ok) return;

                if (useAuthStore.getState().user?.id !== accountId) {
                  toast('The signed-in account changed. Confirm deletion again. Your account was not deleted.', 'error');
                  return;
                }

                const { deleteOwnAccount } = await import('../lib/deleteOwnAccount.ts');
                const result = await deleteOwnAccount(accountId);
                if (!result.ok) {
                  toast(result.message, 'error');
                  return;
                }

                const { clearDeletedAccountLocalData } = await import('../utils/clearDeletedAccountLocalData.ts');
                clearDeletedAccountLocalData(accountId);
                await useAuthStore.getState().signOut();
                toast('Account deleted', 'success');
                setTimeout(() => window.location.reload(), 1500);
              }}
            >
              <Trash2 size={16} aria-hidden />
              Delete account
            </button>
          </>
        )}
      </div>

    </div>
  );

  if (inline) {
    return (
      <>
        <section aria-labelledby="profile-settings-title">{content}</section>
        <ChangelogModal open={changelogOpen} onClose={() => setChangelogOpen(false)} />
      </>
    );
  }

  return (
    <>
      <div className={s.overlay} role="dialog" aria-modal="true" aria-labelledby="profile-settings-title"
        onClick={(e) => e.target === e.currentTarget && onClose?.()}>
        {content}
      </div>
      <ChangelogModal open={changelogOpen} onClose={() => setChangelogOpen(false)} />
    </>
  );
};

export default ProfileSettings;
