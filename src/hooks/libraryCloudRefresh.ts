/** Outcome of the existing library cloud flush (`mergeSync` via `useLibrarySync`). */
export type CloudFlushResult =
  | { ok: true }
  | { ok: false; reason: 'busy' | 'signed-out' | 'unreachable' | 'failed' | 'pending' };

type CloudRefresh = () => Promise<CloudFlushResult>;

let current: CloudRefresh | null = null;

/** The signed-in sync hook registers the real flush. Tests can register a fake. */
export function registerLibraryCloudRefresh(refresh: CloudRefresh | null): void {
  current = refresh;
}

/** Runs the registered cloud flush. Unreachable when nothing has registered yet. */
export function requestLibraryCloudRefresh(): Promise<CloudFlushResult> {
  if (!current) return Promise.resolve({ ok: false, reason: 'unreachable' });
  return current();
}
