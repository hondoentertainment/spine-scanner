import type { VisionShelfBook, VisionShelfBox } from './types.ts';

export interface ShelfVisionEnv {
  VITE_SHELF_VISION_API?: string;
  VITE_SHELF_VISION_ENDPOINT?: string;
}

export const SHELF_VISION_API_PATH = '/api/shelf-vision';

export type ShelfVisionAssistResult =
  | { ok: true; books: VisionShelfBook[] }
  | { ok: false; reason: 'unconfigured' | 'rate-limited' | 'unauthorized' | 'invalid' | 'unavailable'; message: string };

const isHttpUrl = (value: string): boolean => {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:';
  } catch {
    return false;
  }
};

const isRelativeApiPath = (value: string): boolean => (
  value.startsWith('/') && !value.startsWith('//')
);

/** Vision is off unless both the flag and an http(s) endpoint are set at build time. */
export function isShelfVisionEnabled(env: ShelfVisionEnv = import.meta.env): boolean {
  return env.VITE_SHELF_VISION_API === 'true'
    && typeof env.VITE_SHELF_VISION_ENDPOINT === 'string'
    && (isHttpUrl(env.VITE_SHELF_VISION_ENDPOINT) || isRelativeApiPath(env.VITE_SHELF_VISION_ENDPOINT));
}

/** Same-origin Vision Assist endpoint used by the opt-in /scan toggle. */
export function shelfVisionAssistEndpoint(env: ShelfVisionEnv = import.meta.env): string {
  const configured = env.VITE_SHELF_VISION_ENDPOINT;
  if (typeof configured === 'string' && (isHttpUrl(configured) || isRelativeApiPath(configured))) {
    return configured;
  }
  return SHELF_VISION_API_PATH;
}

const parseBox = (raw: unknown): VisionShelfBox | undefined => {
  if (!raw || typeof raw !== 'object') return undefined;
  const row = raw as Record<string, unknown>;
  const x = Number(row.x);
  const y = Number(row.y);
  const width = Number(row.width);
  const height = Number(row.height);
  if (![x, y, width, height].every((value) => Number.isFinite(value))) return undefined;
  if (width <= 0 || height <= 0) return undefined;
  return { x, y, width, height };
};

export const parseVisionBooks = (payload: unknown): VisionShelfBook[] | null => {
  if (!payload || typeof payload !== 'object' || !Array.isArray((payload as { books?: unknown }).books)) {
    return null;
  }
  const books: VisionShelfBook[] = [];
  for (const entry of (payload as { books: unknown[] }).books) {
    if (!entry || typeof entry !== 'object') continue;
    const row = entry as Record<string, unknown>;
    const title = typeof row.title === 'string' ? row.title.trim() : '';
    const author = typeof row.author === 'string' ? row.author.trim() : '';
    const isbn = typeof row.isbn === 'string' ? row.isbn.trim() : '';
    if (!title && !author && !isbn) continue;
    const confidence = typeof row.confidence === 'number' && Number.isFinite(row.confidence)
      ? Math.max(0, Math.min(1, row.confidence))
      : undefined;
    const box = parseBox(row.box ?? row.boundingBox);
    books.push({
      title,
      author,
      isbn,
      ...(confidence != null ? { confidence } : {}),
      ...(box ? { box } : {}),
    });
  }
  return books;
};

const readErrorMessage = async (response: Response, fallback: string): Promise<string> => {
  try {
    const payload = await response.json() as { error?: unknown; message?: unknown };
    if (typeof payload.error === 'string' && payload.error.trim()) return payload.error.trim();
    if (typeof payload.message === 'string' && payload.message.trim()) return payload.message.trim();
  } catch {
    /* Keep the fallback when the body is not JSON. */
  }
  return fallback;
};

/**
 * Optional vision assist. The on-device detector still runs; this only adds
 * candidates when the endpoint is configured. Failures return null.
 */
