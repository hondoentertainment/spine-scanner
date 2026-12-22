// `.js` so Node can load this module from the Vercel share-og function.
// Vite resolves the same specifier to this directory's TypeScript source.
import {
  isShareSlug,
  parsePublicShare,
  safeCoverUrl,
  type PublicBook,
  type PublicShareResult,
} from './publicShare.js';

export const SHARE_OG_WIDTH = 1200;
export const SHARE_OG_HEIGHT = 630;
export const SHARE_OG_COVER_LIMIT = 6;
export const SHARE_OG_COVER_TIMEOUT_MS = 2500;
export const SHARE_OG_COVER_MAX_BYTES = 1_500_000;

const FONT = 'Inter, Segoe UI, Arial, sans-serif';
const TILE_COLORS = ['#312e81', '#1e3a5f', '#3f2a56', '#1f3d36', '#4a2c2a', '#2a3350'];

export interface ShareOgCover {
  book: PublicBook;
  dataUri: string;
}

export function escapeXml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

export function shareOgImagePath(slug: string): string {
  return `/api/share-og?slug=${encodeURIComponent(slug)}`;
}

export function shareOgImageUrl(slug: string, origin: string): string {
  const base = origin.replace(/\/$/, '');
  return `${base}${shareOgImagePath(slug)}`;
}

