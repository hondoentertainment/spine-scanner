import { describe, expect, it } from 'vitest';
import {
  CLOTH_COVER_MARKER,
  buildClothCoverDataUrl,
  clothCoverPalette,
  escapeXml,
  isClothCoverDataUrl,
  wrapCoverText,
} from '../clothCover.ts';

describe('clothCover', () => {
  it('prints the title and author on a cloth board', () => {
    const src = buildClothCoverDataUrl('The Left Hand of Darkness', 'Ursula K. Le Guin');
    const svg = decodeURIComponent(src);
    expect(src.startsWith('data:image/svg+xml')).toBe(true);
    expect(svg).toContain(CLOTH_COVER_MARKER);
    expect(svg).toContain('Left');
    expect(svg).toContain('Ursula');
    expect(isClothCoverDataUrl(src)).toBe(true);
  });

  it('escapes markup in titles so a cover cannot break the SVG', () => {
    expect(escapeXml(`A & B <C> "D"`)).toBe('A &amp; B &lt;C&gt; &quot;D&quot;');
    const svg = decodeURIComponent(buildClothCoverDataUrl('Tom & Jerry', 'A <Author>'));
    expect(svg).toContain('Tom &amp; Jerry');
    expect(svg).toContain('A &lt;Author&gt;');
    expect(svg).not.toContain('<Author>');
  });

  it('gives the same book a stable cloth color', () => {
    expect(clothCoverPalette('Dune', 'Frank Herbert')).toEqual(clothCoverPalette('Dune', 'Frank Herbert'));
  });

  it('wraps long titles onto several short lines', () => {
    expect(wrapCoverText('One Two Three Four Five Six', 8, 3).length).toBeGreaterThan(1);
    expect(wrapCoverText('One Two Three Four Five Six Seven Eight', 8, 2).at(-1)).toMatch(/…$/);
  });

  it('keeps astral characters intact when wrapping and encoding a cover', () => {
    const lines = wrapCoverText('1234567890📚 Extra', 11, 4);
    expect(lines.join('')).toContain('📚');
    expect(lines.every((line) => {
      try {
        encodeURIComponent(line);
        return true;
      } catch {
        return false;
      }
    })).toBe(true);
    expect(() => buildClothCoverDataUrl('1234567890📚', 'Author 📚')).not.toThrow();
    const svg = decodeURIComponent(buildClothCoverDataUrl('1234567890📚', 'Author 📚'));
    expect(svg).toContain('📚');
  });

  it('does not treat a photograph data URL as a cloth cover', () => {
    expect(isClothCoverDataUrl('data:image/jpeg;base64,abc')).toBe(false);
    expect(isClothCoverDataUrl('https://covers.example/a.jpg')).toBe(false);
  });
});
