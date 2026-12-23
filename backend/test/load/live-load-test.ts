/**
 * Follows a match with many clients at once, on any server, and checks that each of
 * them got every ball exactly once, in order and in time. See docs/testing.md.
 */
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import {
  ballHistorySchema,
  LIVE_PATH,
  liveMessageSchema,
  matchDetailSchema,
} from '@krikbuzz/shared';
import { io } from 'socket.io-client';
import { WebSocket } from 'ws';

const LONGEST_DELAY_MS = 1_000;
const CONNECTION_TIMEOUT_MS = 10_000;

const { values: options } = parseArgs({
  options: {
    url: { type: 'string', default: 'http://localhost:4000' },
    match: { type: 'string', default: 'demo' },
    clients: { type: 'string', default: '50' },
    seconds: { type: 'string', default: '60' },
    /** Where the clients start. Without it, they ask for new balls only. */
    since: { type: 'string' },
    /** Every client loses its connection about this often, in seconds. 0 for never. */
    'drop-every': { type: 'string', default: '0' },
    /** `plain`, `socket.io`, or half of the clients each. */
    transport: { type: 'string', default: 'both' },
  },
});

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}
const numberOf = (name: 'clients' | 'seconds' | 'drop-every' | 'since'): number => {
  const value = Number(options[name]);
  return Number.isFinite(value) && value >= 0 ? value : fail(`--${name} must be a number`);
};

const origin = new URL(options.url).origin;
const matchUrl = `${origin}/api/matches/${encodeURIComponent(options.match)}`;

async function readMatch() {
  const response = await fetch(matchUrl);
  if (!response.ok) fail(`${matchUrl} answered with status ${response.status}`);
  return matchDetailSchema.parse(await response.json());
}

interface Connection {
  close: () => void;
}

/** @returns once the connection is open */
function open(
  isPlain: boolean,
  since: number,
  onMessage: (data: unknown) => void,
  onClose: () => void,
): Promise<Connection> {
  const query = { matchId: options.match, since: String(since) };
  return new Promise((resolve, reject) => {
    if (isPlain) {
      const address = `${origin.replace(/^http/, 'ws')}${LIVE_PATH}?${new URLSearchParams(query).toString()}`;
      const socket = new WebSocket(address, { handshakeTimeout: CONNECTION_TIMEOUT_MS });
      socket.on('open', () => resolve({ close: () => socket.terminate() }));
      socket.on('message', (data: Buffer) => onMessage(JSON.parse(data.toString())));
      socket.on('close', onClose);
      socket.on('error', reject);
    } else {
      const socket = io(origin, {
        path: LIVE_PATH,
        transports: ['websocket'],
        query,
        forceNew: true,
        reconnection: false,
        timeout: CONNECTION_TIMEOUT_MS,
      });
      socket.on('connect', () => resolve({ close: () => socket.disconnect() }));
      socket.on('message', onMessage);
      socket.on('disconnect', onClose);
      socket.on('connect_error', reject);
    }
  });
}

class Client {
  readonly balls: number[] = [];
  /** For each ball that was bowled while this client was connected and up to date. */
  readonly delays: number[] = [];
  /** How long it took to receive everything that was stored before the test. */
  replayTime = 0;
  readonly connectionTimes: number[] = [];
  /** Connections that ended although nobody here ended them. */
  lostConnections = 0;
  private connection: Connection | null = null;
  private connectedAt = 0;
  private upToDateAt = Infinity;

  // Node runs this file without compiling it, which rules out parameter properties.
  private readonly isPlain: boolean;
  private readonly start: number;
  private readonly onBall: (seq: number, at: number) => void;

  constructor(isPlain: boolean, start: number, onBall: (seq: number, at: number) => void) {
    this.isPlain = isPlain;
    this.start = start;
    this.onBall = onBall;
  }

  get last(): number {
    return this.balls.at(-1) ?? this.start;
  }

  async connect(): Promise<void> {
    const startedAt = performance.now();
    this.connectedAt = Date.now();
    let isCurrent = true;
    this.connection = await open(
      this.isPlain,
      this.last,
      (data) => isCurrent && this.receive(data),
      () => {
        if (isCurrent && this.connection) this.lostConnections += 1;
        isCurrent = false;
      },
    );
    this.connectionTimes.push(performance.now() - startedAt);
    if (this.last >= newestAtStart) this.upToDateAt = Date.now();
  }

  disconnect(): void {
    const { connection } = this;
    this.connection = null;
    this.upToDateAt = Infinity;
    connection?.close();
  }

  /** Loses the connection again and again, and comes back with the last number it saw. */
  async keepDropping(everySeconds: number, until: number): Promise<void> {
    for (;;) {
      await sleep(everySeconds * 1_000 * (0.5 + Math.random()));
      if (Date.now() > until) return;
      this.disconnect();
      await sleep(Math.random() * 3_000);
      await this.connect();
    }
  }

