import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  devices,
  expect,
  test,
  type APIRequestContext,
  type WebSocketRoute,
} from '@playwright/test';
import {
  inningsAiSummarySchema,
  liveMessageSchema,
  matchDetailSchema,
  type InningsAiSummary,
  type LiveMessage,
} from '@krikbuzz/shared';
import { testDatabaseUrl } from './test-database';

/**
 * Runs with playwright.summary.config.ts, against an API that bowls a ball every 20
 * milliseconds and writes summaries with a scripted model that takes four seconds.
 */
const PASSWORD = 'correct horse battery';
const BACKEND = fileURLToPath(new URL('../../backend', import.meta.url));

/** Signs up, and then does what `npm run user:set-role` does. */
async function createAdmin(request: APIRequestContext) {
  const email = `summary-admin-${Date.now()}@example.com`;
  const data = { email, password: PASSWORD, name: 'Summary Admin' };
  const response = await request.post('/api/auth/signup', { data });
  expect(response.status()).toBe(201);
  execFileSync(process.execPath, ['dist/cli/set-user-role.js', email, 'admin'], {
    cwd: BACKEND,
    env: { ...process.env, DATABASE_URL: testDatabaseUrl(), DATABASE_SSL: 'false' },
  });
  const { token } = (await response.json()) as { token: string };
  return { Authorization: `Bearer ${token}` };
}

const readMatch = async (request: APIRequestContext) =>
  matchDetailSchema.parse(await (await request.get('/api/matches/demo')).json());

/** The messages of a Socket.IO frame, such as `42["message",{...}]`. */
function messagesOf(frame: string | Buffer): LiveMessage[] {
  const text = frame.toString();
  if (!text.startsWith('42')) return [];
  const [event, data] = JSON.parse(text.slice(2)) as [string, unknown];
  return event === 'message' ? [liveMessageSchema.parse(data)] : [];
}

test('the AI summary of an innings appears by itself once the innings is over', async ({
  page,
  request,
  browser,
}) => {
  test.setTimeout(120_000);
  const headers = await createAdmin(request);
  await request.post('/api/matches/demo/simulate', { headers, data: { action: 'stop' } });
  const before = await readMatch(request);
  const closedBefore = new Set(before.innings.filter(({ closed }) => closed).map(({ id }) => id));

  // Everything that arrives over the live connection, in order.
  const received: LiveMessage[] = [];
  page.on('websocket', (socket) => {
    socket.on('framereceived', ({ payload }) => received.push(...messagesOf(payload)));
  });
  // Every summary that the page reads from the API.
  const summaryReads: string[] = [];
  page.on('request', (sent) => {
    const { pathname } = new URL(sent.url());
    if (pathname.endsWith('/summary')) summaryReads.push(pathname);
  });
  await page.goto('/matches/demo');
  await expect(page.getByRole('status', { name: 'Live updates' })).toHaveText(/Connected/);

  // Plays until a first innings that was not over before has ended, and stops in the next one.
  await request.post('/api/matches/demo/simulate', { headers, data: { action: 'start' } });
  let inningsId = '';
  await expect
    .poll(
      async () => {
        const first = (await readMatch(request)).innings.find(
          ({ number, closed, id }) => number === 1 && closed && !closedBefore.has(id),
        );
        inningsId = first?.id ?? '';
        return inningsId;
      },
      { intervals: [25], timeout: 60_000 },
    )
    .not.toBe('');
  await request.post('/api/matches/demo/simulate', { headers, data: { action: 'stop' } });
  const match = await readMatch(request);
  const innings = match.innings.find(({ id }) => id === inningsId)!;
  const team = match.teams.find(({ id }) => id === innings.battingTeamId)!;

  // The card is there before its summary, and says that it is being written.
  const card = page.getByRole('article', { name: `${team.name} · First innings` });
  await expect(card).toBeVisible();
  await expect(card.getByText('AI summary', { exact: true })).toBeVisible();
  await expect(card.getByText('Writing three highlights from the scorecard…')).toBeVisible();
  await expect(card.getByRole('listitem')).toHaveCount(0);

  // Then the three highlights arrive over the live connection, without loading the page again.
  const highlights = card.getByRole('listitem');
  await expect(highlights).toHaveCount(3, { timeout: 20_000 });
  const stored = inningsAiSummarySchema.parse(
    await (await request.get(`/api/matches/demo/innings/${inningsId}/summary`)).json(),
  );
  expect(stored).toMatchObject({ status: 'ready', inningsId, battingTeam: { id: team.id } });
  await expect(highlights).toHaveText(
    stored.highlights!.map(({ title, description }, index) => `${index + 1}${title}${description}`),
  );
  await expect(card.getByRole('status')).toHaveText(
    `The AI summary of ${team.name}, first innings is ready: three highlights.`,
  );

  // It came once, and only after the client knew that the innings was over.
  const summaries = received.filter(
    (message) =>
      message.type === 'innings:summary' || message.type === 'innings:summary:unavailable',
  );
  // An innings of the round before may have ended first, with a summary of its own.
  expect(new Set(summaries.map(({ summarySeq }) => summarySeq)).size).toBe(summaries.length);
  const events = summaries.filter((message) => message.inningsId === inningsId);
  expect(events).toEqual([
    {
      type: 'innings:summary',
      matchId: 'demo',
      inningsId,
      highlights: stored.highlights,
      summarySeq: stored.summarySeq,
    },
  ]);
  const summaryAt = received.indexOf(events[0]!);
  const overAt = received.findIndex(
    (message) =>
      message.type === 'match' &&
      message.match.innings.some(({ id, closed }) => id === inningsId && closed),
  );
  expect(overAt).toBeGreaterThanOrEqual(0);
  expect(overAt).toBeLessThan(summaryAt);
  // The innings ended while the page was connected: the connection alone told it everything.
  expect(summaryReads.filter((path) => path.includes(inningsId))).toEqual([]);

  // On a phone: the same card, nothing wider than the screen.
  const phone = await browser.newContext({ ...devices['Pixel 7'] });
  try {
    const mobile = await phone.newPage();
    await mobile.goto('/matches/demo');
    const mobileCard = mobile.getByRole('article', { name: `${team.name} · First innings` });
    await expect(mobileCard.getByRole('listitem')).toHaveCount(3);
    await expect(mobileCard.getByRole('heading', { level: 3 })).toHaveText(
      `${team.name} · First innings`,
    );
    const overflow = await mobile.evaluate<number>(
      'document.documentElement.scrollWidth - document.documentElement.clientWidth',
    );
    expect(overflow).toBe(0);
    const box = (await mobileCard.boundingBox())!;
    const width = mobile.viewportSize()!.width;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(width);
    for (const item of await mobileCard.getByRole('listitem').all()) {
      const itemBox = (await item.boundingBox())!;
      expect(itemBox.x + itemBox.width).toBeLessThanOrEqual(box.x + box.width + 0.5);
    }
  } finally {
    await phone.close();
  }
});

