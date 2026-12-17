// `.js` so Node can load this module from the Vercel share function.
// Vite resolves the same specifier to this directory's TypeScript source.
import { buildSharePreview, type PublicShareResult } from './publicShare.js';

export function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function renderPublicShareDocument(options: {
  result: PublicShareResult;
  pageUrl: string;
  appUrl: string;
  fallbackImage: string;
}): string {
  const preview = buildSharePreview(options.result, options.pageUrl, options.fallbackImage);
  const title = escapeHtml(preview.title);
  const description = escapeHtml(preview.description);
  const pageUrl = escapeHtml(preview.url);
  const image = escapeHtml(preview.image);
  const appUrl = escapeHtml(options.appUrl);
  const books = options.result.found ? options.result.books : [];
  const heading = options.result.found ? options.result.title : 'This link is no longer available';
  const intro = options.result.found
    ? 'Covers, titles, and authors. Notes, loans, and the rest of the library stay private.'
    : 'The owner turned this link off, or it never existed.';

  const cards = books.map((book) => {
    const cover = book.coverImg
      ? `<img src="${escapeHtml(book.coverImg)}" alt="" width="72" height="108" />`
      : '<span class="placeholder" aria-hidden="true"></span>';
    return `<li>${cover}<div><h2>${escapeHtml(book.title)}</h2><p>${escapeHtml(book.author)}</p></div></li>`;
  }).join('');

  const list = books.length > 0
    ? `<ul>${cards}</ul>`
    : options.result.found
      ? '<p class="empty">Nothing is on this list yet.</p>'
      : '';

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${title}</title>
  <meta name="description" content="${description}" />
  <meta name="robots" content="noindex" />
  <meta property="og:type" content="website" />
  <meta property="og:site_name" content="Spine Scanner" />
  <meta property="og:title" content="${title}" />
  <meta property="og:description" content="${description}" />
  <meta property="og:url" content="${pageUrl}" />
  <meta property="og:image" content="${image}" />
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content="${title}" />
  <meta name="twitter:description" content="${description}" />
  <meta name="twitter:image" content="${image}" />
  <link rel="canonical" href="${pageUrl}" />
  <style>
    :root { color-scheme: dark; }
    body { margin: 0; font-family: Inter, ui-sans-serif, system-ui, sans-serif; background: #0f172a; color: #f8fafc; }
    main { max-width: 44rem; margin: 0 auto; padding: 2.5rem 1.25rem 4rem; }
    h1 { font-size: clamp(1.8rem, 4vw, 2.4rem); letter-spacing: -0.03em; margin: 0 0 0.5rem; }
    .intro, .empty { color: #94a3b8; line-height: 1.5; }
    ul { list-style: none; padding: 0; margin: 1.5rem 0; display: flex; flex-direction: column; gap: 0.75rem; }
    li { display: flex; gap: 0.9rem; align-items: center; padding: 0.75rem; border: 1px solid rgba(148, 163, 184, 0.25); border-radius: 16px; background: rgba(15, 23, 42, 0.65); }
    img, .placeholder { width: 72px; height: 108px; object-fit: cover; border-radius: 10px; background: #1e293b; flex: none; }
    h2 { font-size: 1.05rem; margin: 0 0 0.25rem; }
    p { margin: 0; }
    li p { color: #cbd5e1; }
    .cta { display: inline-flex; min-height: 44px; align-items: center; margin-top: 0.5rem; padding: 0.75rem 1rem; border-radius: 999px; background: #6366f1; color: white; font-weight: 700; text-decoration: none; }
  </style>
</head>
<body>
  <main>
    <h1>${escapeHtml(heading)}</h1>
    <p class="intro">${escapeHtml(intro)}</p>
    ${list}
    <a class="cta" href="${appUrl}">Try Spine Scanner</a>
  </main>
</body>
</html>
`;
}
