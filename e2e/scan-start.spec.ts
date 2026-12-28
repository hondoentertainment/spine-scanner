import { expect, test, type Page } from '@playwright/test';

test('first visit offers every method without opening a camera or forcing a tour', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
      value: () => {
        document.documentElement.dataset.cameraRequested = 'yes';
        return Promise.reject(new DOMException('Denied', 'NotAllowedError'));
      },
    });
  });
  await page.goto('./');
  const main = page.getByRole('main');
  await expect(main.getByRole('heading', { name: 'Scan books' })).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('video')).toHaveCount(0);
  for (const [width, height] of [[320, 568], [375, 667], [393, 852], [568, 320], [852, 393], [940, 768], [1280, 800]]) {
    await page.setViewportSize({ width, height });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    expect(overflow).toBeLessThanOrEqual(1);
    const start = main.getByRole('link', { name: /Live shelf.*Start scan/ });
    await expect(start).toBeInViewport({ ratio: 0.99 });
    const footer = page.getByRole('navigation', { name: 'Main navigation' });
    if (width <= 930) {
      const cta = await start.getByText('Start scan', { exact: true }).boundingBox();
      const nav = await footer.boundingBox();
      expect(cta!.y + cta!.height).toBeLessThanOrEqual(nav!.y);
    }
    await expect(main.getByRole('button', { name: /Upload shelf photo/ })).toBeVisible();
    await expect(main.getByRole('link', { name: /Read a spine/ })).toBeVisible();
    await expect(main.getByRole('link', { name: /Scan barcode/ })).toBeVisible();
    if (width < height) {
      const input = await main.getByRole('textbox', { name: 'Enter ISBN manually' }).boundingBox();
      const nav = await page.getByRole('navigation', { name: 'Main navigation' }).boundingBox();
      expect(input!.y + input!.height).toBeLessThanOrEqual(nav!.y);
    }
  }
  await main.getByTestId('start-shelf-photo').setInputFiles({
    name: 'unreadable.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('invalid'),
  });
  await expect(page.getByText(/could not read that photo/i).first()).toBeVisible({ timeout: 15000 });
  await expect(main.getByRole('heading', { name: 'Scan books' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.dataset.cameraRequested)).toBeUndefined();
});

test('a long shelf tag stays inside the scan column', async ({ page }) => {
  const longRoom = 'UpstairsGuestBedroomAnnexWithoutSpacesXXXXXXXX';
  await page.addInitScript((room) => {
    localStorage.setItem(
      'spine-scanner-preferences',
      JSON.stringify({ state: { preferences: { onboardingCompleted: true } }, version: 0 }),
    );
    localStorage.setItem(
      'spine-scanner-storage',
      JSON.stringify({
        state: {
          books: [{
            id: 'long-loc',
            isbn: '9780141036144',
            title: 'Dune',
            author: 'Herbert',
            pageCount: 400,
            amazonLink: '',
            coverImg: '',
            status: 'to-read',
            notes: '',
            dateAdded: '2026-01-01T00:00:00.000Z',
            shelfIds: [],
            locationRoom: room,
            locationCase: 'WalnutFloorToCeilingBookcaseWithoutSpacesYYYY',
            locationShelf: 'ThirdFromTheTopWithoutSpacesZZZZ',
          }],
          shelves: [],
        },
        version: 0,
      }),
    );
  }, longRoom);
  await page.goto('./');
  const main = page.getByRole('main');
  await expect(main.getByRole('heading', { name: 'Scan books' })).toBeVisible();

  const column = main.getByRole('region', { name: 'More ways to add books' });
  const openTag = async () => {
    const tagged = main.getByRole('button', { name: new RegExp(longRoom) });
    if (await tagged.count()) await tagged.click();
    else await main.getByRole('button', { name: 'Tag shelf' }).click();
  };

  for (const [width, height] of [[800, 900], [1280, 800], [375, 667]]) {
    await page.setViewportSize({ width, height });
    await openTag();
    const panel = page.getByRole('group', { name: 'Shelf tag' });
    await expect(panel).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    expect(overflow).toBeLessThanOrEqual(1);
    const columnBox = await column.boundingBox();
    const panelBox = await panel.boundingBox();
    expect(panelBox!.x + panelBox!.width).toBeLessThanOrEqual(columnBox!.x + columnBox!.width + 1);
    const room = panel.getByRole('combobox', { name: 'Room' });
    const roomBox = await room.boundingBox();
    expect(roomBox!.width).toBeGreaterThan(140);
    await panel.getByRole('button', { name: new RegExp(longRoom) }).click();
    const pill = main.getByRole('button', { name: new RegExp(longRoom) });
    const pillBox = await pill.boundingBox();
    expect(pillBox!.x + pillBox!.width).toBeLessThanOrEqual(columnBox!.x + columnBox!.width + 1);
  }
});