  private receive(data: unknown): void {
    const now = Date.now();
    const message = liveMessageSchema.parse(data);
    if (message.type !== 'ball') return;
    this.balls.push(message.seq);
    if (this.upToDateAt === Infinity && message.seq >= newestAtStart) {
      this.upToDateAt = now;
      this.replayTime = now - this.connectedAt;
    }
    const bowledAt = Date.parse(message.ball.bowledAt);
    if (bowledAt < this.upToDateAt) return;
    this.delays.push(now - bowledAt);
    this.onBall(message.seq, now);
  }
}

const percentile = (sorted: number[], share: number): number =>
  sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * share))] ?? NaN;
function describe(values: number[]): string {
  if (values.length === 0) return 'no values';
  const sorted = values.toSorted((a, b) => a - b);
  const [half, most, nearlyAll] = [0.5, 0.95, 0.99].map((share) => percentile(sorted, share));
  const ms = (value = NaN) => `${Math.round(value)} ms`;
  return `half ${ms(half)}, 95% ${ms(most)}, 99% ${ms(nearlyAll)}, longest ${ms(sorted.at(-1))}`;
}

const match = await readMatch();
if (match.simulation && !match.simulation.running) {
  fail('The simulation is paused, so there is nothing to receive. Start it first.');
}
const newestAtStart = match.lastSequence;
const start = options.since === undefined ? newestAtStart : numberOf('since');
const clientCount = numberOf('clients');
const seconds = numberOf('seconds');
const dropEvery = numberOf('drop-every');
if (!['plain', 'socket.io', 'both'].includes(options.transport)) fail('Unknown --transport');

/** When the first and the last client got each ball. */
const arrivals = new Map<number, { first: number; last: number }>();
const clients = Array.from({ length: clientCount }, (_, index) => {
  const isPlain = options.transport === 'both' ? index % 2 === 0 : options.transport === 'plain';
  return new Client(isPlain, start, (seq, at) => {
    const arrival = arrivals.get(seq) ?? { first: at, last: at };
    arrival.last = at;
    arrivals.set(seq, arrival);
  });
});

console.log(`${clientCount} clients follow "${options.match}" on ${origin}, from ball ${start}`);
await Promise.all(clients.map((client) => client.connect()));
const end = Date.now() + seconds * 1_000;
await Promise.all([
  sleep(seconds * 1_000),
  ...(dropEvery > 0 ? clients.map((client) => client.keepDropping(dropEvery, end)) : []),
]);

// Everything that is stored now has to arrive.
const { lastSequence } = await readMatch();
const deadline = Date.now() + 10_000;
while (clients.some(({ last }) => last < lastSequence) && Date.now() < deadline) await sleep(20);
const last = Math.max(lastSequence, ...clients.map((client) => client.last));
for (const client of clients) client.disconnect();

const response = await fetch(`${matchUrl}/balls?since=${start}`);
const stored = ballHistorySchema
  .parse(await response.json())
  .balls.map(({ sequence }) => sequence)
  .filter((sequence) => sequence <= last);

let missing = 0;
let repeated = 0;
let outOfOrder = 0;
for (const client of clients) {
  const received = new Set(client.balls);
  // Clients stop at slightly different moments, and only the end may differ.
  missing += stored.filter((seq) => seq <= lastSequence && !received.has(seq)).length;
  repeated += client.balls.length - received.size;
  outOfOrder += client.balls.filter((seq, index) => seq < (client.balls[index - 1] ?? 0)).length;
}
const delays = clients.flatMap((client) => client.delays);
const connections = clients.flatMap((client) => client.connectionTimes);
const lost = clients.reduce((sum, client) => sum + client.lostConnections, 0);
const spreads = [...arrivals.values()].map((arrival) => arrival.last - arrival.first);
const longest = delays.reduce((a, b) => Math.max(a, b), 0);

console.log(`Connections opened: ${connections.length} (${describe(connections)})`);
console.log(`Connections lost:   ${lost}`);
if (start < newestAtStart) {
  const replays = clients.map((client) => client.replayTime);
  console.log(`Replay of ${newestAtStart - start} balls: ${describe(replays)}`);
}
console.log(`Balls stored:       ${stored.length}`);
console.log(`Balls received:     ${clients.reduce((sum, { balls }) => sum + balls.length, 0)}`);
console.log(`Missing: ${missing}, repeated: ${repeated}, out of order: ${outOfOrder}`);
console.log(`Delay of new balls: ${describe(delays)}`);
if (dropEvery === 0) console.log(`Between the first and the last client: ${describe(spreads)}`);
if (delays.some((delay) => delay < 0)) {
  console.log('Some delays are negative: the clocks of this computer and the database differ.');
}

const isPassed =
  stored.length > 0 &&
  delays.length > 0 &&
  missing + repeated + outOfOrder + lost === 0 &&
  longest < LONGEST_DELAY_MS;
console.log(isPassed ? 'PASSED' : `FAILED (the longest delay allowed is ${LONGEST_DELAY_MS} ms)`);
process.exit(isPassed ? 0 : 1);
