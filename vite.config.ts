import { defineConfig, type Plugin } from 'vite';
import type { IncomingMessage, ServerResponse } from 'node:http';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { releaseFromBuildEnv } from './src/lib/releaseFromBuildEnv.ts';
import { applyBuildTimeSocialMetadata } from './src/lib/productionMetadata.ts';

// Vercel provides VERCEL_GIT_COMMIT_SHA but not VITE_APP_RELEASE. Copy it
// before Vite loads env so the client does not fall back to "dev-local".
const injectedRelease = releaseFromBuildEnv(process.env);
if (injectedRelease && !process.env.VITE_APP_RELEASE?.trim()) {
  process.env.VITE_APP_RELEASE = injectedRelease;
}

function normalizeBasePath(value?: string): string {
  if (!value) return '/';
  const withLeadingSlash = value.startsWith('/') ? value : `/${value}`;
  return withLeadingSlash.endsWith('/') ? withLeadingSlash : `${withLeadingSlash}/`;
}

function readRequestBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk) => { chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)); });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function createShelfVisionDevPlugin(): Plugin {
  const attach = (server: { middlewares: { use: (fn: (req: IncomingMessage, res: ServerResponse, next: () => void) => void) => void } }) => {
    server.middlewares.use((req, res, next) => {
      const url = req.url?.split('?')[0] ?? '';
      if (url !== '/api/shelf-vision') {
        next();
        return;
      }
      void (async () => {
        const { handleShelfVision } = await import('./api/shelf-vision.ts');
        const raw = req.method === 'POST' ? await readRequestBody(req) : '';
        let body: unknown = raw;
        if (raw) {
          try { body = JSON.parse(raw); } catch { body = raw; }
        }
        const headers: Record<string, string> = {};
        for (const [key, value] of Object.entries(req.headers)) {
          if (typeof value === 'string') headers[key] = value;
        }
        const response = {
          setHeader: (name: string, value: string) => { res.setHeader(name, value); },
          status: (code: number) => {
            res.statusCode = code;
            return response;
          },
          json: (payload: unknown) => { res.end(JSON.stringify(payload)); },
          send: (payload: string) => { res.end(payload); },
        };
        await handleShelfVision(
          { method: req.method, body, headers, socket: { remoteAddress: req.socket.remoteAddress } },
          response,
        );
      })().catch(() => {
        if (!res.headersSent) {
          res.statusCode = 500;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
        }
        res.end(JSON.stringify({ error: 'Vision Assist failed.', books: [] }));
      });
    });
  };

  return {
    name: 'spine-scanner-shelf-vision-dev',
    configureServer: attach,
    configurePreviewServer: attach,
  };
}

function createSiteAssetsPlugin(base: string, siteUrl?: string): Plugin {
  return {
    name: 'spine-scanner-site-assets',
    transformIndexHtml(html) {
      return applyBuildTimeSocialMetadata(html, siteUrl, base);
    },
    apply: 'build',
    generateBundle() {
      const normalizedSiteUrl = siteUrl?.replace(/\/$/, '');
      const rootUrl = normalizedSiteUrl ? new URL(base, `${normalizedSiteUrl}/`).toString() : null;
      const sitemapSource = normalizedSiteUrl
        ? [
          '<?xml version="1.0" encoding="UTF-8"?>',
          '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
          '  <url>',
          `    <loc>${rootUrl}</loc>`,
          '    <changefreq>weekly</changefreq>',
          '    <priority>1.0</priority>',
          '  </url>',
          '</urlset>',
        ].join('\n')
        : [
          '<?xml version="1.0" encoding="UTF-8"?>',
          '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
          '</urlset>',
        ].join('\n');

      const robotsLines = ['User-agent: *', 'Allow: /'];
      if (normalizedSiteUrl) {
        robotsLines.push(`Sitemap: ${new URL(`${base}sitemap.xml`, `${normalizedSiteUrl}/`).toString()}`);
      }

      this.emitFile({ type: 'asset', fileName: 'sitemap.xml', source: `${sitemapSource}\n` });
      this.emitFile({ type: 'asset', fileName: 'robots.txt', source: `${robotsLines.join('\n')}\n` });
    },
  };
}

