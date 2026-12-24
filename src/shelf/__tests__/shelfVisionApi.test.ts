// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  handleShelfVision,
  parseShelfVisionImage,
  parseVisionBooks,
  resetShelfVisionRateLimits,
  resolveShelfVisionProvider,
  type ShelfVisionRequest,
  type ShelfVisionResponse,
} from '../../../api/shelf-vision.ts';

const JPEG = '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDABALDA4MChAODQ4SERATGCgaGBYWGDEjJR0oOjM9PDkzODdASFxOQERXRTc4UG1RV19iZ2hnPk1xeXBkeFxlZ2P/wAALCAABAAEDAREA/8QAHwAAAQUBAQEBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAABgEDAQEBAQEAAAAAAAAAAAAAAAAAAwQFBgcI/9oADAMBAAIQAxAAAAGcP//Z';
const WEBP = 'UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==';
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const JPEG_URL = `data:image/jpeg;base64,${JPEG}`;

type Captured = { status: number; body: unknown; headers: Record<string, string> };

function createRes(): { res: ShelfVisionResponse; captured: Captured } {
  const captured: Captured = { status: 0, body: null, headers: {} };
  const res: ShelfVisionResponse = {
    setHeader: (name, value) => { captured.headers[name] = value; },
    status: (code) => {
      captured.status = code;
      return res;
    },
    json: (body) => { captured.body = body; },
    send: (body) => {
      try { captured.body = JSON.parse(body); } catch { captured.body = body; }
    },
  };
  return { res, captured };
}

async function post(body: unknown, extras: Partial<ShelfVisionRequest> = {}, deps = {}) {
  const { res, captured } = createRes();
  await handleShelfVision({
    method: 'POST',
    body,
    headers: { 'x-forwarded-for': '203.0.113.10' },
    ...extras,
  }, res, deps);
  return captured;
}

describe('shelf vision API', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    resetShelfVisionRateLimits();
    delete process.env.AI_GATEWAY_API_KEY;
    delete process.env.OPENAI_API_KEY;
    delete process.env.GEMINI_API_KEY;
    delete process.env.SHELF_VISION_API_KEY;
    delete process.env.SHELF_VISION_PROVIDER;
    delete process.env.SHELF_VISION_MODEL;
    delete process.env.VITE_SUPABASE_URL;
    delete process.env.SUPABASE_URL;
    delete process.env.VITE_SUPABASE_ANON_KEY;
    delete process.env.SUPABASE_ANON_KEY;
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    resetShelfVisionRateLimits();
  });

  it('accepts JPEG and WebP payloads and rejects other types or oversized photos', () => {
    expect(parseShelfVisionImage(JPEG_URL)).toMatchObject({ mime: 'image/jpeg' });
    expect(parseShelfVisionImage(`data:image/webp;base64,${WEBP}`)).toMatchObject({ mime: 'image/webp' });
    expect(parseShelfVisionImage(`data:image/png;base64,${PNG}`)).toMatchObject({ status: 415 });
    expect(parseShelfVisionImage('data:image/jpeg;base64,%%%%')).toMatchObject({ status: 400 });
    expect(parseShelfVisionImage(`data:image/jpeg;base64,${'A'.repeat(1_800_001)}`)).toMatchObject({ status: 413 });
  });

  it('returns 503 without exposing keys when Vision Assist is unconfigured', async () => {
    process.env.OPENAI_API_KEY = '';
    const captured = await post({ image: JPEG_URL });
    expect(captured.status).toBe(503);
    expect(captured.body).toMatchObject({
      configured: false,
      books: [],
    });
    expect(JSON.stringify(captured.body)).toMatch(/isn't configured on the server yet/i);
    expect(JSON.stringify(captured.body)).not.toMatch(/sk-|api[_-]?key/i);
    expect(captured.headers['Cache-Control']).toBe('no-store');
  });

  it('reports configuration on GET without leaking provider secrets', async () => {
    process.env.OPENAI_API_KEY = 'sk-test-secret-key';
    const { res, captured } = createRes();
    await handleShelfVision({ method: 'GET' }, res);
    expect(captured.status).toBe(200);
    expect(captured.body).toEqual({ configured: true, message: 'Vision Assist is ready.' });
    expect(JSON.stringify(captured.body)).not.toContain('sk-test-secret-key');
  });

  it('rate-limits guests by IP', async () => {
    for (let i = 0; i < 6; i += 1) {
      const captured = await post({ image: JPEG_URL });
      expect(captured.status).toBe(503);
    }
    const blocked = await post({ image: JPEG_URL });
    expect(blocked.status).toBe(429);
    expect(blocked.body).toMatchObject({ books: [] });
    expect(String((blocked.body as { error: string }).error)).toMatch(/quota/i);
  });

  it('rejects an invalid bearer token when Supabase auth is configured', async () => {
    process.env.VITE_SUPABASE_URL = 'https://example.supabase.co';
    process.env.VITE_SUPABASE_ANON_KEY = 'anon-key';
    const fetchImpl = vi.fn().mockResolvedValue({
      ok: false,
      status: 401,
      json: async () => ({}),
    });
    const captured = await post(
      { image: JPEG_URL },
      { headers: { authorization: 'Bearer bad-token', 'x-forwarded-for': '203.0.113.11' } },
      { fetchImpl },
    );
    expect(captured.status).toBe(401);
    expect(fetchImpl).toHaveBeenCalled();
  });

  it('parses a mocked provider response into structured spine reads', async () => {
    const fetchImpl = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        choices: [{
          message: {
            content: '```json\n{"books":[{"title":"Kindred","author":"Octavia E. Butler","isbn":"9780807083697","confidence":0.91,"box":{"x":12,"y":8,"width":40,"height":120}},{"title":"","author":"","isbn":""}]}\n```',
          },
        }],
      }),
    });
    const captured = await post(
      { image: JPEG_URL },
      {},
      {
        fetchImpl,
        provider: { name: 'openai', apiKey: 'sk-test', model: 'gpt-4o-mini' },
      },
    );
    expect(captured.status).toBe(200);
    expect(captured.body).toEqual({
      configured: true,
      books: [{
        title: 'Kindred',
        author: 'Octavia E. Butler',
        isbn: '9780807083697',
        confidence: 0.91,
        box: { x: 12, y: 8, width: 40, height: 120 },
      }],
    });
    expect(JSON.stringify(captured.body)).not.toContain('sk-test');
    const [, init] = fetchImpl.mock.calls[0] as [string, { headers: Record<string, string> }];
    expect(init.headers.Authorization).toBe('Bearer sk-test');
  });

  it('chooses a provider from server env without putting the key on the client contract', () => {
    expect(resolveShelfVisionProvider({})).toBeNull();
    expect(resolveShelfVisionProvider({ AI_GATEWAY_API_KEY: 'gw' })).toMatchObject({ name: 'gateway', apiKey: 'gw' });
    expect(resolveShelfVisionProvider({ OPENAI_API_KEY: 'oa' })).toMatchObject({ name: 'openai' });
    expect(resolveShelfVisionProvider({ GEMINI_API_KEY: 'gm' })).toMatchObject({ name: 'gemini' });
    expect(parseVisionBooks({ books: [{ title: 'Dune', author: 'Frank Herbert', isbn: '9780441172719' }] })).toEqual([
      { title: 'Dune', author: 'Frank Herbert', isbn: '9780441172719', confidence: 0.62 },
    ]);
  });
});
