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

/**
 * The elements that reach past the right edge of the window, to say in a failure which ones
 * make the page wider than the screen. Those inside an element that clips them do not count.
 * A string, like the measurement itself, as these tests are not compiled for the browser.
 */
const TOO_WIDE = `(() => {
  const width = document.documentElement.clientWidth;
  const isClipped = (element) => {
    for (let parent = element.parentElement; parent; parent = parent.parentElement) {
      if (getComputedStyle(parent).overflowX !== 'visible' &&
          parent.getBoundingClientRect().right <= width) return true;
    }
    return false;
  };
  return [...document.body.querySelectorAll('*')]
    .filter((element) => element.getBoundingClientRect().right > width + 0.5)
    .filter((element) => !isClipped(element))
    .slice(0, 10)
    .map((element) => {
      const { left, right } = element.getBoundingClientRect();
      const name = (element.getAttribute('aria-label') ?? element.textContent ?? '').trim();
      return '<' + element.tagName.toLowerCase() + '> from ' + Math.round(left) + ' to ' +
        Math.round(right) + ' px: "' + name.slice(0, 60) + '"';
    });
})()`;

// Each width is a fresh load of the page. Headless Chromium can keep the media queries of the
// old width for a page that is resized just after it renders, and measure a layout that no
// width would give.
for (const [path, heading] of Object.entries(PAGES)) {
  test(`fits ${path} from small phones to wide screens`, async ({ page }) => {
    for (const width of [320, 390, 600, 900, 1280, 1920]) {
      await page.setViewportSize({ width, height: 800 });
      await page.goto(path);
      // A page that failed to render would pass the measurement below.
      await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();

      const overflow = await page.evaluate<number>(
        'document.documentElement.scrollWidth - document.documentElement.clientWidth',
      );
      const culprits = overflow === 0 ? [] : await page.evaluate<string[]>(TOO_WIDE);
      expect(overflow, `${path} at ${width}px\n${culprits.join('\n')}`).toBe(0);
    }
  });
}

const MAIN_PAGES = [
  ['Matches', '/matches'],
  ['Predictions', '/predictions'],
  ['Ask the Match', '/ask'],
  ['Match centre', '/'],
] as const;

test('moves between pages without loading the document again', async ({ page, isMobile }) => {
  let loads = 0;
  page.on('load', () => (loads += 1));
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: 'Match centre' })).toBeVisible();
  const nav = page.getByRole('navigation', { name: isMobile ? 'Quick access' : 'Main' });
  const header = page.getByRole('banner');
  const [navBox, headerBox] = [await nav.boundingBox(), await header.boundingBox()];

  for (const [name, path] of MAIN_PAGES) {
    await nav.getByRole('link', { name }).click();
    await expect(page).toHaveURL(path);
    await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
    await expect(page).toHaveTitle(`${name} | Krikbuzz Live`);
    await expect(nav.getByRole('link', { name })).toHaveAttribute('aria-current', 'page');
    await expect(nav.locator('a[aria-current="page"]')).toHaveCount(1);
    // The navigation and the header stay where they were.
    expect(await nav.boundingBox()).toEqual(navBox);
    expect(await header.boundingBox()).toEqual(headerBox);
  }
  expect(loads).toBe(1);
});

test('goes back and forward through the pages, and reloads the one it is on', async ({
  page,
  isMobile,
}) => {
  let loads = 0;
  page.on('load', () => (loads += 1));
  await page.goto('/');
  const nav = page.getByRole('navigation', { name: isMobile ? 'Quick access' : 'Main' });
  for (const [name] of MAIN_PAGES.slice(0, 3)) {
    await nav.getByRole('link', { name }).click();
    await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
  }
  const shows = async (name: string, path: string) => {
    await expect(page).toHaveURL(path);
    await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
    await expect(nav.getByRole('link', { name })).toHaveAttribute('aria-current', 'page');
    await expect(nav.locator('a[aria-current="page"]')).toHaveCount(1);
  };

  await page.goBack();
  await shows('Predictions', '/predictions');
  await page.goBack();
  await shows('Matches', '/matches');
  await page.goForward();
  await shows('Predictions', '/predictions');
  expect(loads).toBe(1);

  await page.reload();
  await shows('Predictions', '/predictions');
  expect(loads).toBe(2);
  await page.goBack();
  await shows('Matches', '/matches');
});

test('opens a match from its address, and again when it is reloaded', async ({ page }) => {
  const heading = page.getByRole('heading', {
    level: 1,
    name: 'Coromandel Comets v Lakeside Lanterns',
  });
  await page.goto('/matches/demo');
  await expect(heading).toBeVisible();
  await page.reload();
  await expect(heading).toBeVisible();

  await page.getByRole('link', { name: 'Krikbuzz Live' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Match centre' })).toBeVisible();
  await page.goBack();
  await expect(heading).toBeVisible();
});

// The tab bar and the menu are there below 900 px, on a desktop browser too.
for (const width of [320, 390]) {
  test(`keeps the tab bar steady at ${width}px while the pages change`, async ({ page }) => {
    await page.setViewportSize({ width, height: 700 });
    await page.goto('/');
    const tabs = page.getByRole('navigation', { name: 'Quick access' });
    await expect(tabs).toBeVisible();
    const box = await tabs.boundingBox();
    expect(box!.y + box!.height).toBe(700);

    for (const [name, path] of MAIN_PAGES) {
      await tabs.getByRole('link', { name }).click();
      await expect(page).toHaveURL(path);
      await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
      await expect(tabs.getByRole('link', { name })).toHaveAttribute('aria-current', 'page');
      expect(await tabs.boundingBox()).toEqual(box);
      const overflow = await page.evaluate<number>(
        'document.documentElement.scrollWidth - document.documentElement.clientWidth',
      );
      const culprits = overflow === 0 ? [] : await page.evaluate<string[]>(TOO_WIDE);
      expect(overflow, `${path} at ${width}px\n${culprits.join('\n')}`).toBe(0);
    }
  });
}

test('closes the menu when Back changes the page behind it', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 700 });
  await page.goto('/matches');
  await page
    .getByRole('navigation', { name: 'Quick access' })
    .getByRole('link', { name: 'Ask the Match' })
    .click();
  await expect(page.getByRole('heading', { level: 1, name: 'Ask the Match' })).toBeVisible();

  await page.getByRole('button', { name: 'Open navigation' }).click();
  const menu = page.getByRole('dialog');
  await expect(menu.locator('a[aria-current="page"]')).toHaveAccessibleName('Ask the Match');
  await page.goBack();

  await expect(menu).toHaveCount(0);
  await expect(page.getByRole('heading', { level: 1, name: 'Matches' })).toBeVisible();
});

test('leaves the design preview out of the production build', async ({ page }) => {
  await page.goto('/preview');

  await expect(page.getByRole('heading', { level: 1, name: 'Page not found' })).toBeVisible();
});
