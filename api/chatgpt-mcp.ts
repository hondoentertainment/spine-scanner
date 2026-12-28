import type { IncomingMessage, ServerResponse } from 'node:http';
import { createHash } from 'node:crypto';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { CallToolRequestSchema, ListToolsRequestSchema, type Tool } from '@modelcontextprotocol/sdk/types.js';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import sharp from 'sharp';

const MAX_FILE = 20 * 1024 * 1024;
const MAX_BOOKS = 24;
export const AUTO_SAVE_CONFIDENCE = 0.9;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const authScheme = [{ type: 'oauth2', scopes: ['openid', 'email'] }];
type Req = IncomingMessage & { body?: unknown; query?: Record<string, string | string[]> };
type Config = { origin: string; supabase: string; key: string; owner: string; client: string; hosts: string[] };
type Book = { title: string; author: string; isbn: string; confidence?: number };
type Row = { id: string; title: string; author: string; isbn: string };

function httpsOrigin(raw: string | undefined): string | null {
  try { const u = new URL(raw ?? ''); return u.protocol === 'https:' && !u.username && !u.password && u.pathname === '/' && !u.search && !u.hash ? u.origin : null; }
  catch { return null; }
}
export function readConfig(env = process.env): Config | null {
  const origin = httpsOrigin(env.CHATGPT_MCP_ORIGIN);
  const supabase = httpsOrigin(env.SUPABASE_URL || env.VITE_SUPABASE_URL);
  const key = env.SUPABASE_ANON_KEY || env.VITE_SUPABASE_ANON_KEY;
  const owner = env.CHATGPT_MCP_OWNER_ID || '';
  const client = env.CHATGPT_MCP_CLIENT_ID || '';
  if (!origin || !supabase || !key || key.startsWith('sb_secret_') || claims(key)?.role === 'service_role' || !UUID.test(owner) || !UUID.test(client)) return null;
  return { origin, supabase, key, owner, client, hosts: (env.CHATGPT_MCP_FILE_HOSTS || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean) };
}
function fileHostAllowed(host: string, extra: string[]) {
  return host === 'files.oaiusercontent.com' || host.endsWith('.oaiusercontent.com') || host.endsWith('.oaistatic.com') || extra.includes(host);
}
export function validateFileUrl(raw: unknown, extra: string[]): URL {
  if (typeof raw !== 'string' || raw.length > 8192) throw new Error('Attach a shelf photo in ChatGPT.');
  const u = new URL(raw);
  if (u.protocol !== 'https:' || u.username || u.password || u.port || u.hash || !fileHostAllowed(u.hostname, extra)) throw new Error('The attachment host is not approved. Reattach the photo or contact the owner.');
  return u;
}
export function canonicalText(value: string): string {
  return value.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}
