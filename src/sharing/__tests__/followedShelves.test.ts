import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  FOLLOWED_SHELVES_KEY,
  booksInCommon,
  booksMatch,
  clearFollowedShelves,
  filterFollowedBooks,
  followShareLink,
  isBookInCommon,
  parseShareSlugInput,
  readFollowedShelves,
  refreshFollowedShelf,
  trackBorrowRequest,
  unfollowShareLink,
  writeFollowedShelves,
} from '../followedShelves';
import { clearLocalAppData } from '../../utils/clearLocalAppData';

const SLUG = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const OTHER = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';

const dune = { title: 'Dune', author: 'Frank Herbert', coverImg: '' };
const hyperion = { title: 'Hyperion', author: 'Dan Simmons', coverImg: '' };

function memoryStorage(initial: Record<string, string> = {}) {
  const data = { ...initial };
  return {
    getItem: (key: string) => (key in data ? data[key] : null),
    setItem: (key: string, value: string) => {
      data[key] = value;
    },
    data,
  };
}

describe('parseShareSlugInput', () => {
  it('accepts a raw slug or a public share URL', () => {
    expect(parseShareSlugInput(SLUG)).toBe(SLUG);
    expect(parseShareSlugInput(`https://books.example/s/${SLUG}`)).toBe(SLUG);
    expect(parseShareSlugInput(`/spine-scanner/s/${SLUG}?from=chat`)).toBe(SLUG);
    expect(parseShareSlugInput('not-a-share')).toBeNull();
  });
});

describe('follow and unfollow a share link', () => {
  it('stores the label, slug, timestamp, and cached books, then removes the shelf', async () => {
    const storage = memoryStorage();
    const fetchShare = vi.fn().mockResolvedValue({
      found: true,
      kind: 'shelf',
      title: 'Sci-Fi',
      books: [dune, hyperion],
    });
    const followed = await followShareLink(`https://books.example/s/${SLUG}`, 'Ada', {
      storage,
      fetchShare,
      now: new Date('2026-12-24T01:00:00.000Z'),
    });
    expect(followed).toMatchObject({
      slug: SLUG,
      label: 'Ada',
      shareTitle: 'Sci-Fi',
      lastSyncedAt: '2026-12-24T01:00:00.000Z',
    });
    expect(followed.books.map((book) => book.title)).toEqual(['Dune', 'Hyperion']);
    expect(readFollowedShelves(storage).shelves).toHaveLength(1);

    unfollowShareLink(SLUG, storage);
    expect(readFollowedShelves(storage).shelves).toEqual([]);
    expect(storage.data[FOLLOWED_SHELVES_KEY]).toContain('"shelves":[]');
  });

  it('follows from a cached public payload without fetching again', async () => {
    const storage = memoryStorage();
    const fetchShare = vi.fn();
    await followShareLink(SLUG, 'Sam', {
      storage,
      fetchShare,
      cached: { found: true, kind: 'shelf', title: 'Weekend reads', books: [dune] },
      now: new Date('2026-12-24T02:00:00.000Z'),
    });
    expect(fetchShare).not.toHaveBeenCalled();
    expect(readFollowedShelves(storage).shelves[0]?.label).toBe('Sam');
  });

  it('keeps shelves followed while another follow request is in flight', async () => {
    const storage = memoryStorage();
    let release: ((value: { found: true; kind: 'shelf'; title: string; books: Array<typeof dune> }) => void) | undefined;
    const pending = followShareLink(SLUG, 'Ada', {
      storage,
      fetchShare: () => new Promise((resolve) => {
        release = resolve;
      }),
    });
    await followShareLink(OTHER, 'Sam', {
      storage,
      cached: { found: true, kind: 'shelf', title: 'Weekend reads', books: [hyperion] },
    });
    release?.({ found: true, kind: 'shelf', title: 'Sci-Fi', books: [dune] });
    await pending;
    expect(readFollowedShelves(storage).shelves.map((shelf) => shelf.label).sort()).toEqual(['Ada', 'Sam']);
  });
});

describe('books in common', () => {
  it('matches by ISBN when both copies have one', () => {
    expect(booksMatch(
      { title: 'Dune Messiah', author: 'Someone Else', isbn: '9780441172719' },
      { title: 'Different title', author: 'Other', isbn: '0441172717' },
    )).toBe(true);
  });

  it('matches by normalized title and author when ISBN is missing', () => {
    expect(booksMatch(
      { title: 'Dune (Paperback)', author: 'Frank Herbert' },
      { title: 'Dune', author: 'Frank Herbert' },
    )).toBe(true);
    expect(isBookInCommon(dune, [{ title: 'Hyperion', author: 'Dan Simmons', isbn: '' }])).toBe(false);
    expect(booksInCommon([dune, hyperion], [{ title: 'Dune', author: 'Frank Herbert', isbn: '9780441172719' }])).toEqual([dune]);
  });

  it('keeps different non-Latin titles by the same author distinct', () => {
    expect(booksMatch(
      { title: '雪国', author: 'Yasunari Kawabata' },
      { title: '千羽鶴', author: 'Yasunari Kawabata' },
    )).toBe(false);
    expect(booksMatch(
      { title: '雪国', author: 'Yasunari Kawabata' },
      { title: '雪国', author: 'Yasunari Kawabata' },
    )).toBe(true);
    expect(isBookInCommon(
      { title: '千羽鶴', author: 'Yasunari Kawabata' },
      [{ title: '雪国', author: 'Yasunari Kawabata', isbn: '' }],
    )).toBe(false);
  });

  it('matches inverted author order and keeps voiced kana distinct', () => {
    expect(booksMatch(
      { title: 'Dune', author: 'Frank Herbert' },
      { title: 'Dune', author: 'Herbert, Frank' },
    )).toBe(true);
    expect(booksMatch(
      { title: 'Stride Toward Freedom', author: 'Martin Luther King Jr.' },
      { title: 'Stride Toward Freedom', author: 'Martin Luther King, Jr.' },
    )).toBe(true);
    expect(booksMatch(
      { title: 'かき', author: 'Yasunari Kawabata' },
      { title: 'がき', author: 'Yasunari Kawabata' },
    )).toBe(false);
  });

  it('filters a followed shelf to books in common', () => {
    const visible = filterFollowedBooks(
      [dune, hyperion],
      {
        filter: 'in-common',
        library: [{ title: 'Dune', author: 'Frank Herbert', isbn: '' }],
      },
    );
    expect(visible.map((book) => book.title)).toEqual(['Dune']);
  });
});

