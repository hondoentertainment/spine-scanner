import type { BookEntry, ReadingSession } from '../types.ts';
import { localDateKey, parseDisplayDate } from './formatDate.ts';

export const WEEKDAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

export type CalendarMonth = {
  year: number;
  monthIndex: number;
};

export type CalendarDayCell = {
  dateKey: string;
  day: number;
  inMonth: boolean;
};

export type CalendarSessionEvent = {
  session: ReadingSession;
  book: BookEntry | null;
};

export type CalendarDayEvents = {
  sessions: CalendarSessionEvent[];
  finished: BookEntry[];
};

export type CalendarMonthTotals = {
  sessions: number;
  minutes: number;
  pages: number;
  finished: number;
};

/** Local calendar day for a session date or a finishedAt timestamp. */
export function calendarDayFromValue(value: string | null | undefined): string | null {
  if (value == null) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const parsed = parseDisplayDate(trimmed);
  if (!parsed) return null;
  return localDateKey(parsed);
}

export function monthPrefix(year: number, monthIndex: number): string {
  return `${year}-${String(monthIndex + 1).padStart(2, '0')}`;
}

export function currentMonth(now: Date = new Date()): CalendarMonth {
  return { year: now.getFullYear(), monthIndex: now.getMonth() };
}

export function shiftMonth(year: number, monthIndex: number, delta: number): CalendarMonth {
  const next = new Date(year, monthIndex + delta, 1);
  return { year: next.getFullYear(), monthIndex: next.getMonth() };
}

export function monthLabel(year: number, monthIndex: number): string {
  return new Date(year, monthIndex, 1).toLocaleDateString(undefined, {
    month: 'long',
    year: 'numeric',
  });
}

function dateKey(year: number, monthIndex: number, day: number): string {
  return `${year}-${String(monthIndex + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** Sunday-start month grid, including leading and trailing days from adjacent months. */
export function buildMonthGrid(year: number, monthIndex: number): CalendarDayCell[] {
  const firstWeekday = new Date(year, monthIndex, 1).getDay();
  const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();
  const cells: CalendarDayCell[] = [];

  const previous = shiftMonth(year, monthIndex, -1);
  const daysInPrevious = new Date(previous.year, previous.monthIndex + 1, 0).getDate();
  for (let offset = firstWeekday - 1; offset >= 0; offset -= 1) {
    const day = daysInPrevious - offset;
    cells.push({
      dateKey: dateKey(previous.year, previous.monthIndex, day),
      day,
      inMonth: false,
    });
  }

  for (let day = 1; day <= daysInMonth; day += 1) {
    cells.push({
      dateKey: dateKey(year, monthIndex, day),
      day,
      inMonth: true,
    });
  }

  const trailing = (7 - (cells.length % 7)) % 7;
  const following = shiftMonth(year, monthIndex, 1);
  for (let day = 1; day <= trailing; day += 1) {
    cells.push({
      dateKey: dateKey(following.year, following.monthIndex, day),
      day,
      inMonth: false,
    });
  }

  return cells;
}

export function indexCalendarEvents(
  books: BookEntry[],
  sessions: ReadingSession[],
): Map<string, CalendarDayEvents> {
  const booksById = new Map(books.map((book) => [book.id, book]));
  const index = new Map<string, CalendarDayEvents>();

  const bucket = (key: string): CalendarDayEvents => {
    const existing = index.get(key);
    if (existing) return existing;
    const created: CalendarDayEvents = { sessions: [], finished: [] };
    index.set(key, created);
    return created;
  };

  for (const session of sessions) {
    const key = calendarDayFromValue(session.date);
    if (!key) continue;
    bucket(key).sessions.push({
      session,
      book: booksById.get(session.bookId) ?? null,
    });
  }

  for (const book of books) {
    const key = calendarDayFromValue(book.finishedAt);
    if (!key) continue;
    bucket(key).finished.push(book);
  }

  for (const events of index.values()) {
    events.sessions.sort((a, b) => a.session.id.localeCompare(b.session.id));
    events.finished.sort((a, b) => a.title.localeCompare(b.title));
  }

  return index;
}

export function eventsOnDay(
  index: Map<string, CalendarDayEvents>,
  dateKeyValue: string,
): CalendarDayEvents {
  return index.get(dateKeyValue) ?? { sessions: [], finished: [] };
}

export function monthTotals(
  index: Map<string, CalendarDayEvents>,
  year: number,
  monthIndex: number,
): CalendarMonthTotals {
  const prefix = monthPrefix(year, monthIndex);
  let sessions = 0;
  let minutes = 0;
  let pages = 0;
  let finished = 0;

  for (const [key, events] of index) {
    if (!key.startsWith(`${prefix}-`)) continue;
    sessions += events.sessions.length;
    minutes += events.sessions.reduce((sum, item) => sum + item.session.durationMin, 0);
    pages += events.sessions.reduce((sum, item) => sum + item.session.pagesRead, 0);
    finished += events.finished.length;
  }

  return { sessions, minutes, pages, finished };
}

export function dayAriaLabel(dateKeyValue: string, events: CalendarDayEvents): string {
  const parsed = parseDisplayDate(dateKeyValue);
  const formatted = parsed
    ? parsed.toLocaleDateString(undefined, {
      weekday: 'long',
      month: 'long',
      day: 'numeric',
      year: 'numeric',
    })
    : dateKeyValue;
  const parts = [formatted];
  if (events.sessions.length === 1) parts.push('1 reading session');
  else if (events.sessions.length > 1) parts.push(`${events.sessions.length} reading sessions`);
  if (events.finished.length === 1) parts.push('1 finished book');
  else if (events.finished.length > 1) parts.push(`${events.finished.length} finished books`);
  if (events.sessions.length === 0 && events.finished.length === 0) parts.push('no reading');
  return parts.join(', ');
}

export function formatDayHeading(dateKeyValue: string): string {
  const parsed = parseDisplayDate(dateKeyValue);
  if (!parsed) return dateKeyValue;
  return parsed.toLocaleDateString(undefined, {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  });
}
