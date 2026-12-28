import { describe, expect, it } from 'vitest';
import {
  chooseShelfCatalogWork, distinctShelfCatalogMatches, normalizeCatalogText,
  rankShelfCatalogMatches, shelfAuthorSimilarity, shelfTitleSimilarity, validatedCatalogIsbn,
} from '../catalogRanking.ts';
import type { ShelfMetadataHit } from '../types.ts';

const hit = (title: string, author: string, source: ShelfMetadataHit['source'] = 'google_books', isbn = ''): ShelfMetadataHit => ({
  title, author, source, isbn, pageCount: 100, thumbnail: 'https://example.invalid/cover',
});

describe('intelligent catalog matching', () => {
  it('normalizes typography, Latin accents and Unicode without erasing other scripts', () => {
    expect(normalizeCatalogText('  L’Étranger —   Camus ')).toBe('letranger camus');
    expect(normalizeCatalogText('雪国')).toBe('雪国');
    expect(shelfTitleSimilarity('La Peste', 'La  Peste')).toBe(1);
  });

  it('tolerates transposed or dropped characters on longer titles, not siblings or short titles', () => {
    expect(shelfTitleSimilarity('The Left Hand of Darknes', 'The Left Hand of Darkness')).toBeGreaterThan(0.9);
    expect(shelfTitleSimilarity('The Lef tHand of Darkness', 'The Left Hand of Darkness')).toBeGreaterThan(0.9);
    expect(shelfTitleSimilarity('Duen', 'Dune')).toBe(0);
    expect(shelfTitleSimilarity('Dune', 'Dune Messiah')).toBe(0);
    expect(shelfTitleSimilarity('Dune', 'Dune: A Novel')).toBe(0.94);
    expect(shelfTitleSimilarity('Dune: A Novel', 'Dune')).toBeLessThan(0.88);
    expect(shelfTitleSimilarity('Book of Magic Volume 1', 'Book of Magic Volume 2')).toBe(0);
    expect(shelfTitleSimilarity('Chronicles Part II', 'Chronicles Part III')).toBe(0);
    expect(shelfTitleSimilarity('1984', '1985')).toBe(0);
    expect(shelfTitleSimilarity('Fride and Prejudice', 'Pride and Prejudice')).toBeGreaterThanOrEqual(0.88);
    expect(shelfTitleSimilarity('Foundation', 'Foundation and Empire')).toBeLessThan(0.88);
  });

  it('verifies full names with optional middle initials; rejects conflicts and weak surname-only evidence', () => {
    expect(shelfAuthorSimilarity('Octavia Butler', 'Octavia E. Butler')).toBeGreaterThanOrEqual(0.92);
    expect(shelfAuthorSimilarity('Ursula K. Le Guin', 'Ursula K Le Guin')).toBe(1);
    expect(shelfAuthorSimilarity('Octavia E Butler', 'Octavia M Butler')).toBe(0);
    expect(shelfAuthorSimilarity('Octavia Butler', 'James Butler')).toBe(0);
    expect(shelfAuthorSimilarity('Butler', 'Butler')).toBeLessThan(0.92);
    expect(shelfAuthorSimilarity('O Butler', 'Octavia Butler')).toBeLessThan(0.92);
    expect(shelfAuthorSimilarity('Frank Herbert', 'Frank Hervert')).toBe(0);
    expect(shelfAuthorSimilarity('Unknown Author', 'Octavia Butler')).toBeNull();
    expect(shelfAuthorSimilarity('Octavia Butler', 'Unknown Author')).toBe(0);
    expect(shelfAuthorSimilarity('Alice Kim, Bob Jones', 'Alice Kim')).toBe(0);
  });

  it('ranks a fuzzy correct result ahead of an exact wrong-author result and counts independent catalogs', () => {
    const ranked = rankShelfCatalogMatches({ title: 'Harbr Field Notes', author: 'Avery North' }, [
      hit('Harbr Field Notes', 'Jordan North'),
      hit('Harbor Field Notes', 'Avery North', 'open_library', '9780306406157'),
      hit('Harbor Field Notes', 'Avery E North', 'google_books', '0306406152'),
    ]);
    expect(ranked[0]).toMatchObject({
      title: 'Harbor Field Notes', match: { level: 'strong', sources: ['open_library', 'google_books'] },
    });
    expect(ranked[2].match?.level).toBe('weak');
    expect(chooseShelfCatalogWork(ranked)).toMatchObject({
      title: 'Harbor Field Notes', isbn: '', pageCount: 0, thumbnail: '',
    });
    expect(distinctShelfCatalogMatches(ranked)).toHaveLength(2);
  });

  it('abstains for two plausible different works or a missing author', () => {
    const variants = [
      hit('Harbor Field Notes: Winter', 'Avery North'),
      hit('Harbor Field Notes: Summer', 'Avery North', 'open_library'),
    ];
    expect(chooseShelfCatalogWork(rankShelfCatalogMatches({ title: 'Harbor Field Notes', author: 'Avery North' }, variants))).toBeNull();
    expect(chooseShelfCatalogWork(rankShelfCatalogMatches({ title: 'Harbor Field Notes: Spring', author: 'Avery North' }, variants))).toBeNull();
    expect(chooseShelfCatalogWork(rankShelfCatalogMatches({ title: 'Harbor Field Notes: Winter', author: '' }, variants))).toBeNull();
    const conflicting = [
      hit('Harbor Field Notes', 'Avery North'),
      hit('Harbor Field Notes', 'Avery E North'),
      hit('Harbor Field Notes', 'Avery M North', 'open_library'),
    ];
    expect(chooseShelfCatalogWork(rankShelfCatalogMatches({ title: 'Harbor Field Notes', author: 'Avery North' }, conflicting))).toBeNull();
  });

  it('keeps editions distinct, normalizes equivalent ISBNs, and rejects malformed or non-book identifiers', () => {
    expect(validatedCatalogIsbn('0-306-40615-2')).toBe('9780306406157');
    expect(validatedCatalogIsbn('9780306406158')).toBe('');
    expect(validatedCatalogIsbn('4006381333931')).toBe('');
    expect(validatedCatalogIsbn('abc9780306406157')).toBe('');
    const ranked = rankShelfCatalogMatches({ title: 'Kindred', author: 'Octavia Butler' }, [
      hit('Kindred', 'Octavia Butler', 'google_books', '9780306406157'),
      hit('Kindred', 'Octavia Butler', 'open_library', '0306406152'),
      hit('Kindred', 'Octavia Butler', 'google_books', '9780807083697'),
      hit('Kindred', 'Another Author', 'open_library', '9780807083697'),
    ]);
    expect(distinctShelfCatalogMatches(ranked)).toHaveLength(3);
    const initials = rankShelfCatalogMatches({ title: 'An Example Book', author: 'J. R. Smith' }, [
      hit('An Example Book', 'J. R. Smith', 'google_books', '9780306406157'),
      hit('An Example Book', 'J R Smith', 'open_library', '0306406152'),
    ]);
    expect(distinctShelfCatalogMatches(initials)).toHaveLength(1);
    expect(chooseShelfCatalogWork(initials)).toMatchObject({ title: 'An Example Book', author: 'J. R. Smith' });
    expect(shelfAuthorSimilarity('J. R. Smith', 'J. R. Smith')).toBe(1);
    expect(shelfAuthorSimilarity('O Butler', 'Octavia Butler')).toBeLessThan(0.92);
  });
});
