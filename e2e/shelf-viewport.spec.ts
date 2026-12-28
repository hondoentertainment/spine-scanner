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
  const secondRow = dialog.getByRole('button', { name: 'Focus row 2' });
  await secondRow.click();
  await expect(secondRow).toHaveAttribute('aria-pressed', 'true');
  await expect(dialog.locator('summary')).toContainText('Row 2');
  await expect(dialog.getByRole('button', { name: /Inspect spine 1,/ })).toHaveCount(0);
  await dialog.getByRole('button', { name: /^Inspect spine 9,/ }).click();
  await expect(dialog.getByTestId('shelf-readout')).toContainText('Selected · Spine 9');
  await dialog.getByRole('button', { name: 'Pause' }).click();
  await expect(video).toHaveJSProperty('paused', true);
  await expect(dialog.getByTestId('shelf-readout')).toContainText('Paused · Spine 9');
  await dialog.getByRole('button', { name: 'Resume' }).click();
  await expect(video).toHaveJSProperty('paused', false);
  await expect(dialog.getByRole('button', { name: 'Close spine inspection' })).toHaveCount(0);
  await expect(secondRow).toHaveAttribute('aria-pressed', 'true');
  await dialog.getByRole('button', { name: 'All rows' }).click();
  await expect(secondRow).toHaveAttribute('aria-pressed', 'false');
  for (const size of [{ width: 320, height: 568 }, { width: 375, height: 667 }, { width: 393, height: 852 }, { width: 852, height: 393 }, { width: 568, height: 320 }]) {
    await page.setViewportSize(size);
    await expect.poll(async () => {
      const box = await camera.boundingBox();
      return size.width < size.height ? box!.height / size.height : box!.width / size.width;
    }).toBeGreaterThanOrEqual(0.74);
    for (const name of [/Review live results/, /Scan shelf/, /Show scanning tools/, /^Pause$/]) {
      await expect(dialog.getByRole('button', { name })).toBeInViewport({ ratio: 0.99 });
    }
    const summary = await dialog.locator('summary').boundingBox();
    const image = await video.boundingBox();
    const labels = await dialog.getByRole('button', { name: 'Show spine labels' }).boundingBox();
    // Nothing in the header should sit over a book, even on rotation.
    for (const control of [summary!, labels!]) {
      expect(control.y + control.height <= image!.y || control.x >= image!.x + image!.width
        || control.x + control.width <= image!.x).toBe(true);
    }
    const action = await dialog.getByRole('button', { name: 'Scan shelf' }).boundingBox();
    expect(summary!.y + summary!.height).toBeLessThanOrEqual(action!.y);
    const box = await dialog.boundingBox();
    expect(box!.width).toBeCloseTo(size.width, 0);
    expect(box!.height).toBeCloseTo(size.height, 0);
    await expect(dialog.getByRole('button', { name: 'Exit expanded scanner' })).toBeInViewport();
    await expect(dialog.getByRole('button', { name: /Review live results/ })).toBeInViewport();
  }
  await dialog.getByRole('button', { name: 'Show scanning tools' }).click();
  await expect(dialog.getByRole('radio', { name: 'Shelf: A row of books' })).toBeVisible();
  for (const name of ['Take shelf photo', 'Upload shelf photo', 'Hide scanning tools', 'Pause']) {
    await expect(dialog.getByRole('button', { name, exact: true })).toBeInViewport({ ratio: 0.99 });
  }
  await dialog.getByRole('button', { name: 'Hide scanning tools' }).click();
  await dialog.getByRole('button', { name: 'Exit expanded scanner' }).click();
  await expect(dialog).toHaveCount(0);
  expect(await handle!.evaluate(el => el.isConnected)).toBe(true);
  await expect(page.getByRole('button', { name: 'Expand scanner' })).toBeVisible();
  await page.getByRole('button', { name: 'Live shelf', exact: true }).click();
  await expect(dialog).toBeVisible();
  expect(await handle!.evaluate(el => el.isConnected)).toBe(true);
});

