import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  createMemoryShareDirectory,
  createShareLink,
  e2eSharePayload,
  fetchPublicShare,
  friendlyShareError,
  revokeShareLink,
  supabaseShareDirectory,
} from '../shareClient';
import type { PublicBook } from '../publicShare';

const shelf = { id: 'sf', name: 'Sci-Fi', color: '#6366f1' };
const dune: PublicBook = {
  title: 'Dune',
  author: 'Frank Herbert',
  coverImg: 'https://covers.example/dune.jpg',
};

describe('share links', () => {
  it('creates one active link, hides it after revoke, and omits private fields from the e2e payload', async () => {
    const directory = createMemoryShareDirectory();
    const first = await createShareLink({
      userId: 'ada',
      target: 'shelf',
      shelfId: 'sf',
      title: 'Sci-Fi',
      books: [dune],
      shelf,
      ownedBooks: [],
    }, directory);
    const second = await createShareLink({
      userId: 'ada',
      target: 'shelf',
      shelfId: 'sf',
      title: 'Sci-Fi',
      books: [dune],
      shelf,
    }, directory);
    expect(second.slug).toBe(first.slug);
    const visible = await fetchPublicShare(first.slug, directory);
    expect(visible).toMatchObject({ found: true, title: 'Sci-Fi', books: [dune] });
    expect(JSON.stringify(visible)).not.toContain('notes');

    await revokeShareLink('ada', first.slug, directory);
    expect(await fetchPublicShare(first.slug, directory)).toEqual({ found: false });
    const replacement = await createShareLink({
      userId: 'ada',
      target: 'shelf',
      shelfId: 'sf',
      title: 'Sci-Fi',
      books: [dune],
      shelf,
    }, directory);
    expect(replacement.slug).not.toBe(first.slug);

    const payload = e2eSharePayload({
      userId: 'ada',
      slug: first.slug,
      target: 'shelf',
      shelfId: 'sf',
      title: 'Sci-Fi',
      books: [{ ...dune, notes: 'E2E_PRIVATE_NOTE', loan: { borrowerName: 'E2E_PRIVATE_BORROWER' } } as PublicBook],
    });
    expect(JSON.stringify(payload)).not.toContain('E2E_PRIVATE_NOTE');
    expect(JSON.stringify(payload)).not.toContain('E2E_PRIVATE_BORROWER');
    expect(Object.keys(payload.books[0]).sort()).toEqual(['author', 'coverImg', 'title']);
  });

  it('omits hidden books from the public share read', async () => {
    const directory = createMemoryShareDirectory();
    const created = await createShareLink({
      userId: 'ada',
      target: 'shelf',
      shelfId: 'sf',
      title: 'Sci-Fi',
      books: [
        dune,
        { title: 'Hidden Shelf Title', author: 'Private Author', coverImg: '', hideFromShare: true },
      ],
      shelf,
      ownedBooks: [],
    }, directory);
    expect(await fetchPublicShare(created.slug, directory)).toMatchObject({
      found: true,
      books: [dune],
    });
    await directory.replacePublishedBooks({
      userId: 'ada',
      target: 'shelf',
      shelfId: 'sf',
      books: [
        { ...dune, hideFromShare: true },
        { title: 'Hyperion', author: 'Dan Simmons', coverImg: '' },
      ],
    });
    const visible = await fetchPublicShare(created.slug, directory);
    expect(visible).toMatchObject({
      found: true,
      books: [{ title: 'Hyperion', author: 'Dan Simmons', coverImg: '' }],
    });
    expect(JSON.stringify(visible)).not.toContain('Dune');
    expect(JSON.stringify(visible)).not.toContain('Hidden Shelf Title');
  });

  it('explains a missing migration without repeating the database error', () => {
    expect(friendlyShareError({ message: 'Could not find the share_links relation in the schema cache' }))
      .toMatch(/database update/);
    expect(friendlyShareError(new Error('network'))).toBe('Could not update the share link.');
  });

  it('writes owner rows and reads the public function through the Supabase client', async () => {
    const calls: string[] = [];
    const result = { data: { slug: 'a'.repeat(32) }, error: null };
    const builder: Record<string, unknown> = {};
    for (const name of ['select', 'eq', 'is', 'not', 'insert', 'update', 'upsert', 'delete']) {
      builder[name] = vi.fn((...args: unknown[]) => {
        calls.push(`${name}:${JSON.stringify(args[0] ?? '')}`);
        return builder;
      });
    }
    builder.maybeSingle = vi.fn(async () => result);
    builder.then = (resolve: (value: unknown) => unknown) => Promise.resolve({ data: null, error: null }).then(resolve);
    const client = {
      from: vi.fn(() => builder),
      rpc: vi.fn(async () => ({
        data: {
          found: true,
          kind: 'want_to_read',
          title: 'Want to read',
          books: [{ ...dune, notes: 'E2E_PRIVATE_NOTE' }],
        },
        error: null,
      })),
    };
    const directory = supabaseShareDirectory(client as unknown as SupabaseClient);
    expect(await directory.findActive({ userId: 'ada', target: 'shelf', shelfId: 'sf' })).toBe('a'.repeat(32));
    await directory.insert({ userId: 'ada', slug: 'b'.repeat(32), target: 'want_to_read', shelfId: null, title: 'Want to read', books: [] });
    await directory.revoke('ada', 'b'.repeat(32));
    await directory.replaceWanted('ada', [{
      id: 'want-1',
      isbn: '9780441013593',
      title: 'Dune Messiah',
      author: 'Frank Herbert',
      coverImg: '',
      pageCount: 336,
      seriesName: '',
      source: 'search',
      addedAt: '2026-05-01T00:00:00.000Z',
    }]);
    const visible = await directory.readPublic('c'.repeat(32));
    expect(JSON.stringify(visible)).toContain('E2E_PRIVATE_NOTE');
    expect(await fetchPublicShare('c'.repeat(32), directory)).toMatchObject({
      found: true,
      books: [dune],
    });
    expect(calls.some((call) => call.startsWith('insert:'))).toBe(true);
    expect(calls.some((call) => call.startsWith('upsert:'))).toBe(true);
    expect(client.rpc).toHaveBeenCalledWith('get_public_share', { p_slug: 'c'.repeat(32) });
  });
});
