// The final SPA fallback must never return index.html for a missing chunk.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const config = JSON.parse(readFileSync('vercel.json', 'utf8')) as {
  rewrites: { source: string; destination: string }[];
};
const fallback = config.rewrites.at(-1)!;
const matchesFallback = (path: string) => new RegExp('^' + fallback.source + '$').test(path);

describe('Vercel SPA fallback', () => {
  it.each(['/assets/WantToReadPage-BsX3AbqU.js', '/assets/style-old.css', '/api/nonexistent', '/tesseract/worker.js', '/sw.js', '/scan-queue-sync.js'])(
    'excludes missing asset/API URL %s from the HTML fallback',
    (path) => expect(matchesFallback(path)).toBe(false),
  );
  it.each(['/', '/want', '/library', '/profile', '/scan', '/friends/some-slug'])(
    'continues serving client route %s',
    (path) => expect(matchesFallback(path)).toBe(true),
  );
  it('keeps the explicit public share rewrite before the SPA fallback', () => {
    expect(config.rewrites[0]).toEqual({ source: '/s/:slug', destination: '/api/share?slug=:slug' });
    expect(fallback.destination).toBe('/index.html');
  });
});
