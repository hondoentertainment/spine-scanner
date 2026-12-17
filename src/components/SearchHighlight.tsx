import type { BookEntry } from '../types.ts';
import { firstHighlightSnippet, highlightSearchParts, searchSnippet } from '../utils/searchHighlight.ts';
import styles from './SearchHighlight.module.css';

export function HighlightedText({ text, query }: { text: string; query: string }) {
  const parts = highlightSearchParts(text, query);
  if (parts.length === 0) return null;
  if (parts.length === 1 && !parts[0].match) return <>{parts[0].text}</>;
  return (
    <>
      {parts.map((part, index) => (
        part.match
          ? <mark key={index} className={styles.mark}>{part.text}</mark>
          : <span key={index}>{part.text}</span>
      ))}
    </>
  );
}

/**
 * Extra lines for a search hit that is not already visible as the title or
 * author: the series, a notes or highlight snippet, or the ISBN.
 */
export function SearchMatchLines({
  book,
  query,
}: {
  book: Pick<BookEntry, 'title' | 'author' | 'isbn' | 'seriesName' | 'notes' | 'highlights'>;
  query: string;
}) {
  const trimmed = query.trim();
  if (!trimmed) return null;
  const lowered = trimmed.toLowerCase();
  const series = book.seriesName?.trim() ?? '';
  const showSeries = series.length > 0 && series.toLowerCase().includes(lowered);
  const notes = book.notes ? searchSnippet(book.notes, trimmed) : null;
  const highlight = firstHighlightSnippet(book.highlights, trimmed);
  const explained = book.title.toLowerCase().includes(lowered)
    || book.author.toLowerCase().includes(lowered)
    || showSeries
    || Boolean(notes)
    || Boolean(highlight);
  const showIsbn = !explained
    && book.isbn.includes(lowered)
    && !book.isbn.startsWith('photo-');

  if (!showSeries && !notes && !highlight && !showIsbn) return null;

  return (
    <span className={styles.lines}>
      {showSeries && (
        <span className={styles.line}>
          <span className={styles.label}>Series</span>
          <HighlightedText text={series} query={trimmed} />
        </span>
      )}
      {showIsbn && (
        <span className={styles.line}>
          <span className={styles.label}>ISBN</span>
          <HighlightedText text={book.isbn} query={trimmed} />
        </span>
      )}
      {notes && (
        <span className={styles.line}>
          <span className={styles.label}>Notes</span>
          <HighlightedText text={notes} query={trimmed} />
        </span>
      )}
      {highlight && (
        <span className={styles.line}>
          <span className={styles.label}>Highlight</span>
          <HighlightedText text={highlight} query={trimmed} />
        </span>
      )}
    </span>
  );
}
