import { lookupBookByIsbn } from '../../packages/shared/src/bookLookup.ts';
import type { ShelfMetadataHit } from '../shelf/types.ts';

/**
 * Resolve a scanned or typed ISBN the same way a scanner capture does:
 * Google Books and Open Library, including the ISBN-10/13 alternate.
 */
export async function lookupReplacementByIsbn(isbn: string): Promise<ShelfMetadataHit | null> {
  try {
    const payload = await lookupBookByIsbn(isbn);
    const meta = payload?.meta;
    if (!meta?.title) return null;
    return {
      title: meta.title,
      author: meta.authors.filter(Boolean).join(', ') || 'Unknown Author',
      pageCount: meta.pageCount || 0,
      thumbnail: meta.thumbnail || '',
      isbn: meta.isbn || isbn,
      source: meta.source,
    };
  } catch {
    return null;
  }
}
