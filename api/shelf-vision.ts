// Vercel compiles this function to JavaScript and does not rewrite specifiers.
// Keep this handler self-contained so the lambda does not depend on extra
// `src/` modules. A `.ts` import suffix 500s in production with ERR_MODULE_NOT_FOUND.

const MAX_IMAGE_CHARS = 1_800_000;
const MAX_DECODED_BYTES = 1_250_000;
const MAX_BOOKS = 24;
const GUEST_LIMIT = 6;
const USER_LIMIT = 24;
const IP_HARD_LIMIT = 30;
const WINDOW_MS = 10 * 60 * 1000;
const PROVIDER_TIMEOUT_MS = 20_000;

const UNCONFIGURED_MESSAGE =
  'Vision Assist isn\'t configured on the server yet. On-device scanning still works.';

type HeaderValue = string | string[] | undefined;

export type ShelfVisionRequest = {
  method?: string;
  body?: unknown;
  headers?: Record<string, HeaderValue>;
  socket?: { remoteAddress?: string };
};

export type ShelfVisionResponse = {
  setHeader: (name: string, value: string) => void;
  status: (code: number) => ShelfVisionResponse;
  json?: (body: unknown) => void;
  send?: (body: string) => void;
};

export type VisionBox = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export type VisionBook = {
  title: string;
  author: string;
  isbn: string;
  confidence: number;
  box?: VisionBox;
};

export type ShelfVisionProvider = {
  name: 'gateway' | 'openai' | 'gemini' | 'shelf';
  apiKey: string;
  model: string;
};

type RateBucket = { stamps: number[] };

const rateBuckets = new Map<string, RateBucket>();

export function resetShelfVisionRateLimits(): void {
  rateBuckets.clear();
}

function header(req: ShelfVisionRequest, name: string): string {
  const value = req.headers?.[name] ?? req.headers?.[name.toLowerCase()];
  if (Array.isArray(value)) return value[0] ?? '';
  return value ?? '';
}

function sendJson(res: ShelfVisionResponse, status: number, body: unknown): void {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  const next = res.status(status);
  if (typeof next.json === 'function') {
    next.json(body);
    return;
  }
  next.send?.(JSON.stringify(body));
}

function clientIp(req: ShelfVisionRequest): string {
  const forwarded = header(req, 'x-forwarded-for').split(',')[0]?.trim();
  if (forwarded) return forwarded;
  const realIp = header(req, 'x-real-ip').trim();
  if (realIp) return realIp;
  return req.socket?.remoteAddress || 'unknown';
}

function prune(bucket: RateBucket, now: number): void {
  bucket.stamps = bucket.stamps.filter((stamp) => now - stamp < WINDOW_MS);
}

function hitLimit(key: string, limit: number, now: number): boolean {
  const bucket = rateBuckets.get(key) ?? { stamps: [] };
  prune(bucket, now);
  if (bucket.stamps.length >= limit) {
    rateBuckets.set(key, bucket);
    return true;
  }
  bucket.stamps.push(now);
  rateBuckets.set(key, bucket);
  return false;
}

function decodeBase64(value: string): Uint8Array | null {
  try {
    const normalized = value.replace(/\s+/g, '');
    if (!normalized || /[^A-Za-z0-9+/=]/.test(normalized)) return null;
    const buffer = Buffer.from(normalized, 'base64');
    if (buffer.length === 0) return null;
    return new Uint8Array(buffer);
  } catch {
    return null;
  }
}

function sniffMime(bytes: Uint8Array): 'image/jpeg' | 'image/webp' | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    bytes.length >= 12
    && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46
    && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) {
    return 'image/webp';
  }
  return null;
}

export type ParsedShelfImage = {
  mime: 'image/jpeg' | 'image/webp';
  dataUrl: string;
  bytes: Uint8Array;
};

