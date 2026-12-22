import { useMemo } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Layers, Library, ScanLine } from 'lucide-react';
import { useBookStore } from '../store/useBookStore.ts';
import { groupSeriesShelf } from '../stats/seriesShelf.ts';
import { getBookCoverSrc } from '../utils/bookPresentation.ts';
import { pluralize } from '../utils/plural.ts';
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

  const openBook = (isbn: string) => {
    navigate(`/library?isbn=${encodeURIComponent(isbn)}`);
  };

  if (groups.length === 0) {
    return (
      <div className={s.wrap}>
        <header className={`glass ${s.hero}`}>
          <span className={s.eyebrow}>
            <Layers size={14} aria-hidden />
            Series shelf
          </span>
          <h1 className={s.title}>Series shelf</h1>
          <p className={s.lede}>
            Group the volumes you own, see how far through a series you are, and jump to the next unread book.
          </p>
        </header>
        <section className={`glass ${s.empty}`} aria-label="No series tagged yet">
          <h2 className={s.emptyTitle}>No series tagged yet</h2>
          <p>
            Open a book, tap edit, and fill in Series plus an optional volume number. Fractional numbers such as 1.5 sit between whole volumes. Books without a number stay at the end of the stack.
          </p>
          <div className={s.heroActions}>
            <button type="button" className={`glass ${s.primary}`} onClick={() => navigate('/library')}>
              <Library size={18} aria-hidden />
              Open library
            </button>
            <button type="button" className={`glass ${s.secondary}`} onClick={() => navigate('/scan')}>
              <ScanLine size={18} aria-hidden />
              Scan a book
            </button>
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className={s.wrap}>
      <header className={`glass ${s.hero}`}>
        <span className={s.eyebrow}>
          <Layers size={14} aria-hidden />
          {pluralize(groups.length, 'series', 'series')}
        </span>
        <h1 className={s.title}>Series shelf</h1>
        <p className={s.lede}>
          Volumes are ordered by series number. The next unread book is marked so you can pick up where you left off.
        </p>
      </header>

      <ul className={s.seriesList}>
        {groups.map((group) => {
          const focused = focusName !== '' && group.name === focusName;
          return (
            <li key={group.name}>
              <article
                className={`glass ${s.card} ${focused ? s.cardFocus : ''}`}
                aria-labelledby={`series-${encodeURIComponent(group.name)}`}
              >
                <div className={s.cardHead}>
                  <h2 id={`series-${encodeURIComponent(group.name)}`} className={s.seriesName}>{group.name}</h2>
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
                          onClick={() => openBook(book.isbn)}
                          aria-label={`${book.title}${indexLabel ? `, book ${indexLabel}` : ''}${isNext ? ', next unread' : ''}`}
                        >
                          <img
                            src={getBookCoverSrc(book.coverImg)}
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