function clip(value: string, max: number): string {
  const trimmed = value.trim();
  if (trimmed.length <= max) return trimmed;
  return `${trimmed.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
}

function wrapLines(value: string, max: number, maxLines: number): string[] {
  const words = value.trim().split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    const next = current ? `${current} ${word}` : word;
    if (next.length <= max) {
      current = next;
      continue;
    }
    if (current) lines.push(current);
    current = word.length > max ? clip(word, max) : word;
    if (lines.length >= maxLines) return lines.slice(0, maxLines);
  }
  if (current && lines.length < maxLines) lines.push(clip(current, max));
  if (lines.length === maxLines && words.join(' ').length > lines.join(' ').length) {
    lines[maxLines - 1] = clip(lines[maxLines - 1] ?? '', max);
  }
  return lines;
}

function tileColor(title: string): string {
  let hash = 0;
  for (let index = 0; index < title.length; index += 1) {
    hash = (hash * 31 + title.charCodeAt(index)) >>> 0;
  }
  return TILE_COLORS[hash % TILE_COLORS.length] ?? TILE_COLORS[0];
}

function isBlockedHost(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) return true;
  if (host === '::1' || host === '0.0.0.0') return true;
  const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!ipv4) return false;
  const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
  return a === 10 || a === 127 || a === 0 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) || (a === 169 && b === 254);
}

/** https covers on a public host. Private, loopback, and non-https URLs are skipped. */
export function fetchableCoverUrl(value: string | null | undefined): string {
  const safe = safeCoverUrl(value);
  if (!safe) return '';
  try {
    const url = new URL(safe);
    if (isBlockedHost(url.hostname)) return '';
    return url.toString();
  } catch {
    return '';
  }
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk));
  }
  return btoa(binary);
}

function imageMime(contentType: string | null): string {
  const mime = (contentType ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
  if (mime === 'image/jpeg' || mime === 'image/jpg') return 'image/jpeg';
  if (mime === 'image/png' || mime === 'image/webp' || mime === 'image/gif') return mime;
  return '';
}

export async function fetchCoverDataUri(
  coverImg: string,
  fetchImpl: typeof fetch = fetch,
): Promise<string> {
  const url = fetchableCoverUrl(coverImg);
  if (!url) return '';
  try {
    const response = await fetchImpl(url, {
      method: 'GET',
      redirect: 'follow',
      headers: { Accept: 'image/avif,image/webp,image/png,image/jpeg,image/*' },
      signal: AbortSignal.timeout(SHARE_OG_COVER_TIMEOUT_MS),
    });
    if (!response.ok) return '';
    const finalUrl = fetchableCoverUrl(response.url || url);
    if (!finalUrl) return '';
    const mime = imageMime(response.headers.get('content-type'));
    if (!mime) return '';
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.byteLength === 0 || bytes.byteLength > SHARE_OG_COVER_MAX_BYTES) return '';
    return `data:${mime};base64,${bytesToBase64(bytes)}`;
  } catch {
    return '';
  }
}

export async function loadShareOgCovers(
  books: PublicBook[],
  fetchImpl: typeof fetch = fetch,
): Promise<ShareOgCover[]> {
  const selected = books.slice(0, SHARE_OG_COVER_LIMIT);
  return Promise.all(selected.map(async (book) => ({
    book,
    dataUri: await fetchCoverDataUri(book.coverImg, fetchImpl),
  })));
}

function fallbackTile(book: PublicBook, x: number, y: number, w: number, h: number, clipId: string): string {
  const fill = tileColor(book.title);
  const titleLines = wrapLines(book.title, Math.max(10, Math.floor((w - 40) / 9)), 3);
  const authorLines = wrapLines(book.author, Math.max(10, Math.floor((w - 40) / 8)), 2);
  const titleStart = y + h - 28 - (titleLines.length + authorLines.length) * 18;
  const titles = titleLines.map((line, index) => (
    `<text x="${x + 28}" y="${titleStart + index * 20}" fill="#f8fafc" font-family="${FONT}" font-size="16" font-weight="700">${escapeXml(line)}</text>`
  )).join('');
  const authors = authorLines.map((line, index) => (
    `<text x="${x + 28}" y="${titleStart + titleLines.length * 20 + 8 + index * 16}" fill="#cbd5e1" font-family="${FONT}" font-size="13">${escapeXml(line)}</text>`
  )).join('');
  return [
    `<clipPath id="${clipId}"><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="16"/></clipPath>`,
    `<g clip-path="url(#${clipId})">`,
    `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="16" fill="${fill}"/>`,
    `<rect x="${x}" y="${y}" width="14" height="${h}" rx="7" fill="#c084fc" fill-opacity="0.45"/>`,
    titles,
    authors,
    `</g>`,
  ].join('');
}

function coverTile(cover: ShareOgCover, x: number, y: number, w: number, h: number, clipId: string): string {
  if (!cover.dataUri) return fallbackTile(cover.book, x, y, w, h, `${clipId}-fallback`);
  const title = escapeXml(clip(cover.book.title, 18));
  return [
    `<clipPath id="${clipId}"><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="16"/></clipPath>`,
    `<image href="${cover.dataUri}" x="${x}" y="${y}" width="${w}" height="${h}" preserveAspectRatio="xMidYMid slice" clip-path="url(#${clipId})"/>`,
    `<rect x="${x}" y="${y + h - 42}" width="${w}" height="42" fill="#0f172a" fill-opacity="0.78" clip-path="url(#${clipId})"/>`,
    `<text x="${x + 12}" y="${y + h - 16}" fill="#f8fafc" font-family="${FONT}" font-size="16" font-weight="700">${title}</text>`,
    `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="16" fill="none" stroke="rgba(248,250,252,0.18)" stroke-width="2"/>`,
  ].join('');
}

function collageSlots(count: number): Array<{ x: number; y: number; w: number; h: number }> {
  if (count <= 0) return [];
  if (count === 1) return [{ x: 690, y: 118, w: 280, h: 400 }];
  if (count === 2) {
    return [
      { x: 620, y: 130, w: 230, h: 345 },
      { x: 870, y: 155, w: 230, h: 345 },
    ];
  }
  if (count === 3) {
    return [
      { x: 575, y: 150, w: 190, h: 285 },
      { x: 780, y: 118, w: 210, h: 315 },
      { x: 1005, y: 150, w: 150, h: 225 },
    ];
  }
  if (count === 4) {
    return [
      { x: 640, y: 78, w: 230, h: 230 },
      { x: 890, y: 78, w: 230, h: 230 },
      { x: 640, y: 326, w: 230, h: 230 },
      { x: 890, y: 326, w: 230, h: 230 },
    ];
  }
  const columns = 3;
  const w = 168;
  const h = 236;
  const gapX = 18;
  const gapY = 18;
  const originX = 612;
  const originY = count > 3 ? 78 : 168;
  return Array.from({ length: count }, (_, index) => {
    const col = index % columns;
    const row = Math.floor(index / columns);
    return {
      x: originX + col * (w + gapX),
      y: originY + row * (h + gapY),
      w,
      h,
    };
  });
}

function brandedFallback(title: string, subtitle: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${SHARE_OG_WIDTH}" height="${SHARE_OG_HEIGHT}" viewBox="0 0 ${SHARE_OG_WIDTH} ${SHARE_OG_HEIGHT}" role="img" aria-label="${escapeXml(title)}">
  <rect width="${SHARE_OG_WIDTH}" height="${SHARE_OG_HEIGHT}" fill="#08111F"/>
  <rect x="44" y="44" width="1112" height="542" rx="28" fill="#0f172a"/>
  <circle cx="1024" cy="124" r="180" fill="#6366f1" fill-opacity="0.22"/>
  <circle cx="210" cy="530" r="150" fill="#0ea5e9" fill-opacity="0.16"/>
  <rect x="96" y="168" width="116" height="116" rx="28" fill="#38bdf8"/>
  <text x="244" y="214" fill="#7dd3fc" font-family="${FONT}" font-size="22" font-weight="700" letter-spacing="3">SPINE SCANNER</text>
  <text x="244" y="278" fill="#f8fafc" font-family="${FONT}" font-size="52" font-weight="800">${escapeXml(clip(title, 34))}</text>
  <text x="244" y="332" fill="#94a3b8" font-family="${FONT}" font-size="26">${escapeXml(clip(subtitle, 62))}</text>
</svg>
`;
}