export function parseShelfVisionImage(raw: unknown): ParsedShelfImage | { error: string; status: number } {
  if (typeof raw !== 'string' || !raw.trim()) {
    return { error: 'Send a JPEG or WebP shelf photo.', status: 400 };
  }
  const image = raw.trim();
  if (image.length > MAX_IMAGE_CHARS) {
    return { error: 'That photo is too large for Vision Assist.', status: 413 };
  }

  let mimeHint = '';
  let payload = image;
  const dataUrl = /^data:([^;,]+);base64,(.+)$/i.exec(image);
  if (dataUrl) {
    mimeHint = dataUrl[1].toLowerCase();
    payload = dataUrl[2];
    if (mimeHint === 'image/jpg') mimeHint = 'image/jpeg';
    if (mimeHint !== 'image/jpeg' && mimeHint !== 'image/webp') {
      return { error: 'Vision Assist accepts JPEG or WebP photos only.', status: 415 };
    }
  } else if (image.startsWith('data:')) {
    return { error: 'Vision Assist accepts JPEG or WebP photos only.', status: 415 };
  }

  const bytes = decodeBase64(payload);
  if (!bytes) {
    return { error: 'That photo could not be read.', status: 400 };
  }
  if (bytes.byteLength > MAX_DECODED_BYTES) {
    return { error: 'That photo is too large for Vision Assist.', status: 413 };
  }
  const sniffed = sniffMime(bytes);
  if (!sniffed) {
    return { error: 'Vision Assist accepts JPEG or WebP photos only.', status: 415 };
  }
  if (mimeHint && mimeHint !== sniffed) {
    return { error: 'The photo type does not match the image data.', status: 415 };
  }
  return {
    mime: sniffed,
    bytes,
    dataUrl: `data:${sniffed};base64,${Buffer.from(bytes).toString('base64')}`,
  };
}

function readEnv(name: string): string {
  const value = process.env[name];
  return typeof value === 'string' ? value.trim() : '';
}

export function resolveShelfVisionProvider(
  env: NodeJS.ProcessEnv = process.env,
): ShelfVisionProvider | null {
  const forced = (env.SHELF_VISION_PROVIDER || '').trim().toLowerCase();
  const gateway = (env.AI_GATEWAY_API_KEY || '').trim();
  const openai = (env.OPENAI_API_KEY || '').trim();
  const gemini = (env.GEMINI_API_KEY || '').trim();
  const shelf = (env.SHELF_VISION_API_KEY || '').trim();
  const model = (env.SHELF_VISION_MODEL || '').trim();

  const pick = (name: ShelfVisionProvider['name'], apiKey: string, fallbackModel: string): ShelfVisionProvider | null => {
    if (!apiKey) return null;
    return { name, apiKey, model: model || fallbackModel };
  };

  if (forced === 'gateway') return pick('gateway', gateway || shelf, 'openai/gpt-4o-mini');
  if (forced === 'openai') return pick('openai', openai || shelf, 'gpt-4o-mini');
  if (forced === 'gemini') return pick('gemini', gemini || shelf, 'gemini-2.0-flash');
  if (forced === 'shelf') {
    if (gateway) return pick('gateway', shelf || gateway, 'openai/gpt-4o-mini');
    if (openai) return pick('openai', shelf || openai, 'gpt-4o-mini');
    if (gemini) return pick('gemini', shelf || gemini, 'gemini-2.0-flash');
    return pick('openai', shelf, 'gpt-4o-mini');
  }

  return pick('gateway', gateway, 'openai/gpt-4o-mini')
    || pick('openai', openai, 'gpt-4o-mini')
    || pick('gemini', gemini, 'gemini-2.0-flash')
    || pick('openai', shelf, 'gpt-4o-mini');
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0.5;
  return Math.max(0, Math.min(1, value));
}

function parseBox(raw: unknown): VisionBox | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const row = raw as Record<string, unknown>;
  const x = Number(row.x);
  const y = Number(row.y);
  const width = Number(row.width);
  const height = Number(row.height);
  if (![x, y, width, height].every((value) => Number.isFinite(value))) return undefined;
  if (width <= 0 || height <= 0) return undefined;
  return { x, y, width, height };
}

