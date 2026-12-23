import { describe, expect, it } from 'vitest';
import {
  buildSharePreview,
  createShareSlug,
  isShareSlug,
  parsePublicShare,
  safeCoverUrl,
  sharePageUrl,
  toPublicBooks,
} from '../publicShare';
import { renderPublicShareDocument } from '../publicShareHtml';

describe('public share projection', () => {
  it('keeps https covers and drops every other scheme', () => {
    expect(safeCoverUrl('https://covers.example/dune.jpg')).toBe('https://covers.example/dune.jpg');
    expect(safeCoverUrl('http://covers.example/dune.jpg')).toBe('https://covers.example/dune.jpg');
    expect(safeCoverUrl('javascript:alert(1)')).toBe('');
    expect(safeCoverUrl('data:image/svg+xml,hi')).toBe('');
    expect(safeCoverUrl('not a url')).toBe('');
  });

  it('leaves hidden books out of the public projection', () => {
    expect(toPublicBooks([
      { title: 'Dune', author: 'Frank Herbert', coverImg: 'https://covers.example/dune.jpg' },
      { title: 'Hidden Shelf Title', author: 'Private Author', coverImg: '', hideFromShare: true },
    ])).toEqual([{
      title: 'Dune',
      author: 'Frank Herbert',
      coverImg: 'https://covers.example/dune.jpg',
    }]);
    const parsed = parsePublicShare({
      found: true,
      kind: 'shelf',
      title: 'Sci-Fi',
      books: [
        { title: 'Dune', author: 'Frank Herbert', coverImg: 'https://covers.example/dune.jpg' },
        { title: 'Hidden Shelf Title', author: 'Private Author', coverImg: '', hideFromShare: true },
        { title: 'Also Hidden', author: 'Private Author', coverImg: '', hide_from_share: true },
      ],
    });
    expect(parsed).toMatchObject({
      found: true,
      books: [{ title: 'Dune', author: 'Frank Herbert', coverImg: 'https://covers.example/dune.jpg' }],
    });
    expect(JSON.stringify(parsed)).not.toContain('Hidden Shelf Title');
    expect(JSON.stringify(parsed)).not.toContain('Also Hidden');
  });

  it('copies only title, author, and cover', () => {
    const [book] = toPublicBooks([{
      title: ' Dune ',
      author: ' Frank Herbert ',
      coverImg: 'https://covers.example/dune.jpg',
      notes: 'E2E_PRIVATE_NOTE',
      loan: { borrowerName: 'E2E_PRIVATE_BORROWER' },
    } as { title: string; author: string; coverImg: string }]);
    expect(book).toEqual({
      title: 'Dune',
      author: 'Frank Herbert',
      coverImg: 'https://covers.example/dune.jpg',
    });
    expect(JSON.stringify(book)).not.toContain('E2E_PRIVATE_NOTE');
    expect(JSON.stringify(book)).not.toContain('E2E_PRIVATE_BORROWER');
  });

  it('parses a public payload and drops private fields that rode along', () => {
    const parsed = parsePublicShare({
      found: true,
      kind: 'shelf',
      title: 'Sci-Fi',
      userId: '11111111-1111-4111-8111-111111111111',
      books: [{
        title: 'Dune',
        author: 'Frank Herbert',
        coverImg: 'https://covers.example/dune.jpg',
        notes: 'E2E_PRIVATE_NOTE',
        loan: { borrowerName: 'E2E_PRIVATE_BORROWER' },
      }],
    });
    expect(parsed).toEqual({
      found: true,
      kind: 'shelf',
      title: 'Sci-Fi',
      books: [{
        title: 'Dune',
        author: 'Frank Herbert',
        coverImg: 'https://covers.example/dune.jpg',
      }],
    });
    expect(JSON.stringify(parsed)).not.toContain('E2E_PRIVATE_NOTE');
    expect(parsePublicShare({ found: false })).toEqual({ found: false });
    expect(parsePublicShare(null)).toEqual({ found: false });
    expect(parsePublicShare({ found: true, kind: 'nope' })).toEqual({ found: false });
  });

  it('builds an unguessable slug and a share url', () => {
    const slug = createShareSlug();
    expect(isShareSlug(slug)).toBe(true);
    expect(isShareSlug('short')).toBe(false);
    expect(sharePageUrl(slug, 'https://spine-scanner.vercel.app')).toBe(
      `https://spine-scanner.vercel.app/s/${slug}`,
    );
  });

  it('describes the list and prefers a real cover for the preview', () => {
    const preview = buildSharePreview({
      found: true,
      kind: 'want_to_read',
      title: 'Want to read',
      books: [
        { title: 'Dune', author: 'Frank Herbert', coverImg: 'https://covers.example/dune.jpg' },
        { title: 'Hyperion', author: 'Dan Simmons', coverImg: '' },
      ],
    }, 'https://spine-scanner.vercel.app/s/abc', 'https://spine-scanner.vercel.app/social-preview.svg');
    expect(preview.title).toBe('Want to read · Spine Scanner');
    expect(preview.description).toContain('2 books');
    expect(preview.description).toContain('Dune');
    expect(preview.image).toBe('https://covers.example/dune.jpg');
    expect(buildSharePreview({
      found: true,
      kind: 'shelf',
      title: 'Sci-Fi',
      books: [{ title: 'Dune', author: 'Frank Herbert', coverImg: 'https://covers.example/dune.jpg' }],
    }, 'https://spine-scanner.vercel.app/s/abc', 'https://spine-scanner.vercel.app/social-preview.svg', 'https://spine-scanner.vercel.app/api/share-og?slug=abc').image)
      .toBe('https://spine-scanner.vercel.app/api/share-og?slug=abc');
    expect(buildSharePreview({ found: false }, 'https://example.com/s/x', 'https://example.com/fallback.svg').description)
      .toContain('no longer available');
  });
});

