import { expect, test } from '@playwright/test';

test('loads the dashboard and reaches the real API without console errors', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  page.on('pageerror', (error) => errors.push(error.message));

  await page.goto('/');

  await expect(page).toHaveTitle('Match centre | Krikbuzz Live');
  await expect(page.getByRole('heading', { level: 1, name: 'Match centre' })).toBeVisible();
  await expect(page.getByText('API online')).toBeVisible();
  expect(errors).toEqual([]);
});

test('serves the health endpoint through the web origin', async ({ request }) => {
  const response = await request.get('/api/health');

  expect(response.status()).toBe(200);
  expect(await response.text()).toBe('{"status":"ok"}');
});

test('shows the API as offline when it cannot be reached', async ({ page }) => {
  await page.route('**/api/health', (route) => route.abort());
  await page.goto('/');

  await expect(page.getByText('API offline')).toBeVisible();
});

test('navigates between pages', async ({ page, isMobile }) => {
  await page.goto('/');
  if (isMobile) await page.getByRole('button', { name: 'Open navigation' }).click();
  await page.getByRole('link', { name: 'Matches', exact: true }).click();

  await expect(page).toHaveURL('/matches');
  await expect(page.getByRole('heading', { level: 1, name: 'Matches' })).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('opens deep links and unknown addresses', async ({ page }) => {
  await page.goto('/matches');
  await expect(page.getByRole('heading', { level: 1, name: 'Matches' })).toBeVisible();

  await page.goto('/no-such-page');
  await expect(page.getByRole('heading', { level: 1, name: 'Page not found' })).toBeVisible();
  await page.getByRole('link', { name: 'Go to match centre' }).click();
  await expect(page).toHaveURL('/');
});

const PAGES = {
  '/': 'Match centre',
  '/matches': 'Matches',
  '/matches/demo': 'Coromandel Comets v Lakeside Lanterns',
  '/matches/unknown': 'Match not available',
  '/predictions': 'Predictions',
  '/ask': 'Ask the Match',
  '/login': 'Log in',
  '/signup': 'Create account',
  '/no-such-page': 'Page not found',
};

test('reaches every main page from the navigation', async ({ page, isMobile }) => {
  await page.goto('/');
  const nav = page.getByRole('navigation', { name: isMobile ? 'Quick access' : 'Main' });

  for (const name of ['Matches', 'Predictions', 'Ask the Match', 'Match centre']) {
    await nav.getByRole('link', { name }).click();
    await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
    await expect(nav.getByRole('link', { name })).toHaveAttribute('aria-current', 'page');
  }
});

test('keeps the search box in step with typing in the middle of a word', async ({ page }) => {
  await page.goto('/matches');
  const search = page.getByRole('searchbox');

  await search.pressSequentially('abcd');
  await search.press('ArrowLeft');
  await search.press('ArrowLeft');
  await search.pressSequentially('xyz');

  await expect(search).toHaveValue('abxyzcd');
  await expect(page).toHaveURL('/matches?search=abxyzcd');
});

test('fits every page from small phones to wide screens', async ({ page }) => {
  for (const [path, heading] of Object.entries(PAGES)) {
    await page.goto(path);
    // A page that failed to render would pass the measurement below.
    await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();

    for (const width of [320, 390, 600, 900, 1280, 1920]) {
      await page.setViewportSize({ width, height: 800 });
      const overflow = await page.evaluate<number>(
        'document.documentElement.scrollWidth - document.documentElement.clientWidth',
      );
      expect(overflow, `${path} at ${width}px`).toBe(0);
    }
  }
});

test('leaves the design preview out of the production build', async ({ page }) => {
  await page.goto('/preview');

  await expect(page.getByRole('heading', { level: 1, name: 'Page not found' })).toBeVisible();
});
