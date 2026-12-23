import { describe, expect, it } from 'vitest';
import { previewCatalogCsv, previewCatalogCsvAsync } from '../../import/catalogCsv';
import type { BookEntry, Shelf } from '../../types';
import { lendingFields } from '../loans';
import { SHELF_COLORS } from '../../types';
import { UTF8_BOM, buildCsv, parseCsv } from '../csv';
import { exportToGoodreadsCSV } from '../goodreadsExport';
import { exportToSpineScannerCSV, mergeShelfDefinitions, parseSpineLibraryCsv } from '../spineLibraryCsv';

const shelf: Shelf = { id: 'shelf-1', name: 'Fiction, "A"', color: '#6366f1' };

function book(overrides: Partial<BookEntry> = {}): BookEntry {
  return {
    id: 'book-1',
    isbn: '9780441478125',
    title: 'Kindred',
    author: 'Octavia E. Butler',
    pageCount: 264,
    amazonLink: 'https://example.com/kindred',
    coverImg: 'https://example.com/kindred.jpg',
    status: 'read',
    notes: 'A note',
    dateAdded: '2019-12-01T18:45:00.000Z',
    shelfIds: ['shelf-1'],
    metadataSource: 'manual',
    ...overrides,
  };
}

describe('Spine Scanner library CSV', () => {
  it('round-trips every overlapping field through the catalog importer', async () => {
    const copies: BookEntry[] = [
      book({
        title: 'Kindred, the "novel"\n続き',
        author: 'Octavia E. Butler, 夏目漱石',
        notes: 'She said "wow",\r\nand then left.',
        status: 'dnf',
        pageCount: 0,
        startedAt: '2019-11-01T00:00:00.000Z',
        finishedAt: '2019-12-20T00:00:00.000Z',
        lastProgressAt: '2019-12-20T00:00:00.000Z',
        pagesFinished: 40,
        seriesName: 'Patternist, early',
        seriesIndex: 1.5,
        highlights: ['"remember"', 'line\ntwo'],
        rating: 4,
        locationRoom: 'Study, west',
        locationCase: 'Oak "A"',
        locationShelf: '2\nback',
        needsReview: true,
        reviewReason: 'Check, "spine"',
        userEditedFields: { title: true, coverImg: true },
        metadataUserEdited: { author: true },
        loan: { borrowerName: 'Ada, "night"', lentAt: '2026-10-01T00:00:00.000Z', dueAt: '2026-11-01' },
      }),
      book({
        id: 'book-2',
        isbn: '9780441478125',
        title: 'Kindred',
        author: 'Octavia E. Butler',
        status: 'reading',
        notes: '',
        pageCount: 264,
        shelfIds: [],
        startedAt: '2024-03-01T00:00:00.000Z',
        highlights: [],
        locationRoom: 'Hall',
        locationCase: 'Pine',
        locationShelf: '1',
        loanLedger: [{
          lentTo: 'Grace',
          lentAt: '2026-01-01T00:00:00.000Z',
          dueAt: '',
          returnedAt: '2026-02-01T00:00:00.000Z',
        }],
        lentTo: 'Grace',
        lentAt: '2026-01-01T00:00:00.000Z',
        dueAt: '',
        returnedAt: '2026-02-01T00:00:00.000Z',
      }),
      book({
        id: 'photo-1',
        isbn: 'photo-photo-1',
        isPhotoOnly: true,
        title: 'Snapshot',
        author: '',
        pageCount: 0,
        status: 'to-read',
        notes: '',
        amazonLink: '',
        coverImg: '',
        shelfIds: [],
        metadataSource: undefined,
        dateAdded: '2026-04-01T00:00:00.000Z',
      }),
    ];

    const csv = exportToSpineScannerCSV(copies, [shelf]);
    expect(csv.startsWith(UTF8_BOM)).toBe(true);
    const table = parseCsv(csv);
    const header = table[0];
    expect(table[1][header.indexOf('Location Room')]).toBe('Study, west');
    expect(table[1][header.indexOf('Loan Status')]).toBe('on-loan');
    expect(table[2][header.indexOf('Loan Status')]).toBe('returned');
    expect(table[3][header.indexOf('Loan Status')]).toBe('available');
    expect(table[1]).toHaveLength(header.length);
    expect(table[1][header.indexOf('Shelf Names')]).toBe('Fiction, "A"');
    expect(JSON.parse(table[1][header.indexOf('Shelves')])).toEqual([shelf]);
    expect(JSON.parse(table[1][header.indexOf('Edited Fields')])).toEqual({
      title: true,
      author: true,
      coverImg: true,
    });
    expect(table[1][header.indexOf('Date Added')]).toBe('2019-12-01T18:45:00.000Z');

    const result = previewCatalogCsv(csv, []);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.preview.format).toBe('spine');
    expect(result.preview.formatLabel).toBe('Spine Scanner');
    expect(result.preview.duplicateCount).toBe(0);
    expect(result.preview.problems).toEqual([]);
    expect(result.preview.toImport).toHaveLength(3);
    expect(result.preview.missingIsbnCount).toBe(0);
    expect(result.preview.shelves).toEqual([shelf]);

    const [first, second, photo] = result.preview.toImport;
    expect(first.id).toBe('book-1');
    expect(first.title).toBe('Kindred, the "novel"\n続き');
    expect(first.author).toBe('Octavia E. Butler, 夏目漱石');
    expect(first.notes).toBe('She said "wow",\r\nand then left.');
    expect(first.status).toBe('dnf');
    expect(first.pageCount).toBe(0);
    expect(first.dateAdded).toBe('2019-12-01T18:45:00.000Z');
    expect(first.startedAt).toBe('2019-11-01T00:00:00.000Z');
    expect(first.finishedAt).toBe('2019-12-20T00:00:00.000Z');
    expect(first.lastProgressAt).toBe('2019-12-20T00:00:00.000Z');
    expect(first.pagesFinished).toBe(40);
    expect(first.seriesName).toBe('Patternist, early');
    expect(first.seriesIndex).toBe(1.5);
    expect(first.highlights).toEqual(['"remember"', 'line\ntwo']);
    expect(first.rating).toBe(4);
    expect(first.locationRoom).toBe('Study, west');
    expect(first.locationCase).toBe('Oak "A"');
    expect(first.locationShelf).toBe('2\nback');
    expect(first.shelfIds).toEqual(['shelf-1']);
    expect(first.needsReview).toBe(true);
    expect(first.reviewReason).toBe('Check, "spine"');
    expect(first.userEditedFields).toEqual({ title: true, author: true, coverImg: true });
    expect(first.metadataUserEdited).toEqual({ title: true, author: true, coverImg: true });
    expect(first.shelfIds).toEqual(['shelf-1']);
    expect(first.coverImg).toBe('https://example.com/kindred.jpg');
    expect(first.amazonLink).toBe('https://example.com/kindred');
    expect(first.metadataSource).toBe('manual');
    expect(lendingFields(first)).toEqual(lendingFields(copies[0]));

    expect(second.id).toBe('book-2');
    expect(second.isbn).toBe('9780441478125');
    expect(second.status).toBe('reading');
    expect(second.locationRoom).toBe('Hall');
    expect(second.locationShelf).toBe('1');
    expect(lendingFields(second).loan).toBeNull();
    expect(lendingFields(second).returnedAt).toBe('2026-02-01T00:00:00.000Z');
    expect(lendingFields(second).loanLedger).toEqual(copies[1].loanLedger);

    expect(photo.isbn).toBe('photo-photo-1');
    expect(photo.author).toBe('');
    expect(photo.isPhotoOnly).toBe(true);
    expect(photo.dateAdded).toBe('2026-04-01T00:00:00.000Z');
    expect(lendingFields(photo).loanLedger).toEqual([]);

    const again = await previewCatalogCsvAsync(csv, []);
    expect(again.ok).toBe(true);
    if (!again.ok) return;
    expect(again.preview.toImport.map((entry) => entry.id)).toEqual(['book-1', 'book-2', 'photo-1']);
  });

  it('skips a row whose id is already in the library and reports a bad row', () => {
    const csv = exportToSpineScannerCSV([book({ title: 'Keep', notes: '' })], []);
    const parsed = parseSpineLibraryCsv(csv, [book({ title: 'Keep', notes: '' })]);
    expect(parsed?.duplicateCount).toBe(1);
    expect(parsed?.books).toEqual([]);

    const missingTitle = parseSpineLibraryCsv(csv.replace('Keep', '   '), []);
    expect(missingTitle?.books).toEqual([]);
    expect(missingTitle?.problems).toEqual([expect.objectContaining({ message: 'Missing a title.' })]);

    const badStatus = parseSpineLibraryCsv(csv.replace(',read,', ',nope,'), []);
    expect(badStatus?.problems[0]?.message).toBe('Status must be to-read, reading, read, or dnf.');

    const badNumber = parseSpineLibraryCsv(csv.replace(',264,', ',12.5,'), []);
    expect(badNumber?.problems[0]?.message).toBe('Page count must be a whole number.');

    const badHighlights = parseSpineLibraryCsv(csv.replace('[]', 'not-json'), []);
    expect(badHighlights?.problems[0]?.message).toBe('Highlights could not be read.');
  });

  it('rebuilds a shelf from its name when the structured shelf column is absent', () => {
    const csv = buildCsv(
      ['Title', 'Status', 'Date Added', 'Location Room', 'Location Case', 'Location Shelf', 'Loan Status', 'Shelf Ids', 'Shelf Names'],
      [['Dune', 'read', '2020-01-01T00:00:00.000Z', 'Study', 'Oak', '2', 'available', '["s1"]', 'Fiction']],
    );
    const parsed = parseSpineLibraryCsv(csv, []);
    expect(parsed?.books[0]?.shelfIds).toEqual(['s1']);
    expect(parsed?.shelves).toEqual([{ id: 's1', name: 'Fiction', color: SHELF_COLORS[0] }]);
    expect(mergeShelfDefinitions(
      [{ id: 's1', name: 'Already here', color: '#000000' }],
      [...(parsed?.shelves ?? []), { id: 's2', name: 'New', color: '#111111' }],
    )).toEqual([
      { id: 's1', name: 'Already here', color: '#000000' },
      { id: 's2', name: 'New', color: '#111111' },
    ]);
  });

  it('does not treat a Goodreads export as a Spine Scanner file', () => {
    expect(parseSpineLibraryCsv(exportToGoodreadsCSV([book()]), [])).toBeNull();
    expect(parseSpineLibraryCsv('', [])).toBeNull();
    const missing = previewCatalogCsv('Title,Date Added\nKindred,2020-01-01\n', []);
    expect(missing.ok).toBe(false);
  });
});
