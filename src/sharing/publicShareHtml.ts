// `.js` so Node can load this module from the Vercel share function.
// Vite resolves the same specifier to this directory's TypeScript source.
import { buildSharePreview, type PublicBook, type PublicShareResult } from './publicShare.js';

export function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function fallbackCover(book: PublicBook): string {
  return `<span class="fallback" aria-hidden="true"><strong>${escapeHtml(book.title)}</strong><em>${escapeHtml(book.author)}</em></span>`;
}

function bookCard(book: PublicBook, index: number): string {
  const cover = book.coverImg
    ? `<img src="${escapeHtml(book.coverImg)}" alt="" width="160" height="240" />`
    : fallbackCover(book);
  const payload = escapeHtml(JSON.stringify({
    title: book.title,
    author: book.author,
    coverImg: book.coverImg,
  }));
  return `<li class="card" data-book="${index}">
    ${cover}
    <div class="meta">
      <h2>${escapeHtml(book.title)}</h2>
      <p>${escapeHtml(book.author)}</p>
      <button type="button" class="save" data-save="${payload}">Save to Want to Read</button>
    </div>
  </li>`;
}

function visitorScript(): string {
  return `<script>
(function () {
  var WANT_KEY = 'spine-scanner-want';
  var LIBRARY_KEY = 'spine-scanner-storage';
  var DIRTY_KEY = 'spine-scanner-want-share-dirty';
  var page = document.querySelector('[data-share-page]');
  if (!page) return;

  function readJson(key) {
    try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch (error) { return null; }
  }
  function stateOf(blob) {
    return blob && blob.state && typeof blob.state === 'object' ? blob.state : blob;
  }
  function edition(title, author) {
    return String(title || '').trim().toLowerCase() + '|' + String(author || '').trim().toLowerCase();
  }
  function wantedItems() {
    var state = stateOf(readJson(WANT_KEY));
    return state && Array.isArray(state.items) ? state.items : [];
  }
  function libraryBooks() {
    var state = stateOf(readJson(LIBRARY_KEY));
    return state && Array.isArray(state.books) ? state.books : [];
  }
  function already(list, book) {
    var key = edition(book.title, book.author);
    return list.some(function (entry) { return edition(entry.title, entry.author) === key; });
  }
  function createId() {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') return window.crypto.randomUUID();
    return Math.random().toString(36).slice(2);
  }
  function setView(view) {
    page.setAttribute('data-view', view);
    var buttons = page.querySelectorAll('[data-view-btn]');
    for (var i = 0; i < buttons.length; i += 1) {
      var pressed = buttons[i].getAttribute('data-view-btn') === view;
      buttons[i].setAttribute('aria-pressed', pressed ? 'true' : 'false');
    }
  }
  function markButton(button, status) {
    if (status === 'added' || status === 'wanted') {
      button.textContent = 'Saved ✓';
      button.disabled = true;
      button.setAttribute('data-saved', 'true');
    } else if (status === 'owned') {
      button.textContent = 'In library';
      button.disabled = true;
    }
    var link = document.querySelector('[data-library-link]');
    if (link && (status === 'added' || status === 'wanted' || status === 'owned')) link.hidden = false;
  }
  function refreshSaved() {
    var wanted = wantedItems();
    var owned = libraryBooks();
    var buttons = page.querySelectorAll('[data-save]');
    for (var i = 0; i < buttons.length; i += 1) {
      var book = {};
      try { book = JSON.parse(buttons[i].getAttribute('data-save') || '{}'); } catch (error) { book = {}; }
      if (already(owned, book)) markButton(buttons[i], 'owned');
      else if (already(wanted, book)) markButton(buttons[i], 'wanted');
    }
  }

  page.addEventListener('click', function (event) {
    var target = event.target;
    if (!(target instanceof Element)) return;
    var viewBtn = target.closest('[data-view-btn]');
    if (viewBtn) {
      setView(viewBtn.getAttribute('data-view-btn') || 'grid');
      return;
    }
    var saveBtn = target.closest('[data-save]');
    if (!saveBtn || saveBtn.disabled) return;
    var book = {};
    try { book = JSON.parse(saveBtn.getAttribute('data-save') || '{}'); } catch (error) { return; }
    var title = String(book.title || '').trim();
    var author = String(book.author || '').trim();
    if (!title || !author) return;
    if (already(libraryBooks(), book)) { markButton(saveBtn, 'owned'); return; }
    if (already(wantedItems(), book)) { markButton(saveBtn, 'wanted'); return; }
    var blob = readJson(WANT_KEY) || {};
    var state = stateOf(blob) || {};
    var items = Array.isArray(state.items) ? state.items.slice() : [];
    items.unshift({
      id: createId(),
      isbn: '',
      title: title,
      author: author,
      coverImg: typeof book.coverImg === 'string' ? book.coverImg : '',
      pageCount: 0,
      seriesName: '',
      source: 'search',
      addedAt: new Date().toISOString()
    });
    localStorage.setItem(WANT_KEY, JSON.stringify({
      state: {
        items: items,
        ownerId: typeof state.ownerId === 'string' ? state.ownerId : null,
        listsByAccount: state.listsByAccount && typeof state.listsByAccount === 'object' ? state.listsByAccount : {}
      },
      version: typeof blob.version === 'number' ? blob.version : 0
    }));
    localStorage.setItem(DIRTY_KEY, '1');
    markButton(saveBtn, 'added');
  });

  refreshSaved();
})();
</script>`;
}

