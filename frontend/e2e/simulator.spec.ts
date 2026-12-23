import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { expect, test, type APIRequestContext, type WebSocketRoute } from '@playwright/test';
import {
  ballHistorySchema,
  commentaryPageSchema,
  matchDetailSchema,
  ownPredictionsSchema,
  predictionSchema,
} from '@krikbuzz/shared';
import { testDatabaseUrl } from './test-database';

const PASSWORD = 'correct horse battery';
const BACKEND = fileURLToPath(new URL('../../backend', import.meta.url));

/** Signs up, and then does what `npm run user:set-role` does. */
async function createAdmin(request: APIRequestContext) {
  const email = `admin-${Date.now()}@example.com`;
  const data = { email, password: PASSWORD, name: 'Match Admin' };
  const response = await request.post('/api/auth/signup', { data });
  expect(response.status()).toBe(201);
  execFileSync(process.execPath, ['dist/cli/set-user-role.js', email, 'admin'], {
    cwd: BACKEND,
    env: { ...process.env, DATABASE_URL: testDatabaseUrl(), DATABASE_SSL: 'false' },
  });
  const { token } = (await response.json()) as { token: string };
  return { email, headers: { Authorization: `Bearer ${token}` } };
}

const readMatch = async (request: APIRequestContext) =>
  matchDetailSchema.parse(await (await request.get('/api/matches/demo')).json());
const readBalls = async (request: APIRequestContext, since: number) =>
  ballHistorySchema.parse(
    await (await request.get(`/api/matches/demo/balls?since=${since}`)).json(),
  ).balls;

/**
 * How long a test waits for the next ball to be stored, and then to reach a page: the 4 s
 * that the simulator's interval of 2.5 s was always given, plus one wait for a database
 * connection. Any query, of the simulator, of the live updates or of the request that reads
 * the ball, may first have to open a PostgreSQL connection, and the API allows that 5 s
 * (`connectTimeoutMS` in backend/src/database/data-source-options.ts). It usually takes
 * milliseconds, but while browsers and servers start on the same machine it has taken longer
 * than 4 s, so that a ball bowled on time was read too late. How far apart the balls really
 * were is checked on the times they were stored, which no slow read can change.
 */
const BALL_WAIT_MS = 4_000 + 5_000;

/**
 * Waits until the database holds a ball after this one, and returns it. Each read asks for
 * the stored balls themselves, so the wait ends as soon as one is there.
 */
async function nextStoredBall(request: APIRequestContext, after: number) {
  let next: Awaited<ReturnType<typeof readBalls>>[number] | undefined;
  await expect
    .poll(
      async () => {
        [next] = await readBalls(request, after);
        return next?.sequence ?? after;
      },
      { timeout: BALL_WAIT_MS, message: `a ball after ball ${after}` },
    )
    .toBeGreaterThan(after);
  return next!;
}

