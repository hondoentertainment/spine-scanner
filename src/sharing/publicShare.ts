export type ShareTargetKind = 'shelf' | 'want_to_read';

/** Fields a logged-out viewer is allowed to see. */
export interface PublicBook {
  title: string;
  author: string;
  coverImg: string;
  /** Present only when a share payload already includes an ISBN. */
  isbn?: string;
}

export interface PublicShare {
  found: true;
  kind: ShareTargetKind;
  title: string;
  books: PublicBook[];
}

export type PublicShareResult = PublicShare | { found: false };

const SLUG_PATTERN = /^[0-9a-f]{32}$/;

export function isShareSlug(value: string): boolean {
  return SLUG_PATTERN.test(value);
}

/** 128 bits from the Web Crypto generator, hex-encoded so it matches the database check. */
export function createShareSlug(): string {
  const bytes = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let index = 0; index < bytes.length; index += 1) {
      bytes[index] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** Keep https covers. Upgrade http. Drop every other scheme, including data and javascript. */
export function safeCoverUrl(value: string | null | undefined): string {
  const trimmed = value?.trim() ?? '';
  if (!trimmed) return '';
  const upgraded = trimmed.startsWith('http://') ? `https://${trimmed.slice('http://'.length)}` : trimmed;
  try {
    const url = new URL(upgraded);
    if (url.protocol !== 'https:') return '';
    return url.toString();
  } catch {
    return '';
  }
}

/** True when a share payload or library row asked to stay off public links. */
export function isHiddenFromShare(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false;
  const row = value as Record<string, unknown>;
  return row.hideFromShare === true || row.hide_from_share === true;
}

export function toPublicBooks(
  books: Array<{
    title?: string | null;
    author?: string | null;
    coverImg?: string | null;
    hideFromShare?: boolean | null;
    hide_from_share?: boolean | null;
  }>,
): PublicBook[] {
  return books.flatMap((book) => {
    if (isHiddenFromShare(book)) return [];
    const title = book.title?.trim() ?? '';
    const author = book.author?.trim() ?? '';
    if (!title && !author) return [];
    return [{
      title: title || 'Untitled',
      author: author || 'Unknown author',
      coverImg: safeCoverUrl(book.coverImg),
    }];
  });
}

function publicIsbn(value: unknown): string {
  if (typeof value !== 'string') return '';
  const digits = value.replace(/[^0-9Xx]/g, '').replace(/x$/i, 'X');
  return digits.length === 10 || digits.length === 13 ? digits : '';
}

function publicBook(value: unknown): PublicBook | null {
  if (!value || typeof value !== 'object') return null;
  if (isHiddenFromShare(value)) return null;
  const row = value as Record<string, unknown>;
  const title = typeof row.title === 'string' ? row.title.trim() : '';
  const author = typeof row.author === 'string' ? row.author.trim() : '';
  if (!title && !author) return null;
  const isbn = publicIsbn(row.isbn);
  return {
    title: title || 'Untitled',
    author: author || 'Unknown author',
    coverImg: safeCoverUrl(typeof row.coverImg === 'string' ? row.coverImg : ''),
    ...(isbn ? { isbn } : {}),
  };
}

/** Accept a share payload and keep only the public book fields. */
export function parsePublicShare(data: unknown): PublicShareResult {
  if (!data || typeof data !== 'object') return { found: false };
  const record = data as Record<string, unknown>;
  if (record.found !== true) return { found: false };
  const kind = record.kind === 'shelf' || record.kind === 'want_to_read' ? record.kind : null;
  if (!kind) return { found: false };
  const fallback = kind === 'shelf' ? 'Shared shelf' : 'Want to read';
  const title = typeof record.title === 'string' && record.title.trim() ? record.title.trim() : fallback;
  const books = Array.isArray(record.books)
    ? record.books.flatMap((entry) => {
      const book = publicBook(entry);
      return book ? [book] : [];
    })
    : [];
  return { found: true, kind, title, books };
}

export function sharePageUrl(slug: string, origin = typeof window === 'undefined' ? '' : window.location.origin): string {
  const base = import.meta.env.BASE_URL ?? '/';
  const prefix = base === '/' ? '' : base.replace(/\/$/, '');
  const path = `${prefix}/s/${slug}`;
  if (!origin) return path;
  return new URL(path, origin).toString();
}

export function defaultShareImage(origin = typeof window === 'undefined' ? '' : window.location.origin): string {
  const base = import.meta.env.BASE_URL ?? '/';
  const prefix = base.endsWith('/') ? base : `${base}/`;
  if (!origin) return `${prefix}social-preview.svg`;
  return new URL(`${prefix}social-preview.svg`, origin).toString();
}

export interface SharePreview {
  title: string;
  description: string;
  image: string;
  url: string;
}

export function shareOgImageUrl(slug: string, origin: string): string {
  const base = origin.replace(/\/$/, '');
  return `${base}/api/share-og?slug=${encodeURIComponent(slug)}`;
}

export function buildSharePreview(
  result: PublicShareResult,
  pageUrl: string,
  fallbackImage: string,
  previewImage?: string,
): SharePreview {
  if (!result.found) {
    return {
      title: 'Shared list · Spine Scanner',
      description: 'This Spine Scanner link is no longer available.',
      image: fallbackImage,
      url: pageUrl,
    };
  }
  const count = result.books.length;
  const noun = count === 1 ? '1 book' : `${count} books`;
  const names = result.books.slice(0, 3).map((book) => book.title).filter(Boolean);
  const listed = names.length > 0 ? ` Includes ${names.join(', ')}.` : '';
  const cover = result.books.find((book) => book.coverImg)?.coverImg;
  return {
    title: `${result.title} · Spine Scanner`,
    description: `${result.title}: ${noun}.${listed} Shared with Spine Scanner.`.slice(0, 200),
    image: previewImage || cover || fallbackImage,
    url: pageUrl,
  };
}