export function renderShareOgFallback(reason: 'missing' | 'empty' = 'missing'): string {
  if (reason === 'empty') {
    return brandedFallback('Shared list', 'Nothing is on this list yet.');
  }
  return brandedFallback('Shared list', 'This Spine Scanner link is no longer available.');
}

export function renderShareOgSvg(result: PublicShareResult, covers: ShareOgCover[]): string {
  if (!result.found) return renderShareOgFallback('missing');
  if (result.books.length === 0) {
    return brandedFallback(result.title, 'Nothing is on this list yet.');
  }
  const tiles = (covers.length > 0 ? covers : result.books.slice(0, SHARE_OG_COVER_LIMIT).map((book) => ({ book, dataUri: '' })));
  const slots = collageSlots(tiles.length);
  const noun = result.books.length === 1 ? '1 book' : `${result.books.length} books`;
  const kind = result.kind === 'want_to_read' ? 'Want to read' : 'Shared shelf';
  const drawn = tiles.map((cover, index) => {
    const slot = slots[index];
    if (!slot) return '';
    return coverTile(cover, slot.x, slot.y, slot.w, slot.h, `cover-${index}`);
  }).join('');

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${SHARE_OG_WIDTH}" height="${SHARE_OG_HEIGHT}" viewBox="0 0 ${SHARE_OG_WIDTH} ${SHARE_OG_HEIGHT}" role="img" aria-label="${escapeXml(`${result.title} cover collage`)}">
  <defs>
    <linearGradient id="panel" x1="88" y1="60" x2="1116" y2="570" gradientUnits="userSpaceOnUse">
      <stop stop-color="#0F172A"/>
      <stop offset="1" stop-color="#111827"/>
    </linearGradient>
  </defs>
  <rect width="${SHARE_OG_WIDTH}" height="${SHARE_OG_HEIGHT}" fill="#08111F"/>
  <rect x="36" y="36" width="1128" height="558" rx="28" fill="url(#panel)"/>
  <circle cx="1088" cy="96" r="150" fill="#6366f1" fill-opacity="0.2"/>
  <text x="72" y="118" fill="#7dd3fc" font-family="${FONT}" font-size="20" font-weight="700" letter-spacing="3">SPINE SCANNER</text>
  <text x="72" y="188" fill="#f8fafc" font-family="${FONT}" font-size="46" font-weight="800">${escapeXml(clip(result.title, 22))}</text>
  <text x="72" y="236" fill="#94a3b8" font-family="${FONT}" font-size="24">${escapeXml(`${kind} · ${noun}`)}</text>
  <text x="72" y="540" fill="#64748b" font-family="${FONT}" font-size="20">Covers, titles, and authors</text>
  ${drawn}
</svg>
`;
}

export async function buildShareOgSvg(
  payload: unknown,
  fetchImpl: typeof fetch = fetch,
): Promise<string> {
  const result = parsePublicShare(payload);
  if (!result.found) return renderShareOgFallback('missing');
  try {
    const covers = await loadShareOgCovers(result.books, fetchImpl);
    return renderShareOgSvg(result, covers);
  } catch {
    return renderShareOgSvg(result, result.books.slice(0, SHARE_OG_COVER_LIMIT).map((book) => ({ book, dataUri: '' })));
  }
}

export function shareOgSlug(value: string | string[] | undefined): string {
  const slug = Array.isArray(value) ? value[0] ?? '' : value ?? '';
  return isShareSlug(slug) ? slug : '';
}
