import { describe, expect, it } from 'vitest';
import type { BookEntry, ReadingSession } from '../../types.ts';
import {
  DEFAULT_PAGES_PER_DAY,
  DEFAULT_PAGES_PER_HOUR,
  QUICK_WIN_PAGE_LIMIT,
  createSeededRng,
  daysWaiting,
  getUnreadBacklogInsights,
  isQuickWin,
  readingPaceFromHistory,
  selectReadNext,
  unreadOwnedBooks,
} from '../readNext.ts';

const NOW = new Date('2026-12-22T12:00:00.000Z');

const makeBook = (overrides: Partial<BookEntry> = {}): BookEntry => ({
  id: overrides.id ?? 'book',
  isbn: overrides.isbn ?? '9780141036144',
  title: overrides.title ?? 'Untitled',
  author: overrides.author ?? 'Author',
  pageCount: overrides.pageCount ?? 300,
  amazonLink: '',
  coverImg: '',
  status: 'to-read',
  notes: '',
  dateAdded: '2026-01-15T00:00:00.000Z',
  shelfIds: [],
  ...overrides,
});

describe('unreadOwnedBooks', () => {
  it('keeps owned want-to-read copies and drops started, finished, DNF, and wishlist placeholders', () => {
    const books = [
      makeBook({ id: 'unread', status: 'to-read' }),
      makeBook({ id: 'reading', status: 'reading' }),
      makeBook({ id: 'read', status: 'read' }),
      makeBook({ id: 'dnf', status: 'dnf' }),
      makeBook({ id: 'wish', isbn: 'wish-abc', status: 'to-read' }),
    ];
    expect(unreadOwnedBooks(books).map((book) => book.id)).toEqual(['unread']);
  });
});

describe('quick wins and waiting', () => {
  it('treats books under 250 pages as quick wins and ignores missing page counts', () => {
    expect(isQuickWin({ pageCount: QUICK_WIN_PAGE_LIMIT - 1 })).toBe(true);
    expect(isQuickWin({ pageCount: QUICK_WIN_PAGE_LIMIT })).toBe(false);
    expect(isQuickWin({ pageCount: 0 })).toBe(false);
  });

  it('returns null waiting days for an invalid added date', () => {
    expect(daysWaiting('not-a-date', NOW)).toBeNull();
    expect(daysWaiting('2026-12-21T12:00:00.000Z', NOW)).toBe(1);
  });
});

describe('readingPaceFromHistory', () => {
  it('uses session pages and unique days when sessions exist', () => {
    const sessions: ReadingSession[] = [
      { id: '1', bookId: 'a', durationMin: 60, pagesRead: 40, date: '2026-12-20' },
      { id: '2', bookId: 'a', durationMin: 30, pagesRead: 20, date: '2026-12-21' },
    ];
    const pace = readingPaceFromHistory([], sessions);
    expect(pace.source).toBe('sessions');
    expect(pace.pagesPerDay).toBe(30);
    expect(pace.pagesPerHour).toBe(40);
  });

  it('falls back to finished-book pace, then to the default pages per day', () => {
    const finished = readingPaceFromHistory([
      makeBook({
        status: 'read',
        pageCount: 200,
        startedAt: '2026-12-01T00:00:00.000Z',
        finishedAt: '2026-12-05T00:00:00.000Z',
      }),
    ]);
    expect(finished.source).toBe('finished-books');
    expect(finished.pagesPerDay).toBe(50);
    expect(finished.pagesPerHour).toBe(DEFAULT_PAGES_PER_HOUR);

    const fallback = readingPaceFromHistory([makeBook({ status: 'to-read' })]);
    expect(fallback).toEqual({
      pagesPerDay: DEFAULT_PAGES_PER_DAY,
      pagesPerHour: DEFAULT_PAGES_PER_HOUR,
      source: 'default',
    });
  });

  it('ignores finished books with missing dates or page counts', () => {
    const pace = readingPaceFromHistory([
      makeBook({ status: 'read', pageCount: 0, startedAt: '2026-12-01T00:00:00.000Z', finishedAt: '2026-12-02T00:00:00.000Z' }),
      makeBook({ id: 'b', status: 'read', pageCount: 180, startedAt: null, finishedAt: '2026-12-02T00:00:00.000Z' }),
    ]);
    expect(pace.source).toBe('default');
  });
});

