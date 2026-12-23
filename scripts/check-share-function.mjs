/**
 * Load the share function the way Vercel runs it.
 *
 * Vercel compiles each `.ts` file in the function graph to `.js` and does not
 * rewrite import specifiers. Node ESM then resolves those specifiers exactly.
 * A `*.ts` import 500s in production with ERR_MODULE_NOT_FOUND even though
 * Vite and the unit suite can load the same source.
 *
 * This script emits that `.js` graph into a temp directory (no `.ts` files
 * left behind) and calls the handler. A found payload and an unknown slug
 * both have to return the share HTML. The cover-collage OG function is
 * compiled the same way and has to return SVG, including when a cover fetch
 * fails.
 */
import { accessSync, readFileSync } from 'node:fs';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const ts = require('typescript');

const root = path.resolve(import.meta.dirname, '..');
const entrySource = path.join(root, 'api', 'share.ts');
const ogEntrySource = path.join(root, 'api', 'share-og.ts');
const SPECIFIER = /from\s+['"](\.[^'"]+)['"]/g;

function fail(message) {
  console.error(message);
  process.exitCode = 1;
}

function resolveSource(fromFile, specifier) {
  const target = path.resolve(path.dirname(fromFile), specifier);
  const candidates = specifier.endsWith('.js')
    ? [target.slice(0, -3) + '.ts', target.slice(0, -3) + '.tsx', target]
    : [target, target + '.ts', target + '.tsx'];
  return candidates.find((candidate) => {
    try {
      accessSync(candidate);
      return true;
    } catch {
      return false;
    }
  });
}

function collectGraph(file, seen = new Set()) {
  if (seen.has(file)) return seen;
  seen.add(file);
  const source = readFileSync(file, 'utf8');
  for (const match of source.matchAll(SPECIFIER)) {
    const resolved = resolveSource(file, match[1]);
    if (!resolved) {
      throw new Error(`Cannot resolve ${match[1]} from ${path.relative(root, file)}`);
    }
    collectGraph(resolved, seen);
  }
  return seen;
}

function emitJavaScript(sourceFile) {
  const source = readFileSync(sourceFile, 'utf8');
  const emitted = ts.transpileModule(source, {
    fileName: sourceFile,
    reportDiagnostics: true,
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
      verbatimModuleSyntax: true,
      isolatedModules: true,
      // Keep the specifiers the author wrote. Rewriting `.ts` to `.js` would
      // hide the production failure this check exists to catch.
      rewriteRelativeImportExtensions: false,
    },
  });
  const errors = (emitted.diagnostics ?? []).filter((diagnostic) => diagnostic.category === ts.DiagnosticCategory.Error);
  if (errors.length > 0) {
    const text = errors.map((diagnostic) => ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n')).join('\n');
    throw new Error(`Failed to compile ${path.relative(root, sourceFile)}\n${text}`);
  }
  return emitted.outputText;
}

function outputPath(directory, sourceFile) {
  const relative = path.relative(root, sourceFile).replace(/\.tsx?$/, '.js');
  return path.join(directory, relative);
}

async function invoke(handler, slug) {
  const headers = {};
  let statusCode = 0;
  let body = '';
  const response = {
    setHeader(name, value) {
      headers[name.toLowerCase()] = value;
    },
    status(code) {
      statusCode = code;
      return {
        send(payload) {
          body = String(payload);
        },
      };
    },
  };
  await handler({
    query: { slug },
    headers: { host: 'preview.example', 'x-forwarded-proto': 'https' },
  }, response);
  return { statusCode, body, headers };
}

async function compileGraph(entry, directory) {
  const graph = [...collectGraph(entry)];
  for (const sourceFile of graph) {
    const destination = outputPath(directory, sourceFile);
    await mkdir(path.dirname(destination), { recursive: true });
    await writeFile(destination, emitJavaScript(sourceFile));
  }
  return graph;
}

async function loadHandler(directory, relativeJs, graphLength) {
  try {
    const handlerModule = await import(pathToFileURL(path.join(directory, relativeJs)).href);
    const handler = handlerModule.default;
    if (typeof handler !== 'function') {
      throw new Error(`${relativeJs} did not export a default function`);
    }
    return handler;
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(
      `${relativeJs} failed to load as Vercel Node ESM (${graphLength} compiled files).\n`
      + 'Imports in this graph must use the emitted .js extension. A .ts specifier is left unchanged and the compiled file is not on disk.\n'
      + detail,
    );
  }
}

function assertShareHtml(result, label) {
  if (result.statusCode !== 200) {
    throw new Error(`${label}: expected status 200, got ${result.statusCode}`);
  }
  if (!result.headers['content-type']?.includes('text/html')) {
    throw new Error(`${label}: expected HTML, got ${result.headers['content-type']}`);
  }
  for (const tag of ['property="og:title"', 'property="og:description"', 'property="og:image"', 'name="twitter:card"']) {
    if (!result.body.includes(tag)) {
      throw new Error(`${label}: missing ${tag}`);
    }
  }
}

