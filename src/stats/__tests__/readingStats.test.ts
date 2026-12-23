import { describe, expect, it } from 'vitest';
import type { BookEntry, ReadingSession, Shelf } from '../../types';
import {
  activityDateKey,
  buildReadingHeatmap,
  collectActivityByDay,
  getReadingStats,
  heatLevel,
  monthlyBucketsForYear,
  monthlyBucketsRolling,
  pageCountSpread,
  pageSpreadBucketId,
  topAuthors,
  topGenres,
  yearsWithActivity,
} from '../readingStats';

const makeBook = (overrides: Partial<BookEntry> = {}): BookEntry => ({
  id: overrides.id ?? 'book-1',
  isbn: '9780141036144',
  title: '1984',
  author: 'George Orwell',
  pageCount: 328,
  amazonLink: '',
  coverImg: '',
  status: 'read',
  notes: '',
  dateAdded: '2026-01-15T00:00:00.000Z',
  shelfIds: [],
  ...overrides,
});

describe('activityDateKey', () => {
  it('keeps a date-only finishedAt on that calendar day', () => {
    expect(activityDateKey('2026-03-15')).toBe('2026-03-15');
  });

  it('maps a timestamp onto the local calendar day', () => {
    const stamp = new Date(2026, 2, 15, 22, 30, 0).toISOString();
    expect(activityDateKey(stamp)).toBe('2026-03-15');
  });

  it('ignores empty and invalid values', () => {
    expect(activityDateKey('')).toBeNull();
    expect(activityDateKey(null)).toBeNull();
    expect(activityDateKey('not-a-date')).toBeNull();
  });
});

describe('heatLevel', () => {
  it('steps intensity with the event count', () => {
    expect(heatLevel(0)).toBe(0);
    expect(heatLevel(1)).toBe(1);
    expect(heatLevel(2)).toBe(2);
    expect(heatLevel(4)).toBe(3);
    expect(heatLevel(5)).toBe(4);
  });
});

describe('collectActivityByDay and heatmap', () => {
  it('counts completions, starts, later progress, and sessions on local days', () => {
    const books = [
      makeBook({
        id: 'a',
        finishedAt: '2026-01-02',
        startedAt: '2026-01-01',
        lastProgressAt: '2026-01-02',
      }),
      makeBook({
        id: 'b',
        status: 'reading',
        finishedAt: null,
        startedAt: '2026-01-03T08:00:00',
        lastProgressAt: '2026-01-04',
      }),
    ];
    const sessions: ReadingSession[] = [
      { id: 's1', bookId: 'b', durationMin: 20, pagesRead: 12, date: '2026-01-04' },
    ];
    const counts = collectActivityByDay(books, sessions);
    expect(counts.get('2026-01-01')).toBe(1);
    expect(counts.get('2026-01-02')).toBe(1);
    expect(counts.get('2026-01-03')).toBe(1);
    expect(counts.get('2026-01-04')).toBe(2);
  });

  it('builds a Sunday-aligned year grid and ignores padding days', () => {
    const activity = new Map<string, number>([
      ['2026-01-01', 2],
      ['2025-12-31', 9],
    ]);
    const heatmap = buildReadingHeatmap(activity, 2026);
    expect(heatmap.weeks[0]?.days).toHaveLength(7);
    expect(heatmap.weeks[0]?.days[0]?.dateKey).toBe('2025-12-28');
    expect(heatmap.weeks[0]?.days[0]?.inYear).toBe(false);
    const jan1 = heatmap.weeks.flatMap((week) => week.days).find((day) => day.dateKey === '2026-01-01');
    expect(jan1).toMatchObject({ count: 2, inYear: true, level: 2 });
    expect(heatmap.activeDays).toBe(1);
    expect(heatmap.totalEvents).toBe(2);
    expect(heatmap.maxCount).toBe(2);
  });
});

