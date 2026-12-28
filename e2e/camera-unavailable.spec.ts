import { expect, test, type Page } from '@playwright/test';
import { uiContracts } from '../src/testing/uiContracts';

const PROFILE_STORAGE_KEY = 'spine-scanner-preferences';

async function seed(page: Page) {
  await page.addInitScript((key) => {
    window.localStorage.setItem(
      key,
      JSON.stringify({ state: { preferences: { onboardingCompleted: true } }, version: 0 }),
    );
  }, PROFILE_STORAGE_KEY);
}

async function openScan(page: Page) {
  await page.goto('./scan');
  await expect(page.getByRole('heading', { level: 1, name: /spinescanner/i })).toBeVisible();
  await expect(page.getByText(/something went wrong/i)).toHaveCount(0);
  await expect(page.getByTestId(uiContracts.scannerManualInputTestId)).toBeVisible();
}

test.describe('Scan page without a camera', () => {
  test('stays usable when the browser has no camera', async ({ page }) => {
    await seed(page);
    await openScan(page);

    const fallback = page.getByRole('button', { name: /add from photo|upload shelf photo/i });
    const scan = page.getByRole('button', { name: /^scan$|^scan shelf$/i });
    await expect(fallback.or(scan).first()).toBeVisible();

    await page.getByTestId(uiContracts.navTabTestId('home')).click();
    await page.getByTestId(uiContracts.navTabTestId('scan')).click();
    await expect(page.getByText(/something went wrong/i)).toHaveCount(0);
    await expect(page.getByTestId(uiContracts.scannerManualInputTestId)).toBeVisible();
  });

  test('shows the library fallback when permission is denied', async ({ page }) => {
    await seed(page);
    await page.addInitScript(() => {
      const deny = () => Promise.reject(new DOMException('Permission denied', 'NotAllowedError'));
      const install = () => {
        const getUserMedia = deny;
        try {
          Object.defineProperty(navigator, 'mediaDevices', {
            configurable: true,
            value: { getUserMedia, enumerateDevices: () => Promise.resolve([]) },
          });
        } catch {
          if (navigator.mediaDevices) navigator.mediaDevices.getUserMedia = deny;
        }
      };
      install();
    });
    await openScan(page);

    await expect(page.getByText(/camera access is blocked/i).first()).toBeVisible();
    await expect(page.getByRole('button', { name: /add from photo/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /try camera again/i })).toBeVisible();
    const library = page.getByTestId(uiContracts.scannerFileInputTestId);
    await expect(library).toBeAttached();
    await expect(library).not.toHaveAttribute('capture');

    await page.getByTestId(uiContracts.navTabTestId('library')).click();
    await page.getByTestId(uiContracts.navTabTestId('scan')).click();
    await page.getByRole('link', { name: /Scan barcode/ }).click();
    await expect(page.getByText(/camera access is blocked/i).first()).toBeVisible();
    await expect(page.getByText(/something went wrong/i)).toHaveCount(0);
  });

  test('shows the library fallback when getUserMedia throws or returns no video device', async ({ page }) => {
    await seed(page);
    await page.addInitScript(() => {
      const getUserMedia = () => {
        throw new TypeError("Cannot read properties of undefined (reading 'getUserMedia')");
      };
      try {
        Object.defineProperty(navigator, 'mediaDevices', {
          configurable: true,
          value: { getUserMedia },
        });
      } catch {
        /* the page handles a missing API on its own */
      }
    });
    await openScan(page);
    await expect(page.getByText(/can.t open the camera|add a book from a photo/i).first()).toBeVisible();
    await expect(page.getByRole('button', { name: /add from photo/i })).toBeVisible();
    await expect(page.getByText(/something went wrong/i)).toHaveCount(0);
  });

  test('accepts a library photo of a shelf when the camera stream has no video track', async ({ page }) => {
    await seed(page);
    await page.addInitScript(() => {
      const getUserMedia = async () => ({
        getVideoTracks: () => [],
        getAudioTracks: () => [],
        getTracks: () => [],
      });
      try {
        Object.defineProperty(navigator, 'mediaDevices', {
          configurable: true,
          value: { getUserMedia },
        });
      } catch {
        if (navigator.mediaDevices) navigator.mediaDevices.getUserMedia = getUserMedia;
      }
    });
    await openScan(page);
    await expect(page.getByText(/no camera was found/i).first()).toBeVisible();

    await page.getByRole('radio', { name: /shelf/i }).click();
    const input = page.getByTestId(uiContracts.scannerFileInputTestId);
    await input.setInputFiles({
      name: 'shelf.png',
      mimeType: 'image/png',
      buffer: Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
        'base64',
      ),
    });

    await expect(page.getByText(/looking for books on the shelf|could not read that photo|no books in that photo/i).first()).toBeVisible({
      timeout: 15000,
    });
    await expect(page.getByText(/something went wrong/i)).toHaveCount(0);
  });
});
