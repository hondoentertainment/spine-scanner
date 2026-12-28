import { describe, expect, it } from 'vitest';
import { parseSpineText } from '../parseSpineText.ts';

describe('parseSpineText', () => {
  it('reads a title, a by-line, and a valid ISBN', () => {
    const parsed = parseSpineText('The Left Hand of Darkness\nby Ursula K. Le Guin\nISBN 978-0-441-47812-5');
    expect(parsed.title).toBe('The Left Hand of Darkness');
    expect(parsed.author).toBe('Ursula K. Le Guin');
    expect(parsed.isbn).toBe('9780441478125');
    expect(parsed.confidence).toBeGreaterThan(0.6);
  });

  it('treats a short personal name as the author when a longer title is present', () => {
    const parsed = parseSpineText('Dune\nFrank Herbert');
    expect(parsed.title).toBe('Dune');
    expect(parsed.author).toBe('Frank Herbert');
  });

  it('keeps a two-word title when the author line is a longer personal name', () => {
    const parsed = parseSpineText("Orson Scott Card\nEnder's Game");
    expect(parsed.title).toBe("Ender's Game");
    expect(parsed.author).toBe('Orson Scott Card');
  });

  it('does not treat a longer title-shaped line as the author', () => {
    const parsed = parseSpineText('. George Orwell\nNineteen Eighty-Four');
    expect(parsed.title).toBe('Nineteen Eighty-Four');
    expect(parsed.author).toBe('George Orwell');
  });

  it('does not invent an author from a single title line', () => {
    const parsed = parseSpineText('The Dispossessed');
    expect(parsed.title).toBe('The Dispossessed');
    expect(parsed.author).toBe('Unknown Author');
    expect(parsed.isbn).toBeNull();
    expect(parseSpineText('Brave New World')).toMatchObject({ title: 'Brave New World', author: 'Unknown Author' });
    expect(parseSpineText('One Hundred Years of Solitude')).toMatchObject({
      title: 'One Hundred Years of Solitude',
      author: 'Unknown Author',
    });
  });

  it('does not let a longer name-shaped title replace a shorter author', () => {
    expect(parseSpineText('John Smith\nMary Jane Watson')).toMatchObject({
      title: 'Mary Jane Watson',
      author: 'John Smith',
    });
  });

  it('keeps the author when the other line is a shorter title or has a stray digit', () => {
    expect(parseSpineText('Ursula K. Le Guin\nleft hand')).toMatchObject({
      title: 'left hand',
      author: 'Ursula K. Le Guin',
    });
    expect(parseSpineText('Toni Morrison\nBeloved 1')).toMatchObject({
      title: 'Beloved 1',
      author: 'Toni Morrison',
    });
  });

  it('keeps an author whose OCR read replaced an interior letter with a digit', () => {
    expect(parseSpineText('Ursula K. Le Gu1n\nThe Left Hand of Darkness')).toMatchObject({
      title: 'The Left Hand of Darkness',
      author: 'Ursula K. Le Gu1n',
    });
    expect(parseSpineText('John Sm1th\nMary Jane Watson')).toMatchObject({
      title: 'Mary Jane Watson',
      author: 'John Sm1th',
    });
    expect(parseSpineText('Mary Jane Watson\nSimone de Beauvoir 1')).toMatchObject({
      title: 'Mary Jane Watson',
      author: 'Simone de Beauvoir',
    });
    expect(parseSpineText('Jane Austen\nPride Prejudice 1')).toMatchObject({
      title: 'Pride Prejudice 1',
      author: 'Jane Austen',
    });
  });

  it('keeps a longer author beside a numeric or digit-suffixed title', () => {
    expect(parseSpineText('Gabriel Garcia Marquez\nLove in the Time 1')).toMatchObject({
      title: 'Love in the Time 1',
      author: 'Gabriel Garcia Marquez',
    });
    expect(parseSpineText('Jane Austen\nPride Prejudice1')).toMatchObject({
      title: 'Pride Prejudice1',
      author: 'Jane Austen',
    });
  });

  it('keeps the author when the title contains digits', () => {
    expect(parseSpineText('Ray Bradbury\nFahrenheit 451')).toMatchObject({
      title: 'Fahrenheit 451',
      author: 'Ray Bradbury',
    });
    expect(parseSpineText('Haruki Murakami\n1Q84')).toMatchObject({
      title: '1Q84',
      author: 'Haruki Murakami',
    });
  });
  it('rejects product EANs and checksum-invalid literal ISBNs', () => {
    expect(parseSpineText('Plain book\n4006381333931').isbn).toBeNull();
    expect(parseSpineText('Plain book\n9780441478126').isbn).toBeNull();
  });

  it('canonicalizes equivalent identifiers and abstains from conflicting editions', () => {
    expect(parseSpineText('ISBN 0-306-40615-2\n9780306406157').isbn).toBe('9780306406157');
    expect(parseSpineText('9780306406157\n9780441478125')).toMatchObject({ isbn: null, conflictingIsbns: true });
  });

  it.each([
    ['1984\nGeorge Orwell', '1984', 'George Orwell'],
    ['1Q84\nby Haruki Murakami', '1Q84', 'Haruki Murakami'],
    ['V\nby Thomas Pynchon', 'V', 'Thomas Pynchon'],
  ])('preserves short and numeric titles: %s', (text, title, author) => {
    expect(parseSpineText(text)).toMatchObject({ title, author });
  });
  it.each(['ISBN 9780306406157 90000','2026 9780306406157','ISBN-13: 9780306406157 ISBN-10: 0306406152','ISBN 978 0 306 40615 7 90000'])('extracts complete printed identifiers without merging supplements: %s', text => {
    expect(parseSpineText(text).isbn).toBe('9780306406157');
  });
  it('does not manufacture an ISBN by slicing an uninterrupted invalid EAN', () => {
    expect(parseSpineText('978030640615790000').isbn).toBeNull();
  });
  it('reports conflicting complete same-line identifiers', () => {
    expect(parseSpineText('9780306406157 9780441478125')).toMatchObject({ isbn: null, conflictingIsbns: true });
  });

  it.each([
    'Kindred ISBN 9780807083697\nby Octavia Butler',
    '9780807083697 Kindred\nOctavia Butler',
    'Kindred | ISBN-13: 978-0-8070-8369-7 | by Octavia Butler',
    'Kindred\nby Octavia Butler ISBN-10: 0807083690',
    'Kindred 978 0 8070 8369 7 90000 by Octavia Butler',
  ])('keeps adjacent title and author text alongside a printed identifier: %s', text => {
    expect(parseSpineText(text)).toMatchObject({
      title: 'Kindred', author: 'Octavia Butler', isbn: '9780807083697',
    });
  });

  it.each([
    '1984 ISBN 9780306406157 90000',
    '1984 9780306406157 51999',
    'ISBN 9780306406157 1984',
  ])('keeps numeric titles distinct from supplements: %s', text => {
    expect(parseSpineText(text)).toMatchObject({ title: '1984', isbn: '9780306406157' });
  });

  it.each([
    'ISBN 9780306406157 90000',
    'ISBN-13: 9780306406157 ISBN-10: 0306406152',
    '9780306406157 USD $10.99 / CAN $12.99',
    'ISBN 9780306406157\nPrice: $18.95\n£8.99 GBP',
  ])('does not promote supplements, labels or prices to title evidence: %s', text => {
    expect(parseSpineText(text)).toMatchObject({
      title: 'Unknown Title', author: 'Unknown Author', isbn: '9780306406157', confidence: 0.55,
    });
  });

  it.each(['ISBN 978-O-8O7O-8369-7', '978-O-8O7O-8369-7', '978080708369O', 'ISBN-13: 1234', 'ISBN-10:'])(
    'does not manufacture title or edition evidence from malformed identifiers: %s',
    text => expect(parseSpineText(text)).toMatchObject({ title: 'Unknown Title', isbn: null }),
  );

  it('keeps a readable title when same-line editions conflict but abstains from edition choice', () => {
    expect(parseSpineText('Kindred ISBN 9780807083697 ISBN 9780441478125')).toMatchObject({
      title: 'Kindred', isbn: null, conflictingIsbns: true, confidence: 0.55,
    });
  });
});
