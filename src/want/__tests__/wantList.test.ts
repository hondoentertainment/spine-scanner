import { describe, expect, it } from 'vitest';
import { addWantedBook, mergeWantLists, removeWantedBook, switchWantAccount, toLibraryBook, wantedBook } from '../wantList';
import { mergeCatalogHits, searchBooksToWant } from '../searchWantedBooks';
import type { CatalogCandidate } from '../../recommendations/types';

const dune = {
  title: 'Dune',
  author: 'Frank Herbert',
  isbn: '9780441172719',
  coverImg: 'https://covers.example/dune.jpg',
  pageCount: 412,
  source: 'search' as const,
};

describe('want list', () => {
  it('adds a book the reader does not own and refuses duplicates', () => {
    const added = addWantedBook([], dune, []);
    expect(added.status).toBe('added');
    if (added.status !== 'added') return;
    expect(added.items[0].isbn).toBe('9780441172719');
    expect(added.items[0].notes).toBeUndefined();
    expect(addWantedBook(added.items, dune, []).status).toBe('wanted');
    expect(addWantedBook([], dune, [{ title: 'Dune', author: 'Frank Herbert', isbn: '9780441172719' }]).status).toBe('owned');
    expect(addWantedBook([], { ...dune, title: '  ' }, []).status).toBe('invalid');
  });

  it('moves a wanted book into the library without notes or a loan', () => {
    const wanted = wantedBook({ ...dune, source: 'isbn' }, new Date('2026-05-01T00:00:00.000Z'));
    expect(wanted).not.toBeNull();
    if (!wanted) return;
    const book = toLibraryBook(wanted, new Date('2026-06-01T00:00:00.000Z'));
    expect(book.status).toBe('to-read');
    expect(book.isbn).toBe('9780441172719');
    expect(book.notes).toBe('');
    expect(book.loan).toBeUndefined();
    expect(book.dateAdded).toBe('2026-06-01T00:00:00.000Z');
    expect(removeWantedBook([wanted], wanted.id)).toEqual([]);
  });

  it('keeps a book without an ISBN reviewable when it joins the library', () => {
    const wanted = wantedBook({ title: 'Sketch', author: 'Ada', source: 'search' });
    expect(wanted?.isbn).toBe('');
    if (!wanted) return;
    const book = toLibraryBook(wanted);
    expect(book.isPhotoOnly).toBe(true);
    expect(book.isbn.startsWith('photo-')).toBe(true);
    expect(book.needsReview).toBe(true);
    expect(book.amazonLink).toBe('');
  });

  it('keeps cloud books that this device has not seen yet', () => {
    const local = wantedBook({ title: 'New Book', author: 'Ada Lovelace', isbn: '9780441569595', source: 'search' });
    const remoteOld = wantedBook({ title: 'Dune', author: 'Frank Herbert', isbn: '9780441172719', source: 'isbn' });
    const remoteSame = wantedBook({ title: 'New Book', author: 'Ada Lovelace', isbn: '9780441569595', source: 'search' });
    expect(local && remoteOld && remoteSame).toBeTruthy();
    if (!local || !remoteOld || !remoteSame) return;
    const merged = mergeWantLists([local], [remoteSame, remoteOld]);
    expect(merged.map((item) => item.id)).toEqual([local.id, remoteOld.id]);
  });

  it('parks one account before showing another', () => {
    const ada = wantedBook({ title: 'Kindred', author: 'Octavia Butler', source: 'search' });
    const empty = { items: [], ownerId: null, listsByAccount: {} };
    const adopted = switchWantAccount({ ...empty, items: ada ? [ada] : [] }, 'ada');
    expect(adopted.ownerId).toBe('ada');
    expect(adopted.items).toHaveLength(1);
    const grace = switchWantAccount(adopted, 'grace');
    expect(grace.items).toEqual([]);
    expect(grace.listsByAccount.ada).toHaveLength(1);
    expect(switchWantAccount(grace, 'ada').items[0].title).toBe('Kindred');
    expect(switchWantAccount(grace, null)).toBe(grace);
  });
});

describe('want search', () => {
  const hit = (title: string, isbn = ''): CatalogCandidate => ({
    title,
    author: 'Frank Herbert',
    isbn,
    isbns: isbn ? [isbn] : [],
    pageCount: 100,
    coverImg: isbn ? '' : 'https://covers.example/a.jpg',
    subjects: [],
    source: 'open_library',
  });

  it('merges the same book and keeps an ISBN and a cover', () => {
    const merged = mergeCatalogHits([
      [hit('Dune Messiah')],
      [{ ...hit('Dune Messiah', '9780441013593'), coverImg: 'https://covers.example/m.jpg', source: 'google_books' }],
    ]);
    expect(merged).toHaveLength(1);
    expect(merged[0].isbn).toBe('9780441013593');
    expect(merged[0].coverImg).toBe('https://covers.example/m.jpg');
  });

  it('asks both catalogs and returns nothing for a short query', async () => {
    expect(await searchBooksToWant('a')).toEqual([]);
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      const body = url.includes('openlibrary.org')
        ? { docs: [{ title: 'Dune Messiah', author_name: ['Frank Herbert'], isbn: ['9780441013593'] }] }
        : { items: [] };
      return new Response(JSON.stringify(body), { status: 200 });
    });
    const hits = await searchBooksToWant('Dune Messiah', fetchImpl);
    expect(hits.map((item) => item.title)).toEqual(['Dune Messiah']);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });
});