export function cleanIsbn(raw: string): string {
  const s = raw.replace(/[\s-]/g, '').toUpperCase();
  if (/^\d{9}[\dX]$/.test(s)) {
    if ([...s].reduce((sum, x, i) => sum + (x === 'X' ? 10 : Number(x)) * (10-i), 0) % 11 !== 0) return '';
    const prefix = '978' + s.slice(0, 9);
    return prefix + ((10 - [...prefix].reduce((sum, n, i) => sum + Number(n)*(i%2 ? 3 : 1), 0)%10)%10);
  }
  if (!/^97[89]\d{10}$/.test(s)) return '';
  return [...s].reduce((sum, n, i) => sum + Number(n)*(i%2 ? 3 : 1), 0)%10 === 0 ? s : '';
}
function bookKey(b: Pick<Book,'title'|'author'>) { return `${canonicalText(b.title)}|${canonicalText(b.author)}`; }
function cleanBook(raw: unknown): Book | null {
  if (!raw || typeof raw !== 'object') return null;
  const b = raw as Record<string, unknown>;
  const text = (v: unknown) => typeof v === 'string' ? v.trim().replace(/\p{Cc}/gu, ' ').slice(0, 300) : '';
  const title = text(b.title); const author = text(b.author);
  if (!title || !canonicalText(title)) return null;
  return { title, author, isbn: cleanIsbn(text(b.isbn)), ...(typeof b.confidence === 'number' && Number.isFinite(b.confidence) ? { confidence: Math.max(0, Math.min(1, b.confidence)) } : {}) };
}
function usable(b: Book) { return !!canonicalText(b.author) && !/^(unknown|unknown author|manual entry|n a|unreadable)$/.test(canonicalText(b.author)) && !/^(unknown|unknown title|unreadable|untitled)$/.test(canonicalText(b.title)); }
export function classifyBooks(candidates: unknown[]) {
  const accepted: Book[] = []; const review: Book[] = [];
  for (const raw of candidates.slice(0, MAX_BOOKS)) { const b = cleanBook(raw); if (!b) continue; (usable(b) && (b.confidence ?? 0) >= AUTO_SAVE_CONFIDENCE ? accepted : review).push(b); }
  return { accepted, review };
}
/** Native ChatGPT vision has no calibrated server score. Save only explicitly legible title/author pairs. */
export function classifyChatGptPhotoMatches(candidates: unknown[]) {
  const accepted: Book[] = []; const review: Book[] = [];
  for (const raw of candidates.slice(0, MAX_BOOKS)) {
    const b = cleanBook(raw);
    if (!b) continue;
    const { title, author, isbn } = b;
    const clear = (raw as Record<string,unknown>).legibility === 'clear';
    (clear && usable(b) ? accepted : review).push({title, author, isbn});
  }
  return { accepted, review };
}
export function planInserts(owner: string, candidates: Book[], existing: Row[]) {
  const keys = new Set(existing.map(bookKey));
  const isbn = new Set(existing.map(r => cleanIsbn(r.isbn)).filter(Boolean));
  const rows: (Row & { user_id: string; date_added: string; status: 'to-read'; hide_from_share: true })[] = [];
  const duplicates: Book[] = [];
  for (const b of candidates) {
    const key = bookKey(b);
    if (keys.has(key) || (b.isbn && isbn.has(b.isbn))) { duplicates.push(b); continue; }
    keys.add(key); if (b.isbn) isbn.add(b.isbn);
    rows.push({ id: 'chatgpt-' + createHash('sha256').update(`${owner}\0${key}`).digest('hex'), user_id: owner, title: b.title, author: b.author, isbn: b.isbn, status: 'to-read', date_added: new Date().toISOString(), hide_from_share: true });
  }
  return { rows, duplicates };
}
function claims(token: string): Record<string, unknown> | null {
  try { const decoded: unknown = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString()); return decoded && typeof decoded === 'object' ? decoded as Record<string, unknown> : null; } catch { return null; }
}
export function claimsMatch(token: string, config: Config) {
  const c = claims(token); return c?.sub === config.owner && c.client_id === config.client && c.iss === `${config.supabase}/auth/v1` && c.aud === 'authenticated' && typeof c.exp === 'number' && c.exp > Date.now()/1000;
}
async function authenticate(req: Req, config: Config, consentCheck = false) {
  const token = /^Bearer\s+(\S+)$/i.exec(req.headers.authorization ?? '')?.[1];
  if (!token) return null;
  const c = claims(token);
  if (consentCheck ? c?.sub !== config.owner || c.iss !== `${config.supabase}/auth/v1` || c.aud !== 'authenticated' || !!c.client_id : !claimsMatch(token, config)) return null;
  const client = createClient(config.supabase, config.key, { global: { headers: { Authorization: `Bearer ${token}` }, fetch: (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(10000) }) }, auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
  const { data, error } = await client.auth.getUser(token); // Auth server verifies signature; unverified claims alone never authorize.
  if (error || data.user?.id !== config.owner) return null;
  return { token, client };
}
async function getLibrary(client: SupabaseClient, owner: string): Promise<Row[]> {
  const books: Row[] = [];
  for (let start = 0; start < 100000; start += 500) {
    const { data, error } = await client.from('books').select('id,title,author,isbn').eq('user_id', owner).order('id').range(start,start+499);
    if (error || !data) throw new Error('Could not read your library. No books were saved.');
    books.push(...data);
    if (data.length < 500) return books;
  }
  throw new Error('Library exceeds the safe duplicate-check limit. No books were saved.');
}
async function save(client: SupabaseClient, config: Config, candidates: Book[]) {
  const { rows, duplicates } = planInserts(config.owner, candidates, await getLibrary(client, config.owner));
  if (!rows.length) return { saved: [], duplicates, alreadyPresentDuringSave: 0 };
  // RLS uses the verified user's token; no service role or overwrite/delete. One statement is atomic.
  const { data, error } = await client.from('books').upsert(rows, { onConflict: 'id', ignoreDuplicates: true }).select('id,title,author,isbn');
  if (error || !data) throw new Error('The library did not confirm the save. Retry the scan; deterministic IDs prevent duplicate connector writes.');
  return { saved: data, duplicates, alreadyPresentDuringSave: rows.length - data.length };
}
async function readPhoto(file: unknown, config: Config) {
  if (!file || typeof file !== 'object') throw new Error('Attach a shelf photo using ChatGPT.');
  const f = file as Record<string, unknown>;
  if (typeof f.file_id !== 'string' || !f.file_id || f.file_id.length > 256) throw new Error('Missing ChatGPT attachment reference.');
  const url = validateFileUrl(f.download_url, config.hosts);
  const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(15000) });
  if (!response.ok || !response.body) throw new Error('The attachment could not be read. Please resend it.');
  if (Number(response.headers.get('content-length')) > MAX_FILE) { await response.body.cancel(); throw new Error('Photo exceeds 20 MB. Crop to one shelf row.'); }
  const reader = response.body.getReader(); const chunks: Uint8Array[] = []; let size = 0;
  try { while (true) { const {done,value} = await reader.read(); if (done) break; size += value.byteLength; if (size > MAX_FILE) throw new Error('Photo exceeds 20 MB. Crop to one shelf row.'); chunks.push(value); } }
  finally { await reader.cancel().catch(() => undefined); }
  const source = Buffer.concat(chunks);
  let converted: Buffer;
  try {
    const decoder = sharp(source, { limitInputPixels: 40_000_000, failOn: 'error' });
    const metadata = await decoder.metadata();
    if (!['jpeg','png','webp','heif'].includes(metadata.format ?? '') || (metadata.pages ?? 1) > 1) throw new Error('unsupported');
    converted = await decoder.rotate().resize({ width: 2400, height: 2400, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 86 }).toBuffer();
    if (converted.byteLength > 1_250_000) converted = await sharp(converted).resize({ width: 1800, height: 1800, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 78 }).toBuffer();
  } catch { throw new Error('Unable to decode this photo. Use a JPEG, PNG or WebP image.'); }
  if (converted.byteLength > 1_250_000) throw new Error('Photo is too detailed for Vision Assist. Crop to one shelf row.');
  return `data:image/jpeg;base64,${converted.toString('base64')}`;
}
const fileSchema = { type: 'object', properties: { file_id: {type:'string'}, download_url:{type:'string'}, mime_type:{type:'string'}, file_name:{type:'string'} }, required:['file_id','download_url'], additionalProperties:false };
const meta = { securitySchemes: authScheme };
export const tools: Tool[] = [
  { name:'scan_shelf', title:'Scan bookshelf', description:'Identify books in an attached shelf photo using Spine Scanner Vision Assist. When auto_save is true (only when requested by the user), insert high-confidence new matches into the private library; uncertain matches remain for review. Never overwrite or remove books.', inputSchema:{ type:'object', properties:{ photo:fileSchema, auto_save:{type:'boolean', description:'True only if user wants automatic library saving.'} }, required:['photo','auto_save'], additionalProperties:false }, annotations:{ readOnlyHint:false, destructiveHint:false, idempotentHint:true, openWorldHint:true }, _meta:{ ...meta, 'openai/fileParams':['photo'] } },
  { name:'sync_photo_matches', title:'Sync ChatGPT-recognized shelf books', description:'Use when ChatGPT can visually inspect a user-attached shelf photo, including when Spine Scanner Vision Assist is not configured, unavailable, or cannot access the attachment. Pass only the visible title and author; mark partial, ambiguous, inferred or unreadable text uncertain, and never invent an ISBN. If the user explicitly requests automatic saving, auto_save=true inserts only clear matches into the same owner library; uncertain matches are returned for review. This uses ChatGPT vision, not Spine Scanner Vision Assist. Do not claim access to a photo you cannot see. Never overwrite or delete.', inputSchema:{type:'object',properties:{photo:fileSchema,auto_save:{type:'boolean'},books:{type:'array',minItems:1,maxItems:MAX_BOOKS,items:{type:'object',properties:{title:{type:'string'},author:{type:'string'},isbn:{type:'string'},legibility:{type:'string',enum:['clear','uncertain']}},required:['title','author','legibility'],additionalProperties:false}}},required:['photo','auto_save','books'],additionalProperties:false},annotations:{readOnlyHint:false,destructiveHint:false,idempotentHint:true,openWorldHint:false},_meta:{...meta,'openai/fileParams':['photo']}},
  { name:'save_confirmed_books', title:'Save confirmed books', description:'Add explicitly user-confirmed titles and authors from a reviewed scan. Only call for the books the user confirms; do not save uncertain guesses. Existing entries are skipped and never modified.', inputSchema:{ type:'object', properties:{ books:{ type:'array', minItems:1, maxItems:MAX_BOOKS, items:{ type:'object', properties:{title:{type:'string'},author:{type:'string'},isbn:{type:'string'}},required:['title','author'],additionalProperties:false} } }, required:['books'], additionalProperties:false }, annotations:{readOnlyHint:false,destructiveHint:false,idempotentHint:true,openWorldHint:false},_meta:meta },
  { name:'library_status', title:'Check private library', description:'Return the number of books in your own synced library and optional matching titles. Does not return private notes or modify entries.', inputSchema:{ type:'object', properties:{ query:{type:'string',maxLength:200} }, additionalProperties:false }, annotations:{readOnlyHint:true,destructiveHint:false,openWorldHint:false},_meta:meta },
];
function result(value: object, isError = false) { return { content:[{type:'text' as const,text:JSON.stringify(value)}], structuredContent:value as Record<string,unknown>, ...(isError ? {isError:true}: {}) }; }
function json(res: ServerResponse, status: number, value: object) { res.statusCode=status;res.setHeader('Content-Type','application/json');res.end(JSON.stringify(value)); }
function challenge(res: ServerResponse, config: Config) { res.setHeader('WWW-Authenticate',`Bearer resource_metadata="${config.origin}/.well-known/oauth-protected-resource/api/chatgpt-mcp"`);return json(res,401,{error:'Authentication required'}); }
export default async function handler(req: Req, res: ServerResponse) {
  res.setHeader('Cache-Control','no-store'); res.setHeader('X-Content-Type-Options','nosniff');
  const config = readConfig(); if (!config) return json(res,503,{error:'Private Spine Scanner connector is not configured.'});
  const isMetadata = req.query?.metadata === '1' || new URL(req.url ?? '/',config.origin).pathname.startsWith('/.well-known/oauth-protected-resource');
  if (isMetadata && req.method === 'GET') return json(res,200,{resource:`${config.origin}/api/chatgpt-mcp`,authorization_servers:[`${config.supabase}/auth/v1`],scopes_supported:['openid','email'],bearer_methods_supported:['header']});
  if (req.headers.origin && req.headers.origin !== config.origin && req.headers.origin !== 'https://chatgpt.com' && req.headers.origin !== 'https://chat.openai.com') return json(res,403,{error:'Origin rejected'});
  const consentCheck = req.method === 'GET' && req.query?.consent === '1';
  let auth: Awaited<ReturnType<typeof authenticate>>;
  try { auth = await authenticate(req,config,consentCheck); } catch { return json(res,503,{error:'Account authentication unavailable.'}); }
  if (!auth) return challenge(res,config);
  if (consentCheck) return json(res,200,{owner:true});
  const server = new Server({name:'private-spine-scanner',version:'1.0.0'}, {capabilities:{tools:{}}, instructions:'Scan a user-attached shelf photo with scan_shelf. If Vision Assist is unavailable, or you can directly read the photo, use sync_photo_matches with only visibly clear title/author pairs and mark uncertainty. Use auto_save only when requested. Report recognition source, saved, duplicates, and review separately. Use save_confirmed_books only after explicit confirmation. Never invent an ISBN or claim to see an unavailable photo.'});
  server.setRequestHandler(ListToolsRequestSchema, async () => ({tools}));
  server.setRequestHandler(CallToolRequestSchema, async ({params}) => {
    const args = params.arguments ?? {};
    try {
      if (params.name === 'library_status') { const books = await getLibrary(auth.client,config.owner); const q = typeof args.query === 'string' ? canonicalText(args.query.slice(0,200)) : ''; return result({count:books.length,matches:q ? books.filter(b=>canonicalText(`${b.title} ${b.author} ${b.isbn}`).includes(q)).slice(0,30):[]}); }
      if (params.name === 'scan_shelf') {
        if (typeof args.auto_save !== 'boolean') throw new Error('Choose whether to automatically save recognized books.');
        const image = await readPhoto(args.photo,config);
        const vision = await fetch(`${config.origin}/api/shelf-vision`,{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${auth.token}`},body:JSON.stringify({image}),redirect:'error',signal:AbortSignal.timeout(30000)});
        if (!vision.ok) throw new Error(vision.status === 429 ? 'Recognition is rate-limited. Try again later.' : 'Spine Scanner Vision Assist is unavailable. No books were saved.');
        const payload = await vision.json(); if (!Array.isArray(payload.books)) throw new Error('Recognition returned an invalid response. No books were saved.');
        const {accepted,review} = classifyBooks(payload.books);
        return result({recognitionSource:'spine_scanner_vision',recognized:accepted,review, ...(args.auto_save ? await save(auth.client,config,accepted) : {saved:[],duplicates:[],alreadyPresentDuringSave:0}), autoSaved:args.auto_save});
      }
      if (params.name === 'sync_photo_matches') {
        if (typeof args.auto_save !== 'boolean') throw new Error('Choose whether to automatically save recognized books.');
        const photo = args.photo as Record<string,unknown> | undefined;
        // A file reference establishes the requested workflow, not proof of recognition. No download or third-party vision request.
        if (!photo || typeof photo.file_id !== 'string' || !photo.file_id.trim() || photo.file_id.length > 256 || (typeof photo.mime_type === 'string' && !photo.mime_type.startsWith('image/'))) throw new Error('Attach a bookshelf photo first.');
        if (!Array.isArray(args.books) || !args.books.length || args.books.length > MAX_BOOKS) throw new Error('Provide 1–24 recognized or uncertain books. Nothing was saved.');
        const {accepted,review} = classifyChatGptPhotoMatches(args.books);
        return result({recognitionSource:'chatgpt_vision',recognized:accepted,review,...(args.auto_save ? await save(auth.client,config,accepted) : {saved:[],duplicates:[],alreadyPresentDuringSave:0}),autoSaved:args.auto_save});
      }
      if (params.name === 'save_confirmed_books') {
        if (!Array.isArray(args.books) || !args.books.length || args.books.length > MAX_BOOKS) throw new Error('Confirm 1–24 books at a time.');
        const candidates = args.books.map(cleanBook); if (candidates.some(b=>!b || !usable(b))) throw new Error('Each confirmed book needs a readable title and author. Nothing was saved.');
        return result(await save(auth.client,config,candidates as Book[]));
      }
      return result({error:'Unknown tool.'},true);
    } catch (err) { return result({error:err instanceof Error && !/https?:\/\//i.test(err.message) ? err.message.slice(0,300) : 'Private scan failed. No save was confirmed.'},true); }
  });
  const transport = new StreamableHTTPServerTransport({sessionIdGenerator:undefined,enableJsonResponse:true});
  try { await server.connect(transport); await transport.handleRequest(req,res,req.body); } finally { await server.close(); }
}
