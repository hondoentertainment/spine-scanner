import { expect, test } from '@playwright/test';
import { uiContracts } from '../src/testing/uiContracts';

const PROFILE_STORAGE_KEY = 'spine-scanner-preferences';

const lowConfidenceSpine = {
  id: 'spine-mystery',
  title: 'Mystery Spine',
  author: 'Unknown Author',
  isbn: '',
  pageCount: 0,
  coverImg: '',
  previewUrl: '',
  confidence: 0.4,
  decision: 'accept',
  metadataSource: 'manual',
  detectionMethod: 'ocr',
  needsReview: true,
  reviewReason: 'Low confidence. Confirm or skip.',
  rawText: '',
};

test.describe('ISBN barcode fallback', () => {
  test.use({ serviceWorkers: 'block' });

  test('manual ISBN entry replaces a low-confidence spine match', async ({ page }) => {
    await page.addInitScript((key) => {
      window.localStorage.setItem(
        key,
        JSON.stringify({ state: { preferences: { onboardingCompleted: true } }, version: 0 }),
      );
    }, PROFILE_STORAGE_KEY);
    await page.addInitScript((item) => {
      (window as unknown as { __SPINE_E2E_SHELF_REVIEW__: unknown }).__SPINE_E2E_SHELF_REVIEW__ = [item];
    }, lowConfidenceSpine);
    await page.addInitScript(() => {
      const deny = async () => {
        throw new DOMException('No camera', 'NotFoundError');
      };
      const devices = navigator.mediaDevices;
      if (!devices) return;
      try {
        Object.defineProperty(devices, 'getUserMedia', { configurable: true, value: deny });
      } catch {
        devices.getUserMedia = deny;
      }
    });
    await page.route(/googleapis\.com\/books/, (route) => route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        totalItems: 1,
        items: [{
          volumeInfo: {
            title: 'The Left Hand of Darkness',
            authors: ['Ursula K. Le Guin'],
            pageCount: 304,
            imageLinks: { thumbnail: 'https://example.com/left-hand.jpg' },
          },
        }],
      }),
    }));
    await page.route(/openlibrary\.org/, (route) => route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({}),
    }));

    await page.goto('./scan');
    await expect(page.getByRole('heading', { name: 'Check these books' })).toBeVisible();
    await page.getByRole('button', { name: 'Scan ISBN barcode for Mystery Spine' }).click();

    const isbn = page.getByTestId(uiContracts.isbnBarcodeInputTestId);
    await expect(isbn).toBeVisible();
    await expect(page.getByText('No camera is available. Type the ISBN.')).toBeVisible();

    await isbn.fill('9780306406158');
    await page.getByTestId(uiContracts.isbnBarcodeSubmitTestId).click();
    await expect(page.getByText('That ISBN checksum is not valid.')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Mystery Spine' })).toBeVisible();

    await isbn.fill('978-0-306-40615-7');
    await page.getByTestId(uiContracts.isbnBarcodeSubmitTestId).click();
    await expect(page.getByRole('heading', { name: 'The Left Hand of Darkness' })).toBeVisible();
    await expect(page.getByText('Ursula K. Le Guin')).toBeVisible();
    await expect(page.getByText('Match updated.')).toBeVisible();

    await page.getByTestId('shelf-import-btn').click();
    await expect(page.getByText('Added The Left Hand of Darkness').first()).toBeVisible();
    await page.getByTestId(uiContracts.navTabTestId('library')).click();
    await expect(page.getByText('The Left Hand of Darkness').first()).toBeVisible();
  });
});