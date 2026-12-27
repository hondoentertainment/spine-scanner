import { expect, test } from '@playwright/test';

test('shelf scanner uses a camera-first viewport, keeps actions accessible, and exits without remounting video', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Synthetic camera fixture uses Chromium canvas capture');
  await page.addInitScript(() => {
    localStorage.setItem('spine-scanner-preferences', JSON.stringify({ state: { preferences: { onboardingCompleted: true } }, version: 0 }));
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
      configurable: true,
      value: async () => {
        const canvas = document.createElement('canvas');
        canvas.width = 640;
        canvas.height = 480;
        const ctx = canvas.getContext('2d')!;
        const paint = () => {
          ctx.fillStyle = '#ddd'; ctx.fillRect(0, 0, 640, 480);
          for (let row = 0; row < 2; row++) {
            for (let col = 0; col < 8; col++) {
              ctx.fillStyle = ['#b43c33', '#33458c', '#328060', '#755292'][col % 4];
              ctx.fillRect(20 + col * 72, 25 + row * 235, 60, 190);
            }
          }
        };
        paint();
        setInterval(paint, 100);
        return canvas.captureStream(10);
      },
    });
  });
  await page.setViewportSize({ width: 375, height: 667 });
  await page.goto('./scan');
  const camera = page.getByTestId('scanner-camera');
  const video = camera.locator('video');
  await expect(video).toBeVisible();
  await expect.poll(() => video.evaluate(el => (el as HTMLVideoElement).readyState)).toBeGreaterThanOrEqual(2);
  const handle = await video.elementHandle();
  await page.getByRole('radio', { name: 'Shelf: A row of books' }).click();
  const dialog = page.getByRole('dialog', { name: 'Expanded book scanner' });
  await expect(dialog).toBeVisible();
  await expect(video).toHaveCSS('object-fit', 'contain');
  await expect(dialog.locator('details')).not.toHaveAttribute('open', '');
  await expect(dialog.getByRole('button', { name: 'Show scanning tools' })).toBeVisible();
  for (const size of [{ width: 375, height: 667 }, { width: 393, height: 852 }, { width: 852, height: 393 }]) {
    await page.setViewportSize(size);
    await expect.poll(async () => {
      const box = await camera.boundingBox();
      return size.width < size.height ? box!.height / size.height : box!.width / size.width;
    }).toBeGreaterThanOrEqual(0.65);
    const box = await dialog.boundingBox();
    expect(box!.width).toBeCloseTo(size.width, 0);
    expect(box!.height).toBeCloseTo(size.height, 0);
    await expect(dialog.getByRole('button', { name: 'Exit expanded scanner' })).toBeInViewport();
    await expect(dialog.getByRole('button', { name: /Review live results/ })).toBeInViewport();
  }
  await dialog.getByRole('button', { name: 'Show scanning tools' }).click();
  await expect(dialog.getByRole('radio', { name: 'Shelf: A row of books' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Hide scanning tools' }).click();
  await dialog.getByRole('button', { name: 'Exit expanded scanner' }).click();
  await expect(dialog).toHaveCount(0);
  expect(await handle!.evaluate(el => el.isConnected)).toBe(true);
  await expect(page.getByRole('button', { name: 'Expand scanner' })).toBeVisible();
});