test('reads five printed spines in a cold browser without an external language download', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Synthetic camera fixture uses Chromium canvas capture');
  test.setTimeout(45000);
  await page.setViewportSize({ width: 375, height: 667 });
  await page.route('https://cdn.jsdelivr.net/**', route => route.abort());
  await page.addInitScript(() => {
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
      configurable: true,
      value: async () => {
        const canvas = document.createElement('canvas');
        canvas.width = 800;
        canvas.height = 640;
        const c = canvas.getContext('2d')!;
        const paint = () => {
          c.fillStyle = '#202020';
          c.fillRect(0, 0, canvas.width, canvas.height);
          ['Kindred', 'Dune', 'Beloved', '1984', 'Emma'].forEach((title, i) => {
            c.save();
            c.translate(28 + i * 152, 600);
            c.rotate(-Math.PI / 2);
            c.fillStyle = ['#ffffea', '#eeeeee', '#ffd0c0', '#bce0ee', '#b0ffdd'][i];
            c.fillRect(0, 0, 560, 126);
            c.fillStyle = '#131313';
            c.textAlign = 'center';
            c.font = 'bold 54px Arial';
            c.fillText(title, 280, 60);
            c.font = '30px Arial';
            c.fillText('by ' + ['Octavia Butler', 'Frank Herbert', 'Toni Morrison', 'George Orwell', 'Jane Austen'][i], 280, 100);
            c.restore();
          });
        };
        paint();
        setInterval(paint, 100);
        return canvas.captureStream(10);
      },
    });
  });
  const language = page.waitForResponse(response => response.url().endsWith('/tesseract/eng.traineddata.gz'));
  await page.goto('./scan?mode=shelf');
  await expect(page.getByRole('dialog', { name: 'Expanded book scanner' })).toBeVisible();
  const response = await language;
  expect(response.ok()).toBe(true);
  expect(new URL(response.url()).origin).toBe(new URL(page.url()).origin);
  await expect(page.getByTestId('live-spine-overlay').locator('[data-testid^="live-spine-live-"]')).toHaveCount(5);
  const review = page.getByRole('button', { name: 'Review live results (5)' });
  await expect(review).toBeEnabled({ timeout: 25000 });
  const readout = page.getByTestId('shelf-readout');
  await expect(readout).toContainText('Last read');
  const dune = page.getByRole('button', { name: 'Inspect spine 2, Dune' });
  await dune.click();
  await expect(dune).toHaveAttribute('aria-pressed', 'true');
  await expect(readout).toContainText('Selected · Spine 2');
  await expect(readout).toContainText('Dune');
  await expect(readout).toContainText('Frank Herbert');
  const crop = readout.getByRole('img', { name: 'Camera crop of spine 2' });
  await expect(crop).toHaveAttribute('src', /^data:image/);
  await expect.poll(() => crop.evaluate(el => el.clientWidth)).toBeGreaterThan(300);
  await page.getByRole('button', { name: 'Close spine inspection' }).click();
  await expect(readout).toContainText('Last read');
  await review.click();
  await expect(page.getByRole('button', { name: 'Live shelf', exact: true })).toBeHidden();
  const list = page.getByTestId('shelf-review-list');
  await expect(list.locator('h3')).toHaveCount(5);
  for (const [title, author] of [['Kindred', 'Octavia Butler'], ['Dune', 'Frank Herbert'], ['Beloved', 'Toni Morrison'], ['1984', 'George Orwell'], ['Emma', 'Jane Austen']]) {
    const item = list.getByRole('listitem').filter({ has: page.getByText(title, { exact: true }) });
    await expect(item.getByText(author, { exact: true })).toBeVisible();
  }
  await list.getByRole('button', { name: /Enlarge scanned spine .*, Dune/ }).click();
  await expect(list.getByRole('region', { name: /Enlarged spine .*, Dune/ })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(list.getByRole('region', { name: /Enlarged spine .*, Dune/ })).toHaveCount(0);
  const back = page.getByRole('button', { name: 'Back to live scan' });
  await expect(back).toBeInViewport({ ratio: 0.99 });
  await back.click();
  await expect(review).toBeEnabled();
});

test('a direct live link keeps the photo and retry actions reachable without camera access', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: async () => { throw new DOMException('Denied', 'NotAllowedError'); } },
    });
  });
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto('./scan?mode=shelf');
  const dialog = page.getByRole('dialog', { name: 'Expanded book scanner' });
  await expect(dialog.getByRole('img', { name: 'Camera unavailable' })).toBeVisible();
  for (const name of ['Upload shelf photo', 'Take shelf photo', 'Try camera again', 'Exit expanded scanner']) {
    await expect(dialog.getByRole('button', { name })).toBeInViewport({ ratio: 0.99 });
  }
  await expect(dialog.getByRole('button', { name: 'Pause' })).toHaveCount(0);
});
