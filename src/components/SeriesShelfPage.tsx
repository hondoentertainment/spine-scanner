import { useMemo } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Layers, Library, ScanLine } from 'lucide-react';
import { useBookStore } from '../store/useBookStore.ts';
import { groupSeriesShelf } from '../stats/seriesShelf.ts';
import BookCover from './BookCover.tsx';
import { pluralize } from '../utils/plural.ts';
import layout from './ReadingLayout.module.css';
import s from './SeriesShelfPage.module.css';

const statusLabel: Record<string, string> = {
  'to-read': 'Want to read',
  reading: 'Reading',
  read: 'Finished',
  dnf: 'DNF',
};

export default function SeriesShelfPage() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const focusName = params.get('name')?.trim() ?? '';
  const books = useBookStore((state) => state.books);
  const groups = useMemo(() => groupSeriesShelf(books), [books]);

  const openBook = (bookId: string) => {
    navigate(`/library?id=${encodeURIComponent(bookId)}`);
  };

  if (groups.length === 0) {
    return (
      <div className={layout.page}>
        <header className={layout.header}>
          <h1 className={layout.title}>Series shelf</h1>
          <p className={layout.lede}>
            Track the volumes you own and pick up where you left off.
          </p>
        </header>
        <section className={s.empty} aria-label="No series tagged yet">
          <h2 className={layout.heading}>No series tagged yet</h2>
          <p>
            Open a book, tap Edit, and fill in Series. Add a volume number to put it in order.
          </p>
          <div className={layout.actions}>
            <button type="button" className={layout.primary} onClick={() => navigate('/library')}>
              <Library size={18} aria-hidden />
              Open library
            </button>
            <button type="button" className={layout.secondary} onClick={() => navigate('/scan?mode=shelf', { state: { returnOnShelfExit: true } })}>
              <Layers size={18} aria-hidden />
              Live shelf
            </button>
            <button type="button" className={layout.secondary} onClick={() => navigate('/scan')}>
              <ScanLine size={18} aria-hidden />
              Scan a book
            </button>
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className={layout.page}>
      <header className={layout.header}>
        <h1 className={layout.title}>Series shelf</h1>
        <p className={layout.lede}>
          {pluralize(groups.length, 'series', 'series')} · The next unread volume is highlighted.
        </p>
      </header>

      <ul className={s.seriesList}>
        {groups.map((group) => {
          const focused = focusName !== '' && group.name === focusName;
          return (
            <li key={group.name}>
              <article
                className={`${layout.section} ${focused ? s.cardFocus : ''}`}
                aria-labelledby={`series-${encodeURIComponent(group.name)}`}
              >
                <div className={s.cardHead}>
                  <h2 id={`series-${encodeURIComponent(group.name)}`} className={layout.heading}>{group.name}</h2>
                  <span className={s.progressLabel}>{group.read} of {group.owned} read</span>
                </div>
                <div
                  className={s.track}
                  role="progressbar"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={group.progressPct}
                  aria-label={`${group.name}, ${group.read} of ${group.owned} books read`}
                >
                  <span className={s.fill} style={{ width: `${group.progressPct}%` }} />
                </div>
                {group.nextUnread ? (
                  <p className={s.nextNote}>
                    Next up: {group.nextUnread.title}
                  </p>
                ) : (
                  <p className={s.nextNote}>Series complete.</p>
                )}
                <ul className={s.bookList}>
                  {group.books.map(({ book, indexLabel }) => {
                    const isNext = group.nextUnread?.id === book.id;
                    return (
                      <li key={book.id}>
                        <button
                          type="button"
                          className={`${s.bookBtn} ${isNext ? s.bookNext : ''}`}
                          onClick={() => openBook(book.id)}
                          aria-label={`${book.title}${indexLabel ? `, book ${indexLabel}` : ''}${isNext ? ', next unread' : ''}`}
                        >
                          <BookCover
                            coverImg={book.coverImg}
                            title={book.title}
                            author={book.author}
                            alt=""
                            className={s.cover}
                            loading="lazy"
                            decoding="async"
                          />
                          <span className={s.bookBody}>
                            <span className={s.bookTitle}>
                              {indexLabel ? `${indexLabel}. ` : ''}
                              {book.title}
                            </span>
                            <span className={s.bookMeta}>
                              {statusLabel[book.status] ?? book.status}
                              {isNext ? ' · Next unread' : ''}
                            </span>
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
                <button
                  type="button"
                  className={s.libraryLink}
                  onClick={() => navigate(`/library?series=${encodeURIComponent(group.name)}`)}
                >
                  Filter library to this series
                </button>
              </article>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
