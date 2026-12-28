import type { BookEntry, ReadingSession, Shelf } from '../types.ts';
import { isOnLoan } from '../utils/loans.ts';
import { parseDisplayDate } from '../utils/formatDate.ts';
import { normalizeForMatching } from '../utils/editionDuplicates.ts';
import {
  authorKey,
  collectionNamesForBook,
  countsTowardShelf,
  isWeakAuthor,
} from '../recommendations/rank.ts';

/** Pages strictly under this count as a quick win. */
export const QUICK_WIN_PAGE_LIMIT = 250;
/** Fallback when the reader has no session or finished-book pace yet. */
export const DEFAULT_PAGES_PER_DAY = 40;
/** Typical silent-reading speed used when sessions have no pages-per-hour. */
export const DEFAULT_PAGES_PER_HOUR = 50;
export const READ_NEXT_PICK_COUNT = 5;
const RECENT_READING_DAYS = 90;
const MS_PER_DAY = 86_400_000;

export type ReadNextFilter = 'mix' | 'quick' | 'series' | 'waiting' | 'surprise';
export type ReadNextKind = 'quick' | 'series' | 'waiting' | 'mood' | 'surprise';
export type PaceSource = 'sessions' | 'finished-books' | 'default';

export interface ReadNextPick {
  book: BookEntry;
  reason: string;
  kind: ReadNextKind;
}

export interface OldestUnread {
  id: string;
  title: string;
  dateAdded: string;
  daysWaiting: number;
}

export interface UnreadBacklogInsights {
  unreadCount: number;
  booksWithPageCount: number;
  booksMissingPageCount: number;
  knownPages: number;
  pagesPerDay: number;
  pagesPerHour: number;
  paceSource: PaceSource;
  estimatedHours: number | null;
  estimatedDays: number | null;
  oldestUnread: OldestUnread | null;
  quickWinCount: number;
}

export interface ReadingPace {
  pagesPerDay: number;
  pagesPerHour: number;
  source: PaceSource;
}

export interface SelectReadNextOptions {
  books: BookEntry[];
  shelves?: Array<Pick<Shelf, 'id' | 'name'>>;
  filter?: ReadNextFilter;
  limit?: number;
  /** Only consider books within this known-page budget, when selected. */
  maxPages?: number;
  /** Exclude loaned copies from suggestions, while leaving the whole backlog count intact. */
  availableOnly?: boolean;
  now?: Date;
  rng?: () => number;
  /** When true, rotate among equally strong candidates. Mix stays stable when false. */
  shuffle?: boolean;
}

interface SeriesProgress {
  name: string;
  started: boolean;
  maxProgressIndex: number | null;
}

interface MoodSignals {
  authors: Set<string>;
  series: Set<string>;
  shelves: Set<string>;
}

/** Owned copies the reader has not started. DNF and in-progress books stay out. */
export function unreadOwnedBooks(books: BookEntry[]): BookEntry[] {
  return books.filter((book) => book.status === 'to-read' && countsTowardShelf(book));
}

export function isQuickWin(book: Pick<BookEntry, 'pageCount'>): boolean {
  return book.pageCount > 0 && book.pageCount < QUICK_WIN_PAGE_LIMIT;
}

export function daysWaiting(dateAdded: string, now: Date): number | null {
  const added = parseDisplayDate(dateAdded);
  if (!added) return null;
  const diff = now.getTime() - added.getTime();
  if (!Number.isFinite(diff)) return null;
  return Math.max(0, Math.floor(diff / MS_PER_DAY));
}

function seriesKey(name: string | undefined): string {
  return normalizeForMatching(name ?? '');
}

function validTime(value: string | null | undefined): number | null {
  if (!value) return null;
  const parsed = parseDisplayDate(value);
  return parsed ? parsed.getTime() : null;
}

function compareDateAddedAsc(a: BookEntry, b: BookEntry): number {
  const aTime = validTime(a.dateAdded);
  const bTime = validTime(b.dateAdded);
  if (aTime == null && bTime == null) return a.title.localeCompare(b.title);
  if (aTime == null) return 1;
  if (bTime == null) return -1;
  return aTime - bTime || a.title.localeCompare(b.title);
}

function shuffleInPlace<T>(items: T[], rng: () => number): T[] {
  const next = [...items];
  for (let i = next.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    const current = next[i];
    next[i] = next[j] as T;
    next[j] = current as T;
  }
  return next;
}

/** Mulberry32. Same seed always yields the same shuffle, which keeps tests stable. */
export function createSeededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state += 0x6D2B79F5;
    let next = Math.imul(state ^ (state >>> 15), 1 | state);
    next ^= next + Math.imul(next ^ (next >>> 7), 61 | next);
    return ((next ^ (next >>> 14)) >>> 0) / 4294967296;
  };
}

