import { matchDetailSchema } from '@krikbuzz/shared';
import { expect, test, type Page } from '@playwright/test';

/**
 * The installable app: its manifest, its service worker, and the scorecard that a device saves
 * for when it is offline. The page and the API are the production builds; the browser is cut
 * off from the network with Playwright's offline mode.
 */

const SAVED_KEY = 'krikbuzz-live.offline-scorecards.v1';

/** Width and height of a PNG, from its IHDR chunk. */
const pngSize = (bytes: Buffer) => [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];

const isControlled = (page: Page) =>
  page.evaluate<boolean>('navigator.serviceWorker.controller !== null');

interface SavedCard {
  matchId: string;
  savedAt: string;
  lastSequence: number;
  home: string;
  away: string;
  innings: { runs: number; wickets: number; overs: string } | null;
}

const savedCards = async (page: Page) =>
  JSON.parse(
    (await page.evaluate<string | null>(`localStorage.getItem(${JSON.stringify(SAVED_KEY)})`)) ??
      '{}',
  ) as Record<string, SavedCard>;

test('links a valid web app manifest, with icons that exist', async ({ page, request }) => {
  await page.goto('/');
  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute(
    'href',
    '/manifest.webmanifest',
  );
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', '#101820');

  const response = await request.get('/manifest.webmanifest');
  expect(response.status()).toBe(200);
  const manifest = (await response.json()) as {
    icons: { src: string; sizes: string; type: string; purpose: string }[];
  };
  expect(manifest).toMatchObject({
    id: '/',
    name: 'Krikbuzz Live',
    short_name: 'Krikbuzz',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    theme_color: '#101820',
    background_color: '#101820',
  });
  expect(manifest.icons.map(({ sizes, purpose }) => `${sizes} ${purpose}`)).toEqual([
    '192x192 any',
    '512x512 any',
    '512x512 maskable',
  ]);
  for (const icon of manifest.icons) {
    const image = await request.get(icon.src);
    expect(image.headers()['content-type']).toBe('image/png');
    const [width, height] = pngSize(await image.body());
    expect(`${width}x${height}`).toBe(icon.sizes);
  }
});

test('registers a service worker that keeps the app shell, and nothing of the API', async ({
  page,
}) => {
  await page.goto('/');
  await expect.poll(() => isControlled(page), { timeout: 15_000 }).toBe(true);

  const cached = await page.evaluate<string[]>(`(async () => {
    const urls = [];
    for (const name of await caches.keys()) {
      const cache = await caches.open(name);
      for (const request of await cache.keys()) urls.push(new URL(request.url).pathname);
    }
    return urls;
  })()`);
  expect(cached).toEqual(expect.arrayContaining(['/index.html', '/manifest.webmanifest']));
  expect(cached.some((url) => url.startsWith('/assets/') && url.endsWith('.js'))).toBe(true);
  expect(cached.filter((url) => url.startsWith('/api') || url.startsWith('/ws'))).toEqual([]);
});

test('opens offline with the last saved scorecard, and goes live again when back online', async ({
  page,
  context,
}) => {
  // The scorecard the API gives, saved by the page as it arrives.
  const answer = page.waitForResponse(
    (response) => new URL(response.url()).pathname === '/api/matches/demo' && response.ok(),
  );
  await page.goto('/matches/demo');
  const loaded = matchDetailSchema.parse(await (await answer).json());
  const title = `${loaded.teams[0].name} v ${loaded.teams[1].name}`;
  await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
  await expect.poll(() => isControlled(page), { timeout: 15_000 }).toBe(true);
  await expect
    .poll(async () => (await savedCards(page))['demo']?.lastSequence ?? -1)
    .toBeGreaterThanOrEqual(loaded.lastSequence);
  const online = (await savedCards(page))['demo']!;
  // Only the public facts of the score are kept.
  expect(Object.keys(online).sort()).toEqual(
    [
      'away',
      'competition',
      'home',
      'innings',
      'lastSequence',
      'matchId',
      'result',
      'savedAt',
      'status',
    ].sort(),
  );

  await context.setOffline(true);
  await page.reload();
  // Read now that no ball can arrive any more: another test may be playing the match, and
  // the page saves each ball until the network goes.
  const saved = (await savedCards(page))['demo']!;
  expect(saved.lastSequence).toBeGreaterThanOrEqual(online.lastSequence);

  await expect(page.getByRole('status').filter({ hasText: 'OFFLINE' })).toBeVisible();
  const card = page.getByRole('region', { name: `Saved scorecard: ${title}` });
  await expect(card).toBeVisible();
  await expect(card).toContainText('Saved copy · not live');
  await expect(card).toContainText('may be out of date');
  await expect(card.locator('time')).toHaveAttribute('datetime', saved.savedAt);
  if (saved.innings) {
    const { runs, wickets } = saved.innings;
    // As on a scorecard: a side that is all out has no wickets beside its runs.
    await expect(
      card.getByText(wickets === 10 ? `${runs}` : `${runs}/${wickets}`, { exact: true }),
    ).toBeVisible();
    await expect(card).toContainText(saved.innings.overs);
  } else {
    await expect(card).toContainText('No ball had been bowled when this copy was saved.');
  }
  // Nothing says live: not the page, nor the header with its count of live matches.
  await expect(page.getByRole('main').getByText(/^live$/i)).toHaveCount(0);
  await expect(page.getByText(/\d+ live match/)).toHaveCount(0);
  // The browser really is offline: a request that the service worker leaves alone fails.
  expect(
    await page.evaluate<boolean>(
      `fetch('/api/health?offline-check').then(() => true, () => false)`,
    ),
  ).toBe(false);

  await context.setOffline(false);

  // Fresh data from the API takes the place of the saved copy, and live updates start again.
  await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible({
    timeout: 20_000,
  });
  await expect(card).toHaveCount(0);
  await expect(page.getByText('OFFLINE', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('status', { name: 'Live updates' })).toHaveText('Connected', {
    timeout: 20_000,
  });
  // And the copy on the device is the one just fetched, never the older one.
  await expect
    .poll(async () => Date.parse((await savedCards(page))['demo']?.savedAt ?? ''))
    .toBeGreaterThan(Date.parse(saved.savedAt));
  expect((await savedCards(page))['demo']!.lastSequence).toBeGreaterThanOrEqual(saved.lastSequence);
});
