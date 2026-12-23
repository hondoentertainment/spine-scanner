// Vercel compiles this function to JavaScript and does not rewrite specifiers.
// Node ESM resolves these `.js` paths to the compiled modules. A `.ts` suffix
// 500s in production with ERR_MODULE_NOT_FOUND.
import { isShareSlug, parsePublicShare, shareOgImageUrl } from '../src/sharing/publicShare.js';
import { renderPublicShareDocument } from '../src/sharing/publicShareHtml.js';

type ShareRequest = {
  query?: { slug?: string | string[] };
  headers?: Record<string, string | string[] | undefined>;
};

type ShareResponse = {
  setHeader: (name: string, value: string) => void;
  status: (code: number) => { send: (body: string) => void };
};

function header(req: ShareRequest, name: string): string {
  const value = req.headers?.[name] ?? req.headers?.[name.toLowerCase()];
  if (Array.isArray(value)) return value[0] ?? '';
  return value ?? '';
}

function originFrom(req: ShareRequest): string {
  const host = header(req, 'host');
  if (host) {
    const proto = header(req, 'x-forwarded-proto') || 'https';
    return `${proto}://${host}`;
  }
  return (process.env.VITE_SITE_URL || 'https://spine-scanner.vercel.app').replace(/\/$/, '');
}

async function loadShare(slug: string): Promise<unknown> {
  const base = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
  const key = process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY;
  if (!base || !key || !/^[0-9a-f]{32}$/.test(slug)) return { found: false };
  const response = await fetch(`${base.replace(/\/$/, '')}/rest/v1/rpc/get_public_share`, {
    method: 'POST',
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ p_slug: slug }),
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) return { found: false };
  return response.json();
}

export default async function handler(req: ShareRequest, res: ShareResponse) {
  const raw = req.query?.slug;
  const slug = Array.isArray(raw) ? raw[0] ?? '' : raw ?? '';
  const origin = originFrom(req);
  const pageUrl = `${origin}/s/${slug}`;
  let payload: unknown;
  try {
    payload = await loadShare(slug);
  } catch {
    payload = { found: false };
  }
  const result = parsePublicShare(payload);
  const html = renderPublicShareDocument({
    result,
    pageUrl,
    appUrl: `${origin}/`,
    fallbackImage: `${origin}/social-preview.svg`,
    previewImage: result.found && isShareSlug(slug) ? shareOgImageUrl(slug, origin) : undefined,
    libraryUrl: `${origin}/want`,
  });
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.status(200).send(html);
}
