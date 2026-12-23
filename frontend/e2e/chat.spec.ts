import { randomUUID } from 'node:crypto';
import { chatPageSchema } from '@krikbuzz/shared';
import {
  expect,
  test as base,
  type APIRequestContext,
  type Browser,
  type BrowserContext,
  type Page,
  type WebSocketRoute,
} from '@playwright/test';

/**
 * The fan chat between real browsers and the real API. The API that the tests start decides
 * by marker words instead of asking Groq: see backend/test/e2e/api-server.js.
 */
const BLOCKED_WORD = 'BLOCKME';
const OUTAGE_WORD = 'OUTAGE';
const TOKEN_KEY = 'krikbuzz-live.token';

interface Fan {
  name: string;
  token: string;
}

async function signUp(request: APIRequestContext, name: string): Promise<Fan> {
  const data = { name, email: `chat-${randomUUID()}@example.com`, password: randomUUID() };
  const response = await request.post('/api/auth/signup', { data });
  expect(response.status()).toBe(201);
  const { token } = (await response.json()) as { token: string };
  return { name, token };
}

interface Fans {
  /** Posts at most four messages over all the tests, below the limit of five. */
  asha: Fan;
  /** Runs into the rate limit. */
  rohan: Fan;
  /** Posts from somewhere else. */
  arjun: Fan;
}

/**
 * Three fans for all the tests of a browser. Sign-ups are limited for each address, and every
 * browser test comes from the same one.
 */
const test = base.extend<object, { fans: Fans }>({
  fans: [
    async ({ playwright }, use) => {
      const request = await playwright.request.newContext({ baseURL: 'http://localhost:4173' });
      await use({
        asha: await signUp(request, 'Asha Rao'),
        rohan: await signUp(request, 'Rohan Das'),
        arjun: await signUp(request, 'Arjun Shah'),
      });
      await request.dispose();
    },
    { scope: 'worker' },
  ],
});

const logIn = (context: BrowserContext, fan: Fan) =>
  context.addInitScript(([key, token]) => localStorage.setItem(key, token), [
    TOKEN_KEY,
    fan.token,
  ] as const);

/** Somebody else, in a browser of their own: a visitor. */
const browseElsewhere = (browser: Browser, page: Page): Promise<BrowserContext> =>
  browser.newContext({
    viewport: page.viewportSize() ?? undefined,
    baseURL: 'http://localhost:4173',
  });

async function openChat(page: Page) {
  await page.goto('/matches/demo');
  await page.getByRole('button', { name: /^Fan chat/ }).click();
  const chat = page.getByRole('region', { name: 'Fan chat' });
  await expect(chat.getByRole('log', { name: 'Messages' })).toBeVisible();
  return chat;
}

async function post(page: Page, text: string) {
  const field = page.getByRole('textbox', { name: 'Your message' });
  await field.fill(text);
  await field.press('Enter');
}

const chatTexts = async (request: APIRequestContext) =>
  chatPageSchema
    .parse(await (await request.get('/api/matches/demo/chat?limit=100')).json())
    .messages.map(({ text }) => text);

test('a fan posts, and a visitor elsewhere sees it at once, with the name and the time', async ({
  browser,
  page,
  fans,
}) => {
  const fan = fans.asha;
  const text = `What a cover drive ${randomUUID().slice(0, 8)}`;
  const visitorContext = await browseElsewhere(browser, page);
  const visitor = await visitorContext.newPage();
  const visitorChat = await openChat(visitor);
  await expect(visitorChat.getByRole('link', { name: 'Log in' })).toBeVisible();
  await expect(visitorChat.getByRole('textbox')).toHaveCount(0);

  await logIn(page.context(), fan);
  const fanChat = await openChat(page);
  await post(page, text);

  const own = fanChat.getByRole('listitem').filter({ hasText: text });
  await expect(own).toContainText('You');
  await expect(page.getByRole('textbox', { name: 'Your message' })).toHaveValue('');
  const seen = visitorChat.getByRole('listitem').filter({ hasText: text });
  await expect(seen).toBeVisible();
  await expect(seen).toContainText('Asha Rao');
  await expect(seen.locator('time')).toHaveAttribute('datetime', /^\d{4}-\d\d-\d\dT/);
  await visitorContext.close();
});

