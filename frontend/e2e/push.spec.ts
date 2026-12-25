import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';

/**
 * Wicket alerts between a real browser, its service worker and the real API. The test browser
 * has no push service to subscribe with, so `PushManager` is replaced by a stand-in that gives
 * a subscription of the shape browsers give; everything else is real: the permission, the
 * service worker, the API that stores the subscription, and the notification the service
 * worker shows for a push message, delivered through the DevTools protocol.
 */

/**
 * Chromium itself, in its new headless mode: the headless shell that the other browser tests use
 * has no notifications, and says that they are blocked whatever permission is granted.
 */
test.use({ channel: 'chromium' });

const TOKEN_KEY = 'krikbuzz-live.token';
const ORIGIN = 'http://localhost:4173';

/** Runs in the page before its own scripts. A string: the e2e project has no DOM types. */
const PUSH_STAND_IN = `(() => {
  const KEY = 'push-stand-in';
  const make = (stored) => ({
    endpoint: stored.endpoint,
    expirationTime: null,
    options: { applicationServerKey: new Uint8Array(stored.key).buffer, userVisibleOnly: true },
    toJSON: () => ({ endpoint: stored.endpoint, expirationTime: null, keys: stored.keys }),
    unsubscribe: async () => { sessionStorage.removeItem(KEY); return true; },
  });
  PushManager.prototype.getSubscription = async function () {
    const stored = sessionStorage.getItem(KEY);
    return stored ? make(JSON.parse(stored)) : null;
  };
  PushManager.prototype.subscribe = async function (options) {
    const random = (length) =>
      btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(length))))
        .replace(/\\+/g, '-').replace(/\\//g, '_').replace(/=+$/, '');
    const point = new Uint8Array(65);
    point[0] = 4;
    point.set(crypto.getRandomValues(new Uint8Array(64)), 1);
    const stored = {
      endpoint: 'https://fcm.googleapis.com/fcm/send/e2e-' + crypto.randomUUID(),
      key: [...new Uint8Array(options.applicationServerKey)],
      keys: {
        p256dh: btoa(String.fromCharCode(...point)).replace(/\\+/g, '-').replace(/\\//g, '_').replace(/=+$/, ''),
        auth: random(16),
      },
    };
    sessionStorage.setItem(KEY, JSON.stringify(stored));
    return make(stored);
  };
})();`;

async function signUp(page: Page): Promise<string> {
  const response = await page.request.post('/api/auth/signup', {
    data: {
      name: 'Ravi Menon',
      email: `alerts-${randomUUID()}@example.com`,
      password: randomUUID(),
    },
  });
  expect(response.status()).toBe(201);
  return ((await response.json()) as { token: string }).token;
}

async function openAlerts(page: Page) {
  await page.getByRole('button', { name: 'Notifications' }).click();
  const panel = page.getByRole('dialog', { name: 'Notifications' });
  await expect(panel.getByRole('heading', { name: 'Wicket alerts' })).toBeVisible();
  return panel;
}

test('a fan turns wicket alerts on and off, and the API stores and removes the browser', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['notifications'], { origin: ORIGIN });
  const token = await signUp(page);
  await page.addInitScript(PUSH_STAND_IN);
  await page.addInitScript(([key, value]) => localStorage.setItem(key, value), [
    TOKEN_KEY,
    token,
  ] as const);
  await page.goto('/matches/demo');
  await expect
    .poll(() => page.evaluate<boolean>('navigator.serviceWorker.controller !== null'), {
      timeout: 15_000,
    })
    .toBe(true);

  const panel = await openAlerts(page);
  await expect(panel).toContainText('Coromandel Comets v Lakeside Lanterns');
  const alerts = panel.getByRole('switch', { name: 'Wicket alerts on this device' });
  await expect(alerts).toBeEnabled();
  await expect(alerts).not.toBeChecked();

  const stored = page.waitForResponse(
    (response) =>
      response.request().method() === 'POST' &&
      new URL(response.url()).pathname === '/api/matches/demo/push-subscriptions',
  );
  await alerts.click();
  const response = await stored;
  expect(response.status()).toBe(201);
  expect(await response.json()).toEqual({ matchId: 'demo', subscribed: true });
  const sent = response.request().postDataJSON() as { endpoint: string; keys: object };
  expect(sent.endpoint).toMatch(/^https:\/\/fcm\.googleapis\.com\/fcm\/send\/e2e-/);
  await expect(panel).toContainText('Wicket alerts are on.');
  await expect(alerts).toBeChecked();

  // Still on after a reload, and the server hears of the subscription again.
  await page.reload();
  const again = await openAlerts(page);
  await expect(again.getByRole('switch', { name: 'Wicket alerts on this device' })).toBeChecked();

  const removed = page.waitForResponse(
    (each) =>
      each.request().method() === 'DELETE' &&
      new URL(each.url()).pathname === '/api/matches/demo/push-subscriptions',
  );
  await again.getByRole('switch', { name: 'Wicket alerts on this device' }).click();
  expect((await removed).status()).toBe(204);
  await expect(again).toContainText('Wicket alerts are off on this device.');
  await expect(
    again.getByRole('switch', { name: 'Wicket alerts on this device' }),
  ).not.toBeChecked();
});

test('the service worker shows a wicket alert, once, leading to its match', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['notifications'], { origin: ORIGIN });
  await page.goto('/');
  await expect
    .poll(() => page.evaluate<boolean>('navigator.serviceWorker.controller !== null'), {
      timeout: 15_000,
    })
    .toBe(true);
  const cdp = await context.newCDPSession(page);
  const registrationId = new Promise<string>((resolve) => {
    cdp.on('ServiceWorker.workerRegistrationUpdated', ({ registrations }) => {
      const ours = registrations.find(
        (registration) => registration.scopeURL === `${ORIGIN}/` && !registration.isDeleted,
      );
      if (ours) resolve(ours.registrationId);
    });
  });
  await cdp.send('ServiceWorker.enable');
  const alert = {
    type: 'wicket',
    matchId: 'demo',
    sequence: 4242,
    title: 'Wicket! CC 87/3',
    body: 'A Batter b Bowler. Coromandel Comets are 87/3 after 9.4 overs.',
  };

  // The same message twice, as a push service may deliver it: one notification.
  for (let delivery = 0; delivery < 2; delivery += 1) {
    await cdp.send('ServiceWorker.deliverPushMessage', {
      origin: ORIGIN,
      registrationId: await registrationId,
      data: JSON.stringify(alert),
    });
  }

  const shown = () =>
    page.evaluate<{ title: string; body: string; tag: string; data: unknown }[]>(`
      navigator.serviceWorker.ready
        .then((registration) => registration.getNotifications())
        .then((all) => all.map(({ title, body, tag, data }) => ({ title, body, tag, data })))
    `);
  await expect.poll(shown).toEqual([
    {
      title: alert.title,
      body: alert.body,
      tag: 'wicket-demo-4242',
      data: { url: '/matches/demo' },
    },
  ]);
});
