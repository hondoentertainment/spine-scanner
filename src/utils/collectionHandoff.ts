import type { BookEntry } from '../types.ts';

/** Explicit, single-use browser transfer. No Supabase session/account credentials are transferred. */
export function parseCollectionRecipient(hash: string): { recipient: string; nonce: string } | null {
  if (!hash.startsWith('#rth=')) return null;
  try {
    const values = new URLSearchParams(decodeURIComponent(hash.slice(5)));
    const recipient = values.get('recipient') || '';
    const nonce = values.get('nonce') || '';
    const url = new URL(recipient);
    if (url.origin !== recipient || url.protocol !== 'https:' || !/^[a-z0-9.-]+\.chatgpt\.site$/.test(url.hostname) || url.port || !/^[0-9a-f-]{36}$/i.test(nonce)) return null;
    return { recipient, nonce };
  } catch { return null; }
}

export function collectionRows(books: BookEntry[]) {
  return books.filter(b => b.id && b.title).slice(0, 500).map(b => ({
    id: b.id.slice(0, 150),
    title: b.title.slice(0, 180),
    author: (b.author || '').slice(0, 120),
    isbn: (b.isbn || '').slice(0, 40),
    status: b.status,
    needs_review: Boolean(b.needsReview),
    wishlist: (b.isbn || '').startsWith('wish-'),
  }));
}
