import type { BookEntry, ReadingSession, Shelf } from '../types.ts';
import { localDateKey, parseDisplayDate } from '../utils/formatDate.ts';

export const PAGE_SPREAD_BUCKETS = [
  { id: 'short', label: 'Short', hint: 'Under 200 pages', min: 0, max: 199 },
  { id: 'medium', label: 'Medium', hint: '200–350 pages', min: 200, max: 350 },
  { id: 'long', label: 'Long', hint: '351–500 pages', min: 351, max: 500 },
  { id: 'epic', label: 'Epic', hint: '500+ pages', min: 501, max: Number.POSITIVE_INFINITY },
] as const;

export type PageSpreadId = (typeof PAGE_SPREAD_BUCKETS)[number]['id'];

export interface HeatmapDay {
  dateKey: string;
  count: number;
  inYear: boolean;
  level: 0 | 1 | 2 | 3 | 4;
}

export interface HeatmapWeek {
  days: HeatmapDay[];
}

export interface ReadingHeatmap {
  year: number;
  weeks: HeatmapWeek[];
  activeDays: number;
  totalEvents: number;
  maxCount: number;
}

export interface MonthlyBucket {
  year: number;
  month: number;
  label: string;
  books: number;
  pages: number;
}

export interface PageSpreadBucket {
  id: PageSpreadId;
  label: string;
  hint: string;
  count: number;
}

export interface RankedLabel {
  name: string;
  count: number;
}

export interface ReadingStatsSnapshot {
  year: number;
  heatmap: ReadingHeatmap;
  monthlyYear: MonthlyBucket[];
  monthlyRolling: MonthlyBucket[];
  pageSpread: PageSpreadBucket[];
  pageSpreadSource: 'finished' | 'library' | 'none';
  topAuthors: RankedLabel[];
  topGenres: RankedLabel[];
  finishedWithDates: number;
  datedActivity: boolean;
  availableYears: number[];
}

const MONTH_LABELS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Calendar day key for a stored date or timestamp. Date-only strings stay on that day. */
export function activityDateKey(value: string | null | undefined): string | null {
  if (!value) return null;
  const parsed = parseDisplayDate(value);
  if (!parsed) return null;
  return localDateKey(parsed);
}

export function heatLevel(count: number): 0 | 1 | 2 | 3 | 4 {
  if (count <= 0) return 0;
  if (count === 1) return 1;
  if (count === 2) return 2;
  if (count <= 4) return 3;
  return 4;
}

function addCount(map: Map<string, number>, key: string | null, amount = 1) {
  if (!key) return;
  map.set(key, (map.get(key) ?? 0) + amount);
}

function startOfLocalDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function addLocalDays(date: Date, days: number): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
}

/**
 * Reading and completion events keyed by local calendar day.
 * Completions, starts, progress stamps, and logged sessions all count.
 */
export function collectActivityByDay(
  books: BookEntry[],
  sessions: ReadingSession[] = [],
): Map<string, number> {
  const counts = new Map<string, number>();
  for (const book of books) {
    if (book.status === 'read') addCount(counts, activityDateKey(book.finishedAt));
    addCount(counts, activityDateKey(book.startedAt));
    const progressKey = activityDateKey(book.lastProgressAt);
    const startKey = activityDateKey(book.startedAt);
    const finishKey = book.status === 'read' ? activityDateKey(book.finishedAt) : null;
    if (progressKey && progressKey !== startKey && progressKey !== finishKey) {
      addCount(counts, progressKey);
    }
  }
  for (const session of sessions) {
    addCount(counts, activityDateKey(session.date));
  }
  return counts;
}

export function buildReadingHeatmap(
  activity: Map<string, number>,
  year: number,
): ReadingHeatmap {
  const jan1 = new Date(year, 0, 1);
  const dec31 = new Date(year, 11, 31);
  const gridStart = addLocalDays(jan1, -jan1.getDay());
  const gridEnd = addLocalDays(dec31, 6 - dec31.getDay());

  const weeks: HeatmapWeek[] = [];
  let cursor = startOfLocalDay(gridStart);
  let activeDays = 0;
  let totalEvents = 0;
  let maxCount = 0;

  while (cursor.getTime() <= gridEnd.getTime()) {
    const days: HeatmapDay[] = [];
    for (let i = 0; i < 7; i += 1) {
      const dateKey = localDateKey(cursor);
      const inYear = cursor.getFullYear() === year;
      const count = inYear ? (activity.get(dateKey) ?? 0) : 0;
      if (inYear && count > 0) {
        activeDays += 1;
        totalEvents += count;
        if (count > maxCount) maxCount = count;
      }
      days.push({
        dateKey,
        count,
        inYear,
        level: inYear ? heatLevel(count) : 0,
      });
      cursor = addLocalDays(cursor, 1);
    }
    weeks.push({ days });
  }

  return { year, weeks, activeDays, totalEvents, maxCount };
}

function emptyMonthly(year: number, month: number): MonthlyBucket {
  return {
    year,
    month,
    label: MONTH_LABELS[month] ?? '',
    books: 0,
    pages: 0,
  };
}

function finishedBooks(books: BookEntry[]): BookEntry[] {
  return books.filter((book) => book.status === 'read' && activityDateKey(book.finishedAt));
}

export function monthlyBucketsForYear(books: BookEntry[], year: number): MonthlyBucket[] {
  const buckets = Array.from({ length: 12 }, (_, month) => emptyMonthly(year, month));
  for (const book of finishedBooks(books)) {
    const key = activityDateKey(book.finishedAt);
    if (!key) continue;
    const parsed = parseDisplayDate(key);
    if (!parsed || parsed.getFullYear() !== year) continue;
    const bucket = buckets[parsed.getMonth()];
    if (!bucket) continue;
    bucket.books += 1;
    bucket.pages += book.pageCount || 0;
  }
  return buckets;
}

