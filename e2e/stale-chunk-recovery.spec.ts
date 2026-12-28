import { expect, test } from '@playwright/test';
import { seedE2eLocalState, refreshSeedBook } from './helpers';

test.use({ serviceWorkers: 'block' });

for (const asset of ['JavaScript', 'CSS'] as const) {
  test(`a stale Wishlist ${asset} chunk reloads the app and preserves the local library`, async ({ page }) => {
    await seedE2eLocalState(page);
    // Seed only the first document. An erroneous storage clear on recovery
    // must not be hidden by the test re-creating the book after reload.
    await page.addInitScript((book) => {
      if (sessionStorage.getItem('stale-chunk-fixture-seeded')) return;
      sessionStorage.setItem('stale-chunk-fixture-seeded', '1');
      localStorage.setItem('spine-scanner-storage', JSON.stringify({
        state: { books: [book], shelves: [] }, version: 0,
      }));
    }, refreshSeedBook);

    let failures = 0;
    let persistentFailure = true;
    const pattern = asset === 'JavaScript'
      ? /\/assets\/WantToReadPage-[^/]+\.js(?:\?.*)?$/
      : /\/assets\/WantToReadPage-[^/]+\.css(?:\?.*)?$/;
    await page.route(pattern, async (route) => {
      if (persistentFailure) {
        failures += 1;
        // Reproduce the original HTML MIME failure or the new 404 stylesheet failure.
        await route.fulfill(asset === 'JavaScript'
          ? { status: 200, contentType: 'text/html', body: '<html>old chunk missing</html>' }
          : { status: 404, contentType: 'text/plain', body: 'old stylesheet missing' });
        return;
      }
      await route.continue();
    });

    await page.goto('want');
    // The first error triggers one automatic reload; if the file is still
    // missing, the second error must leave an actionable fallback, not loop.
    await expect.poll(() => failures, { timeout: 20_000 }).toBe(2);
    await expect(page.getByRole('button', { name: 'Reload app' })).toBeVisible({ timeout: 20_000 });
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('spine-scanner-storage') ?? '{}').state?.books?.[0]?.id))
      .toBe(refreshSeedBook.id);

    persistentFailure = false;
    await page.getByRole('button', { name: 'Reload app' }).click();
    await expect(page.getByRole('heading', { name: 'Want to read', exact: true })).toBeVisible({ timeout: 20_000 });
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('spine-scanner-storage') ?? '{}').state?.books?.[0]?.id))
      .toBe(refreshSeedBook.id);
  });
}