describe('getUnreadBacklogInsights', () => {
  it('summarizes unread count, time estimate, oldest book, and quick wins', () => {
    const insights = getUnreadBacklogInsights([
      makeBook({ id: 'old', title: 'Oldest', pageCount: 200, dateAdded: '2026-01-01T00:00:00.000Z' }),
      makeBook({ id: 'new', title: 'Newest', pageCount: 400, dateAdded: '2026-06-01T00:00:00.000Z' }),
      makeBook({ id: 'read', status: 'read', pageCount: 100 }),
    ], [], NOW);

    expect(insights.unreadCount).toBe(2);
    expect(insights.knownPages).toBe(600);
    expect(insights.quickWinCount).toBe(1);
    expect(insights.oldestUnread?.title).toBe('Oldest');
    expect(insights.paceSource).toBe('default');
    expect(insights.estimatedHours).toBe(12);
    expect(insights.estimatedDays).toBe(15);
  });

  it('leaves books without page counts out of the time estimate', () => {
    const insights = getUnreadBacklogInsights([
      makeBook({ id: 'known', pageCount: 80, dateAdded: '2026-03-01T00:00:00.000Z' }),
      makeBook({ id: 'missing', pageCount: 0, dateAdded: '2026-02-01T00:00:00.000Z' }),
    ], [], NOW);

    expect(insights.unreadCount).toBe(2);
    expect(insights.booksMissingPageCount).toBe(1);
    expect(insights.knownPages).toBe(80);
    expect(insights.estimatedHours).toBe(1.6);
    expect(insights.quickWinCount).toBe(1);
    expect(insights.oldestUnread?.id).toBe('missing');
  });

  it('returns empty insights when every owned book is already started or finished', () => {
    const insights = getUnreadBacklogInsights([
      makeBook({ status: 'reading' }),
      makeBook({ id: 'done', status: 'read' }),
    ], [], NOW);
    expect(insights.unreadCount).toBe(0);
    expect(insights.estimatedHours).toBeNull();
    expect(insights.estimatedDays).toBeNull();
    expect(insights.oldestUnread).toBeNull();
    expect(insights.quickWinCount).toBe(0);
  });

  it('skips unread books whose added date cannot be parsed when choosing the oldest', () => {
    const insights = getUnreadBacklogInsights([
      makeBook({ id: 'bad', title: 'No date', dateAdded: 'soon' }),
      makeBook({ id: 'ok', title: 'Dated', dateAdded: '2026-04-01T00:00:00.000Z' }),
    ], [], NOW);
    expect(insights.oldestUnread?.id).toBe('ok');
  });

  it('returns a null oldest book when every unread date is invalid', () => {
    const insights = getUnreadBacklogInsights([
      makeBook({ dateAdded: '' }),
    ], [], NOW);
    expect(insights.oldestUnread).toBeNull();
    expect(insights.unreadCount).toBe(1);
  });
});

