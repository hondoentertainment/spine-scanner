import { describe, expect, it } from 'vitest';
import type { BookEntry, ReadingSession } from '../../types';
import { localDateKey } from '../formatDate';
import {
  buildMonthGrid,
  calendarDayFromValue,
  currentMonth,
  dayAriaLabel,
  eventsOnDay,
  formatDayHeading,
  indexCalendarEvents,
  monthLabel,
  monthPrefix,
  monthTotals,
  shiftMonth,
} from '../readingCalendar';

/** Noon on a local calendar day, stored as the ISO timestamps books use. */
function localNoonIso(year: number, monthIndex: number, day: number): string {
  return new Date(year, monthIndex, day, 12, 0, 0).toISOString();
}

const book = (overrides: Partial<BookEntry> = {}): BookEntry => ({
  id: 'book-1',
  isbn: '9780141036144',
  title: '1984',
  author: 'George Orwell',
  pageCount: 328,
  amazonLink: '',
  coverImg: '',
  status: 'read',
  notes: '',
  dateAdded: '2026-01-01T00:00:00.000Z',
  shelfIds: [],
  ...overrides,
});

const session = (overrides: Partial<ReadingSession> = {}): ReadingSession => ({
  id: 'session-1',
  bookId: 'book-1',
  durationMin: 25,
  pagesRead: 18,
  date: '2026-12-15',
  ...overrides,
});

describe('readingCalendar', () => {
  it('keeps date-only session days and converts finishedAt timestamps to the local calendar', () => {
    const utcMidnight = '2026-12-15T00:00:00.000Z';
    expect(calendarDayFromValue('2026-12-15')).toBe('2026-12-15');
    expect(calendarDayFromValue(localNoonIso(2026, 11, 15))).toBe('2026-12-15');
    expect(calendarDayFromValue(utcMidnight)).toBe(localDateKey(new Date(utcMidnight)));
    expect(calendarDayFromValue('')).toBeNull();
    expect(calendarDayFromValue('not-a-date')).toBeNull();
    expect(calendarDayFromValue(null)).toBeNull();
  });

  it('builds a Sunday-start December 2026 grid with adjacent-month padding', () => {
    const cells = buildMonthGrid(2026, 11);
    expect(cells[0]).toEqual({ dateKey: '2026-11-29', day: 29, inMonth: false });
    expect(cells.find((cell) => cell.dateKey === '2026-12-01')).toEqual({
      dateKey: '2026-12-01',
      day: 1,
      inMonth: true,
    });
    expect(cells.at(-1)?.inMonth).toBe(false);
    expect(cells.length % 7).toBe(0);
    expect(cells.filter((cell) => cell.inMonth)).toHaveLength(31);
  });

  it('shifts months across year boundaries', () => {
    expect(shiftMonth(2026, 0, -1)).toEqual({ year: 2025, monthIndex: 11 });
    expect(shiftMonth(2026, 11, 1)).toEqual({ year: 2027, monthIndex: 0 });
    expect(monthPrefix(2026, 11)).toBe('2026-12');
    expect(monthLabel(2026, 11)).toMatch(/December/);
    expect(currentMonth(new Date(2026, 11, 23))).toEqual({ year: 2026, monthIndex: 11 });
  });

  it('groups sessions and finished books onto the same local day', () => {
    const index = indexCalendarEvents(
      [
        book({ finishedAt: localNoonIso(2026, 11, 15) }),
        book({ id: 'book-2', title: 'Dune', isbn: '9780441013593', finishedAt: localNoonIso(2026, 10, 2) }),
        book({ id: 'book-3', title: 'No finish', finishedAt: null }),
      ],
      [
        session(),
        session({ id: 'session-2', durationMin: 40, pagesRead: 12, date: '2026-12-15' }),
        session({ id: 'session-3', bookId: 'missing', date: '2026-12-20' }),
        session({ id: 'session-4', date: 'bad-date' }),
      ],
    );

    const decemberFifteenth = eventsOnDay(index, '2026-12-15');
    expect(decemberFifteenth.sessions).toHaveLength(2);
    expect(decemberFifteenth.finished.map((entry) => entry.title)).toEqual(['1984']);
    expect(eventsOnDay(index, '2026-12-20').sessions[0]?.book).toBeNull();
    expect(eventsOnDay(index, '2026-12-01').sessions).toHaveLength(0);

    expect(monthTotals(index, 2026, 11)).toEqual({
      sessions: 3,
      minutes: 90,
      pages: 48,
      finished: 1,
    });
    expect(monthTotals(index, 2026, 10).finished).toBe(1);
  });

  it('describes a day for assistive tech and headings', () => {
    expect(dayAriaLabel('2026-12-15', { sessions: [], finished: [] })).toMatch(/no reading/);
    expect(dayAriaLabel('2026-12-15', {
      sessions: [{ session: session(), book: book() }],
      finished: [book()],
    })).toMatch(/1 reading session, 1 finished book/);
    expect(dayAriaLabel('2026-12-16', {
      sessions: [
        { session: session({ id: 'a' }), book: book() },
        { session: session({ id: 'b' }), book: book() },
      ],
      finished: [book(), book({ id: 'book-2', title: 'Dune' })],
    })).toMatch(/2 reading sessions, 2 finished books/);
    expect(formatDayHeading('2026-12-15')).toMatch(/December/);
    expect(formatDayHeading('not-a-date')).toBe('not-a-date');
    expect(dayAriaLabel('not-a-date', { sessions: [], finished: [] })).toMatch(/not-a-date/);
  });
});