export function parseVisionBooks(payload: unknown): VisionBook[] {
  const source = payload && typeof payload === 'object'
    ? (payload as { books?: unknown }).books
    : payload;
  if (!Array.isArray(source)) return [];
  const books: VisionBook[] = [];
  for (const entry of source) {
    if (!entry || typeof entry !== 'object') continue;
    const row = entry as Record<string, unknown>;
    const title = typeof row.title === 'string' ? row.title.trim() : '';
    const author = typeof row.author === 'string' ? row.author.trim() : '';
    const isbn = typeof row.isbn === 'string' ? row.isbn.trim() : '';
    if (!title && !author && !isbn) continue;
    const confidence = typeof row.confidence === 'number' ? clamp01(row.confidence) : 0.62;
    const box = parseBox(row.box ?? row.boundingBox ?? row.bbox);
    books.push({
      title,
      author,
      isbn,
      confidence,
      ...(box ? { box } : {}),
    });
    if (books.length >= MAX_BOOKS) break;
  }
  return books;
}

function extractJsonPayload(text: string): unknown {
  const trimmed = text.trim();
  if (!trimmed) return null;
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  try {
    return JSON.parse(candidate);
  } catch {
    const start = candidate.indexOf('{');
    const end = candidate.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(candidate.slice(start, end + 1));
      } catch {
        return null;
      }
    }
    return null;
  }
}

const VISION_PROMPT = [
  'Read the book spines in this bookshelf photo.',
  'Return JSON only, with this shape:',
  '{"books":[{"title":"","author":"","isbn":"","confidence":0.0,"box":{"x":0,"y":0,"width":0,"height":0}}]}',
  'Use an empty string when a field is unreadable. ISBN should be digits only when visible.',
  'confidence is 0 to 1. box is optional pixel geometry on the photo.',
  'List books from left to right. Do not invent titles that are not visible.',
].join(' ');

async function readProviderText(response: Response): Promise<string> {
  const payload = await response.json() as {
    choices?: Array<{ message?: { content?: unknown } }>;
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    output_text?: string;
  };
  const choice = payload.choices?.[0]?.message?.content;
  if (typeof choice === 'string') return choice;
  if (Array.isArray(choice)) {
    return choice
      .map((part) => (part && typeof part === 'object' && 'text' in part ? String((part as { text?: unknown }).text ?? '') : ''))
      .join('\n');
  }
  const gemini = payload.candidates?.[0]?.content?.parts?.map((part) => part.text ?? '').join('\n');
  if (gemini) return gemini;
  return typeof payload.output_text === 'string' ? payload.output_text : '';
}

