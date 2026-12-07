/* Background Sync for saved scans. The page owns IndexedDB writes and book
 * lookup. This wakes open windows when the connection returns. iOS Safari
 * never fires `sync`; the page also flushes on the online event and on launch. */
self.addEventListener('sync', (event) => {
  if (event.tag !== 'spine-scan-queue') return;
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      if (clients.length === 0) {
        throw new Error('Scan queue is waiting for the app to open');
      }
      clients.forEach((client) => {
        client.postMessage({ type: 'spine-scan-queue-sync' });
      });
    }),
  );
});
