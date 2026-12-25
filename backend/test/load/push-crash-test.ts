/**
 * A real crash while a wicket alert is being sent. It runs one API process (the production
 * build) with the match simulation, and plays the push service itself. Two browsers follow the
 * match. For one of them the push service takes the request and does not answer; then the
 * process is killed, as the operating system would do it, without any shutdown. A new process
 * must send that alert again under the same ID, and must not repeat what had arrived.
 *
 * The server is test/e2e/api-server.js. Needs `npm run build` and TEST_DATABASE_URL (a database
 * whose name ends in _test; its demo match is reset). Takes about half a minute. See
 * docs/testing.md.
 */
import 'reflect-metadata';
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createServer, type ServerResponse } from 'node:http';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import { dirname, join } from 'node:path';
import { text } from 'node:stream/consumers';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { authResponseSchema, matchPushSubscriptionsPath } from '@krikbuzz/shared';
import { DataSource } from 'typeorm';

const BACKEND = fileURLToPath(new URL('../../', import.meta.url));
const MATCH = 'demo';

const startedAt = Date.now();
const note = (message: string) =>
  console.log(`${((Date.now() - startedAt) / 1_000).toFixed(1).padStart(6)} s  ${message}`);
function fail(message: string): never {
  console.error(`FAILED: ${message}`);
  process.exit(1);
}

const databaseUrl =
  process.env['TEST_DATABASE_URL'] || fail('TEST_DATABASE_URL is not set. See docs/database.md.');
if (!new URL(databaseUrl).pathname.endsWith('_test')) {
  fail('TEST_DATABASE_URL must name a database that ends in "_test": its demo match is reset.');
}

// ---------------------------------------------------------------------------------------------
// The push service

interface PushRequest {
  endpoint: string;
  notificationId: string;
  payload: string;
}

const runId = randomBytes(4).toString('hex');
const QUICK = `https://fcm.googleapis.com/fcm/send/crash-${runId}-quick`;
const HELD = `https://fcm.googleapis.com/fcm/send/crash-${runId}-held`;
const received: PushRequest[] = [];
const held = new Set<ServerResponse>();
let isHolding = true;

const pushService = createServer((request, response) => {
  void text(request).then((body) => {
    const push = JSON.parse(body) as PushRequest;
    received.push(push);
    // Taken, but not answered: the server cannot know that it has arrived.
    if (isHolding && push.endpoint === HELD) held.add(response);
    else response.writeHead(201).end();
  });
});
pushService.listen(0, '127.0.0.1');
await once(pushService, 'listening');
const pushServiceUrl = `http://127.0.0.1:${(pushService.address() as AddressInfo).port}/`;

// ---------------------------------------------------------------------------------------------
// The API process

const children = new Set<ChildProcess>();
process.on('exit', () => {
  for (const child of children) child.kill('SIGKILL');
});
process.on('SIGINT', () => process.exit(130));

