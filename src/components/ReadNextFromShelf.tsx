import { useMemo, useState } from 'react';
import { BookOpen, Shuffle } from 'lucide-react';
import { useBookStore } from '../store/useBookStore.ts';
import { useReadingSessionStore } from '../store/useReadingSessionStore.ts';
import { getBookCoverSrc } from '../utils/bookPresentation.ts';
import { formatLocaleDate } from '../utils/formatDate.ts';
import { pluralize } from '../utils/plural.ts';
import {
  createSeededRng,
  getUnreadBacklogInsights,
  selectReadNext,
  type ReadNextFilter,
} from '../shelf/readNext.ts';
import type { BookEntry } from '../types.ts';
import { useToast } from './Toast.tsx';
import s from './ReadNextFromShelf.module.css';

const FILTERS: Array<{ id: ReadNextFilter; label: string }> = [
  { id: 'quick', label: 'Quick read' },
  { id: 'series', label: 'Next in series' },
  { id: 'waiting', label: 'Longest waiting' },
  { id: 'surprise', label: 'Surprise me' },
];

function paceCopy(source: 'sessions' | 'finished-books' | 'default', pagesPerDay: number): string {
  if (source === 'sessions') return `${pagesPerDay} pages a day from your reading sessions`;
  if (source === 'finished-books') return `${pagesPerDay} pages a day from books you have finished`;
  return `${pagesPerDay} pages a day until there is enough reading history`;
}

function emptyFilterCopy(filter: ReadNextFilter): string {
  if (filter === 'quick') return 'No unread books under 250 pages. Add a page count, or try another filter.';
  if (filter === 'series') return 'No unread sequels in a series you have started.';
  if (filter === 'waiting') return 'No unread books to sort by waiting time.';
  if (filter === 'surprise') return 'No available unread books to pick from.';
  return 'No available unread books match this filter.';
}

