import type { SupabaseClient } from '@supabase/supabase-js';
import type { BookEntry, Shelf } from '../types.ts';
import { upsertUserBooks, upsertUserShelves } from '../../packages/shared/src/booksApi.ts';
import { supabase } from '../lib/supabase.ts';
import { e2eHooksEnabled } from '../lib/e2eHooks.ts';
import type { WantedBook } from '../want/wantList.ts';
import {
  createShareSlug,
  isHiddenFromShare,
  isShareSlug,
  parsePublicShare,
  sharePageUrl,
  toPublicBooks,
  type PublicBook,
  type PublicShareResult,
  type ShareTargetKind,
} from './publicShare.ts';

export class ShareRequestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ShareRequestError';
  }
}

export function friendlyShareError(error: unknown): string {
  const message = error instanceof Error
    ? error.message
    : error && typeof error === 'object' && 'message' in error && typeof error.message === 'string'
      ? error.message
      : '';
  if (/hide_from_share/i.test(message)) {
    return 'Hiding a book from shared links needs a database update.';
  }
  if (/relation|schema cache|does not exist|could not find|PGRST204/i.test(message)) {
    return 'Public sharing needs a database update before links can be created.';
  }
  return 'Could not update the share link.';
}

export type ShareBook = PublicBook & { hideFromShare?: boolean };

export interface ShareWrite {
  userId: string;
  slug: string;
  target: ShareTargetKind;
  shelfId: string | null;
  title: string;
  books: ShareBook[];
}

export interface PublishedShareBooks {
  userId: string;
  target: ShareTargetKind;
  shelfId: string | null;
  books: ShareBook[];
}

export interface ShareDirectory {
  findActive(query: { userId: string; target: ShareTargetKind; shelfId: string | null }): Promise<string | null>;
  insert(row: ShareWrite): Promise<void>;
  revoke(userId: string, slug: string): Promise<void>;
  replaceWanted(userId: string, items: WantedBook[]): Promise<void>;
  publishShelf(userId: string, shelf: Shelf, books: BookEntry[]): Promise<void>;
  replacePublishedBooks(query: PublishedShareBooks): Promise<void>;
  revokeAllActive(userId: string): Promise<void>;
  readPublic(slug: string): Promise<unknown>;
}

export interface CreateShareInput {
  userId: string;
  target: ShareTargetKind;
  shelfId?: string | null;
  title: string;
  books: PublicBook[];
  shelf?: Shelf;
  ownedBooks?: BookEntry[];
  wanted?: WantedBook[];
}

interface StoredShare extends ShareWrite {
  revokedAt: string | null;
}

/** In-memory directory used by unit tests. One active link per target. */
export function createMemoryShareDirectory(): ShareDirectory & { records: StoredShare[] } {
  const records: StoredShare[] = [];
  const wantedByUser = new Map<string, WantedBook[]>();
  return {
    records,
    async findActive(query) {
      const match = records.find((row) => (
        row.revokedAt === null
        && row.userId === query.userId
        && row.target === query.target
        && row.shelfId === query.shelfId
      ));
      return match?.slug ?? null;
    },
    async insert(row) {
      const active = records.find((record) => (
        record.revokedAt === null
        && record.userId === row.userId
        && record.target === row.target
        && record.shelfId === row.shelfId
      ));
      if (active) throw new ShareRequestError('A public link already exists.');
      records.push({ ...row, books: row.books.map((book) => ({ ...book })), revokedAt: null });
    },
    async revoke(userId, slug) {
      const match = records.find((row) => row.userId === userId && row.slug === slug && row.revokedAt === null);
      if (match) match.revokedAt = new Date().toISOString();
    },
    async replaceWanted(userId, items) {
      wantedByUser.set(userId, items);
    },
    async publishShelf() {
      return undefined;
    },
    async replacePublishedBooks(query) {
      for (const record of records) {
        if (
          record.revokedAt === null
          && record.userId === query.userId
          && record.target === query.target
          && record.shelfId === query.shelfId
        ) {
          record.books = query.books.map((book) => ({ ...book }));
        }
      }
    },
    async revokeAllActive(userId) {
      const revokedAt = new Date().toISOString();
      for (const record of records) {
        if (record.userId === userId && record.revokedAt === null) record.revokedAt = revokedAt;
      }
    },
    async readPublic(slug) {
      const match = records.find((row) => row.slug === slug && row.revokedAt === null);
      if (!match) return { found: false };
      return {
        found: true,
        kind: match.target,
        title: match.title,
        books: toPublicBooks(match.books),
      };
    },
  };
}