function run(args: string[], env: NodeJS.ProcessEnv): { child: ChildProcess; log: string[] } {
  const child = spawn(process.execPath, args, {
    cwd: BACKEND,
    env: { ...process.env, DATABASE_URL: databaseUrl, DATABASE_SSL: 'false', ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  children.add(child);
  child.once('exit', () => children.delete(child));
  const log: string[] = [];
  child.stdout?.on('data', (chunk: Buffer) => log.push(chunk.toString()));
  child.stderr?.on('data', (chunk: Buffer) => log.push(chunk.toString()));
  return { child, log };
}

const jwtSecret = randomBytes(32).toString('hex');
let origin = '';

async function startServer(): Promise<ChildProcess> {
  const probe = createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const { port } = probe.address() as AddressInfo;
  probe.close();
  await once(probe, 'close');
  origin = `http://127.0.0.1:${port}`;
  const { child, log } = run(['test/e2e/api-server.js'], {
    PORT: String(port),
    JWT_SECRET: jwtSecret,
    REDIS_URL: '',
    AI_COMMENTARY: 'off',
    GROQ_API_KEY: '',
    SIMULATOR_INTERVAL_MS: '200',
    CORS_ORIGINS: 'http://localhost:5173',
    TRUST_PROXY_HOPS: '0',
    TEST_PUSH_SERVICE_URL: pushServiceUrl,
  });
  await eventually('the server to start', async () => {
    if (child.exitCode !== null) fail(`The server stopped while starting:\n${log.join('')}`);
    try {
      return (await fetch(`${origin}/api/health`, { signal: AbortSignal.timeout(2_000) })).ok;
    } catch {
      return false;
    }
  });
  return child;
}

async function call(path: string, body: unknown, token?: string): Promise<unknown> {
  const response = await fetch(`${origin}/api/${path}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(token === undefined ? {} : { authorization: `Bearer ${token}` }),
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) fail(`POST ${path} answered ${response.status}: ${await response.text()}`);
  return response.json();
}

async function eventually(
  what: string,
  check: () => boolean | Promise<boolean>,
  timeoutMs = 60_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!(await check())) {
    if (Date.now() > deadline) fail(`Timed out waiting for ${what}`);
    await sleep(50);
  }
}

// ---------------------------------------------------------------------------------------------
// The database, which is the truth

const database = new DataSource({ type: 'postgres', url: databaseUrl, ssl: false });

const lastBall = async (): Promise<number> => {
  const [row] = await database.query<{ last: number }[]>(
    'SELECT last_sequence AS last FROM matches WHERE id = $1',
    [MATCH],
  );
  return row?.last ?? 0;
};

interface Delivery {
  sequence: number;
  endpoint: string;
  status: string;
  attempts: number;
}

const deliveries = () =>
  database.query<Delivery[]>(
    `SELECT ball_sequence AS sequence, endpoint, status, attempts
     FROM wicket_alert_deliveries
     JOIN push_subscriptions ON push_subscriptions.id = subscription_id
     ORDER BY ball_sequence, endpoint`,
  );

const idOf = (sequence: number) => `wicket-${MATCH}-${sequence}`;
const copiesOf = (endpoint: string, sequence: number) =>
  received.filter((push) => push.endpoint === endpoint && push.notificationId === idOf(sequence));

await database.initialize();
const cli = join(dirname(createRequire(import.meta.url).resolve('typeorm')), 'cli.js');
const migration = run([cli, 'migration:run', '-d', 'dist/database/data-source.js'], {});
const [migrated] = (await once(migration.child, 'exit')) as [number | null];
if (migrated !== 0) fail(`The migrations failed:\n${migration.log.join('')}`);
for (const statement of [
  `UPDATE match_simulations SET state = 'stopped', lease_owner = NULL, lease_expires_at = NULL`,
  `INSERT INTO match_simulations (match_id) VALUES ('${MATCH}') ON CONFLICT (match_id) DO NOTHING`,
  'TRUNCATE wicket_alert_deliveries, wicket_alerts, push_subscriptions, push_rate_limits',
  'TRUNCATE prediction_events, predictions',
  'DELETE FROM innings',
  `UPDATE matches SET status = 'scheduled', starts_at = NULL, round = 1, last_sequence = 0`,
]) {
  await database.query(statement);
}

// ---------------------------------------------------------------------------------------------
// The crash

const first = await startServer();
note(`Process ${first.pid} is running`);
const { token, user } = authResponseSchema.parse(
  await call('auth/signup', {
    email: `crash-${runId}@example.com`,
    password: randomBytes(12).toString('base64url'),
    name: 'Crash test admin',
  }),
);
await database.query(`UPDATE users SET role = 'admin' WHERE id = $1`, [user.id]);
for (const endpoint of [QUICK, HELD]) {
  await call(
    matchPushSubscriptionsPath(MATCH),
    {
      endpoint,
      keys: {
        p256dh: Buffer.concat([Buffer.from([4]), randomBytes(64)]).toString('base64url'),
        auth: randomBytes(16).toString('base64url'),
      },
    },
    token,
  );
}
await call(`matches/${MATCH}/simulate`, { action: 'start' }, token);

await eventually('a wicket to be sent', () => held.size > 0);
const heldId = received.find(({ endpoint }) => endpoint === HELD)!.notificationId;
const sequence = Number(heldId.split('-').at(-1));
await eventually('the other browser to have it', async () =>
  (await deliveries()).some(
    (row) => row.sequence === sequence && row.endpoint === QUICK && row.status === 'sent',
  ),
);
const ballsBefore = await lastBall();
await eventually(
  'more balls while the push service holds the alert',
  async () => (await lastBall()) >= ballsBefore + 5,
  10_000,
);
note(`The push service holds ${heldId}; 5 more balls were bowled meanwhile`);

const exited = once(first, 'exit');
first.kill('SIGKILL');
await exited;
for (const response of held) response.destroy();
const left = (await deliveries()).filter((row) => row.sequence === sequence);
note(`Killed. Left behind: ${left.map(({ status }) => status).join(' and ')}`);
const failures: string[] = [];
const expect = (what: string, isTrue: boolean) => {
  if (!isTrue) failures.push(what);
};
expect(
  'the crash leaves the held delivery `sending` and the other one `sent`',
  left.every((row) => row.status === (row.endpoint === HELD ? 'sending' : 'sent')),
);

isHolding = false;
const second = await startServer();
note(`Process ${second.pid} is running`);
await sleep(6_000);
expect(
  'nothing is sent a second time while the lease of the dead process lasts',
  copiesOf(HELD, sequence).length === 1,
);
// Rather than wait out the rest of the minute.
await database.query(
  `UPDATE wicket_alert_deliveries SET lease_until = now() WHERE status = 'sending'`,
);
await eventually('the held alert to arrive', () => copiesOf(HELD, sequence).length === 2, 20_000);
note(`${heldId} was sent again`);

await call(`matches/${MATCH}/simulate`, { action: 'stop' }, token);
await eventually(
  'every alert to be finished',
  async () =>
    (
      await database.query<unknown[]>(
        `SELECT 1 FROM wicket_alerts WHERE status IN ('pending', 'sending')`,
      )
    ).length === 0,
);

const wickets = await database.query<{ sequence: number; status: string; delivered: number }[]>(
  `SELECT balls.sequence, wicket_alerts.status, wicket_alerts.delivered
   FROM balls
   LEFT JOIN wicket_alerts ON wicket_alerts.match_id = balls.match_id
     AND wicket_alerts.ball_sequence = balls.sequence
   WHERE balls.match_id = $1 AND balls.wicket IS NOT NULL
   ORDER BY balls.sequence`,
  [MATCH],
);
expect(
  'every wicket reached both browsers',
  wickets.every(({ status, delivered }) => status === 'sent' && delivered === 2),
);
const rows = await deliveries();
expect('one delivery for each browser and wicket', rows.length === 2 * wickets.length);
expect(
  'a browser is sent a wicket again only after an attempt that was cut short',
  rows.every((row) => {
    const copies = copiesOf(row.endpoint, row.sequence).length;
    return copies >= 1 && copies <= row.attempts;
  }),
);
const [original, repeated] = copiesOf(HELD, sequence);
expect('the second copy says the same', original?.payload === repeated?.payload);
expect('the other browser gets one copy', copiesOf(QUICK, sequence).length === 1);
expect('more balls were bowled after the crash', (await lastBall()) > ballsBefore + 5);

const secondExited = once(second, 'exit');
second.kill('SIGKILL');
await secondExited;
await database.destroy();
pushService.close();
note(`${wickets.length} wickets, ${received.length} messages for 2 browsers`);
if (failures.length === 0) console.log('PASSED');
else console.log(`FAILED:\n${failures.map((failure) => `  - ${failure}`).join('\n')}`);
process.exit(failures.length === 0 ? 0 : 1);
