/**
 * Two separate API processes, one real Redis server and one PostgreSQL database, with live
 * clients on both servers. It starts all of them itself, and then breaks them on purpose:
 * clients move to the other server, Redis goes down and comes back, and the server that bowls
 * crashes and starts again while the other one takes over. At the end every client must have
 * every ball, chat message, commentary line and innings summary exactly once and in order, and
 * every prediction event of the time it was connected. It reports the delays it measured.
 *
 * The servers are test/e2e/api-server.js: the production build, with Groq replaced. Needs
 * `npm run build`, REDIS_SERVER (the path of a redis-server program) and TEST_DATABASE_URL (a
 * database whose name ends in _test; its demo match is reset). See docs/testing.md.
 */
import 'reflect-metadata';
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createServer, type AddressInfo } from 'node:net';
import { dirname, join } from 'node:path';
import type { Readable } from 'node:stream';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import {
  authResponseSchema,
  chatMessageSchema,
  LIVE_PATH,
  liveMessageSchema,
  matchDetailSchema,
  RUNS_BUCKETS,
  userSchema,
  type LiveMessage,
} from '@krikbuzz/shared';
import { createClient } from 'redis';
import { io } from 'socket.io-client';
import { DataSource } from 'typeorm';
import { WebSocket } from 'ws';

const BACKEND = fileURLToPath(new URL('../../', import.meta.url));
const MATCH = 'demo';
const INCLUDE = 'match,predictions,chat,commentary,summaries';
/** The target for delivery under normal conditions, as in the single-server load test. */
const LONGEST_NORMAL_DELAY_MS = 1_000;
/** A prediction event this close to the start or end of a connection may fall either side. */
const WINDOW_MARGIN_MS = 1_500;
const MOVERS = 10;
/** The channel on which the Socket.IO Redis adapter sends what one server emits to the others. */
const REQUEST_CHANNEL = 'socket.io-request#/#';
/** Phases without any failure: the sub-second target applies to them. */
const NORMAL_PHASES = ['normal', 'clients move'];

const { values: options } = parseArgs({
  options: {
    clients: { type: 'string', default: '52' },
    /** SIMULATOR_INTERVAL_MS of both servers. */
    interval: { type: 'string', default: '400' },
    /** How long each phase lasts. */
    seconds: { type: 'string', default: '20' },
    /** A folder for the output of both servers and of Redis. */
    logs: { type: 'string' },
  },
});

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}
const numberOf = (name: 'clients' | 'interval' | 'seconds', least: number): number => {
  const value = Number(options[name]);
  return Number.isInteger(value) && value >= least
    ? value
    : fail(`--${name} must be ${least} or more`);
};
const clientCount = numberOf('clients', MOVERS + 2);
const intervalMs = numberOf('interval', 100);
const phaseMs = numberOf('seconds', 5) * 1_000;

const redisProgram =
  process.env['REDIS_SERVER'] ||
  fail('REDIS_SERVER is not set: the path of a redis-server program. See docs/testing.md.');
const databaseUrl =
  process.env['TEST_DATABASE_URL'] || fail('TEST_DATABASE_URL is not set. See docs/database.md.');
if (!new URL(databaseUrl).pathname.endsWith('_test')) {
  fail('TEST_DATABASE_URL must name a database that ends in "_test": its demo match is reset.');
}

// ---------------------------------------------------------------------------------------------
// Processes

interface LogLine {
  at: number;
  text: string;
}

/** Every process this script started, so that none outlives it. */
const children = new Set<ChildProcess>();
process.on('exit', () => {
  for (const child of children) child.kill('SIGKILL');
});
process.on('SIGINT', () => process.exit(130));

function capture(stream: Readable | null, into: LogLine[]): void {
  let rest = '';
  stream?.on('data', (chunk: Buffer) => {
    const lines = (rest + chunk.toString()).split(/\r?\n/);
    rest = lines.pop() ?? '';
    const at = Date.now();
    for (const text of lines) if (text.trim()) into.push({ at, text });
  });
}

async function findFreePort(): Promise<number> {
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  server.close();
  await once(server, 'close');
  return port;
}

/** A real Redis server, on 127.0.0.1 only, with a random password and nothing on disk. */
class Redis {
  readonly password = randomBytes(24).toString('base64url');
  readonly log: LogLine[] = [];
  port = 0;
  private child: ChildProcess | null = null;

  get url(): string {
    return `redis://default:${this.password}@127.0.0.1:${this.port}`;
  }

  async start(): Promise<void> {
    this.port ||= await findFreePort();
    // The settings come on standard input, so that the password is not in the list of processes.
    const child = spawn(redisProgram, ['-'], { stdio: ['pipe', 'pipe', 'pipe'] });
    children.add(child);
    capture(child.stdout, this.log);
    capture(child.stderr, this.log);
    child.stdin.end(
      `port ${this.port}\nbind 127.0.0.1\nprotected-mode yes\nsave ""\nappendonly no\nrequirepass ${this.password}\n`,
    );
    child.once('exit', () => {
      children.delete(child);
      if (this.child === child) this.child = null;
    });
    this.child = child;
    const deadline = Date.now() + 15_000;
    for (;;) {
      if (!this.child) fail(`Redis stopped:\n${tail(this.log)}`);
      try {
        if ((await this.command('PING')) === 'PONG') return;
      } catch (error) {
        if (Date.now() > deadline) fail(`Redis did not start: ${String(error)}\n${tail(this.log)}`);
      }
      await sleep(50);
    }
  }

  /** Ends the server at once, as a crash would. */
  async kill(): Promise<void> {
    const { child } = this;
    if (!child) return;
    const exited = once(child, 'exit');
    child.kill('SIGKILL');
    await exited;
  }

  async command(...args: string[]): Promise<unknown> {
    const client = createClient({ url: this.url, RESP: 2, socket: { reconnectStrategy: false } });
    client.on('error', () => undefined);
    await client.connect();
    try {
      return await client.sendCommand(args);
    } finally {
      client.destroy();
    }
  }

  /** Waits until each server listens through one connection and publishes through another. */
  async waitForServers(count: number): Promise<void> {
    const deadline = Date.now() + 60_000;
    for (;;) {
      const [, subscribers] = (await this.command('PUBSUB', 'NUMSUB', REQUEST_CHANNEL)) as [
        string,
        number,
      ];
      const list = String(await this.command('CLIENT', 'LIST'));
      const connections = list.split('\n').filter((line) => line.trim()).length - 1;
      if (Number(subscribers) === count && connections === count * 2) return;
      if (Date.now() > deadline) {
        fail(`${count} servers did not connect to Redis: ${subscribers} subscribers`);
      }
      await sleep(50);
    }
  }
}