test('an administrator starts the demo match, everybody follows it, and it can be paused', async ({
  page,
  request,
  browser,
}) => {
  test.setTimeout(90_000);
  const admin = await createAdmin(request);
  // An earlier run may have been interrupted while the match was running.
  await request.post('/api/matches/demo/simulate', {
    headers: admin.headers,
    data: { action: 'stop' },
  });
  const before = await readMatch(request);

  await page.goto('/login');
  await page.getByRole('textbox', { name: 'Email' }).fill(admin.email);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('main').getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByRole('button', { name: 'Your account' })).toBeVisible();
  await page.goto('/matches/demo');
  await page.getByRole('button', { name: 'Start simulation' }).click();
  await expect(page.getByRole('button', { name: 'Pause simulation' })).toBeVisible();

  // A visitor without an account sees every new ball, without loading the page again.
  const visitor = await (await browser.newContext()).newPage();
  await visitor.goto('/matches/demo');
  await expect(visitor.getByText('1 live match')).toBeVisible();
  await expect(visitor.getByRole('button', { name: /simulation/ })).toHaveCount(0);
  for (let count = 1; count <= 3; count += 1) {
    const { lastSequence } = await readMatch(request);
    const ball = await nextStoredBall(request, lastSequence);
    await expect(
      visitor.getByRole('listitem').filter({ hasText: ball.commentary! }).first(),
    ).toBeVisible({ timeout: BALL_WAIT_MS });
  }

  await page.getByRole('button', { name: 'Pause simulation' }).click();
  await expect(page.getByRole('button', { name: 'Start simulation' })).toBeVisible();
  await expect(page.getByText('No live match')).toBeVisible();
  const paused = await readMatch(request);
  await page.waitForTimeout(3_500);
  expect(await readMatch(request)).toEqual(paused);

  // Everything that was bowled is stored: no gap, no duplicate, and at most 3 seconds apart.
  const balls = await readBalls(request, before.lastSequence);
  expect(balls.length).toBeGreaterThanOrEqual(4);
  balls.forEach((ball, index) => {
    expect(ball.sequence).toBe(before.lastSequence + index + 1);
    if (index === 0) return;
    const gap = Date.parse(ball.bowledAt) - Date.parse(balls[index - 1]!.bowledAt);
    expect(gap).toBeLessThanOrEqual(3_000);
  });

  // The page shows the stored score after it is loaded again, and so does the match centre.
  const score = paused.innings.at(-1)!;
  for (const path of ['/matches/demo', '/']) {
    await page.goto(path);
    await expect(page.getByText(`after ${score.overs} overs`).first()).toBeAttached();
    await expect(page.getByText('Paused', { exact: true })).toBeVisible();
  }
});

test('live updates come over one connection, and through the API while there is none', async ({
  page,
  request,
  browser,
}) => {
  test.setTimeout(90_000);
  const { headers } = await createAdmin(request);
  const simulate = (action: 'start' | 'stop') =>
    request.post('/api/matches/demo/simulate', { headers, data: { action } });
  await simulate('start');
  const nextBallOn = async (target: typeof page) => {
    const { lastSequence } = await readMatch(request);
    const ball = await nextStoredBall(request, lastSequence);
    await expect(
      target.getByRole('listitem').filter({ hasText: ball.commentary! }).first(),
    ).toBeVisible({ timeout: BALL_WAIT_MS });
  };

  let sockets = 0;
  const requests: string[] = [];
  page.on('websocket', () => (sockets += 1));
  page.on('request', (sent) => requests.push(new URL(sent.url()).pathname));
  await page.goto('/matches/demo');
  const status = page.getByRole('status', { name: 'Live updates' });
  await expect(status).toHaveText('Connected');
  requests.length = 0;
  for (let count = 1; count <= 3; count += 1) await nextBallOn(page);
  // The header still looks at the list of all matches from time to time.
  expect(requests.filter((path) => path.startsWith('/api/matches/demo'))).toEqual([]);
  expect(sockets).toBe(1);

  // Somebody whose network cuts off every connection as soon as it is made.
  const other = await (await browser.newContext()).newPage();
  let isBlocked = true;
  let connection: WebSocketRoute | undefined;
  await other.routeWebSocket(/\/ws\/\?/, (route) => {
    if (isBlocked) void route.close();
    else {
      route.connectToServer();
      connection = route;
    }
  });
  await other.goto('/matches/demo');
  const otherStatus = other.getByRole('status', { name: 'Live updates' });
  await nextBallOn(other);
  await expect(otherStatus).toHaveText('Reconnecting, scores may be delayed', { timeout: 10_000 });
  await nextBallOn(other);
  isBlocked = false;
  await expect(otherStatus).toHaveText('Connected', { timeout: 15_000 });
  await nextBallOn(other);

  // And one whose connection breaks in the middle. No ball may be missing afterwards.
  await connection!.close();
  await expect(otherStatus).toHaveText(/Reconnecting/);
  await expect(otherStatus).toHaveText('Connected', { timeout: 15_000 });
  await nextBallOn(other);
  await simulate('stop');
  await expect(other.getByText('Paused', { exact: true })).toBeVisible();
  const final = await readMatch(request);
  const { lastSequence, firstSequence } = final;
  const latest = await readBalls(request, Math.max(firstSequence! - 1, lastSequence - 10));
  // The page lists the balls of the innings that it shows, the latest one. An innings that
  // ended among these balls is there as its final score, which counts every one of them.
  const shown = final.scorecards.at(-1)!.number;
  for (const ball of latest.filter(({ innings }) => innings === shown)) {
    await expect(
      other.getByRole('listitem').filter({ hasText: ball.commentary! }).first(),
    ).toBeVisible();
  }
  const ended = final.innings.filter(
    ({ number }) => number !== shown && latest.some(({ innings }) => innings === number),
  );
  for (const { runs, wickets, overs, closed } of ended) {
    expect(closed).toBe(true);
    const score = `${runs} ${wickets === 10 ? 'all out' : `for ${wickets}`} after ${overs} overs`;
    await expect(other.getByText(score).first()).toBeAttached();
  }
});

