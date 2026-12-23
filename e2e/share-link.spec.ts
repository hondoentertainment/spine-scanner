import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { seedE2eLocalState } from './helpers';

type StoredShare = {
  userId: string;
  slug: string;
  target: string;
  shelfId: string | null;
  title: string;
  books: Array<{ title: string; author: string; coverImg: string; hideFromShare?: boolean }>;
  revokedAt: string | null;
};

function installShareRoutes(context: BrowserContext, records: StoredShare[]) {
  return context.route(/\/__e2e\/shares/, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const json = (status: number, body: unknown) => route.fulfill({
      status,
      contentType: 'application/json',
      body: JSON.stringify(body),
    });

    if (request.method() === 'GET' && url.pathname.endsWith('/active')) {
      const match = records.find((row) => (
        row.revokedAt === null
        && row.userId === url.searchParams.get('userId')
        && row.target === url.searchParams.get('target')
        && (row.shelfId ?? '') === (url.searchParams.get('shelfId') ?? '')
      ));
      return match ? json(200, { slug: match.slug }) : json(404, {});
    }

    if (request.method() === 'POST' && url.pathname.endsWith('/revoke')) {
      const body = request.postDataJSON() as { userId?: string; slug?: string };
      const match = records.find((row) => row.userId === body.userId && row.slug === body.slug && row.revokedAt === null);
      if (match) match.revokedAt = new Date().toISOString();
      return json(200, { ok: true });
    }

    if (request.method() === 'POST' && url.pathname.endsWith('/revoke-all')) {
      const body = request.postDataJSON() as { userId?: string };
      const revokedAt = new Date().toISOString();
      for (const row of records) {
        if (row.userId === body.userId && row.revokedAt === null) row.revokedAt = revokedAt;
      }
      return json(200, { ok: true });
    }

    if (request.method() === 'POST' && url.pathname.endsWith('/books')) {
      const body = request.postDataJSON() as {
        userId?: string;
        target?: string;
        shelfId?: string | null;
        books?: StoredShare['books'];
      };
      for (const row of records) {
        if (
          row.revokedAt === null
          && row.userId === body.userId
          && row.target === body.target
          && (row.shelfId ?? '') === (body.shelfId ?? '')
        ) {
          row.books = (body.books ?? []).map((book) => ({
            title: book.title,
            author: book.author,
            coverImg: book.coverImg,
            ...(book.hideFromShare ? { hideFromShare: true } : {}),
          }));
        }
      }
      return json(200, { ok: true });
    }

    if (request.method() === 'POST' && url.pathname === '/__e2e/shares') {
      const body = request.postDataJSON() as StoredShare;
      const serialized = JSON.stringify(body);
      expect(serialized).not.toContain('E2E_PRIVATE_NOTE');
      expect(serialized).not.toContain('E2E_PRIVATE_BORROWER');
      expect(serialized).not.toContain('E2E_OTHER_NOTE');
      const active = records.find((row) => (
        row.revokedAt === null
        && row.userId === body.userId
        && row.target === body.target
        && (row.shelfId ?? '') === (body.shelfId ?? '')
      ));
      if (active) return json(200, { slug: active.slug });
      records.push({
        userId: body.userId,
        slug: body.slug,
        target: body.target,
        shelfId: body.shelfId ?? null,
        title: body.title,
        books: (body.books ?? []).map((book) => ({
          title: book.title,
          author: book.author,
          coverImg: book.coverImg,
          ...(book.hideFromShare ? { hideFromShare: true } : {}),
        })),
        revokedAt: null,
      });
      return json(200, { slug: body.slug });
    }

    const publicSlug = url.pathname.match(/\/public\/([0-9a-f]{32})$/)?.[1];
    if (request.method() === 'GET' && publicSlug) {
      const match = records.find((row) => row.slug === publicSlug && row.revokedAt === null);
      if (!match) return json(200, { found: false });
      return json(200, {
        found: true,
        kind: match.target,
        title: match.title,
        books: match.books.filter((book) => !book.hideFromShare).map((book) => ({
          title: book.title,
          author: book.author,
          coverImg: book.coverImg,
        })),
      });
    }

    return json(404, {});
  });
}