function seriesProgressMap(books: BookEntry[]): Map<string, SeriesProgress> {
  const map = new Map<string, SeriesProgress>();
  for (const book of books) {
    if (!countsTowardShelf(book)) continue;
    const key = seriesKey(book.seriesName);
    if (key.length < 2) continue;
    const existing = map.get(key) ?? {
      name: book.seriesName?.trim() || key,
      started: false,
      maxProgressIndex: null,
    };
    if (book.status === 'read' || book.status === 'reading') {
      existing.started = true;
      if (typeof book.seriesIndex === 'number' && Number.isFinite(book.seriesIndex)) {
        existing.maxProgressIndex = existing.maxProgressIndex == null
          ? book.seriesIndex
          : Math.max(existing.maxProgressIndex, book.seriesIndex);
      }
    }
    map.set(key, existing);
  }
  return map;
}

function nextInSeriesCandidates(unread: BookEntry[], progress: Map<string, SeriesProgress>, eligibleIds: Set<string>): BookEntry[] {
  const grouped = new Map<string, BookEntry[]>();
  for (const book of unread) {
    const key = seriesKey(book.seriesName);
    const series = progress.get(key);
    if (!key || !series?.started) continue;
    const list = grouped.get(key) ?? [];
    list.push(book);
    grouped.set(key, list);
  }

  const nextBooks: BookEntry[] = [];
  for (const [key, members] of grouped) {
    const series = progress.get(key);
    const indexed = members.filter((book) => typeof book.seriesIndex === 'number' && Number.isFinite(book.seriesIndex));
    if (indexed.length > 0) {
      const floor = series?.maxProgressIndex;
      const ahead = floor == null
        ? indexed
        : indexed.filter((book) => (book.seriesIndex as number) > floor);
      const pool = ahead.length > 0 ? ahead : indexed;
      pool.sort((a, b) => (a.seriesIndex as number) - (b.seriesIndex as number) || compareDateAddedAsc(a, b));
      const nextIndex = pool[0].seriesIndex;
      const eligible = pool.find((book) => book.seriesIndex === nextIndex && eligibleIds.has(book.id));
      if (eligible) nextBooks.push(eligible);
      continue;
    }
    const fallback = [...members].sort(compareDateAddedAsc);
    if (fallback[0] && eligibleIds.has(fallback[0].id)) nextBooks.push(fallback[0]);
  }

  return nextBooks.sort((a, b) => {
    const aIndex = typeof a.seriesIndex === 'number' ? a.seriesIndex : Number.POSITIVE_INFINITY;
    const bIndex = typeof b.seriesIndex === 'number' ? b.seriesIndex : Number.POSITIVE_INFINITY;
    return aIndex - bIndex || compareDateAddedAsc(a, b);
  });
}

function isRecentReading(book: BookEntry, now: Date): boolean {
  if (book.status === 'reading') return true;
  const stamps = [book.finishedAt, book.lastProgressAt, book.startedAt];
  for (const stamp of stamps) {
    const time = validTime(stamp);
    if (time == null) continue;
    const days = (now.getTime() - time) / MS_PER_DAY;
    if (days >= 0 && days <= RECENT_READING_DAYS) return true;
  }
  return false;
}

function moodSignals(
  books: BookEntry[],
  shelves: Array<Pick<Shelf, 'id' | 'name'>>,
  now: Date,
): MoodSignals {
  const authors = new Set<string>();
  const series = new Set<string>();
  const shelfNames = new Set<string>();
  for (const book of books) {
    if (!countsTowardShelf(book) || !isRecentReading(book, now)) continue;
    const author = authorKey(book.author);
    if (!isWeakAuthor(author)) authors.add(author);
    const key = seriesKey(book.seriesName);
    if (key.length >= 2) series.add(key);
    for (const name of collectionNamesForBook(book, shelves)) {
      shelfNames.add(normalizeForMatching(name));
    }
  }
  return { authors, series, shelves: shelfNames };
}

function moodMatch(
  book: BookEntry,
  signals: MoodSignals,
  shelves: Array<Pick<Shelf, 'id' | 'name'>>,
): { score: number; reason: string } | null {
  if (signals.authors.size === 0 && signals.series.size === 0 && signals.shelves.size === 0) {
    return null;
  }
  const author = authorKey(book.author);
  const series = seriesKey(book.seriesName);
  const bookShelves = collectionNamesForBook(book, shelves);
  if (series && signals.series.has(series) && book.seriesName) {
    return {
      score: 6,
      reason: `Matches your recent reading — continues ${book.seriesName}`,
    };
  }
  if (author && signals.authors.has(author) && !isWeakAuthor(author)) {
    return {
      score: 5,
      reason: `Matches your recent reading — another book by ${book.author}`,
    };
  }
  const sharedShelf = bookShelves.find((name) => signals.shelves.has(normalizeForMatching(name)));
  if (sharedShelf) {
    return {
      score: 3,
      reason: `Matches your recent reading — also on your ${sharedShelf} shelf`,
    };
  }
  return null;
}