export async function callShelfVisionProvider(
  image: ParsedShelfImage,
  provider: ShelfVisionProvider,
  fetchImpl: typeof fetch = fetch,
): Promise<VisionBook[]> {
  const signal = AbortSignal.timeout(PROVIDER_TIMEOUT_MS);
  if (provider.name === 'gemini') {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(provider.model)}:generateContent`;
    const response = await fetchImpl(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': provider.apiKey,
      },
      body: JSON.stringify({
        contents: [{
          parts: [
            { text: VISION_PROMPT },
            { inline_data: { mime_type: image.mime, data: image.dataUrl.split(',')[1] } },
          ],
        }],
        generationConfig: { temperature: 0.1, responseMimeType: 'application/json' },
      }),
      signal,
    });
    if (!response.ok) throw new Error('provider');
    return parseVisionBooks(extractJsonPayload(await readProviderText(response)));
  }

  const endpoint = provider.name === 'gateway'
    ? 'https://ai-gateway.vercel.sh/v1/chat/completions'
    : 'https://api.openai.com/v1/chat/completions';
  const response = await fetchImpl(endpoint, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${provider.apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: provider.model,
      temperature: 0.1,
      response_format: { type: 'json_object' },
      messages: [{
        role: 'user',
        content: [
          { type: 'text', text: VISION_PROMPT },
          { type: 'image_url', image_url: { url: image.dataUrl } },
        ],
      }],
    }),
    signal,
  });
  if (!response.ok) throw new Error('provider');
  return parseVisionBooks(extractJsonPayload(await readProviderText(response)));
}

async function resolveUserId(
  req: ShelfVisionRequest,
  fetchImpl: typeof fetch,
): Promise<{ userId: string | null; invalid: boolean }> {
  const auth = header(req, 'authorization');
  const match = /^Bearer\s+(\S+)/i.exec(auth);
  if (!match) return { userId: null, invalid: false };
  const token = match[1];
  const base = readEnv('VITE_SUPABASE_URL') || readEnv('SUPABASE_URL');
  const key = readEnv('VITE_SUPABASE_ANON_KEY') || readEnv('SUPABASE_ANON_KEY');
  if (!base || !key) return { userId: null, invalid: false };
  try {
    const response = await fetchImpl(`${base.replace(/\/$/, '')}/auth/v1/user`, {
      headers: {
        Authorization: `Bearer ${token}`,
        apikey: key,
      },
      signal: AbortSignal.timeout(8000),
    });
    if (response.status === 401 || response.status === 403) return { userId: null, invalid: true };
    if (!response.ok) return { userId: null, invalid: false };
    const payload = await response.json() as { id?: unknown };
    return typeof payload.id === 'string' && payload.id
      ? { userId: payload.id, invalid: false }
      : { userId: null, invalid: true };
  } catch {
    return { userId: null, invalid: false };
  }
}

function parseBody(body: unknown): Record<string, unknown> | null {
  if (!body) return null;
  if (typeof body === 'string') {
    try {
      const parsed = JSON.parse(body) as unknown;
      return parsed && typeof parsed === 'object' ? parsed as Record<string, unknown> : null;
    } catch {
      return null;
    }
  }
  if (typeof body === 'object') return body as Record<string, unknown>;
  return null;
}

export type ShelfVisionDeps = {
  fetchImpl?: typeof fetch;
  now?: () => number;
  provider?: ShelfVisionProvider | null;
};

export async function handleShelfVision(
  req: ShelfVisionRequest,
  res: ShelfVisionResponse,
  deps: ShelfVisionDeps = {},
): Promise<void> {
  const method = (req.method || 'GET').toUpperCase();
  const fetchImpl = deps.fetchImpl ?? fetch;
  const now = deps.now ?? Date.now;

  if (method === 'OPTIONS') {
    res.setHeader('Allow', 'GET, POST, OPTIONS');
    res.status(204).send?.('');
    return;
  }

  if (method === 'GET') {
    const provider = deps.provider === undefined ? resolveShelfVisionProvider() : deps.provider;
    sendJson(res, 200, {
      configured: Boolean(provider),
      message: provider ? 'Vision Assist is ready.' : UNCONFIGURED_MESSAGE,
    });
    return;
  }

  if (method !== 'POST') {
    sendJson(res, 405, { error: 'Use POST to read a shelf photo.', books: [] });
    return;
  }

  const ip = clientIp(req);
  const identity = await resolveUserId(req, fetchImpl);
  if (identity.invalid) {
    sendJson(res, 401, { error: 'Sign in again to use Vision Assist.', books: [] });
    return;
  }

  const stamp = now();
  if (hitLimit(`ip:${ip}`, IP_HARD_LIMIT, stamp)) {
    sendJson(res, 429, { error: 'Vision Assist is busy. Try again in a few minutes.', books: [] });
    return;
  }
  const quotaKey = identity.userId ? `user:${identity.userId}` : `guest:${ip}`;
  const quota = identity.userId ? USER_LIMIT : GUEST_LIMIT;
  if (hitLimit(quotaKey, quota, stamp)) {
    sendJson(res, 429, {
      error: identity.userId
        ? 'Vision Assist quota reached. Try again in a few minutes.'
        : 'Guest Vision Assist quota reached. Sign in for a higher limit, or keep using on-device scan.',
      books: [],
    });
    return;
  }

  const body = parseBody(req.body);
  if (!body) {
    sendJson(res, 400, { error: 'Send a JSON body with a shelf photo.', books: [] });
    return;
  }
  const parsed = parseShelfVisionImage(body.image);
  if ('error' in parsed) {
    sendJson(res, parsed.status, { error: parsed.error, books: [] });
    return;
  }

  const provider = deps.provider === undefined ? resolveShelfVisionProvider() : deps.provider;
  if (!provider) {
    sendJson(res, 503, {
      error: UNCONFIGURED_MESSAGE,
      configured: false,
      books: [],
    });
    return;
  }

  try {
    const books = await callShelfVisionProvider(parsed, provider, fetchImpl);
    sendJson(res, 200, { books, configured: true });
  } catch {
    sendJson(res, 502, {
      error: 'Vision Assist could not read that photo. On-device scan is unchanged.',
      books: [],
    });
  }
}

export default async function handler(req: ShelfVisionRequest, res: ShelfVisionResponse) {
  await handleShelfVision(req, res);
}