test('a message that the moderator turns down is refused, and nobody sees it', async ({
  page,
  request,
  fans,
}) => {
  const fan = fans.asha;
  const text = `${BLOCKED_WORD} you are all useless ${randomUUID().slice(0, 8)}`;
  await logIn(page.context(), fan);
  const fanPage = page;
  const chat = await openChat(fanPage);

  const answer = fanPage.waitForResponse(
    (response) =>
      response.url().endsWith('/api/matches/demo/chat') && response.request().method() === 'POST',
  );
  await post(fanPage, text);

  expect((await answer).status()).toBe(422);
  await expect(chat.getByRole('alert')).toContainText('This message can’t be posted.');
  await expect(fanPage.getByRole('textbox', { name: 'Your message' })).toHaveValue(text);
  await expect(chat.getByRole('listitem').filter({ hasText: text })).toHaveCount(0);
  expect(await chatTexts(request)).not.toContain(text);
});

test('nothing is posted while the moderator cannot be reached', async ({ page, request, fans }) => {
  const fan = fans.asha;
  const text = `${OUTAGE_WORD} anyone there ${randomUUID().slice(0, 8)}`;
  await logIn(page.context(), fan);
  const fanPage = page;
  const chat = await openChat(fanPage);

  await post(fanPage, text);

  await expect(chat.getByRole('alert')).toContainText(
    'Messages can’t be checked right now, so none are posted.',
  );
  expect(await chatTexts(request)).not.toContain(text);
});

test('the sixth message in ten seconds waits, and the page counts down', async ({ page, fans }) => {
  const fan = fans.rohan;
  const run = randomUUID().slice(0, 8);
  await logIn(page.context(), fan);
  const fanPage = page;
  const chat = await openChat(fanPage);

  for (let count = 1; count <= 5; count += 1) {
    await post(fanPage, `Quick message ${count} ${run}`);
    await expect(
      chat.getByRole('listitem').filter({ hasText: `Quick message ${count} ${run}` }),
    ).toBeVisible();
  }
  await post(fanPage, `Quick message 6 ${run}`);

  await expect(chat.getByRole('alert')).toContainText('You can post 5 messages every 10 seconds.');
  await expect(
    chat.getByRole('button', { name: /^Send message, possible in \d+ s$/ }),
  ).toBeDisabled();
  await expect(chat.getByRole('button', { name: 'Send message' })).toBeEnabled({ timeout: 12_000 });
  await post(fanPage, `Quick message 6 ${run}`);
  await expect(
    chat.getByRole('listitem').filter({ hasText: `Quick message 6 ${run}` }),
  ).toBeVisible();
});

