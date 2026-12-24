import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { BookOpen, Library, ScanLine, Flame, Clock, Target, Cloud, Inbox, BarChart3, Download, Share2, CalendarDays } from 'lucide-react';
import { useBookStore } from '../store/useBookStore.ts';
import { useProfileStore } from '../store/useProfileStore.ts';
import { useAuthStore } from '../store/useAuthStore.ts';
import { useSyncQueue } from '../store/useSyncQueue.ts';
import { loadRecommendations, peekRecommendations } from '../recommendations/engine.ts';
import { countsTowardShelf } from '../recommendations/rank.ts';
import type { BookRecommendation } from '../recommendations/types.ts';
import { getLibraryInsights } from '../utils/bookPresentation.ts';
import BookCover from './BookCover.tsx';
import { formatLocaleDate } from '../utils/formatDate.ts';
import { formatRelativeTime } from '../utils/formatRelativeTime.ts';
import { pluralize } from '../utils/plural.ts';
import BackupReminder from './BackupReminder.tsx';
import ReadNextFromShelf from './ReadNextFromShelf.tsx';
import ReadingPersonaCard from './ReadingPersonaCard.tsx';
import { formatLoanDue, isLoanDueSoon, isLoanOverdue, isOnLoan } from '../utils/loans.ts';
import { getYearInBooksStats, type YearInBooksStats } from '../sharing/yearInBooks.ts';
import {
  canShareImageFiles,
  renderYearInBooksPng,
  shareOrDownloadYearCard,
  yearCardShareDetails,
} from '../sharing/yearInBooksImage.ts';
import type { BookEntry } from '../types.ts';
import layout from './ReadingLayout.module.css';
import s from './HomeFeed.module.css';

const statusLabel: Record<BookEntry['status'], string> = {
  'to-read': 'Want to read',
  reading: 'Reading',
  read: 'Finished',
  dnf: 'DNF',
};

/** Identity of the pixels. A matching key means the painted PNG can be shared immediately. */
function yearCardImageKey(stats: YearInBooksStats): string {
  return JSON.stringify([
    stats.currentYear,
    stats.booksRead,
    stats.totalPages,
    stats.avgPages,
    stats.busiestMonth,
    stats.coverSrcs,
  ]);
}

function formatAdded(dateIso: string): string {
  const d = new Date(dateIso);
  const now = new Date();
  const diff = now.getTime() - d.getTime();
  const days = Math.floor(diff / 86400000);
  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  if (days < 7) return `${days} days ago`;
  return formatLocaleDate(d, { month: 'short', day: 'numeric' });
}

