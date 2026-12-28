import { createServer } from 'vite';

if (process.argv.includes('--report-only')) process.env.SHELF_EVAL_REPORT_ONLY = '1';

const server = await createServer({
  server: { middlewareMode: true },
  appType: 'custom',
  logLevel: 'error',
});

try {
  await server.ssrLoadModule('/scripts/eval-shelf.ts');
} finally {
  await server.close();
}
