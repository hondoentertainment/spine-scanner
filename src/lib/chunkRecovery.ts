import { readClientAppMeta } from './appRelease.ts';

const RELOAD_KEY = 'spine-scanner-chunk-reload-v2';

/** Browser-specific wording for failed lazy JS/CSS imports after a deployment. */
export function isChunkLoadError(error: Error): boolean {
  return /Failed to fetch dynamically imported module|Loading (?:CSS )?chunk|Unable to preload CSS for|Importing a module script failed|error loading dynamically imported module|not a valid JavaScript MIME type for module script|expected a JavaScript(?:-or-Wasm)? module script.*MIME type/i.test(error.message);
}

type ReloadContext = {
  release: string;
  online: boolean;
  getStorage: () => Pick<Storage, 'getItem' | 'setItem'>;
  reload: () => void;
};

/**
 * A failed React.lazy import is cached for the lifetime of the document.
 * Retry by reloading the document (not remounting the failed lazy component).
 * At most one automatic reload per build per tab; explicit retries remain
 * available. Never delete local library data, offline queues or PWA caches.
 */
export function reloadForChunkError(manual: boolean, context: ReloadContext = {
  release: readClientAppMeta().release,
  online: navigator.onLine,
  getStorage: () => window.sessionStorage,
  reload: () => window.location.reload(),
}): boolean {
  if (!manual && !context.online) return false;
  const release = context.release || 'unknown-release';
  try {
    const storage = context.getStorage();
    if (!manual && storage.getItem(RELOAD_KEY) === release) return false;
    storage.setItem(RELOAD_KEY, release);
  } catch {
    // Private browsing/blocked storage: don't risk an unbounded reload loop.
    if (!manual) return false;
  }
  context.reload();
  return true;
}
