/**
 * Many clients follow the fan chat of a match while fans post to it, on any server. Checks
 * that each client got every approved message exactly once, in order and in time, also when
 * clients lose their connection and come back. See docs/testing.md.
 */
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import {
  CHAT_LARGEST_PAGE,
  CHAT_RATE_LIMIT,
  chatPageSchema,
  LIVE_PATH,
  liveMessageSchema,
  type ChatMessage,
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
    /** Fans who post. Sign-ups are limited to 20 a minute for each address. */
    fans: { type: 'string', default: '10' },
    seconds: { type: 'string', default: '30' },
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
const numberOf = (name: 'clients' | 'fans' | 'seconds' | 'drop-every'): number => {
  const value = Number(options[name]);
  return Number.isFinite(value) && value >= 0 ? value : fail(`--${name} must be a number`);
};

const origin = new URL(options.url).origin;
const chatUrl = `${origin}/api/matches/${encodeURIComponent(options.match)}/chat`;

/** Every approved message after `after`, page by page. */
async function readChat(after: number): Promise<ChatMessage[]> {
  const messages: ChatMessage[] = [];
  for (let hasLater = true; hasLater;) {
    const from = messages.at(-1)?.sequence ?? after;
    const response = await fetch(`${chatUrl}?after=${from}&limit=${CHAT_LARGEST_PAGE}`);
    if (!response.ok) fail(`${chatUrl} answered with status ${response.status}`);
    const page = chatPageSchema.parse(await response.json());
    messages.push(...page.messages);
    hasLater = page.hasLater;
  }
  return messages;
}

async function lastMessage(): Promise<number> {
  const response = await fetch(`${chatUrl}?limit=1`);
  if (!response.ok) fail(`${chatUrl} answered with status ${response.status}`);
  return chatPageSchema.parse(await response.json()).lastSequence;
}

interface Connection {
  close: () => void;
}

/** @returns once the connection is open */
function open(
  isPlain: boolean,
  chatSince: number,
  onMessage: (data: unknown) => void,
  onClose: () => void,
): Promise<Connection> {
  const query = {
    matchId: options.match,
    include: 'match,chat',
    chatSince: String(chatSince),
  };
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
  readonly messages: number[] = [];
  /** For each message that was posted while this client was connected. */
  readonly delays: number[] = [];
  readonly connectionTimes: number[] = [];
  /** Connections that ended although nobody here ended them. */
  lostConnections = 0;
  private connection: Connection | null = null;
  private connectedAt = Infinity;

  // Node runs this file without compiling it, which rules out parameter properties.
  private readonly isPlain: boolean;
  private readonly start: number;

  constructor(isPlain: boolean, start: number) {
    this.isPlain = isPlain;
    this.start = start;
  }

  get last(): number {
    return this.messages.at(-1) ?? this.start;
  }

  async connect(): Promise<void> {
    const startedAt = performance.now();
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
    this.connectedAt = Date.now();
    this.connectionTimes.push(performance.now() - startedAt);
  }

  disconnect(): void {
    const { connection } = this;
    this.connection = null;
    this.connectedAt = Infinity;
    connection?.close();
  }

  /** Loses the connection again and again, and comes back with the last message it saw. */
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
    if (message.type !== 'chat:message') return;
    this.messages.push(message.message.sequence);
    const postedAt = Date.parse(message.message.createdAt);
    // Messages that were replayed after a reconnection are not counted as delays.
    if (postedAt >= this.connectedAt) this.delays.push(now - postedAt);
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

const clientCount = numberOf('clients');
const fanCount = numberOf('fans');
const seconds = numberOf('seconds');
const dropEvery = numberOf('drop-every');
if (!['plain', 'socket.io', 'both'].includes(options.transport)) fail('Unknown --transport');

async function signUp(index: number): Promise<string> {
  const response = await fetch(`${origin}/api/auth/signup`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      name: `Load fan ${index + 1}`,
      email: `load-${randomUUID()}@example.com`,
      password: randomUUID(),
    }),
  });
  if (response.status !== 201) fail(`Sign-up answered with status ${response.status}`);
  return ((await response.json()) as { token: string }).token;
}
const tokens = await Promise.all(Array.from({ length: fanCount }, (_, index) => signUp(index)));

