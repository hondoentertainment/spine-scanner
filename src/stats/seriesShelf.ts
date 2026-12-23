import type { BookEntry } from '../types.ts';

export interface SeriesBook {
  book: BookEntry;
  indexLabel: string | null;
}

export interface SeriesGroup {
  name: string;
  books: SeriesBook[];
  owned: number;
  read: number;
  progressPct: number;
  nextUnread: BookEntry | null;
  complete: boolean;
}

function seriesNameOf(book: BookEntry): string {
  return book.seriesName?.trim() ?? '';
}

function finiteIndex(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

export function formatSeriesIndex(value: number | null | undefined): string | null {
  const index = finiteIndex(value);
  if (index == null) return null;
  return Number.isInteger(index) ? String(index) : String(index);
}

/** Missing indices sort after numbered volumes. Fractional volumes keep their place. */
export function compareSeriesBooks(a: BookEntry, b: BookEntry): number {
  const aIndex = finiteIndex(a.seriesIndex);
  const bIndex = finiteIndex(b.seriesIndex);
  if (aIndex != null && bIndex != null && aIndex !== bIndex) return aIndex - bIndex;
  if (aIndex != null && bIndex == null) return -1;
  if (aIndex == null && bIndex != null) return 1;
  const title = a.title.localeCompare(b.title, undefined, { sensitivity: 'base' });
  if (title !== 0) return title;
  return a.id.localeCompare(b.id);
}

export function nextUnreadInSeries(books: BookEntry[]): BookEntry | null {
  return books.find((book) => book.status !== 'read') ?? null;
}

export function groupSeriesShelf(books: BookEntry[]): SeriesGroup[] {
  const groups = new Map<string, BookEntry[]>();
  for (const book of books) {
    const name = seriesNameOf(book);
    if (!name) continue;
    const list = groups.get(name) ?? [];
    list.push(book);
    groups.set(name, list);
  }

  return [...groups.entries()]
    .map(([name, members]) => {
      const sorted = [...members].sort(compareSeriesBooks);
      const read = sorted.filter((book) => book.status === 'read').length;
      const owned = sorted.length;
      const nextUnread = nextUnreadInSeries(sorted);
      return {
        name,
        books: sorted.map((book) => ({
          book,
          indexLabel: formatSeriesIndex(book.seriesIndex),
        })),
        owned,
        read,
        progressPct: owned > 0 ? Math.round((read / owned) * 100) : 0,
        nextUnread,
        complete: owned > 0 && read === owned,
      };
    })
    .sort((a, b) => {
      if (a.complete !== b.complete) return a.complete ? 1 : -1;
      if (b.owned !== a.owned) return b.owned - a.owned;
      return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
    });
}
