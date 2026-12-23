import { describe, expect, it, vi } from 'vitest';
import {
  buildShareOgSvg,
  fetchableCoverUrl,
  fetchCoverDataUri,
  renderShareOgFallback,
  renderShareOgSvg,
  shareOgImageUrl,
  shareOgSlug,
} from '../publicShareOg';

const dune = {
  title: 'Dune',
  author: 'Frank Herbert',
  coverImg: 'https://covers.example/dune.jpg',
};

const hyperion = {
  title: 'Hyperion',
  author: 'Dan Simmons',
  coverImg: '',
};

const found = {
  found: true as const,
  kind: 'shelf' as const,
  title: 'Sci-Fi',
  books: [dune, hyperion],
};

describe('share og collage', () => {
  it('builds a stable collage url and rejects bad slugs', () => {
    expect(shareOgImageUrl('a'.repeat(32), 'https://preview.example/')).toBe(
      `https://preview.example/api/share-og?slug=${'a'.repeat(32)}`,
    );
    expect(shareOgSlug('a'.repeat(32))).toBe('a'.repeat(32));
    expect(shareOgSlug('test')).toBe('');
  });

  it('allows public https covers and drops private or unsafe hosts', () => {
    expect(fetchableCoverUrl('https://covers.example/dune.jpg')).toBe('https://covers.example/dune.jpg');
    expect(fetchableCoverUrl('http://covers.example/dune.jpg')).toBe('https://covers.example/dune.jpg');
    expect(fetchableCoverUrl('https://127.0.0.1/cover.jpg')).toBe('');
    expect(fetchableCoverUrl('https://192.168.0.4/cover.jpg')).toBe('');
    expect(fetchableCoverUrl('javascript:alert(1)')).toBe('');
  });

  it('renders a collage with an embedded cover and a title fallback tile', () => {
    const svg = renderShareOgSvg(found, [
      { book: dune, dataUri: 'data:image/png;base64,abc' },
      { book: hyperion, dataUri: '' },
    ]);
    expect(svg).toContain('width="1200"');
    expect(svg).toContain('height="630"');
    expect(svg).toContain('Sci-Fi');
    expect(svg).toContain('data:image/png;base64,abc');
    expect(svg).toContain('Dune');
    expect(svg).toContain('Hyperion');
    expect(svg).toContain('Dan Simmons');
  });

  it('returns a branded fallback when the link is missing or the list is empty', () => {
    expect(renderShareOgFallback('missing')).toContain('no longer available');
    expect(renderShareOgSvg({ found: false }, [])).toContain('no longer available');
    expect(renderShareOgSvg({ found: true, kind: 'shelf', title: 'Empty shelf', books: [] }, []))
      .toContain('Nothing is on this list yet.');
  });

  it('embeds a fetched cover and falls back when the cover is slow or missing', async () => {
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64',
    );
    const fetchOk = vi.fn(async () => new Response(png, { status: 200, headers: { 'content-type': 'image/png' } }));
    await expect(fetchCoverDataUri(dune.coverImg, fetchOk as unknown as typeof fetch)).resolves.toContain('data:image/png;base64,');

    const fetchFail = vi.fn(async () => {
      throw new Error('timeout');
    });
    await expect(fetchCoverDataUri(dune.coverImg, fetchFail as unknown as typeof fetch)).resolves.toBe('');

    const svg = await buildShareOgSvg({
      found: true,
      kind: 'shelf',
      title: 'Sci-Fi',
      books: [dune, hyperion],
    }, fetchFail as unknown as typeof fetch);
    expect(svg).toContain('Dune');
    expect(svg).toContain('Frank Herbert');
    expect(svg).toContain('Hyperion');
    expect(svg).not.toContain('data:image/png;base64,');
  });
});
