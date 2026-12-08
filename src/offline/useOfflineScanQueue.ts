import { useCallback, useEffect, useState } from 'react';
import { useToast } from '../components/Toast.tsx';
import { isScanQueueSyncMessage } from './backgroundSync.ts';
import {
  discardFailedScan,
  ensureScanQueueLoaded,
  flushOfflineScanQueue,
  readScanQueue,
  retryFailedScan,
  subscribeScanQueue,
} from './scanQueueService.ts';
import type { QueuedScan } from './scanQueueLogic.ts';

/**
 * Keeps the saved-scan list on screen and finishes it when the connection returns.
 * Background Sync posts a message where the browser supports it. Everywhere else,
 * including iOS Safari, an online event or the next app open runs the same flush.
 */
export function useOfflineScanQueue() {
  const [items, setItems] = useState<QueuedScan[]>([]);
  const { toast } = useToast();

  const refresh = useCallback(async () => {
    setItems(await readScanQueue());
  }, []);

  const flush = useCallback(() => {
    void flushOfflineScanQueue().then((result) => {
      if (result.added < 1) return;
      toast(
        result.added === 1 ? 'Added your saved scan.' : `Added ${result.added} saved scans.`,
        'success',
      );
    });
  }, [toast]);

  useEffect(() => subscribeScanQueue(setItems), []);

  useEffect(() => {
    let cancelled = false;
    void ensureScanQueueLoaded().then(() => {
      if (!cancelled) flush();
    });

    const onOnline = () => flush();
    const onVisible = () => {
      if (document.visibilityState === 'visible') flush();
    };
    const onMessage = (event: MessageEvent) => {
      if (isScanQueueSyncMessage(event.data)) flush();
    };

    window.addEventListener('online', onOnline);
    document.addEventListener('visibilitychange', onVisible);
    navigator.serviceWorker?.addEventListener('message', onMessage);
    return () => {
      cancelled = true;
      window.removeEventListener('online', onOnline);
      document.removeEventListener('visibilitychange', onVisible);
      navigator.serviceWorker?.removeEventListener('message', onMessage);
    };
  }, [flush]);

  useEffect(() => {
    const waiting = items
      .filter((item) => item.status === 'pending' && item.nextAttemptAt > Date.now())
      .map((item) => item.nextAttemptAt);
    if (waiting.length === 0) return undefined;
    const delay = Math.max(0, Math.min(...waiting) - Date.now());
    const timer = window.setTimeout(() => flush(), delay);
    return () => window.clearTimeout(timer);
  }, [flush, items]);

  const retry = useCallback(async (id: string) => {
    await retryFailedScan(id);
    flush();
  }, [flush]);

  const discard = useCallback(async (id: string) => {
    await discardFailedScan(id);
    await refresh();
  }, [refresh]);

  return { items, retry, discard };
}