test('messages posted while the connection was down arrive over it when it is back', async ({
  page,
  request,
  fans,
}) => {
  const [reader, writer] = [fans.asha, fans.arjun];
  const text = `Posted while you were away ${randomUUID().slice(0, 8)}`;
  // The live connection goes through here, so that the test can break it.
  let isDown = false;
  let connection: WebSocketRoute | undefined;
  const addresses: URL[] = [];
  await page.routeWebSocket(/\/ws\//, (ws) => {
    addresses.push(new URL(ws.url()));
    if (isDown) {
      void ws.close();
      return;
    }
    connection = ws;
    ws.connectToServer();
  });
  await logIn(page.context(), reader);
  const chat = await openChat(page);
  const status = chat.getByRole('status', { name: 'Chat connection' });
  await expect(status).toContainText('Live');
  const known = chatPageSchema.parse(
    await (await request.get('/api/matches/demo/chat?limit=1')).json(),
  ).lastSequence;

  // The API is out of reach too, so the message can only come over the connection.
  await page.route(
    (url) => url.pathname === '/api/matches/demo/chat',
    (route) => (route.request().method() === 'GET' ? route.abort() : route.continue()),
  );
  isDown = true;
  await connection!.close();
  await expect(status).toContainText('Reconnecting');
  const posted = await request.post('/api/matches/demo/chat', {
    headers: { Authorization: `Bearer ${writer.token}` },
    data: { text },
  });
  expect(posted.status()).toBe(201);
  isDown = false;

  await expect(chat.getByRole('listitem').filter({ hasText: text })).toHaveCount(1, {
    timeout: 15_000,
  });
  await expect(status).toContainText('Live');
  // It asked for the messages after the last one it had.
  const chatSince = Number(addresses.at(-1)!.searchParams.get('chatSince'));
  expect(chatSince).toBeGreaterThanOrEqual(known);
  expect(chatSince).toBeLessThan(((await posted.json()) as { sequence: number }).sequence);
});

test('works with the keyboard alone', async ({ page, fans }, testInfo) => {
  const fan = fans.asha;
  const text = `Typed without a mouse ${randomUUID().slice(0, 8)}`;
  await logIn(page.context(), fan);
  const fanPage = page;
  await fanPage.goto('/matches/demo');
  const button = fanPage.getByRole('button', { name: /^Fan chat/ });

  await button.focus();
  await fanPage.keyboard.press('Enter');
  const chat = fanPage.getByRole('region', { name: 'Fan chat' });
  await expect(chat).toBeVisible();
  if (testInfo.project.name === 'desktop') {
    await expect(chat.getByRole('heading', { name: 'Fan chat' })).toBeFocused();
  }
  const field = chat.getByRole('textbox', { name: 'Your message' });
  // Tabs through whatever comes first, as a keyboard user would, up to the field.
  for (let presses = 0; presses < 10; presses += 1) {
    const isOnField = await fanPage.evaluate<boolean>(
      'document.activeElement?.getAttribute("aria-label") === "Your message"',
    );
    if (isOnField) break;
    await fanPage.keyboard.press('Tab');
  }
  await expect(field).toBeFocused();
  await fanPage.keyboard.type(text);
  await fanPage.keyboard.press('Enter');
  await expect(chat.getByRole('listitem').filter({ hasText: text })).toBeVisible();

  await fanPage.keyboard.press('Escape');
  await expect(chat).toBeHidden();
  await expect(button).toBeFocused();
});

test('keeps the score in sight while the chat is open', async ({ page }, testInfo) => {
  await page.goto('/matches/demo');
  await page.getByRole('button', { name: /^Fan chat/ }).click();
  const chat = page.getByRole('region', { name: 'Fan chat' });

  await expect(chat.getByRole('group', { name: 'Score' })).toBeInViewport();
  await expect(chat.getByRole('link', { name: 'Log in' })).toBeInViewport();
  if (testInfo.project.name === 'desktop') {
    // Beside the page, which stays where it is.
    await expect(page.getByRole('heading', { level: 1 })).toBeInViewport();
    const box = await chat.boundingBox();
    // 400 pixels, less the line that sets it apart.
    expect(Math.round(box!.width)).toBeGreaterThanOrEqual(399);
    expect(Math.round(box!.width)).toBeLessThanOrEqual(400);
  } else {
    // A sheet over the page, as wide as the screen.
    await expect(page.getByRole('dialog', { name: 'Fan chat' })).toBeVisible();
    const box = await chat.boundingBox();
    expect(box?.width).toBe(page.viewportSize()?.width);
  }
  const overflow = await page.evaluate<number>(
    'document.documentElement.scrollWidth - document.documentElement.clientWidth',
  );
  expect(overflow).toBe(0);
});
