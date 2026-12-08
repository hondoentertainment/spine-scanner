import { expect, test } from '@playwright/test';
import { uiContracts } from '../src/testing/uiContracts';
import { clickNavTab, seedE2eLocalState, waitForAppShell } from './helpers';

const ISBN = '9780141036144';
const TITLE = 'Queued Offline';

test.describe('offline scan queue', () => {
  test('saves a scan while offline and adds the book when the connection returns', async ({ page, context }) => {
    test.setTimeout(60_000);
    await seedE2eLocalState(page);
    await context.route(/googleapis\.com\/books\/v1\/volumes/, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          totalItems: 1,
          items: [{
            volumeInfo: {
              title: TITLE,
              authors: ['Queue Author'],
              pageCount: 220,
              imageLinks: { thumbnail: 'https://example.com/queued.jpg' },
            },
          }],
        }),
      });
    });
    await context.route(/openlibrary\.org\/api\/books/, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({}),
      });
    });

    await page.goto('./scan');
    await waitForAppShell(page);
    const controlled = await page.evaluate(async () => {
      if (!('serviceWorker' in navigator)) return false;
      const ready = await Promise.race([
        navigator.serviceWorker.ready.then(() => true),
        new Promise<boolean>((resolve) => { setTimeout(() => resolve(false), 8_000); }),
      ]);
      return ready && Boolean(navigator.serviceWorker.controller);
    }).catch(() => false);
    if (controlled) {
      await page.reload();
      await waitForAppShell(page);
    }

    await context.setOffline(true);
    const input = page.getByTestId(uiContracts.scannerManualInputTestId);
    await input.fill(ISBN);
    await page.getByTestId(uiContracts.scannerManualSubmitTestId).click();

    const indicator = page.getByTestId('scan-queue-indicator');
    await expect(indicator).toBeVisible();
    await expect(indicator).toHaveAttribute('data-state', 'pending');
    await expect(indicator).toHaveAttribute('data-pending', '1');
    await expect(page.getByText(/We'll add it when you're back online/i)).toBeVisible();

    await input.fill(ISBN);
    await page.getByTestId(uiContracts.scannerManualSubmitTestId).click();
    await expect(indicator).toHaveAttribute('data-pending', '1');
    await expect(page.getByText(/already waiting to sync/i)).toBeVisible();

    const stored = await page.evaluate(async () => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open('spine-scanner-scan-queue');
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      try {
        return await new Promise<number>((resolve, reject) => {
          const tx = db.transaction('scans', 'readonly');
          const request = tx.objectStore('scans').getAll();
          request.onsuccess = () => resolve((request.result as unknown[]).length);
          request.onerror = () => reject(request.error);
        });
      } finally {
        db.close();
      }
    });
    expect(stored).toBe(1);

    if (controlled) {
      await page.reload();
      await waitForAppShell(page);
      await expect(page.getByTestId('scan-queue-indicator')).toHaveAttribute('data-pending', '1');
    }

    await context.setOffline(false);
    await expect(page.getByText(/Added your saved scan/i)).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('scan-queue-indicator')).toHaveCount(0);

    await clickNavTab(page, 'library');
    await expect(page.getByRole('definition').nth(0)).toHaveText('1');
    await expect(page.getByRole('button', { name: 'Remove Queued Offline from library' })).toHaveCount(1);
  });
});
