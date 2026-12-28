import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ChevronLeft, ChevronRight, CheckCircle, Clock } from 'lucide-react';
import { useBookStore } from '../store/useBookStore.ts';
import { useReadingSessionStore } from '../store/useReadingSessionStore.ts';
import BookCover from './BookCover.tsx';
import { localDateKey } from '../utils/formatDate.ts';
import { pluralize } from '../utils/plural.ts';
import {
  WEEKDAY_LABELS,
  buildMonthGrid,
  currentMonth,
  dayAriaLabel,
  eventsOnDay,
  formatDayHeading,
  indexCalendarEvents,
  monthLabel,
  monthTotals,
  shiftMonth,
} from '../utils/readingCalendar.ts';
import layout from './ReadingLayout.module.css';
import s from './ReadingCalendarPage.module.css';

function sessionBookTitle(title: string | undefined): string {
  return title?.trim() ? title : 'Unknown book';
}

export default function ReadingCalendarPage() {
  const navigate = useNavigate();
  const books = useBookStore((state) => state.books);
  const sessions = useReadingSessionStore((state) => state.sessions);
  const todayKey = localDateKey();
  const nowMonth = currentMonth();
  const [year, setYear] = useState(nowMonth.year);
  const [monthIndex, setMonthIndex] = useState(nowMonth.monthIndex);
  const [selectedKey, setSelectedKey] = useState(todayKey);

  const eventIndex = useMemo(() => indexCalendarEvents(books, sessions), [books, sessions]);
  const cells = useMemo(() => buildMonthGrid(year, monthIndex), [year, monthIndex]);
  const totals = useMemo(() => monthTotals(eventIndex, year, monthIndex), [eventIndex, year, monthIndex]);
  const selectedEvents = eventsOnDay(eventIndex, selectedKey);
  const heading = monthLabel(year, monthIndex);
  const viewingCurrentMonth = year === nowMonth.year && monthIndex === nowMonth.monthIndex;

  const goToMonth = (nextYear: number, nextMonthIndex: number, nextSelected?: string) => {
    setYear(nextYear);
    setMonthIndex(nextMonthIndex);
    if (nextSelected) {
      setSelectedKey(nextSelected);
      return;
    }
    const prefix = `${nextYear}-${String(nextMonthIndex + 1).padStart(2, '0')}`;
    if (selectedKey.startsWith(`${prefix}-`)) return;
    if (todayKey.startsWith(`${prefix}-`)) {
      setSelectedKey(todayKey);
      return;
    }
    setSelectedKey(`${prefix}-01`);
  };

  const openBook = (isbn: string) => {
    navigate(`/library?isbn=${encodeURIComponent(isbn)}`);
  };

  return (
    <div className={layout.page}>
      <header className={layout.header}>
        <h1 className={layout.title}>This month on the shelf</h1>
        <p className={layout.lede}>
          Choose a day to see your reading sessions and finished books.
        </p>
      </header>

      <section className={s.calendarCard} aria-label="Month calendar">
        <div className={s.monthBar}>
          <button
            type="button"
            className={s.navBtn}
            onClick={() => {
              const previous = shiftMonth(year, monthIndex, -1);
              goToMonth(previous.year, previous.monthIndex);
            }}
            aria-label="Previous month"
          >
            <ChevronLeft size={20} aria-hidden />
          </button>
          <div className={s.monthCopy}>
            <h2 className={s.monthTitle}>{heading}</h2>
            <p className={s.monthMeta}>
              {pluralize(totals.sessions, 'session')}
              {' · '}
              {totals.minutes.toLocaleString()} min
              {' · '}
              {pluralize(totals.pages, 'page')}
              {' · '}
              {pluralize(totals.finished, 'book')} finished
            </p>
          </div>
          <button
            type="button"
            className={s.navBtn}
            onClick={() => {
              const next = shiftMonth(year, monthIndex, 1);
              goToMonth(next.year, next.monthIndex);
            }}
            aria-label="Next month"
          >
            <ChevronRight size={20} aria-hidden />
          </button>
        </div>

        {!viewingCurrentMonth && (
          <button
            type="button"
            className={s.todayBtn}
            onClick={() => goToMonth(nowMonth.year, nowMonth.monthIndex, todayKey)}
          >
            Jump to today
          </button>
        )}

        <div className={s.weekdays} aria-hidden="true">
          {WEEKDAY_LABELS.map((label) => (
            <span key={label} className={s.weekday}>{label}</span>
          ))}
        </div>

        <div className={s.grid} role="group" aria-label={`${heading} days`}>
          {cells.map((cell) => {
            const events = eventsOnDay(eventIndex, cell.dateKey);
            const selected = cell.dateKey === selectedKey;
            const isToday = cell.dateKey === todayKey;
            return (
              <button
                key={cell.dateKey}
                type="button"
                className={[
                  s.day,
                  cell.inMonth ? '' : s.dayOutside,
                  selected ? s.daySelected : '',
                  isToday ? s.dayToday : '',
                ].filter(Boolean).join(' ')}
                aria-label={dayAriaLabel(cell.dateKey, events)}
                aria-pressed={selected}
                aria-current={isToday ? 'date' : undefined}
                onClick={() => {
                  if (!cell.inMonth) {
                    const parsed = cell.dateKey.split('-').map(Number);
                    goToMonth(parsed[0], parsed[1] - 1, cell.dateKey);
                    return;
                  }
                  setSelectedKey(cell.dateKey);
                }}
              >
                <span className={s.dayNumber}>{cell.day}</span>
                <span className={s.marks}>
                  {events.sessions.length > 0 && (
                    <span className={s.sessionMark} title={`${events.sessions.length} sessions`}>
                      {events.sessions.length}
                    </span>
                  )}
                  {events.finished.length > 0 && (
                    <span className={s.finishedMark} title={`${events.finished.length} finished`}>
                      {events.finished.length}
                    </span>
                  )}
                </span>
              </button>
            );
          })}
        </div>

        <ul className={s.legend}>
          <li>
            <span className={`${s.legendSwatch} ${s.sessionMark}`} aria-hidden />
            Reading session
          </li>
          <li>
            <span className={`${s.legendSwatch} ${s.finishedMark}`} aria-hidden />
            Finished book
          </li>
        </ul>
      </section>

      <section className={s.detailCard} aria-label="Selected day">
        <div className={s.detailHead}>
          <h2 className={layout.heading}>{formatDayHeading(selectedKey)}</h2>
          {selectedKey === todayKey && <span className={s.todayPill}>Today</span>}
        </div>

        {selectedEvents.sessions.length === 0 && selectedEvents.finished.length === 0 ? (
          <p className={s.emptyDay}>No reading sessions or finished books on this day.</p>
        ) : (
          <div className={s.detailLists}>
            {selectedEvents.sessions.length > 0 && (
              <div>
                <h3 className={s.listTitle}>
                  <Clock size={15} aria-hidden />
                  Sessions
                </h3>
                <ul className={s.eventList}>
                  {selectedEvents.sessions.map(({ session, book }) => (
                    <li key={session.id}>
                      <button
                        type="button"
                        className={s.eventBtn}
                        onClick={() => {
                          if (book) openBook(book.isbn);
                        }}
                        disabled={!book}
                        aria-label={
                          book
                            ? `Open ${book.title} session, ${session.durationMin} min`
                            : `Unknown book session, ${session.durationMin} min`
                        }
                      >
                        <BookCover
                          coverImg={book?.coverImg ?? ''}
                          title={sessionBookTitle(book?.title)}
                          author={book?.author}
                          alt=""
                          className={s.eventCover}
                        />
                        <span className={s.eventBody}>
                          <span className={s.eventTitle}>{sessionBookTitle(book?.title)}</span>
                          <span className={s.eventMeta}>
                            {session.durationMin} min
                            {session.pagesRead > 0 ? ` · ${pluralize(session.pagesRead, 'page')}` : ''}
                          </span>
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {selectedEvents.finished.length > 0 && (
              <div>
                <h3 className={s.listTitle}>
                  <CheckCircle size={15} aria-hidden />
                  Finished
                </h3>
                <ul className={s.eventList}>
                  {selectedEvents.finished.map((book) => (
                    <li key={book.id}>
                      <button
                        type="button"
                        className={s.eventBtn}
                        onClick={() => openBook(book.isbn)}
                        aria-label={`Open ${book.title}`}
                      >
                        <BookCover
                          coverImg={book.coverImg}
                          title={book.title}
                          author={book.author}
                          alt=""
                          className={s.eventCover}
                        />
                        <span className={s.eventBody}>
                          <span className={s.eventTitle}>{book.title}</span>
                          <span className={s.eventMeta}>{book.author}</span>
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