async function installCamera(page: Page) {
  await page.setViewportSize({ width: 375, height: 667 });
  await page.addInitScript(() => {
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
      value: async () => {
        const canvas = document.createElement('canvas');
        canvas.width = 640;
        canvas.height = 480;
        const ctx = canvas.getContext('2d')!;
        setInterval(() => ctx.fillRect(0, 0, 640, 480), 100);
        return canvas.captureStream(10);
      },
    });
  });
}

test('the in-camera shelf shortcut does not override the next single-spine launch', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Synthetic camera uses canvas capture');
  await installCamera(page);
  await page.goto('./');
  await page.getByRole('link', { name: /Scan barcode/ }).click();
  const video = page.locator('video');
  await expect.poll(() => video.evaluate(el => (el as HTMLVideoElement).readyState)).toBeGreaterThanOrEqual(2);
  await expect(page.getByRole('radio', { name: /^Barcode:/ })).toHaveAttribute('aria-checked', 'true');
  const stream = await video.evaluateHandle(el => (el as HTMLVideoElement).srcObject);
  await page.getByRole('button', { name: 'Live shelf', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Expanded book scanner' });
  await expect(dialog).toBeVisible();
  expect(await video.evaluate((el, previous) => (el as HTMLVideoElement).srcObject === previous, stream)).toBe(true);
  await stream.dispose();
  await dialog.getByRole('button', { name: 'Exit expanded scanner' }).click();
  await page.getByRole('link', { name: /Read a spine/ }).click();
  await expect.poll(() => video.evaluate(el => (el as HTMLVideoElement).readyState)).toBeGreaterThanOrEqual(2);
  await expect(page.getByRole('radio', { name: /^Spine:/ })).toHaveAttribute('aria-checked', 'true');
  await expect(dialog).toHaveCount(0);
});

test('live shelf starts in one tap and releases the camera on exit', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Synthetic camera uses canvas capture');
  await installCamera(page);
  await page.goto('./');
  await page.getByRole('link', { name: /Live shelf.*Start scan/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Expanded book scanner' });
  await expect(dialog.getByRole('button', { name: 'Scan shelf' })).toBeInViewport();
  const video = dialog.locator('video');
  await expect.poll(() => video.evaluate(el => (el as HTMLVideoElement).readyState)).toBeGreaterThanOrEqual(2);
  const track = await video.evaluateHandle(el => ((el as HTMLVideoElement).srcObject as MediaStream).getVideoTracks()[0]);
  await dialog.getByRole('button', { name: 'Exit expanded scanner' }).click();
  await expect(page.getByRole('heading', { name: 'Scan books' })).toBeVisible();
  await expect.poll(() => track.evaluate(item => item.readyState)).toBe('ended');
  await track.dispose();

  await page.getByRole('link', { name: 'View library' }).click();
  await page.getByRole('button', { name: 'Live shelf' }).click();
  await dialog.getByRole('button', { name: 'Exit expanded scanner' }).click();
  await expect(page.getByRole('heading', { name: 'Start your library' })).toBeVisible();
  await expect(page.locator('video')).toHaveCount(0);
});