export default function ReadNextFromShelf({
  onOpenBook,
}: {
  onOpenBook?: (book: BookEntry) => void;
}) {
  const books = useBookStore((state) => state.books);
  const shelves = useBookStore((state) => state.shelves);
  const updateBookStatus = useBookStore((state) => state.updateBookStatus);
  const sessions = useReadingSessionStore((state) => state.sessions);
  const { toast } = useToast();
  const [finishDays, setFinishDays] = useState(0);
  const [filter, setFilter] = useState<ReadNextFilter>('mix');
  const [shuffleNonce, setShuffleNonce] = useState(0);
  const [announcement, setAnnouncement] = useState('');

  const insights = useMemo(
    () => getUnreadBacklogInsights(books, sessions),
    [books, sessions],
  );
  const picks = useMemo(
    () => selectReadNext({
      books,
      shelves,
      filter,
      availableOnly: true,
      maxPages: finishDays ? finishDays * insights.pagesPerDay : undefined,
      rng: createSeededRng(shuffleNonce + 1),
      shuffle: shuffleNonce > 0 || filter === 'surprise',
    }),
    [books, shelves, filter, shuffleNonce, finishDays, insights.pagesPerDay],
  );

  const startReading = (id: string, title: string) => {
    updateBookStatus(id, 'reading');
    const message = `Started reading ${title}.`;
    setAnnouncement(message);
    toast(message, 'success');
  };

  const chooseFilter = (next: ReadNextFilter) => {
    setFilter((current) => (current === next ? 'mix' : next));
    setShuffleNonce(0);
  };

  return (
    <section className={`glass ${s.wrap}`} aria-labelledby="read-next-heading">
      <div className={s.head}>
        <div>
          <p className={s.eyebrow}>
            <BookOpen size={14} aria-hidden />
            From books you already own
          </p>
          <h2 id="read-next-heading" className={s.title}>Read next from your shelf</h2>
          <p className={s.lede}>
            Picks from unread copies already in your library. Suggestions for books you do not own stay on the recommendations page.
          </p>
        </div>
      </div>

      <p className={s.live} role="status" aria-live="polite">{announcement}</p>

      {insights.unreadCount === 0 ? (
        <div className={s.empty} data-testid="read-next-empty">
          <p>No unread books on your shelf. Everything owned is in progress, finished, or marked DNF.</p>
        </div>
      ) : (
        <>
          <dl className={s.insights} aria-label="Unread backlog insights">
            <div>
              <dt>Unread</dt>
              <dd>{insights.unreadCount}</dd>
            </div>
            <div>
              <dt>Time to finish</dt>
              <dd>
                {insights.estimatedHours != null && insights.estimatedDays != null
                  ? `${insights.estimatedHours} hr · ${pluralize(insights.estimatedDays, 'day')}`
                  : 'Add page counts'}
              </dd>
            </div>
            <div>
              <dt>Quick wins</dt>
              <dd>{insights.quickWinCount}</dd>
            </div>
            <div>
              <dt>Oldest unread</dt>
              <dd>
                {insights.oldestUnread
                  ? `${insights.oldestUnread.title} · ${formatLocaleDate(insights.oldestUnread.dateAdded)}`
                  : 'Date unknown'}
              </dd>
            </div>
          </dl>
          <p className={s.pace}>
            Estimate uses {paceCopy(insights.paceSource, insights.pagesPerDay)}.
            {insights.booksMissingPageCount > 0
              ? ` ${pluralize(insights.booksMissingPageCount, 'unread book')} ${insights.booksMissingPageCount === 1 ? 'has' : 'have'} no page count, so ${insights.booksMissingPageCount === 1 ? 'it is' : 'they are'} left out of the time estimate.`
              : ''}
          </p>

          <label className={s.windowField}>
            Time to finish
            <select value={finishDays} onChange={(event) => { setFinishDays(Number(event.target.value)); setShuffleNonce(0); }}>
              <option value={0}>Any length</option>
              {[3, 7, 14, 30].map((days) => <option key={days} value={days}>Within {days} days</option>)}
            </select>
          </label>
          {finishDays > 0 && <p className={s.pace}>Up to {finishDays * insights.pagesPerDay} pages at your estimated pace. Unknown page counts and lent-out copies are excluded.</p>}
          <div className={s.toolbar}>
            <div className={s.filters} role="group" aria-label="Read next filters">
              {FILTERS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`${s.filter} ${filter === item.id ? s.filterActive : ''}`}
                  aria-pressed={filter === item.id}
                  onClick={() => chooseFilter(item.id)}
                >
                  {item.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              className={s.shuffle}
              onClick={() => setShuffleNonce((value) => value + 1)}
              disabled={insights.unreadCount < 2}
            >
              <Shuffle size={16} aria-hidden />
              Shuffle
            </button>
          </div>

          {picks.length === 0 ? (
            <div className={s.empty} data-testid="read-next-filter-empty">
              <p>{finishDays ? 'No available unread books match this time window and filter. Try a longer window or another filter.' : emptyFilterCopy(filter)}</p>
            </div>
          ) : (
            <ul className={s.list} aria-label="Read next from your shelf">
              {picks.map((pick) => (
                <li key={pick.book.id} className={s.card}>
                  <img
                    src={getBookCoverSrc(pick.book.coverImg)}
                    alt=""
                    className={s.cover}
                    loading="lazy"
                    decoding="async"
                  />
                  <div className={s.body}>
                    <p className={s.reason}>{pick.reason}</p>
                    {onOpenBook ? (
                      <button
                        type="button"
                        className={s.titleBtn}
                        onClick={() => onOpenBook(pick.book)}
                      >
                        <h3 className={s.bookTitle}>{pick.book.title}</h3>
                      </button>
                    ) : (
                      <h3 className={s.bookTitle}>{pick.book.title}</h3>
                    )}
                    <p className={s.author}>{pick.book.author}</p>
                    <p className={s.meta}>
                      {pick.book.pageCount > 0 ? `${pick.book.pageCount} pages` : 'Page count unknown'}
                    </p>
                  </div>
                  <button
                    type="button"
                    className={s.start}
                    onClick={() => startReading(pick.book.id, pick.book.title)}
                    aria-label={`Start reading: ${pick.book.title}`}
                  >
                    Start reading
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