describe('refresh a followed shelf', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('replaces the cached books from the latest public payload, including hidden-book omissions', async () => {
    const storage = memoryStorage();
    await followShareLink(SLUG, 'Ada', {
      storage,
      cached: { found: true, kind: 'shelf', title: 'Sci-Fi', books: [dune, hyperion] },
      now: new Date('2026-12-24T01:00:00.000Z'),
    });
    const fetchShare = vi.fn().mockResolvedValue({
      found: true,
      kind: 'shelf',
      title: 'Sci-Fi',
      books: [dune],
    });
    const refreshed = await refreshFollowedShelf(SLUG, {
      storage,
      fetchShare,
      now: new Date('2026-12-24T03:00:00.000Z'),
    });
    expect(fetchShare).toHaveBeenCalledWith(SLUG);
    expect(refreshed.books.map((book) => book.title)).toEqual(['Dune']);
    expect(refreshed.lastSyncedAt).toBe('2026-12-24T03:00:00.000Z');
    expect(JSON.stringify(refreshed)).not.toContain('Hyperion');
  });

  it('keeps the last saved list when the link is gone', async () => {
    const storage = memoryStorage();
    await followShareLink(OTHER, 'Ada', {
      storage,
      cached: { found: true, kind: 'shelf', title: 'Sci-Fi', books: [dune] },
    });
    const refreshed = await refreshFollowedShelf(OTHER, {
      storage,
      fetchShare: async () => ({ found: false }),
      now: new Date('2026-12-24T04:00:00.000Z'),
    });
    expect(refreshed.unavailable).toBe(true);
    expect(refreshed.books).toEqual([dune]);
  });

  it('merges a refresh into the latest stored shelves and borrow requests', async () => {
    const storage = memoryStorage();
    await followShareLink(SLUG, 'Ada', {
      storage,
      cached: { found: true, kind: 'shelf', title: 'Sci-Fi', books: [dune] },
    });
    await followShareLink(OTHER, 'Sam', {
      storage,
      cached: { found: true, kind: 'shelf', title: 'Weekend reads', books: [hyperion] },
    });
    let release: ((value: { found: true; kind: 'shelf'; title: string; books: Array<typeof dune> }) => void) | undefined;
    const pending = refreshFollowedShelf(SLUG, {
      storage,
      fetchShare: () => new Promise((resolve) => {
        release = resolve;
      }),
      now: new Date('2026-12-24T06:00:00.000Z'),
    });
    trackBorrowRequest({
      slug: SLUG,
      friendLabel: 'Ada',
      title: 'Dune',
      author: 'Frank Herbert',
    }, { storage, now: new Date('2026-12-24T06:00:01.000Z') });
    unfollowShareLink(OTHER, storage);
    release?.({ found: true, kind: 'shelf', title: 'Sci-Fi', books: [dune, hyperion] });
    await pending;
    const latest = readFollowedShelves(storage);
    expect(latest.shelves.map((shelf) => shelf.slug)).toEqual([SLUG]);
    expect(latest.shelves[0]?.books.map((book) => book.title)).toEqual(['Dune', 'Hyperion']);
    expect(latest.borrowRequests).toHaveLength(1);
    expect(latest.borrowRequests[0]?.title).toBe('Dune');
  });
});

describe('borrow request tracking', () => {
  it('remembers that a book was requested', () => {
    const storage = memoryStorage();
    const request = trackBorrowRequest({
      slug: SLUG,
      friendLabel: 'Ada',
      title: 'Dune',
      author: 'Frank Herbert',
    }, { storage, now: new Date('2026-12-24T05:00:00.000Z') });
    expect(request.status).toBe('requested');
    expect(readFollowedShelves(storage).borrowRequests).toHaveLength(1);
  });
});

describe('local data clearing and blocked storage', () => {
  beforeEach(() => {
    localStorage.clear();
    clearFollowedShelves();
  });

  it('removes followed shelves when local app data is cleared', async () => {
    await followShareLink(SLUG, 'Ada', {
      cached: { found: true, kind: 'shelf', title: 'Sci-Fi', books: [dune] },
    });
    expect(readFollowedShelves().shelves).toHaveLength(1);
    clearLocalAppData();
    expect(readFollowedShelves().shelves).toEqual([]);
    expect(localStorage.getItem(FOLLOWED_SHELVES_KEY)).toBeNull();
  });

  it('keeps a follow in memory when localStorage refuses the write', () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    writeFollowedShelves({
      shelves: [{
        slug: SLUG,
        label: 'Ada',
        shareTitle: 'Sci-Fi',
        kind: 'shelf',
        lastSyncedAt: '2026-12-24T01:00:00.000Z',
        books: [dune],
      }],
      borrowRequests: [],
    });
    expect(readFollowedShelves().shelves[0]?.label).toBe('Ada');
    setItem.mockRestore();
    clearFollowedShelves();
  });
});
