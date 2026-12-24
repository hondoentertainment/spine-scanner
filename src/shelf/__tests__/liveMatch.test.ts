import { describe, expect, it } from 'vitest';
import { canonicalizeLiveHit, pickVerifiedLiveHit, scoreLiveCatalogHit } from '../liveMatch.ts';
import type { ShelfMetadataHit } from '../types.ts';

const hit = (title: string, author: string, isbn = ''): ShelfMetadataHit => ({
  title,
  author,
  isbn,
  pageCount: 0,
  thumbnail: '',
  source: 'open_library',
});

describe('live catalog match', () => {
  it('accepts the book whose title and author appear on the spine', () => {
    const scored = scoreLiveCatalogHit(
      hit('Dune', 'Frank Herbert'),
      '| FRANK HERBERT DUNE |',
      { title: 'DUNE', author: 'FRANK HERBERT' },
    );
    expect(scored.ok).toBe(true);
  });

  it('rejects a companion or study guide that only shares a famous name', () => {
    const scored = scoreLiveCatalogHit(
      hit("The secrets of Frank Herbert's Dune", 'James Van Hise, Michael D. Messina'),
      '| FRANK HERBERT DUNE |',
      { title: 'DUNE', author: 'FRANK HERBERT' },
    );
    expect(scored.ok).toBe(false);
    expect(scored.extraTitleTokens).toBeGreaterThan(0);
  });

  it('picks the verified hit instead of the first tangential search result', () => {
    const picked = pickVerifiedLiveHit(
      [
        hit("The secrets of Frank Herbert's Dune", 'James Van Hise'),
        hit('Dune', 'Frank Herbert', '9780441172719'),
      ],
      'FRANK HERBERT DUNE',
      { title: 'DUNE', author: 'FRANK HERBERT' },
    );
    expect(picked?.title).toBe('Dune');
    expect(picked?.isbn).toBe('9780441172719');
  });

  it('matches concatenated spine OCR such as FRANKHERBERT DUNE', () => {
    const picked = pickVerifiedLiveHit(
      [hit('Dune', 'Frank Herbert', '9780441172719')],
      'FRANKHERBERT DUNE',
      { title: 'FRANKHERBERT DUNE', author: 'Unknown Author' },
    );
    expect(picked?.title).toBe('Dune');
  });

  it('matches a concatenated OCR author against the catalog name', () => {
    const picked = pickVerifiedLiveHit(
      [hit('Kindred', 'Octavia E. Butler', '9780807083697')],
      'OCTAVIABUTLER KINDRED',
      { title: 'OCTAVIABUTLER KINDRED', author: 'Unknown Author' },
    );
    expect(picked?.title).toBe('Kindred');
  });

  it('rejects a SparkNotes or companion edition when the spine names the novelist', () => {
    const picked = pickVerifiedLiveHit(
      [
        hit('Kindred', 'Octavia E. Butler, SparkNotes, Tomi Adeyemi'),
        hit('Kindred', 'Octavia E. Butler', '9780807083697'),
      ],
      'OCTAVIA BUTLER KINDRED',
      { title: 'KINDRED', author: 'OCTAVIA BUTLER' },
    );
    expect(picked?.author).toBe('Octavia E. Butler');
  });

  it('prefers the novel over a SparkNotes edition listed first', () => {
    const picked = pickVerifiedLiveHit(
      [
        hit('Kindred', 'Octavia E. Butler, SparkNotes, Tomi Adeyemi'),
        hit('Kindred', 'Octavia E. Butler, Damian Duffy, John Jennings'),
        hit('Kindred', 'Octavia E. Butler', '9780807083697'),
      ],
      'OCTAVIA BUTLER KINDRED',
      { title: 'KINDRED', author: 'OCTAVIA BUTLER' },
    );
    expect(picked).toMatchObject({ title: 'Kindred', author: 'Octavia E. Butler', isbn: '9780807083697' });
  });

  it('drops catalog contributors that are not printed on the spine', () => {
    const cleaned = canonicalizeLiveHit(
      hit('Kindred', 'Octavia E. Butler, Damian Duffy, John Jennings'),
      'OCTAVIA BUTLER KINDRED',
    );
    expect(cleaned.author).toBe('Octavia E. Butler');
  });

  it('rejects a companion whose title borrows the novelist printed on the spine', () => {
    const picked = pickVerifiedLiveHit(
      [
        hit("J.R.R. Tolkien's The hobbit", 'Patsey Gray'),
        hit('The Hobbit', 'J.R.R. Tolkien', '9780547928227'),
      ],
      'J RR TOLKIEN THE HOBBIT',
      { title: 'HOBBIT', author: 'Unknown Author' },
    );
    expect(picked?.title).toBe('The Hobbit');
    expect(picked?.author).toBe('J.R.R. Tolkien');
  });

  it('prefers the complete title when a shorter series title is also a subset', () => {
    const picked = pickVerifiedLiveHit(
      [
        hit('Dune', 'Frank Herbert', '9780441172719'),
        hit('Dune Messiah', 'Frank Herbert', '9780593098233'),
      ],
      'DUNE MESSIAH\nFRANK HERBERT',
      { title: 'DUNE MESSIAH', author: 'FRANK HERBERT' },
    );
    expect(picked?.title).toBe('Dune Messiah');
  });

  it('returns null when no candidate agrees with the spine text', () => {
    expect(pickVerifiedLiveHit(
      [hit('Neuromancer', 'William Gibson')],
      'SEER Wa ER =',
    )).toBeNull();
  });
});