describe('monthly buckets', () => {
  const books = [
    makeBook({ id: 'jan', finishedAt: '2026-01-10', pageCount: 100 }),
    makeBook({ id: 'jan2', finishedAt: '2026-01-20', pageCount: 50 }),
    makeBook({ id: 'mar', finishedAt: '2026-03-01', pageCount: 400 }),
    makeBook({ id: 'prev', finishedAt: '2025-12-31', pageCount: 200 }),
    makeBook({ id: 'undated', finishedAt: null, status: 'read' }),
  ];

  it('places finished books into the selected calendar year', () => {
    const buckets = monthlyBucketsForYear(books, 2026);
    expect(buckets).toHaveLength(12);
    expect(buckets[0]).toMatchObject({ month: 0, books: 2, pages: 150, label: 'Jan' });
    expect(buckets[2]).toMatchObject({ month: 2, books: 1, pages: 400 });
    expect(buckets[11]?.books).toBe(0);
  });

  it('rolls the last 12 months from the given now date', () => {
    const now = new Date(2026, 2, 15);
    const buckets = monthlyBucketsRolling(books, now);
    expect(buckets).toHaveLength(12);
    expect(buckets[0]).toMatchObject({ year: 2025, month: 3, label: 'Apr' });
    expect(buckets[8]).toMatchObject({ year: 2025, month: 11, books: 1, pages: 200 });
    expect(buckets[9]).toMatchObject({ year: 2026, month: 0, books: 2, pages: 150 });
    expect(buckets[11]).toMatchObject({ year: 2026, month: 2, books: 1, pages: 400 });
  });
});

describe('page spread and rankings', () => {
  it('assigns page-count buckets, treating 350 as medium and 500 as long', () => {
    expect(pageSpreadBucketId(0)).toBeNull();
    expect(pageSpreadBucketId(199)).toBe('short');
    expect(pageSpreadBucketId(200)).toBe('medium');
    expect(pageSpreadBucketId(350)).toBe('medium');
    expect(pageSpreadBucketId(351)).toBe('long');
    expect(pageSpreadBucketId(500)).toBe('long');
    expect(pageSpreadBucketId(501)).toBe('epic');
  });

  it('prefers finished books for the spread and falls back to the library', () => {
    const finished = pageCountSpread([
      makeBook({ id: 's', pageCount: 120, status: 'read' }),
      makeBook({ id: 'e', pageCount: 640, status: 'read' }),
      makeBook({ id: 'u', pageCount: 300, status: 'to-read' }),
    ]);
    expect(finished.source).toBe('finished');
    expect(finished.buckets.find((bucket) => bucket.id === 'short')?.count).toBe(1);
    expect(finished.buckets.find((bucket) => bucket.id === 'epic')?.count).toBe(1);
    expect(finished.buckets.find((bucket) => bucket.id === 'medium')?.count).toBe(0);

    const library = pageCountSpread([
      makeBook({ id: 'u', pageCount: 300, status: 'to-read', finishedAt: null }),
    ]);
    expect(library.source).toBe('library');
    expect(library.buckets.find((bucket) => bucket.id === 'medium')?.count).toBe(1);

    expect(pageCountSpread([]).source).toBe('none');
  });

  it('ranks authors from finished books and genres from shelf labels', () => {
    const books = [
      makeBook({ id: '1', author: 'Ursula K. Le Guin', status: 'read', shelfIds: ['sf'] }),
      makeBook({ id: '2', author: 'Ursula K. Le Guin', status: 'read', shelfIds: ['sf'] }),
      makeBook({ id: '3', author: 'Octavia Butler', status: 'read', shelfIds: ['sf', 'fav'] }),
      makeBook({ id: '4', author: 'Skip Me', status: 'to-read', shelfIds: ['fav'] }),
    ];
    const shelves: Shelf[] = [
      { id: 'sf', name: 'Science fiction', color: '#000' },
      { id: 'fav', name: 'Favorites', color: '#111' },
    ];
    expect(topAuthors(books).map((row) => row.name)).toEqual(['Ursula K. Le Guin', 'Octavia Butler']);
    expect(topGenres(books, shelves)[0]).toEqual({ name: 'Science fiction', count: 3 });
  });
});

describe('getReadingStats', () => {
  it('lists years from activity and reports empty dated history', () => {
    const now = new Date(2026, 5, 1);
    expect(yearsWithActivity([], [], now)).toEqual([2026]);
    const books = [makeBook({ finishedAt: '2024-08-01' })];
    expect(yearsWithActivity(books, [], now)).toEqual([2026, 2024]);

    const empty = getReadingStats([makeBook({ status: 'to-read', finishedAt: null })], { now, year: 2026 });
    expect(empty.datedActivity).toBe(false);
    expect(empty.finishedWithDates).toBe(0);
    expect(empty.heatmap.activeDays).toBe(0);
  });
});
