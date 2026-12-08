export const SCAN_QUEUE_SYNC_TAG = 'spine-scan-queue';
export const SCAN_QUEUE_SYNC_MESSAGE = 'spine-scan-queue-sync';

type SyncRegistration = ServiceWorkerRegistration & {
  sync?: { register: (tag: string) => Promise<void> };
};

/** Chrome and Android can wake the service worker. iOS Safari has no SyncManager. */
export function backgroundSyncSupported(
  nav: Navigator | undefined = typeof navigator === 'undefined' ? undefined : navigator,
): boolean {
  return Boolean(nav && 'serviceWorker' in nav && typeof window !== 'undefined' && 'SyncManager' in window);
}

export async function registerScanQueueBackgroundSync(
  nav: Navigator | undefined = typeof navigator === 'undefined' ? undefined : navigator,
): Promise<boolean> {
  if (!backgroundSyncSupported(nav) || !nav) return false;
  try {
    const registration = await nav.serviceWorker.ready as SyncRegistration;
    if (!registration.sync) return false;
    await registration.sync.register(SCAN_QUEUE_SYNC_TAG);
    return true;
  } catch {
    return false;
  }
}

export function isScanQueueSyncMessage(data: unknown): boolean {
  return Boolean(
    data
    && typeof data === 'object'
    && 'type' in data
    && (data as { type?: unknown }).type === SCAN_QUEUE_SYNC_MESSAGE,
  );
}
