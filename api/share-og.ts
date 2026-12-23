// Vercel compiles this function to JavaScript and does not rewrite specifiers.
// Node ESM resolves these `.js` paths to the compiled modules. A `.ts` suffix
// 500s in production with ERR_MODULE_NOT_FOUND.
import { parsePublicShare } from '../src/sharing/publicShare.js';
import {
  buildShareOgSvg,
  renderShareOgFallback,
  shareOgSlug,
} from '../src/sharing/publicShareOg.js';

type ShareOgRequest = {
  query?: { slug?: string | string[] };
};

type ShareOgResponse = {
  setHeader: (name: string, value: string) => void;
  status: (code: number) => { send: (body: string) => void };
};

async function loadShare(slug: string): Promise<unknown> {
  const base = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
  const key = process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY;
  if (!base || !key || !slug) return { found: false };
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

function sendSvg(res: ShareOgResponse, svg: string, cache: string) {
  res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
  res.setHeader('Cache-Control', cache);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.status(200).send(svg);
}

export default async function handler(req: ShareOgRequest, res: ShareOgResponse) {
  const slug = shareOgSlug(req.query?.slug);
  if (!slug) {
    sendSvg(res, renderShareOgFallback('missing'), 'no-store');
    return;
  }
  let payload: unknown;
  try {
    payload = await loadShare(slug);
  } catch {
    payload = { found: false };
  }
  const found = parsePublicShare(payload).found;
  try {
    const svg = await buildShareOgSvg(payload);
    sendSvg(res, svg, found ? 'public, max-age=300, stale-while-revalidate=86400' : 'no-store');
  } catch {
    sendSvg(res, renderShareOgFallback('missing'), 'no-store');
  }
}
