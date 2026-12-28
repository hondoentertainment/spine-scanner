import { describe, expect, it, vi } from 'vitest';
import { isChunkLoadError, reloadForChunkError } from '../chunkRecovery';

describe('failed lazy asset recovery', () => {
  it.each([
    "'text/html' is not a valid JavaScript MIME type for module script 'https://spine-scanner.vercel.app/assets/WantToReadPage-BsX3AbqU.js'.",
    'Importing a module script failed.',
    'error loading dynamically imported module: /assets/WantToReadPage-old.js',
    'Failed to fetch dynamically imported module: /assets/WantToReadPage-old.js',
    'Loading chunk 42 failed',
    'Loading CSS chunk 42 failed',
    'Unable to preload CSS for /assets/WantToReadPage-old.css',
    'Expected a JavaScript-or-Wasm module script but the server responded with a MIME type of "text/html".',
  ])('recognizes %s', (message) => {
    expect(isChunkLoadError(new Error(message))).toBe(true);
  });

  it('does not treat ordinary application failures as stale chunks', () => {
    expect(isChunkLoadError(new Error('Cloud sync failed'))).toBe(false);
    expect(isChunkLoadError(new Error('Cannot read properties of undefined'))).toBe(false);
  });

  function context() {
    const data = new Map<string, string>();
    const storage = { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => { data.set(key, value); } };
    return { release: 'build-1', online: true, getStorage: () => storage, reload: vi.fn() };
  }

  it('automatically reloads once per build, but permits an explicit retry', () => {
    const ctx = context();
    expect(reloadForChunkError(false, ctx)).toBe(true);
    expect(reloadForChunkError(false, ctx)).toBe(false);
    expect(reloadForChunkError(true, ctx)).toBe(true);
    expect(reloadForChunkError(false, ctx)).toBe(false);
    expect(ctx.reload).toHaveBeenCalledTimes(2);
    expect(reloadForChunkError(false, { ...ctx, release: 'build-2' })).toBe(true);
  });

  it('does not auto-reload offline, but permits a manual retry', () => {
    const ctx = { ...context(), online: false };
    expect(reloadForChunkError(false, ctx)).toBe(false);
    expect(ctx.reload).not.toHaveBeenCalled();
    expect(reloadForChunkError(true, ctx)).toBe(true);
  });

  it('skips automatic reload when session storage is blocked and still allows manual recovery', () => {
    const ctx = { ...context(), getStorage: () => { throw new Error('Storage blocked'); } };
    expect(reloadForChunkError(false, ctx)).toBe(false);
    expect(reloadForChunkError(true, ctx)).toBe(true);
    expect(ctx.reload).toHaveBeenCalledTimes(1);
  });
});