function waitingReason(book: BookEntry, now: Date): string {
  const days = daysWaiting(book.dateAdded, now);
  if (days == null) return 'Longest-waiting unread book on your shelf';
  if (days <= 0) return 'Longest-waiting unread book — added today';
  if (days === 1) return 'Longest-waiting unread book — waiting 1 day';
  if (days < 60) return `Longest-waiting unread book — waiting ${days} days`;
  const months = Math.max(2, Math.round(days / 30));
  return `Longest-waiting unread book — waiting about ${months} months`;
}

function seriesReason(book: BookEntry): string {
  const name = book.seriesName?.trim() || 'this series';
  if (typeof book.seriesIndex === 'number' && Number.isFinite(book.seriesIndex)) {
    return `Next unread book in ${name} (#${book.seriesIndex}), a series you've started`;
  }
  return `Next unread book in ${name}, a series you've started`;
}

function quickReason(book: BookEntry): string {
  return `Shortest quick win — ${book.pageCount} pages`;
}

function surpriseReason(): string {
  return 'Surprise pick from unread books you already own';
}

function takeUnique(
  picks: ReadNextPick[],
  used: Set<string>,
  book: BookEntry | undefined,
  reason: string,
  kind: ReadNextKind,
  limit: number,
): void {
  if (!book || used.has(book.id) || picks.length >= limit) return;
  used.add(book.id);
  picks.push({ book, reason, kind });
}

export function readingPaceFromHistory(
  books: BookEntry[],
  sessions: ReadingSession[] = [],
): ReadingPace {
  const sessionPages = sessions.reduce((sum, session) => sum + Math.max(0, session.pagesRead || 0), 0);
  const sessionMinutes = sessions.reduce((sum, session) => sum + Math.max(0, session.durationMin || 0), 0);
  const sessionDays = new Set(
    sessions
      .map((session) => session.date?.trim())
      .filter((date): date is string => Boolean(date)),
  );

  if (sessionPages > 0 && sessionDays.size > 0) {
    const pagesPerDay = Math.max(1, Math.round(sessionPages / sessionDays.size));
    const pagesPerHour = sessionMinutes > 0
      ? Math.max(1, Math.round((sessionPages / sessionMinutes) * 60))
      : DEFAULT_PAGES_PER_HOUR;
    return { pagesPerDay, pagesPerHour, source: 'sessions' };
  }

  let finishedPages = 0;
  let finishedDays = 0;
  for (const book of books) {
    if (book.status !== 'read' || !(book.pageCount > 0)) continue;
    const start = validTime(book.startedAt);
    const end = validTime(book.finishedAt);
    if (start == null || end == null || end < start) continue;
    finishedPages += book.pageCount;
    finishedDays += Math.max(1, Math.ceil((end - start) / MS_PER_DAY));
  }
  if (finishedPages > 0 && finishedDays > 0) {
    return {
      pagesPerDay: Math.max(1, Math.round(finishedPages / finishedDays)),
      pagesPerHour: DEFAULT_PAGES_PER_HOUR,
      source: 'finished-books',
    };
  }

  return {
    pagesPerDay: DEFAULT_PAGES_PER_DAY,
    pagesPerHour: DEFAULT_PAGES_PER_HOUR,
    source: 'default',
  };
}

export function getUnreadBacklogInsights(
  books: BookEntry[],
  sessions: ReadingSession[] = [],
  now: Date = new Date(),
): UnreadBacklogInsights {
  const unread = unreadOwnedBooks(books);
  const withPages = unread.filter((book) => book.pageCount > 0);
  const knownPages = withPages.reduce((sum, book) => sum + book.pageCount, 0);
  const pace = readingPaceFromHistory(books, sessions);
  const dated = unread
    .map((book) => ({ book, days: daysWaiting(book.dateAdded, now), time: validTime(book.dateAdded) }))
    .filter((entry) => entry.time != null && entry.days != null)
    .sort((a, b) => (a.time as number) - (b.time as number) || a.book.title.localeCompare(b.book.title));
  const oldest = dated[0];

  return {
    unreadCount: unread.length,
    booksWithPageCount: withPages.length,
    booksMissingPageCount: unread.length - withPages.length,
    knownPages,
    pagesPerDay: pace.pagesPerDay,
    pagesPerHour: pace.pagesPerHour,
    paceSource: pace.source,
    estimatedHours: knownPages > 0 ? Math.round((knownPages / pace.pagesPerHour) * 10) / 10 : null,
    estimatedDays: knownPages > 0 ? Math.max(1, Math.ceil(knownPages / pace.pagesPerDay)) : null,
    oldestUnread: oldest
      ? {
        id: oldest.book.id,
        title: oldest.book.title,
        dateAdded: oldest.book.dateAdded,
        daysWaiting: oldest.days as number,
      }
      : null,
    quickWinCount: unread.filter(isQuickWin).length,
  };
}

