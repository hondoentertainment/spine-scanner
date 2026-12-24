import { describe, expect, it } from 'vitest';
import { liveMatch, pickBestCatalogHit } from '../liveMatch.ts';
import type { ShelfMetadataHit } from '../types.ts';

const hit = (title: string, author: string, isbn: string): ShelfMetadataHit => ({
  title, author, isbn, pageCount: 200, thumbnail: '', source: 'google_books',
});

describe('liveMatch', () => {
  it('rejects a companion study guide when the spine named the novel', () => {
    const parsed = { title: 'Dune', author: 'Frank Herbert', isbn: null, confidence: 0.8 };
    const match = liveMatch(parsed, hit("The Secrets of Frank Herbert's Dune", 'SparkNotes', '9781586632690'));
    expect(match.catalogConfirmed).toBe(false);
  });

  it('keeps Dune Messiah distinct from Dune', () => {
    const parsed = { title: 'Dune Messiah', author: 'Frank Herbert', isbn: null, confidence: 0.8 };
    const best = pickBestCatalogHit(parsed, [
      hit('Dune', 'Frank Herbert', '9780441172719'),
      hit('Dune Messiah', 'Frank Herbert', '9780593098233'),
    ]);
    expect(best?.title).toBe('Dune Messiah');
  });

  it('does not treat Dune as Dune Messiah', () => {
    const parsed = { title: 'Dune', author: 'Frank Herbert', isbn: null, confidence: 0.8 };
    const best = pickBestCatalogHit(parsed, [
      hit('Dune Messiah', 'Frank Herbert', '9780593098233'),
      hit('Dune', 'Frank Herbert', '9780441172719'),
    ]);
    expect(best?.title).toBe('Dune');
  });

  it('picks the longest contained title from a noisy OCR blob', () => {
    const parsed = { title: "Orson Scott Card Ender's Game", author: 'Unknown Author', isbn: null, confidence: 0.7 };
    const best = pickBestCatalogHit(parsed, [
      hit("Ender's Game", 'Orson Scott Card', '9780812550702'),
    ]);
    expect(best?.title).toBe("Ender's Game");
  });

  it('prefers Foundation over Foundation and Empire for an exact spine title', () => {
    const parsed = { title: 'Foundation', author: 'Isaac Asimov', isbn: null, confidence: 0.8 };
    const best = pickBestCatalogHit(parsed, [
      hit('Foundation and Empire', 'Isaac Asimov', '9780553293371'),
      hit('Foundation', 'Isaac Asimov', '9780553293357'),
    ]);
    expect(best?.title).toBe('Foundation');
    expect(liveMatch(parsed, hit('Foundation and Empire', 'Isaac Asimov', '9780553293371')).catalogConfirmed).toBe(false);
  });

  it('confirms an exact title and author', () => {
    const parsed = { title: 'Kindred', author: 'Octavia E. Butler', isbn: null, confidence: 0.8 };
    const match = liveMatch(parsed, hit('Kindred', 'Octavia E. Butler', '9780807083697'));
    expect(match.catalogConfirmed).toBe(true);
    expect(match.isbn).toBe('9780807083697');
  });
});