describe('selectReadNext', () => {
  const library: BookEntry[] = [
    makeBook({
      id: 'expanse-1',
      title: 'Leviathan Wakes',
      author: 'James S. A. Corey',
      seriesName: 'The Expanse',
      seriesIndex: 1,
      status: 'read',
      finishedAt: '2026-12-01T00:00:00.000Z',
      pageCount: 592,
      shelfIds: ['scifi'],
    }),
    makeBook({
      id: 'expanse-2',
      title: 'Caliban\'s War',
      author: 'James S. A. Corey',
      seriesName: 'The Expanse',
      seriesIndex: 2,
      status: 'to-read',
      pageCount: 595,
      dateAdded: '2026-02-01T00:00:00.000Z',
      shelfIds: ['scifi'],
    }),
    makeBook({
      id: 'quick',
      title: 'Short Novel',
      author: 'Ada Writer',
      pageCount: 160,
      dateAdded: '2026-11-01T00:00:00.000Z',
    }),
    makeBook({
      id: 'waiting',
      title: 'Dust Jacket',
      author: 'Old Shelf',
      pageCount: 420,
      dateAdded: '2025-01-01T00:00:00.000Z',
    }),
    makeBook({
      id: 'mood',
      title: 'Corey Standalone',
      author: 'James S. A. Corey',
      pageCount: 310,
      dateAdded: '2026-08-01T00:00:00.000Z',
      shelfIds: ['scifi'],
    }),
    makeBook({
      id: 'other',
      title: 'Unrelated',
      author: 'Someone Else',
      pageCount: 330,
      dateAdded: '2026-09-01T00:00:00.000Z',
    }),
  ];
  const shelves = [{ id: 'scifi', name: 'Sci-Fi' }];

  it('returns no picks when there is nothing unread', () => {
    expect(selectReadNext({ books: [makeBook({ status: 'read' })], now: NOW })).toEqual([]);
  });

  it('mixes series, quick-win, waiting, and mood picks with a reason on each', () => {
    const picks = selectReadNext({ books: library, shelves, now: NOW, limit: 5 });
    const kinds = picks.map((pick) => pick.kind);
    expect(picks.length).toBeGreaterThanOrEqual(3);
    expect(picks.length).toBeLessThanOrEqual(5);
    expect(kinds).toContain('series');
    expect(kinds).toContain('quick');
    expect(kinds).toContain('waiting');
    expect(picks.find((pick) => pick.kind === 'series')?.book.id).toBe('expanse-2');
    expect(picks.find((pick) => pick.kind === 'quick')?.book.id).toBe('quick');
    expect(picks.find((pick) => pick.kind === 'waiting')?.book.id).toBe('waiting');
    expect(picks.every((pick) => pick.reason.length > 0)).toBe(true);
    expect(new Set(picks.map((pick) => pick.book.id)).size).toBe(picks.length);
  });

  it('filters to quick reads under 250 pages', () => {
    const picks = selectReadNext({ books: library, filter: 'quick', now: NOW });
    expect(picks.map((pick) => pick.book.id)).toEqual(['quick']);
    expect(picks[0]?.reason).toMatch(/quick win/i);
  });

  it('filters to the next unread book in a started series', () => {
    const picks = selectReadNext({ books: library, filter: 'series', now: NOW });
    expect(picks).toHaveLength(1);
    expect(picks[0]?.book.id).toBe('expanse-2');
    expect(picks[0]?.reason).toMatch(/Expanse/);
  });

  it('does not treat a series as started when every owned volume is still unread', () => {
    const picks = selectReadNext({
      books: [
        makeBook({ id: 'a', seriesName: 'New Series', seriesIndex: 1, status: 'to-read' }),
        makeBook({ id: 'b', seriesName: 'New Series', seriesIndex: 2, status: 'to-read' }),
      ],
      filter: 'series',
      now: NOW,
    });
    expect(picks).toEqual([]);
  });

  it('picks the earliest unread volume after the furthest started index', () => {
    const picks = selectReadNext({
      books: [
        makeBook({ id: 'v1', seriesName: 'Saga', seriesIndex: 1, status: 'read' }),
        makeBook({ id: 'v3', title: 'Three', seriesName: 'Saga', seriesIndex: 3, status: 'to-read' }),
        makeBook({ id: 'v2', title: 'Two', seriesName: 'Saga', seriesIndex: 2, status: 'to-read' }),
      ],
      filter: 'series',
      now: NOW,
    });
    expect(picks[0]?.book.id).toBe('v2');
  });

  it('describes waiting time in days, months, today, and unknown dates', () => {
    expect(selectReadNext({
      books: [makeBook({ id: 'today', dateAdded: NOW.toISOString() })],
      filter: 'waiting',
      now: NOW,
    })[0]?.reason).toMatch(/added today/);
    expect(selectReadNext({
      books: [makeBook({ id: 'yday', dateAdded: '2026-12-21T12:00:00.000Z' })],
      filter: 'waiting',
      now: NOW,
    })[0]?.reason).toMatch(/1 day/);
    expect(selectReadNext({
      books: [makeBook({ id: 'old', dateAdded: '2026-01-01T00:00:00.000Z' })],
      filter: 'waiting',
      now: NOW,
    })[0]?.reason).toMatch(/months/);
    expect(selectReadNext({
      books: [makeBook({ id: 'bad', dateAdded: 'nope' })],
      filter: 'waiting',
      now: NOW,
    })[0]?.reason).toMatch(/Longest-waiting unread book on your shelf/);
  });

  it('matches recent reading by collection shelf when author and series do not', () => {
    const picks = selectReadNext({
      books: [
        makeBook({
          id: 'recent',
          title: 'Recent Sci-Fi',
          author: 'Ursula Le Guin',
          status: 'reading',
          shelfIds: ['scifi'],
        }),
        makeBook({
          id: 'older',
          title: 'Older Unread',
          author: 'Octavia Butler',
          status: 'to-read',
          pageCount: 310,
          dateAdded: '2025-01-01T00:00:00.000Z',
        }),
        makeBook({
          id: 'shelf-match',
          title: 'Unread Sci-Fi',
          author: 'N. K. Jemisin',
          status: 'to-read',
          pageCount: 300,
          dateAdded: '2026-11-01T00:00:00.000Z',
          shelfIds: ['scifi'],
        }),
      ],
      shelves: [{ id: 'scifi', name: 'Sci-Fi' }],
      now: NOW,
    });
    expect(picks.some((pick) => pick.kind === 'mood' && /Sci-Fi shelf/.test(pick.reason))).toBe(true);
  });

  it('orders longest-waiting unread books first', () => {
    const picks = selectReadNext({ books: library, filter: 'waiting', now: NOW, limit: 2 });
    expect(picks.map((pick) => pick.book.id)).toEqual(['waiting', 'expanse-2']);
    expect(picks[0]?.reason).toMatch(/waiting/i);
  });

  it('shuffles within quick, series, and waiting filters when more matches exist than the pick limit', () => {
    const manyQuick = Array.from({ length: 7 }, (_, index) => makeBook({
      id: `q${index}`,
      title: `Quick ${index}`,
      pageCount: 100 + index,
      dateAdded: `2026-0${(index % 8) + 1}-01T00:00:00.000Z`,
    }));
    const rankedQuick = selectReadNext({ books: manyQuick, filter: 'quick', now: NOW, limit: 5 });
    const shuffledQuick = selectReadNext({
      books: manyQuick,
      filter: 'quick',
      now: NOW,
      limit: 5,
      shuffle: true,
      rng: createSeededRng(42),
    });
    expect(rankedQuick.map((pick) => pick.book.id)).toEqual(['q0', 'q1', 'q2', 'q3', 'q4']);
    expect(shuffledQuick).toHaveLength(5);
    expect(shuffledQuick.every((pick) => pick.kind === 'quick')).toBe(true);
    expect(shuffledQuick.map((pick) => pick.book.id).join(',')).not.toBe(rankedQuick.map((pick) => pick.book.id).join(','));

    const seriesBooks = [
      makeBook({ id: 'a1', seriesName: 'Alpha', seriesIndex: 1, status: 'read' }),
      makeBook({ id: 'a2', title: 'A2', seriesName: 'Alpha', seriesIndex: 2, status: 'to-read' }),
      makeBook({ id: 'b1', seriesName: 'Bravo', seriesIndex: 1, status: 'read' }),
      makeBook({ id: 'b2', title: 'B2', seriesName: 'Bravo', seriesIndex: 2, status: 'to-read' }),
      makeBook({ id: 'c1', seriesName: 'Charlie', seriesIndex: 1, status: 'reading' }),
      makeBook({ id: 'c2', title: 'C2', seriesName: 'Charlie', seriesIndex: 2, status: 'to-read' }),
    ];
    const rankedSeries = selectReadNext({ books: seriesBooks, filter: 'series', now: NOW, limit: 2 });
    const shuffledSeries = selectReadNext({
      books: seriesBooks,
      filter: 'series',
      now: NOW,
      limit: 2,
      shuffle: true,
      rng: createSeededRng(7),
    });
    expect(rankedSeries.map((pick) => pick.book.id)).toEqual(['a2', 'b2']);
    expect(shuffledSeries.every((pick) => pick.kind === 'series')).toBe(true);
    expect(shuffledSeries.map((pick) => pick.book.id).join(',')).not.toBe(rankedSeries.map((pick) => pick.book.id).join(','));

    const waitingBooks = Array.from({ length: 7 }, (_, index) => makeBook({
      id: `w${index}`,
      title: `Wait ${index}`,
      pageCount: 300,
      dateAdded: `2026-0${index + 1}-01T00:00:00.000Z`,
    }));
    const rankedWaiting = selectReadNext({ books: waitingBooks, filter: 'waiting', now: NOW, limit: 5 });
    const shuffledWaiting = selectReadNext({
      books: waitingBooks,
      filter: 'waiting',
      now: NOW,
      limit: 5,
      shuffle: true,
      rng: createSeededRng(11),
    });
    expect(rankedWaiting.map((pick) => pick.book.id)).toEqual(['w0', 'w1', 'w2', 'w3', 'w4']);
    expect(shuffledWaiting.every((pick) => pick.kind === 'waiting')).toBe(true);
    expect(shuffledWaiting.map((pick) => pick.book.id).join(',')).not.toBe(rankedWaiting.map((pick) => pick.book.id).join(','));
  });

  it('returns a stable surprise set for the same seed and a different set after shuffle', () => {
    const first = selectReadNext({
      books: library,
      filter: 'surprise',
      now: NOW,
      rng: createSeededRng(1),
      shuffle: true,
    });
    const again = selectReadNext({
      books: library,
      filter: 'surprise',
      now: NOW,
      rng: createSeededRng(1),
      shuffle: true,
    });
    const shuffled = selectReadNext({
      books: library,
      filter: 'surprise',
      now: NOW,
      rng: createSeededRng(99),
      shuffle: true,
    });
    expect(first.map((pick) => pick.book.id)).toEqual(again.map((pick) => pick.book.id));
    expect(first.every((pick) => pick.kind === 'surprise')).toBe(true);
    expect(shuffled.map((pick) => pick.book.id).join(',')).not.toBe(first.map((pick) => pick.book.id).join(','));
  });

  it('fills remaining mix slots from leftover unread books', () => {
    const picks = selectReadNext({
      books: [
        makeBook({ id: 'a', title: 'A', pageCount: 300, dateAdded: '2026-01-01T00:00:00.000Z' }),
        makeBook({ id: 'b', title: 'B', pageCount: 310, dateAdded: '2026-02-01T00:00:00.000Z' }),
        makeBook({ id: 'c', title: 'C', pageCount: 320, dateAdded: '2026-03-01T00:00:00.000Z' }),
        makeBook({ id: 'd', title: 'D', pageCount: 330, dateAdded: '2026-04-01T00:00:00.000Z' }),
        makeBook({ id: 'e', title: 'E', pageCount: 340, dateAdded: '2026-05-01T00:00:00.000Z' }),
        makeBook({ id: 'f', title: 'F', pageCount: 350, dateAdded: '2026-06-01T00:00:00.000Z' }),
      ],
      now: NOW,
      limit: 5,
    });
    expect(picks).toHaveLength(5);
    expect(picks[0]?.book.id).toBe('a');
  });

  it('treats a started series without volume numbers as next-in-series', () => {
    const picks = selectReadNext({
      books: [
        makeBook({ id: 'read', title: 'First', seriesName: 'Loose Series', status: 'read' }),
        makeBook({ id: 'next', title: 'Second', seriesName: 'Loose Series', status: 'to-read' }),
      ],
      filter: 'series',
      now: NOW,
    });
    expect(picks[0]?.book.id).toBe('next');
    expect(picks[0]?.reason).toMatch(/Loose Series/);
  });

  it('still returns the only unread book when the shelf has one candidate', () => {
    const picks = selectReadNext({
      books: [makeBook({ id: 'only', title: 'Only Unread', pageCount: 0, dateAdded: 'bad' })],
      now: NOW,
    });
    expect(picks).toHaveLength(1);
    expect(picks[0]?.book.id).toBe('only');
  });
});

