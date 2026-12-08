import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  backgroundSyncSupported,
  isScanQueueSyncMessage,
  registerScanQueueBackgroundSync,
  SCAN_QUEUE_SYNC_MESSAGE,
  SCAN_QUEUE_SYNC_TAG,
} from '../backgroundSync.ts';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('background sync registration', () => {
  it('recognizes the service worker wake-up message', () => {
    expect(isScanQueueSyncMessage({ type: SCAN_QUEUE_SYNC_MESSAGE })).toBe(true);
    expect(isScanQueueSyncMessage({ type: 'other' })).toBe(false);
    expect(isScanQueueSyncMessage(null)).toBe(false);
  });

  it('skips registration where SyncManager is missing', async () => {
    const nav = { serviceWorker: { ready: Promise.resolve({} as ServiceWorkerRegistration) } } as unknown as Navigator;
    expect(backgroundSyncSupported(nav)).toBe(false);
    await expect(registerScanQueueBackgroundSync(nav)).resolves.toBe(false);
  });

  it('registers the scan tag where Background Sync exists', async () => {
    vi.stubGlobal('SyncManager', class SyncManager {});
    const register = vi.fn(async () => undefined);
    const nav = {
      serviceWorker: { ready: Promise.resolve({ sync: { register } }) },
    } as unknown as Navigator;
    expect(backgroundSyncSupported(nav)).toBe(true);
    await expect(registerScanQueueBackgroundSync(nav)).resolves.toBe(true);
    expect(register).toHaveBeenCalledWith(SCAN_QUEUE_SYNC_TAG);
  });

  it('falls back when registration throws', async () => {
    vi.stubGlobal('SyncManager', class SyncManager {});
    const nav = {
      serviceWorker: { ready: Promise.resolve({ sync: { register: vi.fn(async () => { throw new Error('denied'); }) } }) },
    } as unknown as Navigator;
    await expect(registerScanQueueBackgroundSync(nav)).resolves.toBe(false);
  });
});