describe('public share html', () => {
  it('includes Open Graph tags, the call to action, and no private text', () => {
    const html = renderPublicShareDocument({
      result: {
        found: true,
        kind: 'shelf',
        title: 'Sci-Fi <script>',
        books: [{
          title: 'Dune',
          author: 'Frank Herbert',
          coverImg: 'https://covers.example/dune.jpg',
        }],
      },
      pageUrl: 'https://spine-scanner.vercel.app/s/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      appUrl: 'https://spine-scanner.vercel.app/',
      fallbackImage: 'https://spine-scanner.vercel.app/social-preview.svg',
      previewImage: 'https://spine-scanner.vercel.app/api/share-og?slug=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    });
    expect(html).toContain('property="og:title"');
    expect(html).toContain('property="og:description"');
    expect(html).toContain('property="og:image" content="https://spine-scanner.vercel.app/api/share-og?slug=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"');
    expect(html).toContain('name="twitter:image" content="https://spine-scanner.vercel.app/api/share-og?slug=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"');
    expect(html).toContain('name="twitter:card" content="summary_large_image"');
    expect(html).toContain('Try Spine Scanner');
    expect(html).toContain('Sci-Fi &lt;script&gt;');
    expect(html).toContain('data-view="grid"');
    expect(html).toContain('Cover grid');
    expect(html).toContain('Save to Want to Read');
    expect(html).not.toContain('<script>alert');
    expect(html).not.toContain('E2E_PRIVATE_NOTE');
    expect(html).toContain('Dune');
    expect(html).toContain('Frank Herbert');
  });

  it('draws a title and author fallback when a shared book has no cover', () => {
    const html = renderPublicShareDocument({
      result: {
        found: true,
        kind: 'shelf',
        title: 'Sci-Fi',
        books: [{ title: 'Hyperion', author: 'Dan Simmons', coverImg: '' }],
      },
      pageUrl: 'https://spine-scanner.vercel.app/s/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      appUrl: 'https://spine-scanner.vercel.app/',
      fallbackImage: 'https://spine-scanner.vercel.app/social-preview.svg',
    });
    expect(html).toContain('class="fallback"');
    expect(html).toContain('Hyperion');
    expect(html).toContain('Dan Simmons');
    expect(html).not.toContain('<img ');
  });

  it('saves a shared book from the static page once', () => {
    localStorage.clear();
    const html = renderPublicShareDocument({
      result: {
        found: true,
        kind: 'shelf',
        title: 'Sci-Fi',
        books: [{
          title: 'Dune',
          author: 'Frank Herbert',
          coverImg: 'https://covers.example/dune.jpg',
        }],
      },
      pageUrl: 'https://spine-scanner.vercel.app/s/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      appUrl: 'https://spine-scanner.vercel.app/',
      fallbackImage: 'https://spine-scanner.vercel.app/social-preview.svg',
      libraryUrl: 'https://spine-scanner.vercel.app/want',
    });
    document.documentElement.innerHTML = html.replace('<!doctype html>', '');
    const script = document.querySelector('script');
    expect(script?.textContent).toBeTruthy();
    window.eval(script?.textContent ?? '');
    const save = document.querySelector('[data-save]') as HTMLButtonElement;
    save.click();
    expect(save.textContent).toBe('Saved ✓');
    save.click();
    const stored = JSON.parse(localStorage.getItem('spine-scanner-want') ?? '{}') as { state?: { items?: Array<{ title: string }> } };
    expect(stored.state?.items?.map((item) => item.title)).toEqual(['Dune']);
    const library = document.querySelector('[data-library-link]') as HTMLAnchorElement;
    expect(library.hidden).toBe(false);
    expect(library.getAttribute('href')).toBe('https://spine-scanner.vercel.app/want');
    localStorage.clear();
  });

  it('says the link is gone without inventing books', () => {
    const html = renderPublicShareDocument({
      result: { found: false },
      pageUrl: 'https://spine-scanner.vercel.app/s/missing',
      appUrl: 'https://spine-scanner.vercel.app/',
      fallbackImage: 'https://spine-scanner.vercel.app/social-preview.svg',
    });
    expect(html).toContain('This link is no longer available');
    expect(html).toContain('This Spine Scanner link is no longer available.');
    expect(html).not.toContain('<ul>');
  });
});
