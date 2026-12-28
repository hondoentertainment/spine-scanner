import { describe, expect, it } from 'vitest';
import type { BookEntry, ReadingSession } from '../types.ts';
import { householdLoans, libraryIntelligenceSnapshot, shelfBenchmark } from './libraryIntelligence.ts';
const book = (partial: Partial<BookEntry> = {}): BookEntry => ({
  id: 'secret-id', isbn: '9780807083697', title: 'Private novel title', author: 'Private author',
  pageCount: 200, amazonLink: '', coverImg: 'private-cover', status: 'to-read',
  notes: 'private note', dateAdded: '2026-03-15', shelfIds: [], ...partial,
});
const now = new Date(2026, 11, 25, 12);
describe('real shelf benchmark', () => {
  const input = { targetBooks: 10, detected: 9, initiallyCorrect: 8, verifiedSaved: 10, elapsedSeconds: 120, manualSeconds: 240 };
  it('reports only measured counts and rates', () => {
    expect(shelfBenchmark(input, now)).toMatchObject({
      initialPrecision: 8 / 9, initialRecall: 0.8, completionRate: 1, verifiedBooksPerMinute: 5, speedupVsManual: 2,
    });
    expect(shelfBenchmark({ ...input, detected: 0, initiallyCorrect: 0, verifiedSaved: 0 }, now)).toMatchObject({
      initialPrecision: null, initialRecall: 0, verifiedBooksPerMinute: 0, speedupVsManual: null,
    });
  });
  it.each([{ targetBooks: 0 }, { detected: 7 }, { initiallyCorrect: 11 }, { verifiedSaved: 11 }, { elapsedSeconds: 0 }, { manualSeconds: -1 }, { verifiedSaved: 2.5 }])('rejects inconsistent measurements %o', (overrides) => {
    expect(() => shelfBenchmark({ ...input, ...overrides }, now)).toThrow();
  });
});
describe('household and Hondo intelligence', () => {
  it('groups only active loans, including duplicate copies by their IDs', () => {
    const loan = { borrowerName: 'Private borrower', lentAt: '2026-11-01', dueAt: '2026-12-01' };
    const groups = householdLoans([
      book({ id: 'a', loan }),
      book({ id: 'b', loan: { ...loan, dueAt: '2027-01-01' } }),
      book({ id: 'returned', lentTo: 'Other', lentAt: '2026-01-01', returnedAt: '2026-02-01' }),
    ], now);
    expect(groups).toHaveLength(1);
    expect(groups[0].loans.map(({ book: copy, overdue }) => ({ id: copy.id, overdue }))).toEqual([
      { id: 'a', overdue: true }, { id: 'b', overdue: false },
    ]);
  });
  it('exports aggregate year metrics without any private identifiers or book metadata', () => {
    const books = [
      book({ status: 'read', finishedAt: '2026-06-15', locationRoom: 'Private room' }),
      book({ id: '2', isbn: '9780306406157', status: 'reading', loan: { borrowerName: 'Private borrower', lentAt: '2026-11-01' } }),
      book({ id: 'old', status: 'read', finishedAt: '2025-12-31', isbn: '9780446675505' }),
    ];
    const sessions: ReadingSession[] = [
      { id: 'private-session', bookId: 'secret-id', date: '2026-12-25', durationMin: 35, pagesRead: 20 },
      { id: 'future', bookId: 'secret-id', date: '2026-12-26', durationMin: 50, pagesRead: 20 },
    ];
    const report = libraryIntelligenceSnapshot(books, [], sessions, now);
    expect(report).toMatchObject({ source: 'spine-scanner', pillar: 'Intellectual', year: 2026, metrics: {
      booksOwned: 3, currentlyReading: 1, finishedThisYear: 1, pagesFinishedThisYear: 200,
      loggedReadingMinutesThisYear: 35, loggedReadingSessionsThisYear: 1, mappedBooks: 1, lentOut: 1,
    } });
    const exported = JSON.stringify(report);
    for (const secret of ['Private novel title', 'Private borrower', 'Private room', 'private note', 'secret-id', 'private-cover', '9780807083697', 'private-session']) {
      expect(exported).not.toContain(secret);
    }
  });
});