test('every ball gets one AI line, shown under its delivery and sent after its ball', async ({
  page,
  request,
}) => {
  test.setTimeout(90_000);
  const { headers } = await createAdmin(request);
  const simulate = (action: 'start' | 'stop') =>
    request.post('/api/matches/demo/simulate', { headers, data: { action } });
  await simulate('stop');

  // What the page's live connection brings, in the order it arrives.
  const arrivals: string[] = [];
  page.on('websocket', (socket) =>
    socket.on('framereceived', ({ payload }) => {
      const frame = payload.toString();
      if (!frame.startsWith('42')) return;
      const [, message] = JSON.parse(frame.slice(2)) as [
        string,
        { type: string; seq?: number; ballSeq?: number },
      ];
      if (message.type === 'ball') arrivals.push(`ball ${message.seq}`);
      else if (message.type.startsWith('commentary')) arrivals.push(`line ${message.ballSeq}`);
    }),
  );
  await page.goto('/matches/demo');
  await expect(page.getByRole('status', { name: 'Live updates' })).toHaveText('Connected');
  const { lastSequence: from } = await readMatch(request);
  await simulate('start');
  await expect
    .poll(async () => (await readMatch(request)).lastSequence, { timeout: 20_000 })
    .toBeGreaterThanOrEqual(from + 4);
  await simulate('stop');

  const balls = await readBalls(request, from);
  const readLines = async () =>
    commentaryPageSchema.parse(
      await (await request.get(`/api/matches/demo/commentary?since=${from}`)).json(),
    ).entries;
  await expect
    .poll(async () => (await readLines()).filter((line) => line.status !== 'pending').length, {
      timeout: 15_000,
    })
    .toBe(balls.length);

  // One line for each ball, written from that ball's own record. The browser tests' model
  // repeats the facts it is sent: see backend/test/e2e/api-server.js.
  const lines = await readLines();
  expect(lines.map((line) => line.ballSeq)).toEqual(balls.map((ball) => ball.sequence));
  const { firstSequence } = await readMatch(request);
  for (const [index, ball] of balls.entries()) {
    const runs = `${ball.runs} run${ball.runs === 1 ? '' : 's'}`;
    const text = `${ball.bowler.name} to ${ball.striker.name}, ${runs}${ball.wicket ? ' and a wicket' : ''}.`;
    expect(lines[index]).toMatchObject({ status: 'ready', text });
    // A new playing of the match may have begun, and the page shows the current one.
    if (ball.sequence < firstSequence!) continue;
    const delivery = page
      .getByRole('listitem')
      .filter({ hasText: ball.commentary! })
      .filter({ hasText: `AI commentary on ball ${ball.over}.${ball.ball}: ${text}` });
    await expect(delivery).toHaveCount(1);
  }

  // Each line came once, and only after its ball.
  for (const ball of balls) {
    const line = arrivals.indexOf(`line ${ball.sequence}`);
    expect(arrivals.filter((each) => each === `line ${ball.sequence}`)).toHaveLength(1);
    expect(arrivals.indexOf(`ball ${ball.sequence}`)).toBeGreaterThanOrEqual(0);
    expect(arrivals.indexOf(`ball ${ball.sequence}`)).toBeLessThan(line);
  }
  const overflow = await page.evaluate<number>(
    'document.documentElement.scrollWidth - document.documentElement.clientWidth',
  );
  expect(overflow).toBeLessThanOrEqual(0);
});