const base = normalizeBasePath(process.env.VITE_BASE_PATH ?? (process.env.VERCEL ? '/' : '/spine-scanner/'));
const siteUrl = process.env.VITE_SITE_URL;

export default defineConfig({
  plugins: [
    react(),
    createShelfVisionDevPlugin(),
    createSiteAssetsPlugin(base, siteUrl),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['vite.svg', 'icon-192.png', 'icon-512.png'],
      manifest: {
        name: 'SpineScanner',
        short_name: 'SpineScanner',
        description: 'Scan a shelf, spine, or barcode and keep track of your books.',
        theme_color: '#0b1016',
        background_color: '#0b1016',
        display: 'standalone',
        scope: base,
        start_url: base,
        shortcuts: [
          { name: 'Live shelf', url: base + 'scan?mode=shelf' },
          { name: 'Scan barcode', url: base + 'scan?mode=barcode' },
          { name: 'Read a spine', url: base + 'scan?mode=ocr' },
        ],
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' },
          { src: 'vite.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' },
        ],
      },
      workbox: {
        cleanupOutdatedCaches: true,
        skipWaiting: true,
        clientsClaim: true,
        globPatterns: ['**/*.{js,css,html,svg,png,webp,woff2}'],
        // Exclude WASM core files from precache because they are large and browser caching is enough.
        globIgnores: ['**/tesseract/*.wasm.js', '**/scan-queue-sync.js'],
        importScripts: ['scan-queue-sync.js'],
        runtimeCaching: [
          {
            urlPattern: /^https:\/\/cdn\.jsdelivr\.net\/npm\/tesseract\.js-core/,
            handler: 'CacheFirst',
            options: {
              cacheName: 'tesseract-core',
              expiration: { maxEntries: 10, maxAgeSeconds: 60 * 60 * 24 * 90 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
          {
            urlPattern: /^https:\/\/cdn\.jsdelivr\.net\/npm\/@tesseract\.js-data/,
            handler: 'CacheFirst',
            options: {
              cacheName: 'tesseract-lang',
              expiration: { maxEntries: 5, maxAgeSeconds: 60 * 60 * 24 * 90 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
          {
            urlPattern: /^https:\/\/cdn\.jsdelivr\.net\//,
            handler: 'CacheFirst',
            options: {
              cacheName: 'jsdelivr-cdn',
              expiration: { maxEntries: 30, maxAgeSeconds: 60 * 60 * 24 * 30 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
          {
            urlPattern: /^https:\/\/www\.googleapis\.com\/books\//,
            handler: 'StaleWhileRevalidate',
            options: {
              cacheName: 'google-books-api',
              expiration: { maxEntries: 100, maxAgeSeconds: 60 * 60 * 24 },
            },
          },
          {
            urlPattern: /^https:\/\/openlibrary\.org\/search\.json/,
            handler: 'StaleWhileRevalidate',
            options: {
              cacheName: 'openlibrary-search',
              expiration: { maxEntries: 60, maxAgeSeconds: 60 * 60 * 24 },
            },
          },
          {
            urlPattern: /^https:\/\/covers\.openlibrary\.org\//,
            handler: 'CacheFirst',
            options: {
              cacheName: 'openlibrary-covers',
              expiration: { maxEntries: 200, maxAgeSeconds: 60 * 60 * 24 * 30 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
          {
            urlPattern: /^https:\/\/openlibrary\.org\/api\//,
            handler: 'StaleWhileRevalidate',
            options: {
              cacheName: 'openlibrary-api',
              expiration: { maxEntries: 100, maxAgeSeconds: 60 * 60 * 24 },
            },
          },
          {
            urlPattern: /^https:\/\/books\.google\.com\/books\/content/,
            handler: 'CacheFirst',
            options: {
              cacheName: 'book-covers',
              expiration: { maxEntries: 200, maxAgeSeconds: 60 * 60 * 24 * 30 },
            },
          },
        ],
      },
    }),
  ],
  base,
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: 'react', test: /node_modules\/(?:react|react-dom)\// },
            { name: 'scanner', test: /node_modules\/(?:tesseract\.js|@zxing\/browser|@zxing\/library)\// },
          ],
        },
      },
    },
  },
});