/** One API process: test/e2e/api-server.js, from the production build. */
class ApiServer {
  readonly log: LogLine[] = [];
  readonly name: string;
  readonly port: number;
  isUp = false;
  private child: ChildProcess | null = null;
  private readonly env: NodeJS.ProcessEnv;

  constructor(name: string, port: number, env: NodeJS.ProcessEnv) {
    this.name = name;
    this.port = port;
    this.env = env;
  }

  get origin(): string {
    return `http://127.0.0.1:${this.port}`;
  }

  /** @returns how long it took until the server answered */
  async start(): Promise<number> {
    const startedAt = Date.now();
    const child = spawn(process.execPath, ['test/e2e/api-server.js'], {
      cwd: BACKEND,
      env: { ...this.env, PORT: String(this.port) },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    children.add(child);
    capture(child.stdout, this.log);
    capture(child.stderr, this.log);
    child.once('exit', (code) => {
      children.delete(child);
      this.log.push({ at: Date.now(), text: `(the process ended with ${code})` });
      if (this.child === child) {
        this.child = null;
        this.isUp = false;
      }
    });
    this.child = child;
    for (;;) {
      if (!this.child) fail(`Server ${this.name} stopped while starting:\n${tail(this.log)}`);
      try {
        const response = await fetch(`${this.origin}/api/health`, {
          signal: AbortSignal.timeout(2_000),
        });
        if (response.ok) break;
      } catch {
        // Not listening yet.
      }
      if (Date.now() - startedAt > 90_000) fail(`Server ${this.name} did not start`);
      await sleep(100);
    }
    this.isUp = true;
    return Date.now() - startedAt;
  }

  /** Ends the process at once, as a crash would: no shutdown hooks run. */
  async kill(): Promise<void> {
    const { child } = this;
    if (!child) return;
    this.isUp = false;
    const exited = once(child, 'exit');
    child.kill('SIGKILL');
    await exited;
  }
}

const tail = (log: LogLine[]) =>
  log
    .slice(-30)
    .map(({ text }) => text)
    .join('\n');

// ---------------------------------------------------------------------------------------------
// The API

interface Answer {
  status: number;
  body: unknown;
}

async function call(
  server: ApiServer,
  method: 'GET' | 'POST',
  path: string,
  body?: unknown,
  token?: string,
): Promise<Answer> {
  const response = await fetch(`${server.origin}/api/${path}`, {
    method,
    headers: {
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(token === undefined ? {} : { authorization: `Bearer ${token}` }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(10_000),
  });
  const text = await response.text();
  return { status: response.status, body: text ? (JSON.parse(text) as unknown) : null };
}

interface Account {
  id: string;
  token: string;
}

const runId = randomBytes(4).toString('hex');
let accounts = 0;
async function signUp(server: ApiServer, name: string): Promise<Account> {
  accounts += 1;
  const email = `multi-${runId}-${accounts}@example.com`;
  const password = randomBytes(12).toString('base64url');
  const answer = await call(server, 'POST', 'auth/signup', { email, password, name });
  if (answer.status !== 201) fail(`Signing up on ${server.name}: ${JSON.stringify(answer)}`);
  const { token, user } = authResponseSchema.parse(answer.body);
  return { id: user.id, token };
}

// ---------------------------------------------------------------------------------------------
// Live clients

class Refused extends Error {
  readonly status: number;
  constructor(status: number) {
    super(`refused with ${status}`);
    this.status = status;
  }
}

interface Connection {
  close: () => void;
}

interface Cursors {
  since: number;
  chatSince: number;
  commentarySince: number;
  summarySince: number;
}

/**
 * @param onOpen called as the connection opens, before any message: the first messages can
 *   arrive in the same turn of the event loop, before the promise lets its caller go on
 * @returns once the connection is open; rejects with {@link Refused} if it is not let in
 */
function openConnection(
  server: ApiServer,
  isPlain: boolean,
  token: string | null,
  cursors: Cursors | null,
  onOpen: () => void,
  onMessage: (data: unknown) => void,
  onClose: () => void,
): Promise<Connection> {
  const query: Record<string, string> = { matchId: MATCH, include: INCLUDE };
  for (const [name, value] of Object.entries(cursors ?? {})) query[name] = String(value);
  return new Promise((resolve, reject) => {
    if (isPlain) {
      const address = `ws://127.0.0.1:${server.port}${LIVE_PATH}?${new URLSearchParams(query).toString()}`;
      const socket = new WebSocket(address, {
        handshakeTimeout: 10_000,
        headers: token === null ? {} : { Authorization: `Bearer ${token}` },
      });
      let isOpen = false;
      socket.on('open', () => {
        isOpen = true;
        onOpen();
        resolve({ close: () => socket.terminate() });
      });
      socket.on('message', (data: Buffer) => onMessage(JSON.parse(data.toString())));
      // A connection that never opened was not lost: the error rejects the promise instead.
      socket.on('close', () => {
        if (isOpen) onClose();
      });
      socket.on('error', reject);
      socket.on('unexpected-response', (_request, response) => {
        reject(new Refused(response.statusCode ?? 0));
        socket.terminate();
      });
    } else {
      const socket = io(server.origin, {
        path: LIVE_PATH,
        transports: ['websocket'],
        forceNew: true,
        reconnection: false,
        timeout: 10_000,
        query,
        auth: token === null ? {} : { token },
      });
      socket.on('connect', () => {
        onOpen();
        resolve({ close: () => socket.disconnect() });
      });
      socket.on('message', onMessage);
      socket.on('disconnect', onClose);
      socket.on('connect_error', (error) => {
        socket.disconnect();
        const { data } = error as { data?: { statusCode?: number } };
        reject(data?.statusCode ? new Refused(data.statusCode) : error);
      });
    }
  });
}

/** Something that arrived, with when it was sent to whom. */
interface Arrival {
  kind: 'ball' | 'chat' | 'commentary' | 'summary' | 'prediction';
  key: string;
  at: number;
  /** When the connection that received it was opened. */
  openedAt: number;
  server: string;
  /** For balls and chat messages: when it was stored, from the message itself. */
  storedAt?: number;
}

interface Window {
  from: number;
  to: number;
}

/** The newest ball that any client has seen. */
let newestBall = { sequence: 0, innings: 1, over: 0 };

interface Session {
  isCurrent: boolean;
  window: Window;
}

class Client {
  readonly balls: number[] = [];
  readonly chat: number[] = [];
  readonly commentary: number[] = [];
  readonly summaries: number[] = [];
  /** Prediction events, as `type round/innings/over`. */
  readonly predictions: string[] = [];
  readonly arrivals: Arrival[] = [];
  readonly windows: Window[] = [];
  /** From the start of a reconnection until the client had every ball stored before it. */
  readonly replays: { at: number; ms: number }[] = [];
  /** Connections that ended although this script did not end them. */
  lost = 0;
  server: ApiServer;
  readonly isPlain: boolean;
  readonly account: Account | null;
  private connection: Connection | null = null;
  private session: Session | null = null;
  private openedAt = 0;
  private hasStopped = false;
  private isReconnecting = false;

  // Node runs this file without compiling it, which rules out parameter properties.
  constructor(server: ApiServer, isPlain: boolean, account: Account | null) {
    this.server = server;
    this.isPlain = isPlain;
    this.account = account;
  }

  get cursors(): Cursors {
    return {
      since: this.balls.at(-1) ?? 0,
      chatSince: this.chat.at(-1) ?? 0,
      commentarySince: this.commentary.at(-1) ?? 0,
      summarySince: this.summaries.at(-1) ?? 0,
    };
  }

  /**
   * Connects with its cursors, and waits until it has caught up. The first time they are all 0:
   * without them, a connection would start at the newest chat message, line of commentary and
   * summary, as the contract says, and this client asks for everything.
   */
  async connect(): Promise<void> {
    const target = await lastStoredBall();
    const startedAt = Date.now();
    const isFirst = this.windows.length === 0;
    const session: Session = { isCurrent: true, window: { from: 0, to: Infinity } };
    this.connection = await openConnection(
      this.server,
      this.isPlain,
      this.account?.token ?? null,
      this.cursors,
      () => {
        this.openedAt = Date.now();
        session.window.from = this.openedAt;
      },
      (data) => {
        if (session.isCurrent) this.receive(data);
      },
      () => {
        if (!session.isCurrent) return;
        session.isCurrent = false;
        session.window.to = Date.now();
        this.connection = null;
        this.session = null;
        this.lost += 1;
        void this.reconnect();
      },
    );
    this.windows.push(session.window);
    this.session = session;
    const deadline = Date.now() + 30_000;
    while ((this.balls.at(-1) ?? 0) < target && Date.now() < deadline) await sleep(5);
    if (!isFirst) this.replays.push({ at: startedAt, ms: Date.now() - startedAt });
  }

  /** Tries again and again, for as long as its server is away. Never twice at the same time. */
  private async reconnect(): Promise<void> {
    if (this.isReconnecting) return;
    this.isReconnecting = true;
    try {
      while (!this.hasStopped && this.connection === null) {
        await sleep(250);
        if (this.hasStopped) return;
        try {
          await this.connect();
        } catch {
          // The server is not back yet.
        }
      }
    } finally {
      this.isReconnecting = false;
    }
  }

  async moveTo(server: ApiServer): Promise<void> {
    this.disconnect();
    this.server = server;
    await this.connect();
  }

  /** Ends the connection on purpose: it does not count as lost. */
  disconnect(): void {
    if (this.session) {
      this.session.isCurrent = false;
      this.session.window.to = Date.now();
      this.session = null;
    }
    this.connection?.close();
    this.connection = null;
  }

  stop(): void {
    this.hasStopped = true;
    this.disconnect();
  }

  private receive(data: unknown): void {
    const at = Date.now();
    const message: LiveMessage = liveMessageSchema.parse(data);
    const arrive = (kind: Arrival['kind'], key: string, storedAt?: number) =>
      this.arrivals.push({
        kind,
        key,
        at,
        openedAt: this.openedAt,
        server: this.server.name,
        storedAt,
      });
    switch (message.type) {
      case 'ball': {
        this.balls.push(message.seq);
        if (message.seq > newestBall.sequence) {
          newestBall = {
            sequence: message.seq,
            innings: message.ball.innings,
            over: message.ball.over,
          };
        }
        arrive('ball', String(message.seq), Date.parse(message.ball.bowledAt));
        break;
      }
      case 'chat:message':
        this.chat.push(message.message.sequence);
        arrive('chat', String(message.message.sequence), Date.parse(message.message.createdAt));
        break;
      case 'commentary':
      case 'commentary:unavailable':
        this.commentary.push(message.commentarySeq);
        arrive('commentary', String(message.commentarySeq));
        break;
      case 'innings:summary':
      case 'innings:summary:unavailable':
        this.summaries.push(message.summarySeq);
        arrive('summary', String(message.summarySeq));
        break;
      case 'prediction:submitted': {
        const { round, innings, over } = message.prediction;
        this.predictions.push(`submitted ${round}/${innings}/${over}`);
        arrive('prediction', this.predictions.at(-1)!);
        break;
      }
      case 'prediction:locked':
        this.predictions.push(`locked ${message.round}/${message.innings}/${message.over}`);
        arrive('prediction', this.predictions.at(-1)!);
        break;
      case 'prediction:scored':
        this.predictions.push(
          `${message.status} ${message.round}/${message.innings}/${message.over}`,
        );
        arrive('prediction', this.predictions.at(-1)!);
        break;
      case 'leaderboard:updated':
      case 'match':
        break;
    }
  }
}

// ---------------------------------------------------------------------------------------------
// The database, which is the truth

const database = new DataSource({ type: 'postgres', url: databaseUrl, ssl: false });

async function lastStoredBall(): Promise<number> {
  const [row] = await database.query<{ last: number }[]>(
    `SELECT last_sequence AS last FROM matches WHERE id = $1`,
    [MATCH],
  );
  return row?.last ?? 0;
}

async function migrate(): Promise<void> {
  const require = createRequire(import.meta.url);
  const cli = join(dirname(require.resolve('typeorm')), 'cli.js');
  const child = spawn(
    process.execPath,
    [cli, 'migration:run', '-d', 'dist/database/data-source.js'],
    {
      cwd: BACKEND,
      env: { ...process.env, DATABASE_URL: databaseUrl, DATABASE_SSL: 'false' },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  const log: LogLine[] = [];
  capture(child.stdout, log);
  capture(child.stderr, log);
  const [code] = (await once(child, 'exit')) as [number | null];
  if (code !== 0) fail(`The migrations failed:\n${tail(log)}`);
}

/** As before the first ball, without predictions, chat or AI text. */
async function resetDemoMatch(): Promise<void> {
  for (const statement of [
    `UPDATE match_simulations SET state = 'stopped', lease_owner = NULL, lease_expires_at = NULL`,
    `INSERT INTO match_simulations (match_id) VALUES ('${MATCH}') ON CONFLICT (match_id) DO NOTHING`,
    'TRUNCATE prediction_events, predictions',
    'TRUNCATE chat_messages, chat_counters, chat_rate_limits',
    'TRUNCATE ball_commentaries, commentary_counters, ask_rate_limits',
    'TRUNCATE innings_summaries, summary_counters',
    'DELETE FROM innings',
    `UPDATE matches SET status = 'scheduled', starts_at = NULL, round = 1, last_sequence = 0`,
  ]) {
    await database.query(statement);
  }
}

// ---------------------------------------------------------------------------------------------
// Measuring

const percentile = (sorted: number[], share: number): number =>
  sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * share))] ?? NaN;
function describe(values: number[]): string {
  if (values.length === 0) return 'none';
  const sorted = values.toSorted((x, y) => x - y);
  const ms = (value = NaN) => `${Math.round(value)} ms`;
  const [p50, p95, p99] = [0.5, 0.95, 0.99].map((share) => percentile(sorted, share));
  return `n=${sorted.length}, P50 ${ms(p50)}, P95 ${ms(p95)}, P99 ${ms(p99)}, max ${ms(sorted.at(-1))}`;
}

interface Phase {
  name: string;
  at: number;
}
const phases: Phase[] = [];
const startedAt = Date.now();
const elapsed = () => `${((Date.now() - startedAt) / 1_000).toFixed(1).padStart(6)} s`;
function beginPhase(name: string): void {
  phases.push({ name, at: Date.now() });
  console.log(`${elapsed()}  Phase: ${name}`);
}
const phaseAt = (at: number): string => phases.findLast((phase) => phase.at <= at)?.name ?? 'setup';
const note = (text: string) => console.log(`${elapsed()}  ${text}`);

/** Writes what both servers and Redis said into the folder of --logs, if there is one. */
function writeLogs(): void {
  if (!options.logs) return;
  const folder = options.logs;
  mkdirSync(folder, { recursive: true });
  const write = (name: string, log: LogLine[]) =>
    writeFileSync(
      join(folder, name),
      log.map(({ at, text }) => `${new Date(at).toISOString()} ${text}`).join('\n') + '\n',
    );
  write('server-a.log', a.log);
  write('server-b.log', b.log);
  write('redis.log', redis.log);
}

// A run that takes much longer than its phases is stuck: it fails, and says where.
setTimeout(
  () => {
    try {
      writeLogs();
    } finally {
      fail(`${elapsed()}  Stuck in the phase "${phases.at(-1)?.name ?? 'setup'}"; giving up`);
    }
  },
  8 * phaseMs + 6 * 60_000,
).unref();

/** Compares what a client received with what was stored. */
function compare(received: readonly number[], stored: readonly number[]) {
  const seen = new Set(received);
  const known = new Set(stored);
  return {
    missing: stored.filter((value) => !seen.has(value)).length,
    repeated: received.length - seen.size,
    outOfOrder: received.filter((value, index) => index > 0 && value < received[index - 1]!).length,
    unknown: received.filter((value) => !known.has(value)).length,
  };
}

// ---------------------------------------------------------------------------------------------
// The run

const redis = new Redis();
await redis.start();
note(
  `Redis ${String(await redis.command('INFO', 'server')).match(/redis_version:(\S+)/)?.[1]} is running`,
);

const jwtSecret = randomBytes(32).toString('hex');
const serverEnv: NodeJS.ProcessEnv = {
  ...process.env,
  DATABASE_URL: databaseUrl,
  DATABASE_SSL: 'false',
  REDIS_URL: redis.url,
  // Both servers must sign and check tokens with the same key.
  JWT_SECRET: jwtSecret,
  // On whatever backend/.env says: commentary is checked on both servers.
  AI_COMMENTARY: 'on',
  SIMULATOR_INTERVAL_MS: String(intervalMs),
  GROQ_API_KEY: '',
  CORS_ORIGINS: 'http://localhost:5173',
  TRUST_PROXY_HOPS: '0',
  NO_COLOR: '1',
};
const a = new ApiServer('A', await findFreePort(), serverEnv);
const b = new ApiServer('B', await findFreePort(), serverEnv);
const other = (server: ApiServer) => (server === a ? b : a);

await database.initialize();
await migrate();
await resetDemoMatch();
note(`Server A started in ${await a.start()} ms`);

// The simulator starts while A is the only server, so that A holds its lease: A is the server
// that crashes later, and B has to take over the bowling.
const admin = await signUp(a, 'Multi-instance admin');
await database.query(`UPDATE users SET role = 'admin' WHERE id = $1`, [admin.id]);
const simulate = (server: ApiServer, action: 'start' | 'stop') =>
  call(server, 'POST', `matches/${MATCH}/simulate`, { action }, admin.token);
const started = await simulate(a, 'start');
if (started.status >= 300) fail(`Starting the simulator: ${JSON.stringify(started)}`);
note(`Server B started in ${await b.start()} ms`);
await redis.waitForServers(2);
note('Both servers listen to Redis and publish to it');

/** Which process holds the lease of the simulator, over time. */
const owners: { at: number; owner: string | null }[] = [];
const ownerNames = new Map<string, string>();
let isRunning = true;
const watchingOwners = (async () => {
  while (isRunning) {
    const [row] = await database.query<{ owner: string | null }[]>(
      `SELECT lease_owner AS owner FROM match_simulations WHERE match_id = $1`,
      [MATCH],
    );
    const owner = row?.owner ?? null;
    if (owner !== owners.at(-1)?.owner) {
      owners.push({ at: Date.now(), owner });
      // Named by which servers were running when it first held the lease.
      if (owner && !ownerNames.has(owner)) {
        ownerNames.set(owner, !b.isUp ? 'A' : !a.isUp ? 'B' : ownerNames.size === 0 ? 'A' : '?');
      }
    }
    await sleep(100);
  }
})();
const bowlerAt = (at: number): string => {
  const owner = owners.findLast((entry) => entry.at <= at)?.owner;
  return owner ? (ownerNames.get(owner) ?? '?') : '?';
};

// Authentication: each server checks every token itself.
const authResults: { check: string; passed: boolean }[] = [];
const expectAuth = (check: string, passed: boolean) => authResults.push({ check, passed });
async function refusal(server: ApiServer, isPlain: boolean, token: string): Promise<number> {
  try {
    const connection = await openConnection(
      server,
      isPlain,
      token,
      null,
      () => undefined,
      () => undefined,
      () => undefined,
    );
    connection.close();
    return 101;
  } catch (error) {
    return error instanceof Refused ? error.status : -1;
  }
}
{
  const onA = await signUp(a, 'Signed up on A');
  const onB = await signUp(b, 'Signed up on B');
  for (const [account, server] of [
    [onA, b],
    [onB, a],
  ] as const) {
    const me = await call(server, 'GET', 'auth/me', undefined, account.token);
    expectAuth(
      `a token from ${other(server).name} works on ${server.name}`,
      me.status === 200 && userSchema.parse(me.body).id === account.id,
    );
  }
  for (const server of [a, b]) {
    const bad = 'not-a-token';
    expectAuth(
      `${server.name} refuses a bad token over REST`,
      (await call(server, 'GET', 'auth/me', undefined, bad)).status === 401,
    );
    expectAuth(
      `${server.name} refuses a bad token over WebSocket`,
      (await refusal(server, true, bad)) === 401,
    );
    expectAuth(
      `${server.name} refuses a bad token over Socket.IO`,
      (await refusal(server, false, bad)) === 401,
    );
    const asFan = await call(
      server,
      'POST',
      `matches/${MATCH}/simulate`,
      { action: 'start' },
      onA.token,
    );
    expectAuth(`${server.name} refuses the simulator to a fan`, asFan.status === 403);
  }
  await database.query(`UPDATE users SET status = 'disabled' WHERE id = $1`, [onB.id]);
  for (const server of [a, b]) {
    expectAuth(
      `${server.name} refuses a disabled user over REST`,
      (await call(server, 'GET', 'auth/me', undefined, onB.token)).status === 401,
    );
    expectAuth(
      `${server.name} refuses a disabled user over WebSocket`,
      (await refusal(server, true, onB.token)) === 401,
    );
    expectAuth(
      `${server.name} refuses a disabled user over Socket.IO`,
      (await refusal(server, false, onB.token)) === 401,
    );
  }
}
note(
  `Authentication: ${authResults.filter((result) => result.passed).length} of ${authResults.length} checks passed`,
);

// Fans, signed up on both servers: each allows 20 sign-ups a minute from one address.
const fans: Account[] = [];
for (let index = 0; index < 16; index += 1) {
  fans.push(await signUp(index % 2 ? b : a, `Fan ${index + 1}`));
}

const clients = Array.from({ length: clientCount }, (_, index) => {
  const isSignedIn = (index >> 2) % 2 === 0;
  return new Client(
    index % 2 === 0 ? a : b,
    (index >> 1) % 2 === 0,
    isSignedIn ? fans[index % fans.length]! : null,
  );
});
const movers = clients.slice(0, MOVERS);
await Promise.all(clients.map((client) => client.connect()));
note(
  `${clients.length} clients are connected: ${clients.filter((c) => c.server === a).length} on A, ${clients.filter((c) => c.server === b).length} on B`,
);

// Fans chat and predict through both servers, while the match goes on.
interface Posted {
  kind: 'chat' | 'prediction';
  server: string;
  status: number | 'interrupted';
  at: number;
}
const posted: Posted[] = [];
/** The server through which each chat message was posted, by its sequence number. */
const chatServers = new Map<number, string>();
const { oversPerInnings } = matchDetailSchema.parse(
  (await call(b, 'GET', `matches/${MATCH}`)).body,
);
let turn = 0;
async function postNext(kind: Posted['kind']): Promise<void> {
  turn += 1;
  const fan = fans[turn % fans.length]!;
  let server = turn % 2 ? a : b;
  if (!server.isUp) server = other(server);
  const at = Date.now();
  try {
    if (kind === 'chat') {
      const answer = await call(
        server,
        'POST',
        `matches/${MATCH}/chat`,
        { text: `Message ${turn} through ${server.name}` },
        fan.token,
      );
      if (answer.status === 201)
        chatServers.set(chatMessageSchema.parse(answer.body).sequence, server.name);
      posted.push({ kind, server: server.name, status: answer.status, at });
    } else {
      const over = newestBall.over + 2;
      if (oversPerInnings !== null && over >= oversPerInnings) return;
      const bucket = RUNS_BUCKETS[turn % RUNS_BUCKETS.length]!;
      const answer = await call(
        server,
        'POST',
        `matches/${MATCH}/predictions`,
        { innings: newestBall.innings, over, bucket },
        fan.token,
      );
      posted.push({ kind, server: server.name, status: answer.status, at });
    }
  } catch {
    posted.push({ kind, server: server.name, status: 'interrupted', at });
  }
}
const traffic = (async () => {
  for (let tick = 0; isRunning; tick += 1) {
    await postNext('chat');
    if (tick % 2 === 0) await postNext('prediction');
    await sleep(600);
  }
})();

// Phase 1: everything works.
beginPhase('normal');
await sleep(phaseMs);

// Phase 2: some clients leave one server, and come back to the other with their cursors.
beginPhase('clients move');
await Promise.all(movers.map((client) => client.moveTo(other(client.server))));
const moveReplays = movers.map((client) => client.replays.at(-1)!.ms);
note(`${movers.length} clients moved to the other server; replay ${describe(moveReplays)}`);
await sleep(phaseMs);

// Phase 3: Redis goes down. The servers find changes in PostgreSQL instead.
beginPhase('Redis down');
const ballsBeforeOutage = await lastStoredBall();
await redis.kill();
await sleep(phaseMs);
const ballsInOutage = (await lastStoredBall()) - ballsBeforeOutage;
note(`${ballsInOutage} balls were bowled while Redis was down`);

// Phase 4: Redis is back, on the same port with the same password.
beginPhase('Redis back');
const redisBackAt = Date.now();
await redis.start();
await redis.waitForServers(2);
const subscribedMs = Date.now() - redisBackAt;
const worksAgain = (server: ApiServer, task: string) =>
  server.log.find((line) => line.at >= redisBackAt && line.text.includes(`Works again (${task})`))
    ?.at;
const recoveryDeadline = Date.now() + 30_000;
while (
  [a, b].some(
    (server) =>
      !worksAgain(server, 'publishing to Redis') || !worksAgain(server, 'listening to Redis'),
  ) &&
  Date.now() < recoveryDeadline
) {
  await sleep(50);
}
const recoveries = [a, b].flatMap((server) =>
  ['publishing to Redis', 'listening to Redis'].map((task) => {
    const at = worksAgain(server, task);
    return `${server.name} ${task}: ${at ? `${at - redisBackAt} ms` : 'never'}`;
  }),
);
note(
  `Redis is back; both servers subscribed again after ${subscribedMs} ms (${recoveries.join(', ')})`,
);
await sleep(phaseMs);

// Phase 5: server A, which bowls, crashes. B takes over the bowling once A's lease runs out.
beginPhase('server A down');
const crashedAt = Date.now();
await a.kill();
await sleep(phaseMs / 2);
const takeover = await database.query<{ before: string; after: string }[]>(
  `SELECT (SELECT extract(epoch FROM max(bowled_at)) * 1000 FROM balls
           WHERE match_id = $1 AND bowled_at < to_timestamp($2 / 1000.0))::text AS before,
          (SELECT extract(epoch FROM min(bowled_at)) * 1000 FROM balls
           WHERE match_id = $1 AND bowled_at >= to_timestamp($2 / 1000.0))::text AS after`,
  [MATCH, crashedAt],
);
const takeoverGapMs = Number(takeover[0]?.after) - Number(takeover[0]?.before);
note(`B bowls instead of A; the gap between two balls was ${Math.round(takeoverGapMs)} ms`);

// Phase 6: A starts again. Its clients come back to it with their cursors.
const restartMs = await a.start();
beginPhase('server A back');
await redis.waitForServers(2);
note(`Server A started again in ${restartMs} ms`);
const homeOfA = clients.filter((client) => client.server === a);
/** The replay of a client's reconnection after the crash, once it has caught up. */
const replayAfterCrash = (client: Client) =>
  client.replays.findLast((replay) => replay.at >= crashedAt)?.ms;
const reconnectDeadline = Date.now() + 30_000;
while (
  homeOfA.some((client) => replayAfterCrash(client) === undefined) &&
  Date.now() < reconnectDeadline
) {
  await sleep(50);
}
const crashReplays = homeOfA.map((client) => replayAfterCrash(client) ?? NaN);
const caughtUp = crashReplays.filter((value) => !Number.isNaN(value));
note(
  `${caughtUp.length} of ${homeOfA.length} clients of A are back and caught up; replay ${describe(caughtUp)}`,
);
await sleep(phaseMs);

// The end: no more balls, and the AI work that is due is finished.
beginPhase('finish');
isRunning = false;
await traffic;
await watchingOwners;
const stopped = await simulate(b, 'stop');
const settleDeadline = Date.now() + 90_000;
for (;;) {
  const [row] = await database.query<{ due: number }[]>(
    `SELECT (SELECT count(*) FROM ball_commentaries WHERE match_id = $1 AND sequence IS NULL)
          + (SELECT count(*) FROM innings_summaries WHERE match_id = $1 AND sequence IS NULL) AS due`,
    [MATCH],
  );
  if (Number(row?.due) === 0) break;
  if (Date.now() > settleDeadline) {
    note(`${row?.due} AI jobs are still due; they are left out`);
    break;
  }
  await sleep(200);
}

// The truth.
const rows = async (sql: string) =>
  (await database.query<{ seq: number; at: string | null }[]>(sql, [MATCH])).map(({ seq, at }) => ({
    seq,
    at: at === null ? NaN : Number(at),
  }));
const storedBalls = await rows(
  `SELECT sequence AS seq, (extract(epoch FROM bowled_at) * 1000)::text AS at
   FROM balls WHERE match_id = $1 ORDER BY sequence`,
);
const storedChat = await rows(
  `SELECT sequence AS seq, (extract(epoch FROM created_at) * 1000)::text AS at
   FROM chat_messages WHERE match_id = $1 AND sequence IS NOT NULL ORDER BY sequence`,
);
const storedCommentary = await rows(
  `SELECT sequence AS seq, (extract(epoch FROM generated_at) * 1000)::text AS at
   FROM ball_commentaries WHERE match_id = $1 AND sequence IS NOT NULL ORDER BY sequence`,
);
const storedSummaries = await rows(
  `SELECT sequence AS seq, (extract(epoch FROM completed_at) * 1000)::text AS at
   FROM innings_summaries WHERE match_id = $1 AND sequence IS NOT NULL ORDER BY sequence`,
);
const storedPredictionEvents = (
  await database.query<
    {
      id: string;
      type: string;
      round: number;
      innings: number;
      over: number;
      userId: string | null;
      at: string;
    }[]
  >(
    `SELECT id::text, type::text, round, innings_number AS innings, over_number AS over,
            user_id AS "userId", (extract(epoch FROM created_at) * 1000)::text AS at
     FROM prediction_events WHERE match_id = $1
     -- The column, not the text above it: as text, 1000 would come before 999.
     ORDER BY prediction_events.id`,
    [MATCH],
  )
).map((event) => ({
  ...event,
  key: `${event.type} ${event.round}/${event.innings}/${event.over}`,
  at: Number(event.at),
}));
const [{ lastSequence: recordedLast } = { lastSequence: -1 }] = await database.query<
  { lastSequence: number }[]
>(`SELECT last_sequence AS "lastSequence" FROM matches WHERE id = $1`, [MATCH]);

// Everything stored has to arrive.
const catchUpDeadline = Date.now() + 30_000;
const lastOf = (values: { seq: number }[]) => values.at(-1)?.seq ?? 0;
while (
  clients.some(
    (client) =>
      (client.balls.at(-1) ?? 0) < lastOf(storedBalls) ||
      (client.chat.at(-1) ?? 0) < lastOf(storedChat) ||
      (client.commentary.at(-1) ?? 0) < lastOf(storedCommentary) ||
      (client.summaries.at(-1) ?? 0) < lastOf(storedSummaries),
  ) &&
  Date.now() < catchUpDeadline
) {
  await sleep(50);
}
await sleep(500);
for (const client of clients) client.stop();
const lostConnections = clients.reduce((sum, client) => sum + client.lost, 0);

// ---------------------------------------------------------------------------------------------
// The report

const isContiguous = (values: { seq: number }[]) =>
  values.every(({ seq }, index) => seq === index + 1);
const integrity = {
  balls: isContiguous(storedBalls) && recordedLast === lastOf(storedBalls),
  chat: isContiguous(storedChat),
  commentary: isContiguous(storedCommentary),
  summaries: isContiguous(storedSummaries),
};

const totals = { missing: 0, repeated: 0, outOfOrder: 0, unknown: 0 };
const byKind: Record<string, typeof totals> = {};
function add(kind: string, result: typeof totals): void {
  const sum = (byKind[kind] ??= { missing: 0, repeated: 0, outOfOrder: 0, unknown: 0 });
  for (const name of Object.keys(totals) as (keyof typeof totals)[]) {
    sum[name] += result[name];
    totals[name] += result[name];
  }
}
/** A time of this run, in seconds from its start. */
const relative = (at: number) =>
  Number.isFinite(at) ? `${((at - startedAt) / 1_000).toFixed(1)} s` : 'the end';
/** Sequence numbers in short: 3-7, 9. */
function ranges(values: number[]): string {
  const parts: string[] = [];
  for (let index = 0; index < values.length;) {
    let end = index;
    while (values[end + 1] === values[end]! + 1) end += 1;
    parts.push(end === index ? `${values[index]}` : `${values[index]}-${values[end]}`);
    index = end + 1;
  }
  return parts.join(', ');
}
const clientName = (client: Client) =>
  `client ${clients.indexOf(client) + 1} (${client.server.name}, ${client.isPlain ? 'WebSocket' : 'Socket.IO'}, ${client.account ? 'signed in' : 'guest'})`;
/** What each client missed or got out of order, with when it was stored and connected. */
const gaps: string[] = [];
for (const client of clients) {
  for (const [kind, received, stored] of [
    ['balls', client.balls, storedBalls],
    ['chat', client.chat, storedChat],
    ['commentary', client.commentary, storedCommentary],
    ['summaries', client.summaries, storedSummaries],
  ] as const) {
    add(
      kind,
      compare(
        received,
        stored.map(({ seq }) => seq),
      ),
    );
    const seen = new Set(received);
    const missed = stored.filter(({ seq }) => !seen.has(seq));
    if (missed.length === 0) continue;
    gaps.push(
      `${clientName(client)} lacks ${kind} ${ranges(missed.map(({ seq }) => seq))}, stored ${relative(missed[0]!.at)} to ${relative(missed.at(-1)!.at)}; connected ${client.windows.map((window) => `${relative(window.from)} to ${relative(window.to)}`).join(', ')}`,
    );
  }

  // Predictions are not replayed: what matters is the time the client was connected.
  const own = storedPredictionEvents.filter(
    (event) => event.type !== 'submitted' || event.userId === client.account?.id,
  );
  const position = new Map(own.map((event, index) => [event.key, index]));
  const isInside = (at: number) =>
    client.windows.some(
      (window) => at > window.from + WINDOW_MARGIN_MS && at < window.to - WINDOW_MARGIN_MS,
    );
  const expected = own
    .filter((event) => isInside(event.at))
    .map((event) => position.get(event.key)!);
  const received = client.predictions.map((key) => position.get(key) ?? -1);
  const result = compare(
    received.filter((value) => value >= 0),
    expected,
  );
  add('predictions', {
    // Events at the edges of a connection may have been sent, or not.
    missing: result.missing,
    repeated: result.repeated,
    outOfOrder: result.outOfOrder,
    unknown: received.filter((value) => value < 0).length,
  });
  const describeEvent = (key: string) => {
    const event = own[position.get(key)!]!;
    const arrival = client.arrivals.find((each) => each.kind === 'prediction' && each.key === key);
    return `"${key}" (event ${event.id}, stored ${relative(event.at)}, arrived ${arrival ? relative(arrival.at) : '?'} on ${arrival?.server ?? '?'})`;
  };
  const known = client.predictions.filter((key) => position.has(key));
  for (let index = 1; index < known.length; index += 1) {
    if (position.get(known[index]!)! > position.get(known[index - 1]!)!) continue;
    gaps.push(
      `${clientName(client)} got ${describeEvent(known[index - 1]!)} before ${describeEvent(known[index]!)}; connected ${client.windows.map((window) => `${relative(window.from)} to ${relative(window.to)}`).join(', ')}`,
    );
  }
}

// Delays, from when each thing was stored until it arrived, on a connection that was open then.
const storedAt = {
  commentary: new Map(storedCommentary.map(({ seq, at }) => [String(seq), at])),
  summary: new Map(storedSummaries.map(({ seq, at }) => [String(seq), at])),
  prediction: new Map<string, number>(),
};
interface Delay {
  kind: Arrival['kind'];
  phase: string;
  ms: number;
  isCrossServer: boolean | null;
  /** Which client, what, and when, to explain the longest delays. */
  detail: string;
}
const delays: Delay[] = [];
for (const client of clients) {
  const ownEvents = storedPredictionEvents.filter(
    (event) => event.type !== 'submitted' || event.userId === client.account?.id,
  );
  const predictionTimes = new Map(ownEvents.map((event) => [event.key, event.at]));
  for (const arrival of client.arrivals) {
    const stored =
      arrival.kind === 'ball' || arrival.kind === 'chat'
        ? arrival.storedAt
        : arrival.kind === 'prediction'
          ? predictionTimes.get(arrival.key)
          : storedAt[arrival.kind].get(arrival.key);
    if (stored === undefined || Number.isNaN(stored) || stored < arrival.openedAt) continue;
    const origin =
      arrival.kind === 'ball'
        ? bowlerAt(stored)
        : arrival.kind === 'chat'
          ? chatServers.get(Number(arrival.key))
          : undefined;
    delays.push({
      kind: arrival.kind,
      phase: phaseAt(arrival.at),
      ms: arrival.at - stored,
      isCrossServer: origin === undefined || origin === '?' ? null : origin !== arrival.server,
      detail: `${clientName(client)} on ${arrival.server}: ${arrival.kind} ${arrival.key} from ${origin ?? '?'}, stored ${relative(stored)}, arrived ${relative(arrival.at)}, connected at ${relative(arrival.openedAt)}`,
    });
  }
}

const line = (text = '') => console.log(text);
line();
line('=== Multi-instance test: 2 API processes, 1 Redis, 1 PostgreSQL ===');
line(
  `Clients: ${clients.length} (${clients.filter((c) => c.isPlain).length} plain WebSocket, ${clients.filter((c) => !c.isPlain).length} Socket.IO; ${clients.filter((c) => c.account).length} signed in)`,
);
line(`Simulator interval: ${intervalMs} ms; each phase ${phaseMs / 1_000} s`);
line(
  `Stored: ${storedBalls.length} balls, ${storedChat.length} chat messages, ${storedCommentary.length} commentary events, ${storedSummaries.length} innings summaries, ${storedPredictionEvents.length} prediction events`,
);
line(
  `Bowled by: ${[...new Set(storedBalls.map(({ at }) => bowlerAt(at)))].join(', ')} (lease owners in order: ${owners
    .filter((o) => o.owner)
    .map((o) => ownerNames.get(o.owner!) ?? '?')
    .join(' -> ')})`,
);
const outcome = (kind: Posted['kind']) => {
  const counts = new Map<string, number>();
  for (const post of posted.filter((each) => each.kind === kind)) {
    const key = `${post.status}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts].map(([status, count]) => `${count}x ${status}`).join(', ');
};
line(`Chat posts: ${outcome('chat')}; prediction posts: ${outcome('prediction')}`);
line();
line('Database integrity (sequence numbers 1..n without gaps):');
for (const [name, isFine] of Object.entries(integrity))
  line(`  ${name}: ${isFine ? 'ok' : 'BROKEN'}`);
line();
line('Delivery (every client, over all its connections):');
for (const [kind, sum] of Object.entries(byKind)) {
  line(
    `  ${kind.padEnd(12)} missing ${sum.missing}, duplicated ${sum.repeated}, out of order ${sum.outOfOrder}, unknown ${sum.unknown}`,
  );
}
if (gaps.length > 0) {
  line(`What clients lack, or got out of order (${gaps.length} cases, the first 12):`);
  for (const gap of gaps.slice(0, 12)) line(`  ${gap}`);
}
line();
line('Delay from storing to arrival, live events only:');
for (const phase of ['setup', ...phases.map(({ name }) => name)]) {
  const inPhase = delays.filter((delay) => delay.phase === phase);
  if (inPhase.length === 0) continue;
  line(`  ${phase}:`);
  for (const kind of ['ball', 'chat', 'commentary', 'summary', 'prediction'] as const) {
    const ofKind = inPhase.filter((delay) => delay.kind === kind);
    if (ofKind.length === 0) continue;
    line(`    ${kind.padEnd(11)} ${describe(ofKind.map(({ ms }) => ms))}`);
    if (kind === 'ball' || kind === 'chat') {
      const cross = ofKind.filter((delay) => delay.isCrossServer === true).map(({ ms }) => ms);
      const same = ofKind.filter((delay) => delay.isCrossServer === false).map(({ ms }) => ms);
      line(`      from the other server: ${describe(cross)}`);
      line(`      from the same server:  ${describe(same)}`);
    }
  }
}
line('The longest delays:');
for (const delay of delays.toSorted((x, y) => y.ms - x.ms).slice(0, 8)) {
  line(`  ${Math.round(delay.ms)} ms in "${delay.phase}": ${delay.detail}`);
}
line();
line(`Replay after moving to the other server: ${describe(moveReplays)}`);
line(
  `Replay after server A came back:         ${describe(caughtUp)} (${homeOfA.length - caughtUp.length} did not catch up)`,
);
line(
  `Connections lost without being closed:   ${lostConnections} (expected: the ${homeOfA.length} clients of A when it crashed)`,
);
line(
  `Balls while Redis was down: ${ballsInOutage}; Redis recovery: subscribed after ${subscribedMs} ms; ${recoveries.join(', ')}`,
);
line(
  `Lease takeover after A crashed: ${Math.round(takeoverGapMs)} ms between two balls; A restarted in ${restartMs} ms`,
);
line(`Stopping the simulator through B: HTTP ${stopped.status}`);
line();
line('Authentication on both servers:');
for (const { check, passed } of authResults) line(`  ${passed ? 'ok  ' : 'FAIL'} ${check}`);

// Nothing that would let a reader of the logs reach Redis, or sign tokens.
const secrets = [redis.password, jwtSecret, 'redis://', 'rediss://'];
const leaks = [
  ...[a, b].flatMap((server) =>
    server.log
      .filter(
        ({ text }) =>
          secrets.some((secret) => text.includes(secret)) || text.includes(String(redis.port)),
      )
      .map(({ text }) => `${server.name}: ${text}`),
  ),
  ...redis.log
    .filter(({ text }) => text.includes(redis.password))
    .map(({ text }) => `Redis: ${text}`),
];
const complaints = [a, b].map(
  (server) => `${server.name} ${server.log.filter(({ text }) => text.includes('Failed (')).length}`,
);
line();
line(
  `Log lines about failures: ${complaints.join(', ')}; lines that reveal a secret: ${leaks.length}`,
);
for (const leak of leaks.slice(0, 5)) line(`  ${leak}`);

writeLogs();

const normal = delays.filter((delay) => NORMAL_PHASES.includes(delay.phase));
const normalBalls = normal.filter((delay) => delay.kind === 'ball').map(({ ms }) => ms);
const failures = [
  ...Object.entries(integrity)
    .filter(([, isFine]) => !isFine)
    .map(([name]) => `the stored ${name} have gaps`),
  ...(totals.missing + totals.repeated + totals.outOfOrder + totals.unknown > 0
    ? ['events were missing, duplicated, out of order or unknown']
    : []),
  ...authResults.filter(({ passed }) => !passed).map(({ check }) => `authentication: ${check}`),
  ...(leaks.length > 0 ? ['a secret is in the logs'] : []),
  ...(normalBalls.length === 0 ? ['no ball was delivered under normal conditions'] : []),
  ...(normal.every((delay) => delay.kind !== 'chat')
    ? ['no chat message was delivered under normal conditions']
    : []),
  ...(Math.max(...normalBalls) >= LONGEST_NORMAL_DELAY_MS
    ? [`a ball took ${LONGEST_NORMAL_DELAY_MS} ms or more under normal conditions`]
    : []),
  ...(['chat', 'commentary', 'prediction'] as const)
    .map((kind) =>
      normal
        .filter((delay) => delay.kind === kind)
        .map(({ ms }) => ms)
        .toSorted((x, y) => x - y),
    )
    .filter((values) => percentile(values, 0.99) >= LONGEST_NORMAL_DELAY_MS)
    .map(
      () =>
        `P99 of an event kind was ${LONGEST_NORMAL_DELAY_MS} ms or more under normal conditions`,
    ),
  ...(ballsInOutage === 0 ? ['no ball was bowled while Redis was down'] : []),
  ...(storedSummaries.length === 0 ? ['no innings ended, so no summary was delivered'] : []),
  ...(posted.some(({ status }) => typeof status === 'number' && status >= 500)
    ? ['a post failed with a server error']
    : []),
  ...(stopped.status >= 300 ? ['the simulator could not be stopped through B'] : []),
  ...(caughtUp.length < homeOfA.length
    ? [`${homeOfA.length - caughtUp.length} clients of A did not catch up after it came back`]
    : []),
  // Only the crash of A may end connections: not Redis going down, nor anything else.
  ...(lostConnections === homeOfA.length
    ? []
    : [`${lostConnections} connections were lost, not the ${homeOfA.length} of the crash`]),
];

await a.kill();
await b.kill();
await redis.kill();
await database.destroy();
line();
if (failures.length === 0) line('PASSED');
else line(`FAILED:\n${failures.map((failure) => `  - ${failure}`).join('\n')}`);
process.exit(failures.length === 0 ? 0 : 1);