describe('available reading window', () => {
  it('filters loaned copies, unknown lengths and books above the selected page budget without losing series history', () => {
    const books = [
      makeBook({ id: 'one', status: 'read', seriesName: 'Series', seriesIndex: 1 }),
      makeBook({ id: 'two', seriesName: 'Series', seriesIndex: 2, pageCount: 100 }),
      makeBook({ id: 'long', pageCount: 400 }),
      makeBook({ id: 'unknown', pageCount: 0 }),
      makeBook({ id: 'lent', pageCount: 80, loan: { borrowerName: 'Reader', lentAt: '2026-12-01' } }),
    ];
    expect(selectReadNext({ books, maxPages: 120, availableOnly: true }).map((pick) => pick.book.id)).toEqual(['two']);
    expect(selectReadNext({ books, maxPages: 120, availableOnly: true, filter: 'series' })[0]?.book.id).toBe('two');
    expect(getUnreadBacklogInsights(books).unreadCount).toBe(4);
  });
});

it('does not recommend a later series volume when the next volume is outside the time window', () => {
  const books = [
    makeBook({ id: 'one', status: 'read', seriesName: 'Series', seriesIndex: 1 }),
    makeBook({ id: 'two', seriesName: 'Series', seriesIndex: 2, pageCount: 400 }),
    makeBook({ id: 'three', seriesName: 'Series', seriesIndex: 3, pageCount: 80 }),
  ];
  expect(selectReadNext({ books, maxPages: 120, availableOnly: true, filter: 'series' })).toEqual([]);
});

it('chooses an eligible alternate copy of the next series volume without skipping to a later one', () => {
  const books = [
    makeBook({ id: 'one', status: 'read', seriesName: 'Series', seriesIndex: 1 }),
    makeBook({ id: 'two-lent', seriesName: 'Series', seriesIndex: 2, pageCount: 80, loan: { borrowerName: 'Reader', lentAt: '2026-12-01' } }),
    makeBook({ id: 'two-long', seriesName: 'Series', seriesIndex: 2, pageCount: 500 }),
    makeBook({ id: 'two-available', seriesName: 'Series', seriesIndex: 2, pageCount: 100 }),
    makeBook({ id: 'three', seriesName: 'Series', seriesIndex: 3, pageCount: 80 }),
  ];
  expect(selectReadNext({ books, maxPages: 120, availableOnly: true, filter: 'series' }).map((pick) => pick.book.id)).toEqual(['two-available']);
});