const directory = await mkdtemp(path.join(tmpdir(), 'share-function-'));
try {
  await writeFile(path.join(directory, 'package.json'), '{"type":"module"}\n');
  const graph = await compileGraph(entrySource, directory);
  const ogGraph = await compileGraph(ogEntrySource, directory);
  const handler = await loadHandler(directory, path.join('api', 'share.js'), graph.length);
  const ogHandler = await loadHandler(directory, path.join('api', 'share-og.js'), ogGraph.length);

  const originalFetch = globalThis.fetch;
  const fetches = [];
  let rpcStatus = 200;
  process.env.VITE_SUPABASE_URL = 'https://share-check.example';
  process.env.VITE_SUPABASE_ANON_KEY = 'share-check-anon-key';
  process.env.VITE_SITE_URL = 'https://preview.example';

  const coverPng = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64',
  );
  let coverMode = 'ok';
  globalThis.fetch = async (url, init) => {
    fetches.push({ url: String(url), body: init?.body });
    if (String(url).includes('covers.example')) {
      if (coverMode === 'fail') throw new Error('cover timeout');
      return new Response(coverPng, { status: 200, headers: { 'content-type': 'image/png' } });
    }
    if (rpcStatus !== 200) return new Response('missing', { status: rpcStatus });
    return new Response(JSON.stringify({
      found: true,
      kind: 'shelf',
      title: 'Sci-Fi',
      userId: 'secret-user',
      books: [{
        title: 'Dune',
        author: 'Frank Herbert',
        coverImg: 'https://covers.example/dune.jpg',
        notes: 'PRIVATE_NOTE',
      }, {
        title: 'Hidden Shelf Title',
        author: 'Private Author',
        coverImg: 'https://covers.example/hidden.jpg',
        hideFromShare: true,
      }],
    }), { status: 200, headers: { 'content-type': 'application/json' } });
  };

  try {
    const unknown = await invoke(handler, 'test');
    assertShareHtml(unknown, 'unknown slug');
    if (!unknown.body.includes('This link is no longer available')) {
      throw new Error('unknown slug: missing the not-found heading');
    }
    if (!unknown.body.includes('This Spine Scanner link is no longer available.')) {
      throw new Error('unknown slug: missing the not-found description');
    }
    if (fetches.length !== 0) {
      throw new Error('unknown slug: the function called Supabase for a slug it should reject locally');
    }

    const slug = 'a'.repeat(32);
    const found = await invoke(handler, slug);
    assertShareHtml(found, 'found slug');
    if (!found.body.includes('Sci-Fi · Spine Scanner')) {
      throw new Error('found slug: missing the share title');
    }
    const collage = `https://preview.example/api/share-og?slug=${slug}`;
    if (!found.body.includes(`property="og:image" content="${collage}"`)) {
      throw new Error('found slug: missing the cover-collage preview');
    }
    if (!found.body.includes(`name="twitter:image" content="${collage}"`)) {
      throw new Error('found slug: missing the twitter collage preview');
    }
    if (!found.body.includes('Save to Want to Read') || !found.body.includes('Cover grid')) {
      throw new Error('found slug: missing the cover grid or save action');
    }
    if (!found.body.includes('Dune') || !found.body.includes('Frank Herbert')) {
      throw new Error('found slug: missing the public book');
    }
    if (found.body.includes('PRIVATE_NOTE') || found.body.includes('secret-user')) {
      throw new Error('found slug: private fields were rendered');
    }
    if (found.body.includes('Hidden Shelf Title') || found.body.includes('Private Author')) {
      throw new Error('found slug: a book hidden from shared links was rendered');
    }
    if (fetches.length !== 1 || !fetches[0].url.endsWith('/rest/v1/rpc/get_public_share')) {
      throw new Error(`found slug: expected one get_public_share call, got ${fetches.map((call) => call.url).join(', ')}`);
    }
    if (!String(fetches[0].body).includes(slug)) {
      throw new Error('found slug: the RPC body did not include the slug');
    }

    rpcStatus = 404;
    const missing = await invoke(handler, slug);
    assertShareHtml(missing, 'missing slug');
    if (!missing.body.includes('This link is no longer available')) {
      throw new Error('missing slug: expected the not-found page when the RPC is not ok');
    }
    if (missing.body.includes('Dune')) {
      throw new Error('missing slug: rendered a book after the RPC failed');
    }

    rpcStatus = 200;
    const ogUnknown = await invoke(ogHandler, 'test');
    if (ogUnknown.statusCode !== 200 || !ogUnknown.headers['content-type']?.includes('image/svg+xml')) {
      throw new Error('og unknown slug: expected an SVG fallback');
    }
    if (!ogUnknown.body.includes('no longer available')) {
      throw new Error('og unknown slug: missing the fallback copy');
    }

    const ogFound = await invoke(ogHandler, slug);
    if (ogFound.statusCode !== 200 || !ogFound.headers['content-type']?.includes('image/svg+xml')) {
      throw new Error('og found slug: expected SVG');
    }
    if (!ogFound.body.includes('Sci-Fi') || !ogFound.body.includes('Dune')) {
      throw new Error('og found slug: missing the shelf title or book');
    }
    if (!ogFound.body.includes('data:image/png;base64,')) {
      throw new Error('og found slug: missing the embedded cover');
    }

    coverMode = 'fail';
    const ogFallback = await invoke(ogHandler, slug);
    if (ogFallback.statusCode !== 200 || !ogFallback.body.includes('<svg')) {
      throw new Error('og cover failure: expected a fallback SVG');
    }
    if (!ogFallback.body.includes('Dune') || !ogFallback.body.includes('Frank Herbert')) {
      throw new Error('og cover failure: missing the title and author fallback tile');
    }
    if (ogFallback.body.includes('data:image/png;base64,')) {
      throw new Error('og cover failure: embedded a cover that failed to fetch');
    }
  } finally {
    globalThis.fetch = originalFetch;
  }

  console.log(`share function loaded ${graph.length + ogGraph.length} compiled modules and served found and not-found HTML`);
} catch (error) {
  fail(error instanceof Error ? error.stack ?? error.message : String(error));
} finally {
  await rm(directory, { recursive: true, force: true });
}