function safeIdList(ids: string[]): string {
  return ids.filter((id) => /^[0-9a-zA-Z-]+$/.test(id)).join(',');
}

export function supabaseShareDirectory(client: SupabaseClient): ShareDirectory {
  return {
    async findActive(query) {
      let request = client
        .from('share_links')
        .select('slug')
        .eq('user_id', query.userId)
        .eq('target_type', query.target)
        .is('revoked_at', null);
      request = query.shelfId ? request.eq('shelf_id', query.shelfId) : request.is('shelf_id', null);
      const { data, error } = await request.maybeSingle();
      if (error) throw new ShareRequestError(friendlyShareError(error));
      const slug = data && typeof data === 'object' && 'slug' in data ? String(data.slug) : '';
      return isShareSlug(slug) ? slug : null;
    },
    async insert(row) {
      const { error } = await client.from('share_links').insert({
        user_id: row.userId,
        slug: row.slug,
        target_type: row.target,
        shelf_id: row.shelfId,
      });
      if (error) throw new ShareRequestError(friendlyShareError(error));
    },
    async revoke(userId, slug) {
      const { error } = await client
        .from('share_links')
        .update({ revoked_at: new Date().toISOString() })
        .eq('user_id', userId)
        .eq('slug', slug)
        .is('revoked_at', null);
      if (error) throw new ShareRequestError(friendlyShareError(error));
    },
    async replaceWanted(userId, items) {
      const rows = items.map((item) => ({
        id: item.id,
        user_id: userId,
        isbn: item.isbn,
        title: item.title,
        author: item.author,
        cover_img: item.coverImg,
        page_count: item.pageCount,
        series_name: item.seriesName,
        source: item.source,
        added_at: item.addedAt,
        hide_from_share: item.hideFromShare === true,
      }));
      if (rows.length > 0) {
        const { error } = await client.from('want_to_read').upsert(rows, { onConflict: 'id' });
        if (error) {
          const missingHide = /hide_from_share/i.test(error.message ?? '');
          if (missingHide && rows.some((row) => row.hide_from_share)) {
            throw new ShareRequestError('Hiding a book from shared links needs a database update.');
          }
          if (missingHide) {
            const stripped = rows.map(({ hide_from_share: _hide, ...row }) => row);
            const retry = await client.from('want_to_read').upsert(stripped, { onConflict: 'id' });
            if (retry.error) throw new ShareRequestError(friendlyShareError(retry.error));
          } else {
            throw new ShareRequestError(friendlyShareError(error));
          }
        }
      }
      const keep = safeIdList(items.map((item) => item.id));
      let removal = client.from('want_to_read').delete().eq('user_id', userId);
      if (keep) removal = removal.not('id', 'in', `(${keep})`);
      const { error } = await removal;
      if (error) throw new ShareRequestError(friendlyShareError(error));
    },
    async publishShelf(userId, shelf, books) {
      const shelfError = await upsertUserShelves(client, userId, [shelf]);
      if (shelfError) throw new ShareRequestError(friendlyShareError(shelfError));
      const bookError = await upsertUserBooks(client, userId, books);
      if (bookError) {
        if (/hide_from_share/i.test(bookError.message) && books.some((book) => book.hideFromShare)) {
          throw new ShareRequestError('Hiding a book from shared links needs a database update.');
        }
        throw new ShareRequestError(friendlyShareError(bookError));
      }
    },
    async replacePublishedBooks() {
      return undefined;
    },
    async revokeAllActive(userId) {
      const { error } = await client
        .from('share_links')
        .update({ revoked_at: new Date().toISOString() })
        .eq('user_id', userId)
        .is('revoked_at', null);
      if (error) throw new ShareRequestError(friendlyShareError(error));
    },
    async readPublic(slug) {
      if (!isShareSlug(slug)) return { found: false };
      const { data, error } = await client.rpc('get_public_share', { p_slug: slug });
      if (error) throw new ShareRequestError('Could not load this link.');
      return data;
    },
  };
}