export function renderPublicShareDocument(options: {
  result: PublicShareResult;
  pageUrl: string;
  appUrl: string;
  fallbackImage: string;
  previewImage?: string;
  libraryUrl?: string;
}): string {
  const preview = buildSharePreview(options.result, options.pageUrl, options.fallbackImage, options.previewImage);
  const title = escapeHtml(preview.title);
  const description = escapeHtml(preview.description);
  const pageUrl = escapeHtml(preview.url);
  const image = escapeHtml(preview.image);
  const appUrl = escapeHtml(options.appUrl);
  const libraryUrl = escapeHtml(options.libraryUrl ?? options.appUrl.replace(/\/?$/, '/want'));
  const books = options.result.found ? options.result.books : [];
  const heading = options.result.found ? options.result.title : 'This link is no longer available';
  const intro = options.result.found
    ? 'Covers, titles, and authors. Notes, loans, and the rest of the library stay private.'
    : 'The owner turned this link off, or it never existed.';

  const cards = books.map((book, index) => bookCard(book, index)).join('');
  const toolbar = books.length > 0
    ? `<div class="toolbar" role="group" aria-label="Shared list layout">
        <button type="button" data-view-btn="grid" aria-pressed="true">Cover grid</button>
        <button type="button" data-view-btn="list" aria-pressed="false">List</button>
      </div>`
    : '';
  const list = books.length > 0
    ? `${toolbar}<ul class="books" aria-label="Shared books">${cards}</ul>
       <a class="library" data-library-link href="${libraryUrl}" hidden>Open Want to Read</a>`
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
  <meta property="og:image:width" content="1200" />
  <meta property="og:image:height" content="630" />
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content="${title}" />
  <meta name="twitter:description" content="${description}" />
  <meta name="twitter:image" content="${image}" />
  <link rel="canonical" href="${pageUrl}" />
  <style>
    :root { color-scheme: dark; }
    body { margin: 0; font-family: Inter, ui-sans-serif, system-ui, sans-serif; background: #0f172a; color: #f8fafc; }
    main { max-width: 64rem; margin: 0 auto; padding: 2.5rem 1.25rem 4rem; }
    h1 { font-size: clamp(1.8rem, 4vw, 2.4rem); letter-spacing: -0.03em; margin: 0 0 0.5rem; }
    .intro, .empty { color: #94a3b8; line-height: 1.5; }
    .toolbar { display: flex; gap: 0.5rem; margin: 1.25rem 0 0; }
    .toolbar button, .save { min-height: 44px; padding: 0.55rem 0.9rem; border-radius: 12px; border: 1px solid rgba(148, 163, 184, 0.35); background: rgba(15, 23, 42, 0.8); color: #f8fafc; font: inherit; font-weight: 700; cursor: pointer; }
    .toolbar button { border-radius: 999px; }
    .toolbar button[aria-pressed="true"] { background: #6366f1; border-color: transparent; }
    ul.books { list-style: none; padding: 0; margin: 1.25rem 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(10.5rem, 1fr)); gap: 1rem; }
    [data-view="list"] ul.books { display: flex; flex-direction: column; }
    li.card { display: flex; flex-direction: column; gap: 0.75rem; padding: 0.75rem; border: 1px solid rgba(148, 163, 184, 0.25); border-radius: 16px; background: rgba(15, 23, 42, 0.65); }
    [data-view="list"] li.card { flex-direction: row; align-items: center; }
    img, .fallback { width: 100%; aspect-ratio: 2 / 3; object-fit: cover; border-radius: 12px; background: #1e293b; }
    [data-view="list"] img, [data-view="list"] .fallback { width: 72px; height: 108px; aspect-ratio: auto; flex: none; }
    .fallback { display: flex; flex-direction: column; justify-content: flex-end; gap: 0.25rem; padding: 0.7rem; box-sizing: border-box; overflow: hidden; background: linear-gradient(180deg, #312e81, #1e293b); }
    .fallback strong, .fallback em { display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; font-style: normal; line-height: 1.25; }
    .fallback em { color: #cbd5e1; font-size: 0.85rem; }
    [data-view="list"] .fallback { padding: 0.35rem; }
    [data-view="list"] .fallback strong, [data-view="list"] .fallback em { display: none; }
    h2 { font-size: 1.05rem; margin: 0 0 0.25rem; }
    p { margin: 0; }
    li p { color: #cbd5e1; }
    .meta { display: flex; flex-direction: column; gap: 0.55rem; min-width: 0; }
    .save { align-self: stretch; background: #6366f1; border-color: transparent; text-align: center; line-height: 1.2; }
    [data-view="list"] .save { align-self: flex-start; }
    .save:disabled { opacity: 0.8; cursor: default; }
    .cta, .library { display: inline-flex; min-height: 44px; align-items: center; margin-top: 0.5rem; margin-right: 0.6rem; padding: 0.75rem 1rem; border-radius: 999px; background: #6366f1; color: white; font-weight: 700; text-decoration: none; }
    .library { background: transparent; border: 1px solid rgba(148, 163, 184, 0.35); }
  </style>
</head>
<body>
  <main data-share-page data-view="grid">
    <h1>${escapeHtml(heading)}</h1>
    <p class="intro">${escapeHtml(intro)}</p>
    ${list}
    <a class="cta" href="${appUrl}">Try Spine Scanner</a>
  </main>
  ${books.length > 0 ? visitorScript() : ''}
</body>
</html>
`;
}
