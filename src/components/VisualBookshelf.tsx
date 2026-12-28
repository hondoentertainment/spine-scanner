import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { BookEntry, Shelf } from '../types.ts';
import {
  bookshelfStatusLabel,
  groupBooksForBookshelf,
  loadBookshelfGroupBy,
  saveBookshelfGroupBy,
  spineMetricsForBook,
  splitBooksOntoPlanks,
  type BookshelfGroupBy,
} from '../utils/bookshelf.ts';
import { pluralize } from '../utils/plural.ts';
import s from './VisualBookshelf.module.css';

interface VisualBookshelfProps {
  books: BookEntry[];
  shelves: Shelf[];
  selectionMode?: boolean;
  selectedIds?: string[];
  highlightBookId?: string | null;
  forceGroupBy?: BookshelfGroupBy;
  onActivateBookId: (id: string) => void;
}

const GROUP_OPTIONS: Array<{ value: BookshelfGroupBy; label: string }> = [
  { value: 'location', label: 'Shelf / Location' },
  { value: 'series', label: 'Series' },
  { value: 'all', label: 'All' },
];

interface SpineButtonProps {
  book: BookEntry;
  selected: boolean;
  highlighted: boolean;
  selectionMode: boolean;
  onActivateBookId: (id: string) => void;
}

const SpineButton = memo(function SpineButton({
  book,
  selected,
  highlighted,
  selectionMode,
  onActivateBookId,
}: SpineButtonProps) {
  const metrics = spineMetricsForBook(book);
  const statusLabel = bookshelfStatusLabel(book.status);
  const action = selectionMode
    ? `${selected ? 'Deselect' : 'Select'} ${book.title}`
    : `Open ${book.title} by ${book.author}, ${statusLabel}`;

  return (
    <button
      type="button"
      className={`${s.spine} ${s[`status_${book.status}`]} ${selected ? s.spineSelected : ''} ${highlighted ? s.spineHighlight : ''}`}
      data-book-id={book.id}
      data-highlighted={highlighted ? 'true' : undefined}
      aria-current={highlighted ? 'true' : undefined}
      style={{
        height: `${metrics.heightPx}px`,
        width: `${metrics.widthPx}px`,
        background: metrics.cloth.background,
        color: metrics.cloth.foreground,
      }}
      aria-label={action}
      aria-pressed={selectionMode ? selected : undefined}
      title={`${book.title} — ${book.author}`}
      onClick={() => onActivateBookId(book.id)}
    >
      <span className={s.spineAccent} aria-hidden />
      <span className={s.spineText}>
        <span className={s.spineTitle}>{book.title}</span>
        <span className={s.spineAuthor}>{book.author}</span>
      </span>
    </button>
  );
});

export default function VisualBookshelf({
  books,
  shelves,
  selectionMode = false,
  selectedIds = [],
  highlightBookId = null,
  forceGroupBy,
  onActivateBookId,
}: VisualBookshelfProps) {
  const [groupBy, setGroupBy] = useState<BookshelfGroupBy>(() => loadBookshelfGroupBy());
  const selected = useMemo(() => new Set(selectedIds), [selectedIds]);
  const shelfRef = useRef<HTMLDivElement | null>(null);
  const activeGroupBy = forceGroupBy ?? groupBy;

  useEffect(() => {
    if (!highlightBookId) return;
    const node = shelfRef.current?.querySelector<HTMLElement>(`[data-book-id="${CSS.escape(highlightBookId)}"]`);
    node?.scrollIntoView?.({ block: 'center', inline: 'center', behavior: 'auto' });
  }, [highlightBookId, books]);

  const groups = useMemo(
    () => groupBooksForBookshelf(books, activeGroupBy, shelves),
    [books, activeGroupBy, shelves],
  );

  const changeGroupBy = useCallback((value: BookshelfGroupBy) => {
    setGroupBy(value);
    saveBookshelfGroupBy(value);
  }, []);

  return (
    <div className={`glass ${s.bookshelf}`} data-testid="visual-bookshelf" ref={shelfRef}>
      <div className={s.toolbar}>
        <span className={s.toolbarLabel}>Arrange shelves</span>
        <div className={s.groupToggle} role="group" aria-label="Bookshelf grouping">
          {GROUP_OPTIONS.map((option) => (
            <button
              key={option.value}
              type="button"
              className={`${s.groupBtn} ${activeGroupBy === option.value ? s.groupBtnActive : ''}`}
              aria-pressed={activeGroupBy === option.value}
              onClick={() => changeGroupBy(option.value)}
            >
              {option.label}
            </button>
          ))}
        </div>
      </div>

      {groups.length === 0 ? (
        <div className={s.emptyShelf} role="status">
          <p>These shelves are empty.</p>
          <p className={s.emptyHint}>Books that match the current search and filters will stand here.</p>
        </div>
      ) : (
        <div className={s.stack}>
          {groups.map((group) => {
            const planks = splitBooksOntoPlanks(group.books);
            return (
              <section key={group.id} className={s.group} aria-label={`${group.label} shelf`}>
                <header className={s.groupHeader}>
                  <h3 className={s.groupTitle}>{group.label}</h3>
                  <span className={s.groupCount}>{pluralize(group.books.length, 'book')}</span>
                </header>
                {planks.map((plank, plankIndex) => (
                  <div key={`${group.id}-plank-${plankIndex}`} className={s.plankWrap}>
                    {planks.length > 1 && (
                      <p className={s.plankLabel}>
                        Row {plankIndex + 1} of {planks.length}
                      </p>
                    )}
                    <div
                      className={s.track}
                      tabIndex={0}
                      aria-label={`${group.label} books, row ${plankIndex + 1}`}
                    >
                      <div className={s.spines}>
                        {plank.map((book) => (
                          <SpineButton
                            key={book.id}
                            book={book}
                            selected={selected.has(book.id)}
                            highlighted={book.id === highlightBookId}
                            selectionMode={selectionMode}
                            onActivateBookId={onActivateBookId}
                          />
                        ))}
                      </div>
                      <div className={s.board} aria-hidden />
                    </div>
                  </div>
                ))}
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