async function e2eJson(path: string, body?: unknown): Promise<{ status: number; data: unknown }> {
  const response = await fetch(path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (response.status === 404) return { status: 404, data: null };
  if (!response.ok) throw new ShareRequestError('Could not update the share link.');
  return { status: response.status, data: await response.json() };
}

/** Payload posted by the Playwright share double. Only public book fields are copied. */
export function e2eSharePayload(row: ShareWrite): ShareWrite {
  return {
    userId: row.userId,
    slug: row.slug,
    target: row.target,
    shelfId: row.shelfId,
    title: row.title,
    books: row.books.map((book) => ({
      title: book.title,
      author: book.author,
      coverImg: book.coverImg,
      ...(book.hideFromShare ? { hideFromShare: true } : {}),
    })),
  };
}

export function e2eShareDirectory(): ShareDirectory {
  return {
    async findActive(query) {
      const params = new URLSearchParams({
        userId: query.userId,
        target: query.target,
        shelfId: query.shelfId ?? '',
      });
      const { status, data } = await e2eJson(`/__e2e/shares/active?${params.toString()}`);
      if (status === 404 || !data || typeof data !== 'object') return null;
      const slug = 'slug' in data ? String(data.slug) : '';
      return isShareSlug(slug) ? slug : null;
    },
    async insert(row) {
      await e2eJson('/__e2e/shares', e2eSharePayload(row));
    },
    async revoke(userId, slug) {
      await e2eJson('/__e2e/shares/revoke', { userId, slug });
    },
    async replaceWanted() {
      return undefined;
    },
    async publishShelf() {
      return undefined;
    },
    async replacePublishedBooks(query) {
      await e2eJson('/__e2e/shares/books', query);
    },
    async revokeAllActive(userId) {
      await e2eJson('/__e2e/shares/revoke-all', { userId });
    },
    async readPublic(slug) {
      if (!isShareSlug(slug)) return { found: false };
      const { status, data } = await e2eJson(`/__e2e/shares/public/${slug}`);
      if (status === 404) return { found: false };
      return data;
    },
  };
}

export function shareDirectoryAvailable(): boolean {
  return e2eHooksEnabled() || supabase !== null;
}

export function activeShareDirectory(): ShareDirectory {
  if (e2eHooksEnabled()) return e2eShareDirectory();
  if (!supabase) throw new ShareRequestError('Cloud sync is not set up on this copy of Spine Scanner.');
  return supabaseShareDirectory(supabase);
}

async function publishTarget(directory: ShareDirectory, input: CreateShareInput): Promise<void> {
  if (input.target === 'want_to_read') {
    await directory.replaceWanted(input.userId, input.wanted ?? []);
    return;
  }
  if (!input.shelf) throw new ShareRequestError('Choose a shelf to share.');
  await directory.publishShelf(input.userId, input.shelf, input.ownedBooks ?? []);
}

export async function createShareLink(
  input: CreateShareInput,
  directory: ShareDirectory = activeShareDirectory(),
): Promise<{ slug: string; url: string }> {
  const shelfId = input.target === 'shelf' ? input.shelfId ?? null : null;
  if (input.target === 'shelf' && !shelfId) throw new ShareRequestError('Choose a shelf to share.');
  await publishTarget(directory, input);
  const existing = await directory.findActive({ userId: input.userId, target: input.target, shelfId });
  if (existing) return { slug: existing, url: sharePageUrl(existing) };
  const slug = createShareSlug();
  try {
    await directory.insert({
      userId: input.userId,
      slug,
      target: input.target,
      shelfId,
      title: input.title,
      books: toPublicBooks(input.books),
    });
  } catch (error) {
    const again = await directory.findActive({ userId: input.userId, target: input.target, shelfId });
    if (again) return { slug: again, url: sharePageUrl(again) };
    throw error instanceof ShareRequestError ? error : new ShareRequestError(friendlyShareError(error));
  }
  return { slug, url: sharePageUrl(slug) };
}

export async function revokeShareLink(
  userId: string,
  slug: string,
  directory: ShareDirectory = activeShareDirectory(),
): Promise<void> {
  await directory.revoke(userId, slug);
}

export async function fetchActiveShare(
  query: { userId: string; target: ShareTargetKind; shelfId: string | null },
  directory: ShareDirectory = activeShareDirectory(),
): Promise<{ slug: string; url: string } | null> {
  const slug = await directory.findActive(query);
  return slug ? { slug, url: sharePageUrl(slug) } : null;
}

export async function fetchPublicShare(
  slug: string,
  directory: ShareDirectory = activeShareDirectory(),
): Promise<PublicShareResult> {
  return parsePublicShare(await directory.readPublic(slug));
}

export async function refreshPublishedShareBooks(
  query: PublishedShareBooks,
  directory: ShareDirectory = activeShareDirectory(),
): Promise<void> {
  await directory.replacePublishedBooks({
    ...query,
    books: query.books.map((book) => ({
      title: book.title,
      author: book.author,
      coverImg: book.coverImg,
      ...(isHiddenFromShare(book) ? { hideFromShare: true } : {}),
    })),
  });
}

export async function revokeAllActiveShares(
  userId: string,
  directory: ShareDirectory = activeShareDirectory(),
): Promise<void> {
  await directory.revokeAllActive(userId);
}