export function monthlyBucketsRolling(books: BookEntry[], now: Date = new Date()): MonthlyBucket[] {
  const buckets: MonthlyBucket[] = [];
  for (let offset = 11; offset >= 0; offset -= 1) {
    const cursor = new Date(now.getFullYear(), now.getMonth() - offset, 1);
    buckets.push(emptyMonthly(cursor.getFullYear(), cursor.getMonth()));
  }
  const index = new Map(buckets.map((bucket, i) => [`${bucket.year}-${bucket.month}`, i]));
  for (const book of finishedBooks(books)) {
    const key = activityDateKey(book.finishedAt);
    if (!key) continue;
    const parsed = parseDisplayDate(key);
    if (!parsed) continue;
    const slot = index.get(`${parsed.getFullYear()}-${parsed.getMonth()}`);
    if (slot == null) continue;
    const bucket = buckets[slot];
    if (!bucket) continue;
    bucket.books += 1;
    bucket.pages += book.pageCount || 0;
  }
  return buckets;
}

export function pageSpreadBucketId(pageCount: number): PageSpreadId | null {
  if (!Number.isFinite(pageCount) || pageCount <= 0) return null;
  if (pageCount < 200) return 'short';
  if (pageCount <= 350) return 'medium';
  if (pageCount <= 500) return 'long';
  return 'epic';
}

export function pageCountSpread(books: BookEntry[]): {
  buckets: PageSpreadBucket[];
  source: 'finished' | 'library' | 'none';
} {
  const finished = books.filter((book) => book.status === 'read' && (book.pageCount || 0) > 0);
  const sourceBooks = finished.length > 0 ? finished : books.filter((book) => (book.pageCount || 0) > 0);
  const source: 'finished' | 'library' | 'none' = finished.length > 0
    ? 'finished'
    : sourceBooks.length > 0
      ? 'library'
      : 'none';

  const counts: Record<PageSpreadId, number> = { short: 0, medium: 0, long: 0, epic: 0 };
  for (const book of sourceBooks) {
    const id = pageSpreadBucketId(book.pageCount);
    if (id) counts[id] += 1;
  }

  return {
    source,
    buckets: PAGE_SPREAD_BUCKETS.map((bucket) => ({
      id: bucket.id,
      label: bucket.label,
      hint: bucket.hint,
      count: counts[bucket.id],
    })),
  };
}

function rankCounts(entries: Iterable<[string, number]>, limit: number): RankedLabel[] {
  return [...entries]
    .filter(([name, count]) => name.trim() && count > 0)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], undefined, { sensitivity: 'base' }))
    .slice(0, limit)
    .map(([name, count]) => ({ name, count }));
}

export function topAuthors(books: BookEntry[], limit = 5): RankedLabel[] {
  const finished = books.filter((book) => book.status === 'read');
  const source = finished.length > 0 ? finished : books;
  const counts = new Map<string, number>();
  for (const book of source) {
    const name = book.author.trim() || 'Unknown author';
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return rankCounts(counts, limit);
}

export function topGenres(books: BookEntry[], shelves: Shelf[], limit = 5): RankedLabel[] {
  const shelfName = new Map(shelves.map((shelf) => [shelf.id, shelf.name.trim()]));
  const counts = new Map<string, number>();
  for (const book of books) {
    const seen = new Set<string>();
    for (const shelfId of book.shelfIds) {
      const name = shelfName.get(shelfId);
      if (!name || seen.has(name)) continue;
      seen.add(name);
      counts.set(name, (counts.get(name) ?? 0) + 1);
    }
  }
  return rankCounts(counts, limit);
}

export function yearsWithActivity(
  books: BookEntry[],
  sessions: ReadingSession[] = [],
  now: Date = new Date(),
): number[] {
  const years = new Set<number>([now.getFullYear()]);
  const activity = collectActivityByDay(books, sessions);
  for (const key of activity.keys()) {
    const parsed = parseDisplayDate(key);
    if (parsed) years.add(parsed.getFullYear());
  }
  for (const book of finishedBooks(books)) {
    const key = activityDateKey(book.finishedAt);
    const parsed = key ? parseDisplayDate(key) : null;
    if (parsed) years.add(parsed.getFullYear());
  }
  return [...years].sort((a, b) => b - a);
}

export function getReadingStats(
  books: BookEntry[],
  options: {
    year?: number;
    now?: Date;
    sessions?: ReadingSession[];
    shelves?: Shelf[];
  } = {},
): ReadingStatsSnapshot {
  const now = options.now ?? new Date();
  const sessions = options.sessions ?? [];
  const shelves = options.shelves ?? [];
  const year = options.year ?? now.getFullYear();
  const activity = collectActivityByDay(books, sessions);
  const heatmap = buildReadingHeatmap(activity, year);
  const spread = pageCountSpread(books);
  const finishedWithDates = finishedBooks(books).length;

  return {
    year,
    heatmap,
    monthlyYear: monthlyBucketsForYear(books, year),
    monthlyRolling: monthlyBucketsRolling(books, now),
    pageSpread: spread.buckets,
    pageSpreadSource: spread.source,
    topAuthors: topAuthors(books),
    topGenres: topGenres(books, shelves),
    finishedWithDates,
    datedActivity: heatmap.totalEvents > 0 || finishedWithDates > 0,
    availableYears: yearsWithActivity(books, sessions, now),
  };
}
