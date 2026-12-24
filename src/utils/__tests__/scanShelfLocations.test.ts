import { describe, expect, it } from 'vitest';
import type { BookEntry } from '../../types';
import {
  scanLocationFieldChoices,
  stampPhysicalLocation,
  uniqueShelfLocations,
} from '../scanShelfLocations';

const makeBook = (overrides: Partial<BookEntry> = {}): BookEntry => ({
  id: 'b1',
  isbn: '9780141036144',
  title: 'Dune',
  author: 'Herbert',
  pageCount: 400,
  amazonLink: '',
  coverImg: '',
  status: 'to-read',
  notes: '',
  dateAdded: '2026-01-01T00:00:00.000Z',
  shelfIds: [],
  ...overrides,
});

describe('scan shelf locations', () => {
  it('reuses unique room, case, and shelf combinations from the library', () => {
    const choices = uniqueShelfLocations([
      makeBook({ id: 'a', locationRoom: 'Study', locationCase: 'Oak', locationShelf: '2' }),
      makeBook({ id: 'b', locationRoom: 'study', locationCase: 'oak', locationShelf: '2' }),
      makeBook({ id: 'c', locationRoom: 'Hall', locationCase: 'Pine', locationShelf: '1' }),
      makeBook({ id: 'd', title: 'Loose' }),
    ]);

    expect(choices.map((choice) => choice.label)).toEqual([
      'Hall · Pine · Shelf 1',
      'Study · Oak · Shelf 2',
    ]);
    expect(scanLocationFieldChoices([
      makeBook({ locationRoom: 'Study', locationCase: 'Oak', locationShelf: '2' }),
      makeBook({ id: 'b', locationRoom: 'Hall', locationCase: 'Pine', locationShelf: '1' }),
    ], 'locationRoom')).toEqual(['Hall', 'Study']);
  });

  it('stamps a physical location onto a scanned book', () => {
    const stamped = stampPhysicalLocation(makeBook(), {
      locationRoom: ' Study ',
      locationCase: 'Oak',
      locationShelf: '2',
    });
    expect(stamped.locationRoom).toBe('Study');
    expect(stamped.locationCase).toBe('Oak');
    expect(stamped.locationShelf).toBe('2');
    expect(stampPhysicalLocation(makeBook(), { locationRoom: '', locationCase: '', locationShelf: '' }).locationRoom)
      .toBeUndefined();
  });
});