test('a visitor signs up, calls an over, and is ranked when it is complete', async ({
  page,
  request,
  browser,
}) => {
  test.setTimeout(150_000);
  const { headers } = await createAdmin(request);
  const simulate = (action: 'start' | 'stop') =>
    request.post('/api/matches/demo/simulate', { headers, data: { action } });
  await simulate('start');

  await page.goto('/predictions');
  // During the last over of a game there is nothing to call for a few seconds.
  await page.getByRole('link', { name: 'Log in to predict' }).first().click({ timeout: 60_000 });
  await page.getByRole('link', { name: 'Create an account' }).click();
  const name = `Fan ${Date.now()}`;
  await page.getByLabel('Name').fill(name);
  await page.getByLabel('Email').fill(`predictor-${Date.now()}@example.com`);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page).toHaveURL('/predictions');
  await expect(page.getByRole('status', { name: 'Live updates' })).toHaveText('Connected');

  // The later one of the two overs, so that it cannot start while the test is busy.
  const card = page.locator('form').last();
  const isSent = page.waitForResponse((response) => response.request().method() === 'POST');
  await card.getByText('6-10').click();
  await card.getByRole('button', { name: 'Submit prediction' }).click();
  const response = await isSent;
  expect(response.status()).toBe(201);
  const { id, innings, over, round } = predictionSchema.parse(await response.json());
  await expect(card.getByText(/^Your call is in/)).toBeVisible();

  // Neither a second call nor one for an over that has started is taken, whoever asks.
  const authorization = await response.request().headerValue('authorization');
  const send = (body: object) =>
    request.post('/api/matches/demo/predictions', {
      headers: { Authorization: authorization! },
      data: { innings, bucket: '11+', ...body },
    });
  expect((await send({ over })).status()).toBe(409);
  if (over >= 2) expect((await send({ over: over - 2 })).status()).toBe(409);

  const readOwn = async () => {
    const own = await request.get('/api/matches/demo/predictions/me', {
      headers: { Authorization: authorization! },
    });
    const { predictions, standing } = ownPredictionsSchema.parse(await own.json());
    return { prediction: predictions.find((each) => each.id === id)!, standing };
  };
  await expect
    .poll(async () => (await readOwn()).prediction.status, { timeout: 60_000 })
    .toBe('locked');
  await expect(page.getByRole('region', { name: `Over ${over + 1} is in play` })).toContainText(
    'Your call is locked: 6-10 runs',
  );
  await expect
    .poll(async () => (await readOwn()).prediction.status, { timeout: 40_000 })
    .toMatch(/scored|void/);

  const { prediction, standing } = await readOwn();
  const results = page.getByRole('list', { name: 'Your results' }).getByRole('listitem');
  await expect(results).toHaveCount(1);
  if (prediction.status === 'void') {
    // The last wicket fell in this over.
    await expect(results).toContainText('Not counted');
  } else {
    const runs = (await readBalls(request, 0))
      .filter((ball) => ball.round === round && ball.innings === innings && ball.over === over)
      .reduce((sum, ball) => sum + ball.runs, 0);
    const points = runs >= 6 && runs <= 10 ? 10 : 3;
    expect(prediction).toMatchObject({ actualRuns: runs, points });
    await expect(results).toContainText(`You said 6-10. It brought ${runs} run`);
    await expect(results).toContainText(`${points} points`);
    await expect(page.getByLabel('Your ranking')).toContainText(`#${standing!.rank}`);

    // Everybody else can see the ranking, too.
    const visitor = await (await browser.newContext()).newPage();
    await visitor.goto('/predictions');
    await expect(visitor.getByRole('table', { name: 'Leaderboard' })).toBeVisible();
    await expect(visitor.getByText('(you)')).toHaveCount(0);
  }
  await simulate('stop');
});

test('refuses to let a fan control the match', async ({ request }) => {
  const data = { email: `fan-${Date.now()}@example.com`, password: PASSWORD, name: 'Fan' };
  const { token } = (await (await request.post('/api/auth/signup', { data })).json()) as {
    token: string;
  };

  const response = await request.post('/api/matches/demo/simulate', {
    headers: { Authorization: `Bearer ${token}` },
  });
  expect(response.status()).toBe(403);
});