async function seedOwner(page: Page) {
  await seedE2eLocalState(page);
  await page.addInitScript(() => {
    window.__SPINE_E2E_AUTH__ = {
      id: '11111111-1111-4111-8111-111111111111',
      email: 'owner@example.com',
      name: 'Owner',
    };
    localStorage.setItem('spine-scanner-storage', JSON.stringify({
      state: {
        books: [
          {
            id: 'dune',
            isbn: '9780441172719',
            title: 'Dune',
            author: 'Frank Herbert',
            pageCount: 412,
            amazonLink: '',
            coverImg: 'https://covers.example/dune.jpg',
            status: 'read',
            notes: 'E2E_PRIVATE_NOTE',
            dateAdded: '2026-01-01T00:00:00.000Z',
            shelfIds: ['sf'],
            loan: { borrowerName: 'E2E_PRIVATE_BORROWER', lentAt: '2026-01-02T00:00:00.000Z' },
          },
          {
            id: 'hidden',
            isbn: '9780553283686',
            title: 'Not Shared Title',
            author: 'Hidden Author',
            pageCount: 480,
            amazonLink: '',
            coverImg: '',
            status: 'read',
            notes: 'E2E_OTHER_NOTE',
            dateAdded: '2026-01-03T00:00:00.000Z',
            shelfIds: [],
          },
        ],
        shelves: [{ id: 'sf', name: 'Sci-Fi', color: '#6366f1' }],
      },
      version: 0,
    }));
  });
}

test('owner creates a shelf link, a logged-out viewer opens it, and revoke hides it', async ({ browser }) => {
  const records: StoredShare[] = [];
  const ownerContext = await browser.newContext();
  const guestContext = await browser.newContext();
  await installShareRoutes(ownerContext, records);
  await installShareRoutes(guestContext, records);
  const owner = await ownerContext.newPage();
  await seedOwner(owner);

  await owner.goto('./library');
  await owner.getByRole('tab', { name: 'Shelves' }).click();
  await owner.getByRole('button', { name: 'Share shelf Sci-Fi' }).click();
  await owner.getByRole('button', { name: 'Create public link' }).click();
  const shareUrl = await owner.getByLabel('Share link').inputValue();
  expect(shareUrl).toMatch(/\/s\/[0-9a-f]{32}$/);

  const guest = await guestContext.newPage();
  await seedE2eLocalState(guest);
  await guest.goto(shareUrl);
  await expect(guest.getByRole('heading', { level: 1, name: 'Sci-Fi' })).toBeVisible();
  await expect(guest.getByRole('heading', { name: 'Dune' })).toBeVisible();
  await expect(guest.getByText('Frank Herbert')).toBeVisible();
  await expect(guest.getByRole('link', { name: 'Try Spine Scanner' })).toBeVisible();
  await expect(guest.getByText('E2E_PRIVATE_NOTE')).toHaveCount(0);
  await expect(guest.getByText('E2E_PRIVATE_BORROWER')).toHaveCount(0);
  await expect(guest.getByText('Not Shared Title')).toHaveCount(0);
  await expect(guest.getByRole('button', { name: /sign out/i })).toHaveCount(0);

  await owner.getByRole('switch', { name: 'Hide Dune from shared links' }).click();
  await expect(owner.getByText(/Dune is hidden from shared links/)).toBeVisible();
  await guest.reload();
  await expect(guest.getByRole('heading', { name: 'Dune' })).toHaveCount(0);
  await expect(guest.getByText('Nothing is on this list yet.')).toBeVisible();

  await owner.getByRole('button', { name: 'Revoke link' }).click();
  await expect(owner.getByText(/Link revoked/)).toBeVisible();
  await guest.reload();
  await expect(guest.getByRole('heading', { level: 1, name: 'This link is no longer available' })).toBeVisible();
  await expect(guest.getByRole('heading', { name: 'Dune' })).toHaveCount(0);

  await ownerContext.close();
  await guestContext.close();
});

test('search adds a book to the want-to-read list and moving it puts it in the library', async ({ browser }) => {
  const context = await browser.newContext({ serviceWorkers: 'block' });
  const page = await context.newPage();
  await seedE2eLocalState(page);
  await page.route(/openlibrary\.org|googleapis\.com/, (route) => {
    const url = route.request().url();
    const body = url.includes('openlibrary.org')
      ? { docs: [{ title: 'Dune Messiah', author_name: ['Frank Herbert'], isbn: ['9780441013593'], cover_i: 10, number_of_pages_median: 336 }] }
      : { items: [] };
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(body),
    });
  });

  await page.goto('./want');
  await page.getByLabel('Search by title').fill('Dune Messiah');
  await page.getByRole('button', { name: 'Search books' }).click();
  await page.getByRole('button', { name: 'Add Dune Messiah', exact: true }).click();
  await expect(page.getByText('Added Dune Messiah to your want-to-read list.')).toBeVisible();
  await page.getByRole('button', { name: 'Move Dune Messiah into your library' }).click();
  await expect(page.getByText('Moved Dune Messiah into your library.')).toBeVisible();

  await page.goto('./library');
  await expect(page.getByRole('button', { name: /Dune Messiah/ }).first()).toBeVisible();
  await context.close();
});
