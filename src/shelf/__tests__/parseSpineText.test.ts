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

  it('does not invent an author from a single title line', () => {
    const parsed = parseSpineText('The Dispossessed');
    expect(parsed.title).toBe('The Dispossessed');
    expect(parsed.author).toBe('Unknown Author');
    expect(parsed.isbn).toBeNull();
  });

  it('splits an all-caps author and title on one spine line', () => {
    const parsed = parseSpineText('FRANK HERBERT DUNE');
    expect(parsed.title.toLowerCase()).toBe('dune');
    expect(parsed.author.toLowerCase()).toContain('frank');
  });

  it('repairs a fused author token', () => {
    const parsed = parseSpineText('OCTAVIABUTLER\nKINDRED');
    expect(parsed.title.toLowerCase()).toBe('kindred');
    expect(parsed.author.toLowerCase()).toContain('octavia');
    expect(parsed.author.toLowerCase()).toContain('butler');
  });

  it('does not rewrite a single-word title that starts with a first name', () => {
    expect(parseSpineText('FOUNDATION\nISAAC ASIMOV')).toMatchObject({
      title: 'FOUNDATION',
      author: 'ISAAC ASIMOV',
    });
    expect(parseSpineText('Frankenstein').title).toBe('Frankenstein');
  });

  it('keeps a multiword title-only line intact', () => {
    expect(parseSpineText('Brave New World')).toMatchObject({
      title: 'Brave New World',
      author: 'Unknown Author',
    });
    expect(parseSpineText('To Kill a Mockingbird').title).toBe('To Kill a Mockingbird');
  });
});