export function selectReadNext(options: SelectReadNextOptions): ReadNextPick[] {
  const {
    books,
    shelves = [],
    filter = 'mix',
    limit = READ_NEXT_PICK_COUNT,
    maxPages,
    availableOnly = false,
    now = new Date(),
    rng = Math.random,
    shuffle = false,
  } = options;
  const allUnread = unreadOwnedBooks(books);
  const unread = allUnread.filter((book) =>
    (!availableOnly || !isOnLoan(book))
    && (maxPages == null || (book.pageCount > 0 && book.pageCount <= maxPages)));
  if (unread.length === 0 || limit <= 0) return [];

  const progress = seriesProgressMap(books);
  const eligibleIds = new Set(unread.map((book) => book.id));
  // A later volume is not the next unread one just because its predecessor
  // is on loan or too long for the chosen reading window.
  const seriesNext = nextInSeriesCandidates(allUnread, progress, eligibleIds);
  const quick = unread.filter(isQuickWin).sort((a, b) => a.pageCount - b.pageCount || compareDateAddedAsc(a, b));
  const waiting = [...unread].sort(compareDateAddedAsc);
  const signals = moodSignals(books, shelves, now);
  const moodRanked = unread
    .map((book) => ({ book, match: moodMatch(book, signals, shelves) }))
    .filter((entry): entry is { book: BookEntry; match: { score: number; reason: string } } => entry.match != null)
    .sort((a, b) => b.match.score - a.match.score || compareDateAddedAsc(a.book, b.book));

  const takeFiltered = (
    pool: BookEntry[],
    reasonFor: (book: BookEntry) => string,
    kind: ReadNextKind,
  ): ReadNextPick[] => {
    const ordered = shuffle && pool.length > 1 ? shuffleInPlace(pool, rng) : pool;
    return ordered.slice(0, limit).map((book) => ({ book, reason: reasonFor(book), kind }));
  };

  if (filter === 'quick') {
    return takeFiltered(quick, quickReason, 'quick');
  }
  if (filter === 'series') {
    return takeFiltered(seriesNext, seriesReason, 'series');
  }
  if (filter === 'waiting') {
    return takeFiltered(waiting, (book) => waitingReason(book, now), 'waiting');
  }
  if (filter === 'surprise') {
    const surpriseRng = shuffle ? rng : createSeededRng(unread.length * 17 + 3);
    return shuffleInPlace(unread, surpriseRng).slice(0, limit).map((book) => ({
      book,
      reason: surpriseReason(),
      kind: 'surprise' as const,
    }));
  }

  const picks: ReadNextPick[] = [];
  const used = new Set<string>();
  const rotate = <T,>(items: T[]): T[] => (shuffle && items.length > 1 ? shuffleInPlace(items, rng) : items);

  const seriesBook = rotate(seriesNext)[0];
  if (seriesBook) takeUnique(picks, used, seriesBook, seriesReason(seriesBook), 'series', limit);

  const quickBook = rotate(quick).find((book) => !used.has(book.id));
  if (quickBook) takeUnique(picks, used, quickBook, quickReason(quickBook), 'quick', limit);

  const waitingBook = waiting.find((book) => !used.has(book.id));
  if (waitingBook) takeUnique(picks, used, waitingBook, waitingReason(waitingBook, now), 'waiting', limit);

  const moodEntry = rotate(moodRanked).find((entry) => !used.has(entry.book.id));
  if (moodEntry) takeUnique(picks, used, moodEntry.book, moodEntry.match.reason, 'mood', limit);

  const remainder = rotate(unread.filter((book) => !used.has(book.id)));
  for (const book of remainder) {
    if (picks.length >= limit) break;
    const mood = moodMatch(book, signals, shelves);
    if (mood) {
      takeUnique(picks, used, book, mood.reason, 'mood', limit);
    } else if (isQuickWin(book)) {
      takeUnique(picks, used, book, quickReason(book), 'quick', limit);
    } else if (seriesNext.some((candidate) => candidate.id === book.id)) {
      takeUnique(picks, used, book, seriesReason(book), 'series', limit);
    } else {
      takeUnique(picks, used, book, waitingReason(book, now), 'waiting', limit);
    }
  }

  return picks.slice(0, Math.min(limit, unread.length));
}
