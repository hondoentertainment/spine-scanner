import { describe, expect, it } from 'vitest';
import type { BookEntry } from '../../types.ts';
import { FALLBACK_COVER_DATA_URL } from '../../utils/bookPresentation.ts';
import { deriveReadingPersona, personaShareDetails, TINY_LIBRARY_LIMIT } from '../readingPersona.ts';

function book(overrides: Partial<BookEntry> = {}): BookEntry {
  return {
    id: overrides.id ?? 'book',
    isbn: overrides.isbn ?? '9780141036144',
    title: overrides.title ?? 'Untitled',
    author: overrides.author ?? 'Unknown',
    pageCount: 200,
    amazonLink: '',
    coverImg: '',
    status: 'to-read',
    notes: '',
    dateAdded: overrides.dateAdded ?? '2026-01-01T00:00:00.000Z',
    shelfIds: [],
    ...overrides,
  };
}

describe('deriveReadingPersona', () => {
  it('handles an empty library without inventing a shelf portrait', () => {
    const persona = deriveReadingPersona([]);
    expect(persona.kind).toBe('empty');
    expect(persona.label).toBe('The Open Shelf');
    expect(persona.bookCount).toBe(0);
    expect(persona.shareable).toBe(false);
    expect(persona.coverSrcs).toEqual([]);
    expect(persona.note).toMatch(/few books/i);
  });

  it('ignores wishlist placeholders when the owned shelf is empty', () => {
    const persona = deriveReadingPersona([
      book({ id: 'wish', isbn: 'wish-1', title: 'Later', author: 'Someone' }),
    ]);
    expect(persona.kind).toBe('empty');
    expect(persona.shareable).toBe(false);
  });

  it('marks a tiny library as still forming and still names a persona', () => {
    const persona = deriveReadingPersona([
      book({
        id: 'meditations',
        title: 'Meditations',
        author: 'Marcus Aurelius',
        status: 'read',
      }),
    ], {
      meditations: ['philosophy', 'ethics', 'classics'],
    });
    expect(persona.kind).toBe('forming');
    expect(persona.bookCount).toBe(1);
    expect(persona.bookCount).toBeLessThanOrEqual(TINY_LIBRARY_LIMIT);
    expect(persona.label).toBe('The Curious Humanist');
    expect(persona.shareable).toBe(true);
    expect(persona.note).toMatch(/sharpen/i);
    expect(persona.traits).toEqual(expect.arrayContaining(['philosophy', 'ethics']));
  });

  it('derives The Curious Humanist from cached subject tags', () => {
    const books = [
      book({ id: 'a', title: 'Sapiens', author: 'Yuval Noah Harari', status: 'read', dateAdded: '2026-03-01T00:00:00.000Z' }),
      book({ id: 'b', title: 'The Histories', author: 'Herodotus', status: 'read', dateAdded: '2026-02-01T00:00:00.000Z' }),
      book({ id: 'c', title: 'Essays', author: 'Michel de Montaigne', status: 'reading', dateAdded: '2026-01-01T00:00:00.000Z' }),
    ];
    const persona = deriveReadingPersona(books, {
      a: ['history', 'anthropology'],
      b: ['history', 'biography'],
      c: ['essays', 'philosophy'],
    });
    expect(persona.kind).toBe('ready');
    expect(persona.label).toBe('The Curious Humanist');
    expect(persona.portrait).toMatch(/history, ideas/i);
    expect(persona.finishedCount).toBe(2);
    expect(persona.traits[0]).toBe('history');
  });

  it('derives The World Builder from science fiction and fantasy tags', () => {
    const persona = deriveReadingPersona([
      book({ id: 'dune', title: 'Dune', author: 'Frank Herbert', status: 'read' }),
      book({ id: 'hobbit', title: 'The Hobbit', author: 'J.R.R. Tolkien', status: 'read' }),
      book({ id: 'left', title: 'The Left Hand of Darkness', author: 'Ursula K. Le Guin', status: 'read' }),
    ], {
      dune: ['science fiction', 'space opera'],
      hobbit: ['fantasy', 'epic fantasy'],
      left: ['science fiction'],
    });
    expect(persona.label).toBe('The World Builder');
  });

  it('prefers science fiction over a bare science tag', () => {
    const persona = deriveReadingPersona([
      book({ id: 'a', title: 'Neuromancer', author: 'William Gibson', status: 'read' }),
      book({ id: 'b', title: 'Snow Crash', author: 'Neal Stephenson', status: 'read' }),
      book({ id: 'c', title: 'Hyperion', author: 'Dan Simmons', status: 'read' }),
    ], {
      a: ['science fiction'],
      b: ['science fiction'],
      c: ['science fiction'],
    });
    expect(persona.label).toBe('The World Builder');
  });

  it('falls back to titles when subject tags are missing', () => {
    const persona = deriveReadingPersona([
      book({ id: 'a', title: 'Quantum Physics', author: 'Jim Al-Khalili', status: 'read' }),
      book({ id: 'b', title: 'The Biology Book', author: 'Michael C. Gerald', status: 'read' }),
      book({ id: 'c', title: 'Engineering Mathematics', author: 'K. A. Stroud', status: 'reading' }),
    ]);
    expect(persona.label).toBe('The Systems Thinker');
    expect(persona.note).toMatch(/subject tags/i);
  });

  it('uses The Wide Reader when two families are close', () => {
    const persona = deriveReadingPersona([
      book({ id: 'a', title: 'Sapiens', author: 'Yuval Noah Harari', status: 'read' }),
      book({ id: 'b', title: 'Guns, Germs, and Steel', author: 'Jared Diamond', status: 'read' }),
      book({ id: 'c', title: 'Dune', author: 'Frank Herbert', status: 'read' }),
      book({ id: 'd', title: 'The Hobbit', author: 'J.R.R. Tolkien', status: 'read' }),
    ], {
      a: ['history'],
      b: ['history'],
      c: ['science fiction'],
      d: ['fantasy'],
    });
    expect(persona.label).toBe('The Wide Reader');
  });

  it('names a series-heavy shelf The Series Devotee', () => {
    const persona = deriveReadingPersona([
      book({ id: 'a', title: 'Leviathan Wakes', author: 'James S. A. Corey', seriesName: 'The Expanse', status: 'read' }),
      book({ id: 'b', title: 'Caliban\'s War', author: 'James S. A. Corey', seriesName: 'The Expanse', status: 'read' }),
      book({ id: 'c', title: 'Abbadon\'s Gate', author: 'James S. A. Corey', seriesName: 'The Expanse', status: 'reading' }),
      book({ id: 'd', title: 'Cibola Burn', author: 'James S. A. Corey', seriesName: 'The Expanse', status: 'to-read' }),
    ]);
    expect(persona.label).toBe('The Series Devotee');
  });

  it('uses real covers, newest first, and placeholders when none exist', () => {
    const withCovers = deriveReadingPersona([
      book({ id: 'old', dateAdded: '2026-01-01T00:00:00.000Z', coverImg: 'https://covers.example/old.jpg' }),
      book({ id: 'new', dateAdded: '2026-04-01T00:00:00.000Z', coverImg: 'https://covers.example/new.jpg' }),
      book({ id: 'blank', dateAdded: '2026-05-01T00:00:00.000Z', coverImg: '' }),
    ]);
    expect(withCovers.coverSrcs).toEqual([
      'https://covers.example/new.jpg',
      'https://covers.example/old.jpg',
    ]);

    const placeholders = deriveReadingPersona([
      book({ id: 'a', coverImg: '' }),
      book({ id: 'b', coverImg: FALLBACK_COVER_DATA_URL }),
    ]);
    expect(placeholders.coverSrcs.length).toBeGreaterThan(0);
    expect(placeholders.coverSrcs.every((src) => src === FALLBACK_COVER_DATA_URL)).toBe(true);
  });

  it('builds share copy from the persona label', () => {
    expect(personaShareDetails({ label: 'The Curious Humanist', bookCount: 3 })).toEqual({
      title: 'The Curious Humanist',
      text: 'The Curious Humanist · 3 books on this shelf',
      filename: 'reading-persona.png',
    });
  });
});