export async function fetchShelfVisionBooks(
  imageDataUrl: string,
  options: { env?: ShelfVisionEnv; fetchImpl?: typeof fetch } = {},
): Promise<VisionShelfBook[] | null> {
  const env = options.env ?? import.meta.env;
  if (!isShelfVisionEnabled(env) || !imageDataUrl) return null;
  const endpoint = env.VITE_SHELF_VISION_ENDPOINT;
  if (!endpoint) return null;
  const fetchImpl = options.fetchImpl ?? fetch;
  try {
    const response = await fetchImpl(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ image: imageDataUrl }),
    });
    if (!response.ok) return null;
    return parseVisionBooks(await response.json());
  } catch {
    return null;
  }
}

/**
 * Opt-in Vision Assist call. Unlike the build-time hook, this talks to
 * `/api/shelf-vision` (or a configured endpoint) and reports why it failed
 * so the scanner can fall back to the on-device read.
 */
export async function requestShelfVisionAssist(
  imageDataUrl: string,
  options: {
    env?: ShelfVisionEnv;
    fetchImpl?: typeof fetch;
    accessToken?: string | null;
    endpoint?: string;
  } = {},
): Promise<ShelfVisionAssistResult> {
  if (!imageDataUrl) {
    return { ok: false, reason: 'invalid', message: 'Capture a shelf photo first.' };
  }
  const env = options.env ?? import.meta.env;
  const endpoint = options.endpoint ?? shelfVisionAssistEndpoint(env);
  const fetchImpl = options.fetchImpl ?? fetch;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
  if (options.accessToken) headers.Authorization = `Bearer ${options.accessToken}`;

  try {
    const response = await fetchImpl(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({ image: imageDataUrl }),
    });
    if (response.status === 503) {
      return {
        ok: false,
        reason: 'unconfigured',
        message: await readErrorMessage(
          response,
          'Vision Assist isn\'t configured on the server yet. On-device scanning still works.',
        ),
      };
    }
    if (response.status === 429) {
      return {
        ok: false,
        reason: 'rate-limited',
        message: await readErrorMessage(response, 'Vision Assist is busy. Try again in a few minutes.'),
      };
    }
    if (response.status === 401 || response.status === 403) {
      return {
        ok: false,
        reason: 'unauthorized',
        message: await readErrorMessage(response, 'Sign in again to use Vision Assist.'),
      };
    }
    if (!response.ok) {
      return {
        ok: false,
        reason: response.status === 404 ? 'unconfigured' : 'unavailable',
        message: await readErrorMessage(
          response,
          response.status === 404
            ? 'Vision Assist isn\'t configured on the server yet. On-device scanning still works.'
            : 'Vision Assist could not read that photo. On-device scan is unchanged.',
        ),
      };
    }
    const books = parseVisionBooks(await response.json());
    if (!books) {
      return { ok: false, reason: 'unavailable', message: 'Vision Assist returned an unreadable result.' };
    }
    return { ok: true, books };
  } catch {
    return {
      ok: false,
      reason: 'unavailable',
      message: 'Vision Assist could not be reached. On-device scan is unchanged.',
    };
  }
}

export async function probeShelfVisionAssist(
  options: { env?: ShelfVisionEnv; fetchImpl?: typeof fetch; endpoint?: string } = {},
): Promise<{ configured: boolean; message: string }> {
  const env = options.env ?? import.meta.env;
  const endpoint = options.endpoint ?? shelfVisionAssistEndpoint(env);
  const fetchImpl = options.fetchImpl ?? fetch;
  try {
    const response = await fetchImpl(endpoint, { method: 'GET', headers: { Accept: 'application/json' } });
    if (response.status === 404) {
      return {
        configured: false,
        message: 'Vision Assist isn\'t configured on the server yet. On-device scanning still works.',
      };
    }
    if (!response.ok) {
      return { configured: false, message: 'Vision Assist is unavailable right now. On-device scanning still works.' };
    }
    const payload = await response.json() as { configured?: unknown; message?: unknown };
    const configured = payload.configured === true;
    const message = typeof payload.message === 'string' && payload.message.trim()
      ? payload.message.trim()
      : configured
        ? 'Vision Assist is ready.'
        : 'Vision Assist isn\'t configured on the server yet. On-device scanning still works.';
    return { configured, message };
  } catch {
    return {
      configured: false,
      message: 'Vision Assist could not be reached. On-device scanning still works.',
    };
  }
}