const start = await lastMessage();
const clients = Array.from({ length: clientCount }, (_, index) => {
  const isPlain = options.transport === 'both' ? index % 2 === 0 : options.transport === 'plain';
  return new Client(isPlain, start);
});

console.log(
  `${clientCount} clients follow the chat of "${options.match}" on ${origin}, ` +
    `${fanCount} fans post, from message ${start}`,
);
await Promise.all(clients.map((client) => client.connect()));
const end = Date.now() + seconds * 1_000;

/** Below the limit: one message less than allowed in each window. */
const interval = (CHAT_RATE_LIMIT.seconds * 1_000) / (CHAT_RATE_LIMIT.messages - 1);
const answers = new Map<number, number>();
const postTimes: number[] = [];
async function keepPosting(token: string, fan: number): Promise<void> {
  for (let count = 1; Date.now() < end; count += 1) {
    const startedAt = performance.now();
    const response = await fetch(chatUrl, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${token}`,
        'idempotency-key': randomUUID(),
      },
      body: JSON.stringify({ text: `Load test message ${count} from fan ${fan + 1}` }),
    });
    postTimes.push(performance.now() - startedAt);
    answers.set(response.status, (answers.get(response.status) ?? 0) + 1);
    await sleep(interval);
  }
}
// All fans post at the same moments, so that messages arrive in bursts.
await Promise.all([
  ...tokens.map((token, fan) => keepPosting(token, fan)),
  ...(dropEvery > 0 ? clients.map((client) => client.keepDropping(dropEvery, end)) : []),
]);

// Everything that is stored now has to arrive.
const stored = (await readChat(start)).map(({ sequence }) => sequence);
const newest = stored.at(-1) ?? start;
const deadline = Date.now() + 10_000;
while (clients.some(({ last }) => last < newest) && Date.now() < deadline) await sleep(20);
for (const client of clients) client.disconnect();

let missing = 0;
let repeated = 0;
let outOfOrder = 0;
for (const client of clients) {
  const received = new Set(client.messages);
  missing += stored.filter((sequence) => !received.has(sequence)).length;
  repeated += client.messages.length - received.size;
  outOfOrder += client.messages.filter(
    (sequence, index) => sequence < (client.messages[index - 1] ?? 0),
  ).length;
}
const delays = clients.flatMap((client) => client.delays);
const connections = clients.flatMap((client) => client.connectionTimes);
const lost = clients.reduce((sum, client) => sum + client.lostConnections, 0);
const longest = delays.reduce((a, b) => Math.max(a, b), 0);
const posted = answers.get(201) ?? 0;
const refused = [...answers].filter(([status]) => status !== 201);

console.log(`Connections opened: ${connections.length} (${describe(connections)})`);
console.log(`Connections lost:   ${lost}`);
console.log(`Messages posted:    ${posted} (answer times: ${describe(postTimes)})`);
console.log(`Posts refused:      ${refused.map(([s, n]) => `${n} with ${s}`).join(', ') || 0}`);
console.log(`Messages stored:    ${stored.length}`);
console.log(
  `Messages received:  ${clients.reduce((sum, { messages }) => sum + messages.length, 0)}`,
);
console.log(`Missing: ${missing}, repeated: ${repeated}, out of order: ${outOfOrder}`);
console.log(`Delay of new messages: ${describe(delays)}`);
if (delays.some((delay) => delay < 0)) {
  console.log('Some delays are negative: the clocks of this computer and the database differ.');
}

const isPassed =
  posted > 0 &&
  stored.length === posted &&
  refused.length === 0 &&
  missing + repeated + outOfOrder + lost === 0 &&
  longest < LONGEST_DELAY_MS;
console.log(isPassed ? 'PASSED' : `FAILED (the longest delay allowed is ${LONGEST_DELAY_MS} ms)`);
process.exit(isPassed ? 0 : 1);
