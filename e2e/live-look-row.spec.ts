import { expect, test } from '@playwright/test';
import { readFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { seedE2eLocalState } from './helpers';

const __dirname = dirname(fileURLToPath(import.meta.url));
const SHELF_PNG = join(__dirname, '..', 'evals', 'shelf-corpus', 'images', 'clean-4-mixed.png');

test.describe('Live Look multi-book row', () => {
  test.use({ viewport: { width: 412, height: 915 } });

  test('outlines several spines on a mobile shelf row', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'Synthetic camera fixture uses Chromium canvas capture');
    const dataUrl = `data:image/png;base64,${readFileSync(SHELF_PNG).toString('base64')}`;
    await seedE2eLocalState(page);
    await page.addInitScript((src) => {
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');
      const image = new Image();
      image.src = src;
      const paint = () => {
        if (ctx && image.complete && image.naturalWidth > 0) {
          canvas.width = image.naturalWidth;
          canvas.height = image.naturalHeight;
          ctx.drawImage(image, 0, 0);
        }
        requestAnimationFrame(paint);
      };
      image.onload = () => paint();
      paint();
      const stream = canvas.captureStream(12);
      const getUserMedia = async () => stream;
      try {
        Object.defineProperty(navigator, 'mediaDevices', {
          configurable: true,
          value: {
            getUserMedia,
            enumerateDevices: async () => [],
          },
        });
      } catch {
        if (navigator.mediaDevices) navigator.mediaDevices.getUserMedia = getUserMedia;
      }
    }, dataUrl);

    await page.route(/googleapis\.com\/books\/v1\/volumes/, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ totalItems: 0, items: [] }),
      });
    });
    await page.route(/openlibrary\.org\/search\.json/, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ docs: [] }),
      });
    });

    await page.goto('./scan?mode=shelf');
    await expect(page.getByRole('dialog', { name: 'Expanded book scanner' })).toBeVisible();

    const overlay = page.getByTestId('live-spine-overlay');
    await expect(overlay).toBeVisible({ timeout: 20_000 });
    await expect.poll(async () => overlay.locator('[data-testid^="live-spine-"]').count(), {
      timeout: 20_000,
    }).toBeGreaterThanOrEqual(3);
  });
});