test('a summary is read from the API when the page is opened after it was written', async ({
  page,
  request,
}) => {
  const match = await readMatch(request);
  const closed = match.innings.filter(({ closed }) => closed);
  test.skip(closed.length === 0, 'Runs after the test that ends an innings.');
  const innings = closed.at(-1)!;
  const team = match.teams.find(({ id }) => id === innings.battingTeamId)!;
  const ordinal = ['First', 'Second', 'Third', 'Fourth'][innings.number - 1]!;
  let summaryRequests = 0;
  page.on('request', (sent) => {
    if (sent.url().includes(`/innings/${innings.id}/summary`)) summaryRequests += 1;
  });

  await page.goto('/matches/demo');

  const card = page.getByRole('article', { name: `${team.name} · ${ordinal} innings` });
  await expect(card.getByRole('listitem')).toHaveCount(3);
  // In the outline of the page: a section heading, and a heading for each innings.
  await expect(page.getByRole('heading', { level: 2, name: /^Innings summar/ })).toBeVisible();
  await expect(card.getByRole('heading', { level: 3 })).toHaveText(
    `${team.name} · ${ordinal} innings`,
  );
  // A settled summary is not read again while the page is open.
  await page.waitForTimeout(1_000);
  expect(summaryRequests).toBe(1);
});

test('a summary finished while the page had no connection is there once it is back', async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  const headers = await createAdmin(request);
  await request.post('/api/matches/demo/simulate', { headers, data: { action: 'stop' } });
  const before = await readMatch(request);
  const closedBefore = new Set(before.innings.filter(({ closed }) => closed).map(({ id }) => id));

  // The page reaches the server only while its network is up: live, and through the API.
  let isUp = true;
  let connection: WebSocketRoute | undefined;
  await page.routeWebSocket(/\/ws\/\?/, (route) => {
    if (!isUp) return void route.close();
    route.connectToServer();
    connection = route;
  });
  await page.route('**/api/matches/demo**', (route) => (isUp ? route.continue() : route.abort()));
  await page.goto('/matches/demo');
  const status = page.getByRole('status', { name: 'Live updates' });
  await expect(status).toHaveText('Connected');

  isUp = false;
  await connection!.close();
  await expect(status).toHaveText(/Reconnecting/);

  // A first innings ends, and its summary is finished, while the page hears nothing.
  await request.post('/api/matches/demo/simulate', { headers, data: { action: 'start' } });
  let inningsId = '';
  await expect
    .poll(
      async () => {
        const first = (await readMatch(request)).innings.find(
          ({ number, closed, id }) => number === 1 && closed && !closedBefore.has(id),
        );
        inningsId = first?.id ?? '';
        return inningsId;
      },
      { intervals: [25], timeout: 60_000 },
    )
    .not.toBe('');
  await request.post('/api/matches/demo/simulate', { headers, data: { action: 'stop' } });
  let stored: InningsAiSummary | undefined;
  await expect
    .poll(
      async () => {
        const response = await request.get(`/api/matches/demo/innings/${inningsId}/summary`);
        stored = inningsAiSummarySchema.parse(await response.json());
        return stored.status;
      },
      { intervals: [250], timeout: 30_000 },
    )
    .toMatch(/^(ready|unavailable)$/);
  const match = await readMatch(request);
  const innings = match.innings.find(({ id }) => id === inningsId)!;
  const team = match.teams.find(({ id }) => id === innings.battingTeamId)!;

  // The network is back.
  isUp = true;
  await expect(status).toHaveText('Connected', { timeout: 15_000 });

  const card = page.getByRole('article', { name: `${team.name} · First innings` });
  if (stored!.status === 'ready') {
    await expect(card.getByRole('listitem')).toHaveText(
      stored!.highlights!.map(
        ({ title, description }, index) => `${index + 1}${title}${description}`,
      ),
    );
  } else {
    await expect(
      card.getByText(
        'No AI summary is available for this innings. Every figure is in the scorecard.',
      ),
    ).toBeVisible();
  }
});
