import type { BookEntry, ReadingSession, Shelf } from '../types.ts';
import { findDuplicateIsbnGroups } from '../utils/libraryDuplicates.ts';
import { findEditionDuplicateGroups } from '../utils/editionDuplicates.ts';
import { hasPhysicalLocation } from '../utils/physicalLocation.ts';
import { openLoan, loanDueDate, isLoanOverdue } from '../utils/loans.ts';
import { localDateKey } from '../utils/formatDate.ts';
import { activityDateKey } from '../stats/readingStats.ts';
import { getUnreadBacklogInsights } from '../shelf/readNext.ts';

export interface ShelfBenchmarkInput {
  targetBooks: number;
  detected: number;
  initiallyCorrect: number;
  verifiedSaved: number;
  elapsedSeconds: number;
  manualSeconds?: number;
}

/** Counts are supplied by a human comparing the scan against the physical shelf.
 * Timing must cover capture, review, and save; comparison must cover the same verified titles.
 */
export function shelfBenchmark(input: ShelfBenchmarkInput, at = new Date()) {
  const { targetBooks, detected, initiallyCorrect, verifiedSaved, elapsedSeconds, manualSeconds } = input;
  const counts = [targetBooks, detected, initiallyCorrect, verifiedSaved];
  if (counts.some((value) => !Number.isSafeInteger(value) || value < 0)
      || targetBooks === 0 || initiallyCorrect > Math.min(detected, targetBooks)
      || verifiedSaved > targetBooks || !Number.isFinite(elapsedSeconds) || elapsedSeconds <= 0
      || (manualSeconds != null && (!Number.isFinite(manualSeconds) || manualSeconds <= 0))) {
    throw new Error('Enter valid measured counts and positive times. Correct matches cannot exceed detections or target books.');
  }
  return {
    schema: 'spine-scanner.shelf-benchmark.v1',
    measuredAt: at.toISOString(),
    ...input,
    initialPrecision: detected ? initiallyCorrect / detected : null,
    initialRecall: initiallyCorrect / targetBooks,
    completionRate: verifiedSaved / targetBooks,
    verifiedBooksPerMinute: verifiedSaved * 60 / elapsedSeconds,
    speedupVsManual: manualSeconds && verifiedSaved > 0 ? manualSeconds / elapsedSeconds : null,
  };
}

export function householdLoans(books: BookEntry[], now = new Date()) {
  const groups = new Map<string, { borrower: string; loans: Array<{ book: BookEntry; due: string; overdue: boolean }> }>();
  for (const book of books) {
    const loan = openLoan(book);
    if (!loan) continue;
    const borrower = loan.lentTo.trim();
    const key = borrower.toLocaleLowerCase();
    const group = groups.get(key) ?? { borrower, loans: [] };
    group.loans.push({ book, due: loan.dueAt, overdue: isLoanOverdue(book, now) });
    groups.set(key, group);
  }
  return [...groups.values()].map((group) => ({
    ...group,
    loans: group.loans.sort((a, b) => (loanDueDate(a.book)?.getTime() ?? Infinity) - (loanDueDate(b.book)?.getTime() ?? Infinity)
      || a.book.title.localeCompare(b.book.title)),
  })).sort((a, b) => a.borrower.localeCompare(b.borrower));
}

/** Versioned, aggregate-only contract for the Intellectual pillar. Never includes
 * book titles, ISBNs, borrower names, loan dates, notes, photos, or user/account IDs.
 * It is prepared locally and only transferred if the reader chooses to download it.
 */
export function libraryIntelligenceSnapshot(books: BookEntry[], shelves: Shelf[], sessions: ReadingSession[], now = new Date()) {
  const year = now.getFullYear();
  const today = localDateKey(now);
  const inYear = (date: string | null | undefined) => {
    const key = activityDateKey(date);
    return Boolean(key && key.startsWith(`${year}-`) && key <= today);
  };
  const readingSessions = sessions.filter((session) => inYear(session.date));
  const finishes = books.filter((book) => book.status === 'read' && inYear(book.finishedAt));
  const backlog = getUnreadBacklogInsights(books, sessions, now);
  const loans = householdLoans(books, now).flatMap((group) => group.loans);
  const nonnegative = (value: number) => Number.isFinite(value) ? Math.max(0, value) : 0;
  return {
    schema: 'hondo.life-intelligence.reading.v1',
    source: 'spine-scanner',
    pillar: 'Intellectual',
    generatedAt: now.toISOString(),
    year,
    metrics: {
      booksOwned: books.length,
      unreadBooks: backlog.unreadCount,
      currentlyReading: books.filter((book) => book.status === 'reading').length,
      finishedThisYear: finishes.length,
      pagesFinishedThisYear: finishes.reduce((sum, book) => sum + nonnegative(book.pageCount), 0),
      loggedReadingMinutesThisYear: readingSessions.reduce((sum, session) => sum + nonnegative(session.durationMin), 0),
      loggedReadingSessionsThisYear: readingSessions.length,
      namedShelves: shelves.length,
      mappedBooks: books.filter(hasPhysicalLocation).length,
      needsReview: books.filter((book) => book.needsReview).length,
      exactDuplicateGroups: findDuplicateIsbnGroups(books).length,
      possibleEditionGroups: findEditionDuplicateGroups(books).length,
      lentOut: loans.length,
      overdueLoans: loans.filter((loan) => loan.overdue).length,
      unreadDaysEstimate: backlog.estimatedDays,
      unreadBooksMissingPageCount: backlog.booksMissingPageCount,
    },
  };
}