export default function HomeFeed() {
  const navigate = useNavigate();
  const books = useBookStore((state) => state.books);
  const shelves = useBookStore((state) => state.shelves);
  const { preferences } = useProfileStore();
  const user = useAuthStore((state) => state.user);
  const pendingChanges = useSyncQueue((state) => state.pendingChanges);
  const lastSyncedAt = useSyncQueue((state) => state.lastSyncedAt);
  const insights = useMemo(() => getLibraryInsights(books), [books]);

  const sortedRecent = useMemo(
    () => [...books].sort((a, b) => b.dateAdded.localeCompare(a.dateAdded)),
    [books],
  );

  const activity = useMemo(() => {
    const reading = sortedRecent.filter((book) => book.status === 'reading');
    const rest = sortedRecent.filter((book) => book.status !== 'reading');
    const items = [...reading, ...rest].slice(0, 4);
    return { items, hidden: sortedRecent.length - items.length };
  }, [sortedRecent]);

  const strip = sortedRecent.slice(0, 12);

  const bookGoal = preferences.readingGoalBooksPerYear;
  const pageGoal = preferences.readingGoalPagesPerYear;
  const showBookGoal = bookGoal != null && bookGoal > 0;
  const showPageGoal = pageGoal != null && pageGoal > 0;
  const bookGoalTarget = showBookGoal ? bookGoal : 0;
  const pageGoalTarget = showPageGoal ? pageGoal : 0;
  const bookGoalPct = showBookGoal ? Math.min(100, Math.round((insights.finishedThisYear / bookGoalTarget) * 100)) : 0;
  const pageGoalPct = showPageGoal ? Math.min(100, Math.round((insights.pagesReadThisYear / pageGoalTarget) * 100)) : 0;

  const currentStreak = preferences.currentStreak ?? 0;
  const longestStreak = preferences.longestStreak ?? 0;

  interface SeriesSummary {
    name: string;
    owned: number;
    read: number;
  }

  const topSeries = useMemo((): SeriesSummary | null => {
    const map = new Map<string, SeriesSummary>();
    for (const b of books) {
      if (!b.seriesName) continue;
      const key = b.seriesName;
      const entry = map.get(key) ?? { name: key, owned: 0, read: 0 };
      entry.owned += 1;
      if (b.status === 'read') entry.read += 1;
      map.set(key, entry);
    }
    let best: SeriesSummary | null = null;
    for (const s of map.values()) {
      if (s.owned < 2) continue;
      if (s.read >= s.owned) continue;
      if (!best || s.owned > best.owned) best = s;
    }
    return best;
  }, [books]);

  const yearStats = useMemo(() => getYearInBooksStats(books), [books]);
  const yearImageKey = useMemo(() => yearCardImageKey(yearStats), [yearStats]);
  const [sharingYear, setSharingYear] = useState(false);
  const [yearShareNote, setYearShareNote] = useState('');
  const sharingYearRef = useRef(false);
  const readyImageRef = useRef<{ key: string; blob: Blob } | null>(null);
  const pendingImageRef = useRef<{ key: string; promise: Promise<Blob> } | null>(null);
  const canShareYear = canShareImageFiles();

  const requestYearImage = useCallback(() => {
    const ready = readyImageRef.current;
    if (ready?.key === yearImageKey) return Promise.resolve(ready.blob);
    const pending = pendingImageRef.current;
    if (pending?.key === yearImageKey) return pending.promise;
    const key = yearImageKey;
    const slot: { promise?: Promise<Blob> } = {};
    slot.promise = renderYearInBooksPng(yearStats).then((image) => {
      if (pendingImageRef.current?.promise === slot.promise) {
        readyImageRef.current = { key, blob: image.blob };
        pendingImageRef.current = null;
      }
      return image.blob;
    }, (error: unknown) => {
      if (pendingImageRef.current?.promise === slot.promise) pendingImageRef.current = null;
      throw error;
    });
    const promise = slot.promise;
    pendingImageRef.current = { key, promise };
    return promise;
  }, [yearImageKey, yearStats]);

  useEffect(() => {
    if (yearStats.booksRead <= 0) return undefined;
    void requestYearImage().catch(() => undefined);
    return undefined;
  }, [requestYearImage, yearStats.booksRead]);

  function applyShareOutcome(outcome: Awaited<ReturnType<typeof shareOrDownloadYearCard>>) {
    if (outcome === 'shared') setYearShareNote('Shared from this device.');
    else if (outcome === 'downloaded') setYearShareNote('Image downloaded.');
    else if (outcome === 'needs-gesture') setYearShareNote('Image ready. Tap Share image again.');
  }

  function shareYearCard() {
    if (sharingYearRef.current) return;
    const details = yearCardShareDetails(yearStats);
    const ready = readyImageRef.current;
    if (ready?.key === yearImageKey) {
      sharingYearRef.current = true;
      setSharingYear(true);
      setYearShareNote('');
      // Share must start in this tap. The blob is already painted, so this does not wait.
      void shareOrDownloadYearCard(ready.blob, details.filename, details).then((outcome) => {
        applyShareOutcome(outcome);
      }).catch(() => {
        setYearShareNote('Could not create the image.');
      }).finally(() => {
        sharingYearRef.current = false;
        setSharingYear(false);
      });
      return;
    }

    sharingYearRef.current = true;
    setSharingYear(true);
    setYearShareNote('');
    void requestYearImage().then(async (blob) => {
      const outcome = await shareOrDownloadYearCard(blob, details.filename, details);
      applyShareOutcome(outcome);
    }).catch(() => {
      setYearShareNote('Could not create the image.');
    }).finally(() => {
      sharingYearRef.current = false;
      setSharingYear(false);
    });
  }

  const dueLoans = useMemo(
    () => books.filter((book) => isLoanDueSoon(book)).sort((a, b) => (a.loan?.dueAt ?? '').localeCompare(b.loan?.dueAt ?? '')),
    [books],
  );
  const lentCount = useMemo(() => books.filter(isOnLoan).length, [books]);
  const overdueCount = useMemo(() => books.filter((book) => isLoanOverdue(book)).length, [books]);

  const peekedSuggestions = useMemo(
    () => (peekRecommendations(books, Date.now(), shelves)?.recommendations ?? []).slice(0, 5),
    [books, shelves],
  );
  const [loadedSuggestions, setLoadedSuggestions] = useState<BookRecommendation[] | null>(null);
  useEffect(() => {
    if (!books.some(countsTowardShelf)) return undefined;
    let cancelled = false;
    void loadRecommendations(books, { shelves }).then((result) => {
      if (cancelled) return;
      const next = result.recommendations.slice(0, 5);
      const peekIds = (peekRecommendations(books, Date.now(), shelves)?.recommendations ?? []).slice(0, 5).map((item) => item.id).join('\n');
      if (next.map((item) => item.id).join('\n') === peekIds) return;
      setLoadedSuggestions(next);
    });
    return () => {
      cancelled = true;
    };
  }, [books, shelves]);
  const unownedSuggestions = loadedSuggestions ?? peekedSuggestions;

  const empty = books.length === 0;
  const top = (
    <>
      <header className={layout.header}>
        <h1 className={layout.title}>Reading</h1>
        {empty && (
          <div className={s.empty} role="region" aria-label="Empty library">
            <svg viewBox="0 0 116 80" width="116" height="80" aria-hidden="true">
              <rect x="8" y="12" width="17" height="61" rx="2" fill="var(--gold)" />
              <path d="M12 20h9M12 24h9M12 66h9" stroke="var(--on-gold)" strokeWidth="2" />
              <rect x="29" y="25" width="12" height="48" rx="2" fill="var(--text-main)" />
              <rect x="45" y="5" width="19" height="68" rx="2" fill="var(--accent-blue)" />
              <path d="M49 15h11M49 62h11M49 66h11" stroke="var(--body-bg-color)" strokeWidth="2" />
              <g transform="rotate(-20 90 72)">
                <rect x="90" y="10" width="16" height="62" rx="2" stroke="currentColor" strokeWidth="2" fill="none" />
                <path d="M94 18h8M94 64h8" stroke="currentColor" strokeWidth="2" />
              </g>
              <path d="M1 76h114" stroke="currentColor" strokeWidth="2" />
            </svg>
            <div>
              <h2 className={layout.heading}>Your shelf is empty.</h2>
              <p className={layout.lede}>Scan a row of spines or start with one book.</p>
            </div>
          </div>
        )}
        <div className={layout.actions}>
          <button type="button" className={layout.primary} onClick={() => navigate('/scan?mode=shelf', { state: { returnOnShelfExit: true } })}>
            <Library size={18} aria-hidden />
            Live shelf
          </button>
          <button type="button" className={layout.secondary} onClick={() => navigate('/scan')}>
            <ScanLine size={18} aria-hidden />
            {empty ? (
              <>Single book<span className="sr-only"> · Start scanning</span></>
            ) : 'Add books'}
          </button>
        </div>
        {empty ? (
          <div className={s.shortcuts}>
            <button type="button" className={layout.link} onClick={() => navigate('/scan?focus=isbn')}>
              Type an ISBN
            </button>
            <button type="button" className={layout.link} onClick={() => navigate('/data#catalog-import')}>
              Import from Goodreads or StoryGraph
            </button>
            <button type="button" className={layout.link} onClick={() => navigate('/calendar')}>
              <CalendarDays size={18} aria-hidden />
              Reading calendar
            </button>
            <button type="button" className={layout.link} onClick={() => navigate('/friends')}>
              Friends
            </button>
          </div>
        ) : (
          <div className={s.shortcuts}>
            <button type="button" className={layout.link} onClick={() => navigate('/library')}>
              Open library
            </button>
            <button type="button" className={layout.link} onClick={() => navigate('/stats')}>
              Reading stats
            </button>
            <button type="button" className={layout.link} onClick={() => navigate('/series')}>
              Series shelf
            </button>
            <button type="button" className={layout.link} onClick={() => navigate('/friends')}>
              Friends
            </button>
          </div>
        )}
      </header>
      {user && (pendingChanges > 0 || lastSyncedAt) && (
        <div className={s.syncStrip} aria-live="polite">
          <Cloud size={16} className={s.syncIcon} aria-hidden />
          <span>
            {pendingChanges > 0
              ? `${pendingChanges} local change${pendingChanges === 1 ? '' : 's'} waiting to sync`
              : lastSyncedAt
                ? `Last synced ${formatRelativeTime(lastSyncedAt)}`
                : 'Cloud sync ready'}
          </span>
        </div>
      )}
      {currentStreak >= 1 && (
        <section className={s.streak} aria-label="Reading streak">
          <div className={s.streakMain}>
            <Flame aria-hidden size={20} />
            <div className={s.streakInfo}>
              <span className={s.streakValue}>{currentStreak}-day streak</span>
              {longestStreak > currentStreak && (
                <span className={s.streakBest}>Best: {longestStreak} days</span>
              )}
            </div>
          </div>
        </section>
      )}
    </>
  );

  if (empty) {
    return (
      <div className={layout.page}>
        {top}
        <ReadingPersonaCard books={books} shelves={shelves} />
      </div>
    );
  }

  return (
    <div className={layout.page}>
      {top}
      <section className={s.stats} aria-label="Library snapshot">
        <div className={s.stat}>
          <span className={s.statValue}>{insights.totalBooks}</span>
          <span className={s.statLabel}>Books</span>
        </div>
        <div className={s.stat}>
          <span className={s.statValue}>{insights.readingCount}</span>
          <span className={s.statLabel}>Reading</span>
        </div>
        <div className={s.stat}>
          <span className={s.statValue}>{insights.completionRate}%</span>
          <span className={s.statLabel}>Done</span>
        </div>
      </section>
      {insights.reviewCount > 0 && (
        <div className={s.reviewBanner}>
          <Inbox size={18} aria-hidden />
          <div className={s.reviewBannerBody}>
            <strong>Review queue</strong>
            <span>
              {insights.reviewCount === 1
                ? '1 book needs a quick metadata check.'
                : `${pluralize(insights.reviewCount, 'book')} need a quick metadata check.`}
            </span>
          </div>
          <button type="button" className={layout.secondary} onClick={() => navigate('/library?review=1')}>
            Open queue
          </button>
        </div>
      )}
      <BackupReminder />
      <section className={layout.section} aria-label="Activity">
        <div className={s.sectionHead}>
          <BookOpen size={16} aria-hidden />
          <h2 className={layout.heading}>Reading activity</h2>
        </div>
        <ul className={s.feedList}>
          {activity.items.map((book) => (
              <li key={book.id}>
                <button
                  type="button"
                  className={s.feedCard}
                  onClick={() => navigate(`/library?isbn=${encodeURIComponent(book.isbn)}`)}
                >
                  <BookCover
                    coverImg={book.coverImg}
                    title={book.title}
                    author={book.author}
                    alt=""
                    className={s.feedCover}
                    loading="lazy"
                    decoding="async"
                  />
                  <div className={s.feedBody}>
                    <span className={s.badge}>
                      {statusLabel[book.status]}
                    </span>
                    <h3 className={s.feedTitle}>{book.title}</h3>
                    <p className={s.feedAuthor}>{book.author}</p>
                    <p className={s.feedMeta}>Added {formatAdded(book.dateAdded)}</p>
                  </div>
                </button>
              </li>
            ))}
        </ul>
        {activity.hidden > 0 && (
          <button type="button" className={layout.link} onClick={() => navigate('/library')}>
            See all {pluralize(books.length, 'book')} in your library
          </button>
        )}
      </section>
      {strip.length > 0 && (
        <section className={layout.section} aria-label="Recently added">
          <div className={s.sectionHead}>
            <Clock size={16} aria-hidden />
            <h2 className={layout.heading}>Recently added</h2>
          </div>
          <ul className={s.storiesRow}>
            {strip.map((book) => (
              <li key={book.id}>
              <button
                type="button"
                className={s.storyBook}
                onClick={() => navigate(`/library?isbn=${encodeURIComponent(book.isbn)}`)}
              >
                  <BookCover
                    coverImg={book.coverImg}
                    title={book.title}
                    author={book.author}
                    alt=""
                    className={s.storyImg}
                    loading="lazy"
                    decoding="async"
                  />
                <span className={s.storyCaption}>{book.title}</span>
              </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {(dueLoans.length > 0 || lentCount > 0) && (
        <section className={layout.section} aria-label="Lent out">
          <div className={s.sectionHead}>
            <h2 className={layout.heading}>Lent out</h2>
          </div>
          <p className={layout.lede}>
            {pluralize(lentCount, 'book')} with someone else
            {overdueCount > 0
              ? `, ${overdueCount} overdue.`
              : dueLoans.length > 0
                ? `, ${dueLoans.length} due soon.`
                : '.'}
          </p>
          {dueLoans.length > 0 && (
            <ul className={s.suggestionList}>
              {dueLoans.slice(0, 4).map((book) => (
                <li key={book.id}>
                  <button
                    type="button"
                    className={s.suggestionCard}
                    onClick={() => navigate(`/library?isbn=${encodeURIComponent(book.isbn)}`)}
                  >
                    <div>
                      <span className={s.suggestionReason}>{formatLoanDue(book)} · {book.loan?.borrowerName || book.lentTo}</span>
                      <span className={s.suggestionTitle}>{book.title}</span>
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          )}
          <button type="button" className={layout.link} onClick={() => navigate('/library?lent=1')}>
            View lent books
          </button>
        </section>
      )}
      <section className={layout.section} aria-label="Reading calendar">
        <div className={s.discoverTop}>
          <div className={s.discoverBody}>
            <h2 className={layout.heading}>Reading calendar</h2>
            <span>Browse your reading sessions and finished books by month.</span>
          </div>
          <button type="button" className={layout.secondary} onClick={() => navigate('/calendar')}>
            Open calendar
          </button>
        </div>
      </section>
      <ReadNextFromShelf onOpenBook={(book) => navigate(`/library?isbn=${encodeURIComponent(book.isbn)}`)} />
      {books.some(countsTowardShelf) && (
        <section className={layout.section} aria-label="Recommended for your shelves">
          <div className={s.discoverTop}>
            <div className={s.discoverBody}>
              <h2 className={layout.heading}>Recommended for your shelves</h2>
              <span>Discover new books from your favorite authors and shelves.</span>
            </div>
            <button type="button" className={layout.secondary} onClick={() => navigate('/recommendations')}>
              See recommendations
            </button>
          </div>
          {unownedSuggestions.length > 0 && (
            <ul className={s.suggestionList}>
              {unownedSuggestions.map((suggestion) => (
                <li key={suggestion.id}>
                  <button
                    type="button"
                    className={s.suggestionCard}
                    onClick={() => navigate('/recommendations')}
                  >
                    <BookCover coverImg={suggestion.coverImg} title={suggestion.title} author={suggestion.author} alt="" className={s.suggestionCover} loading="lazy" decoding="async" />
                    <div>
                      <span className={s.suggestionReason}>{suggestion.reason}</span>
                      <span className={s.suggestionTitle}>{suggestion.title}</span>
                      <span className={s.suggestionAuthor}>{suggestion.author}</span>
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
      {(showBookGoal || showPageGoal) && (
        <section className={layout.section} aria-label="Reading goals this year">
          <div className={s.sectionHead}>
            <Target size={16} aria-hidden />
            <h2 className={layout.heading}>{new Date().getFullYear()} goals</h2>
          </div>
          {showBookGoal && (
            <div className={s.goalRow}>
              <div className={s.goalMeta}>
                <span>Books finished</span>
                <span>
                  {insights.finishedThisYear} / {bookGoalTarget}
                </span>
              </div>
              <div className={s.goalTrack} role="progressbar" aria-valuenow={bookGoalPct} aria-valuemin={0} aria-valuemax={100} aria-label={`Books finished this year, ${insights.finishedThisYear} of ${bookGoalTarget}`}>
                <span className={s.goalFill} style={{ width: `${bookGoalPct}%` }} />
              </div>
            </div>
          )}
          {showPageGoal && (
            <div className={s.goalRow}>
              <div className={s.goalMeta}>
                <span>Pages finished</span>
                <span>
                  {insights.pagesReadThisYear.toLocaleString()} / {pageGoalTarget.toLocaleString()}
                </span>
              </div>
              <div className={s.goalTrack} role="progressbar" aria-valuenow={pageGoalPct} aria-valuemin={0} aria-valuemax={100} aria-label={`Pages finished this year, ${insights.pagesReadThisYear} of ${pageGoalTarget}`}>
                <span className={s.goalFill} style={{ width: `${pageGoalPct}%` }} />
              </div>
            </div>
          )}
          <button type="button" className={layout.link} onClick={() => navigate('/profile')}>
            Adjust goals in profile
          </button>
        </section>
      )}
      {topSeries && (
        <section className={layout.section} aria-label="Continue a series">
          <div className={s.sectionHead}>
            <h2 className={layout.heading}>Continue a series</h2>
          </div>
          <strong className={s.seriesName}>{topSeries.name}</strong>
          <div className={s.goalRow}>
            <div className={s.goalMeta}>
              <span>{topSeries.read} of {pluralize(topSeries.owned, 'book')} read</span>
            </div>
            <div
              className={s.goalTrack}
              role="progressbar"
              aria-valuenow={Math.round((topSeries.read / topSeries.owned) * 100)}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label={`${topSeries.name}, ${topSeries.read} of ${topSeries.owned} books read`}
            >
              <span
                className={s.goalFill}
                style={{ width: `${Math.round((topSeries.read / topSeries.owned) * 100)}%` }}
              />
            </div>
          </div>
          <button
            type="button"
            className={layout.link}
            onClick={() => navigate(`/series?name=${encodeURIComponent(topSeries.name)}`)}
          >
            View series
          </button>
        </section>
      )}
      <ReadingPersonaCard books={books} shelves={shelves} />
      {yearStats.booksRead > 0 && (
        <section className={layout.section} aria-label="Your reading year">
          <div className={s.sectionHead}>
            <BarChart3 size={16} aria-hidden />
            <h2 className={layout.heading}>{yearStats.currentYear} in books</h2>
          </div>
          <div className={s.yearStatsGrid}>
            <div className={s.yearStatTile}>
              <span className={s.yearStatValue}>{yearStats.booksRead}</span>
              <span className={s.yearStatLabel}>books finished</span>
            </div>
            <div className={s.yearStatTile}>
              <span className={s.yearStatValue}>{yearStats.totalPages.toLocaleString()}</span>
              <span className={s.yearStatLabel}>pages read</span>
            </div>
            <div className={s.yearStatTile}>
              <span className={s.yearStatValue}>{yearStats.avgPages}</span>
              <span className={s.yearStatLabel}>avg pages/book</span>
            </div>
            {yearStats.booksRead >= 2 && (
              <div className={s.yearStatTile}>
                <span className={s.yearStatValue}>{yearStats.busiestMonthLabel}</span>
                <span className={s.yearStatLabel}>busiest month</span>
              </div>
            )}
          </div>
          <div className={s.yearActions}>
            <button
              type="button"
              className={layout.secondary}
              onClick={() => { void shareYearCard(); }}
              disabled={sharingYear}
              aria-busy={sharingYear}
              aria-describedby="year-share-hint"
            >
              {canShareYear ? <Share2 size={16} aria-hidden /> : <Download size={16} aria-hidden />}
              {sharingYear ? 'Creating image…' : canShareYear ? 'Share image' : 'Download image'}
            </button>
            <p id="year-share-hint" className={s.yearShareHint}>
              Uses the books on this device. Works offline.
            </p>
            {yearShareNote && (
              <p className={s.yearShareNote} role="status">{yearShareNote}</p>
            )}
          </div>
          <button type="button" className={layout.link} onClick={() => navigate('/stats')}>
            See reading stats
          </button>
        </section>
      )}
    </div>
  );
}
