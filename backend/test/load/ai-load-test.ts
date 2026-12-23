/**
 * Follows a live match with many clients that ask for AI commentary, on any server, while
 * fans ask questions. Checks that the balls still arrive on time and exactly once, that every
 * ball's commentary news reaches every client exactly once and after its ball, and measures
 * how long the AI takes. See docs/testing.md.
 *
 * The AI is whatever the server uses: run it against a server with a real key to measure the
 * provider. Questions are asked only with a fan's token in ASK_TOKEN (never on the command
 * line, where other users of the computer could read it).
 */
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import {
  ballHistorySchema,
  commentaryPageSchema,
  LIVE_PATH,
  liveMessageSchema,
  matchDetailSchema,
  type CommentaryEntry,
} from '@krikbuzz/shared';
import { io } from 'socket.io-client';
import { WebSocket } from 'ws';

const LONGEST_BALL_DELAY_MS = 1_000;
const CONNECTION_TIMEOUT_MS = 10_000;
/** Questions answered from the data, and some that only the model can answer. */
const QUESTIONS = [
  { text: 'What is the current score?', isOpen: false },
  { text: 'Who is the top scorer?', isOpen: false },
  { text: 'What is the run rate?', isOpen: false },
  { text: 'Give me a short summary of the match so far.', isOpen: true },
  { text: 'Who has taken the most wickets?', isOpen: false },
  { text: 'How many extras have been conceded?', isOpen: false },
  { text: 'Who will win?', isOpen: false },
  { text: 'What happened in the last few deliveries?', isOpen: true },
];

const { values: options } = parseArgs({
  options: {
    url: { type: 'string', default: 'http://localhost:4000' },
    match: { type: 'string', default: 'demo' },
    clients: { type: 'string', default: '50' },
    seconds: { type: 'string', default: '120' },
    /** How long to wait, after the balls, for the commentary of the last of them. */
    settle: { type: 'string', default: '120' },
    /** Seconds between two questions. Each user may ask 10 a minute. */
    'ask-every': { type: 'string', default: '8' },
    /** `plain`, `socket.io`, or half of the clients each. */
    transport: { type: 'string', default: 'both' },
  },
});

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}
const numberOf = (name: 'clients' | 'seconds' | 'settle' | 'ask-every'): number => {
  const value = Number(options[name]);
  return Number.isFinite(value) && value >= 0 ? value : fail(`--${name} must be a number`);
};

const origin = new URL(options.url).origin;
const matchUrl = `${origin}/api/matches/${encodeURIComponent(options.match)}`;
const askToken = process.env['ASK_TOKEN']?.trim() || null;

async function readMatch() {
  const response = await fetch(matchUrl);
  if (!response.ok) fail(`${matchUrl} answered with status ${response.status}`);
  return matchDetailSchema.parse(await response.json());
}

/** Every commentary entry of the balls after `since`, page by page. */
async function readCommentary(since: number): Promise<CommentaryEntry[]> {
  const entries: CommentaryEntry[] = [];
  for (let after = since; ;) {
    const response = await fetch(`${matchUrl}/commentary?since=${after}`);
    if (!response.ok) fail(`${matchUrl}/commentary answered with status ${response.status}`);
    const page = commentaryPageSchema.parse(await response.json());
    entries.push(...page.entries);
    if (!page.hasMore || page.entries.length === 0) return entries;
    after = page.entries.at(-1)!.ballSeq;
  }
}

/** One commentary message as a client got it. */
interface Heard {
  ballSeq: number;
  isReady: boolean;
  at: number;
  /** Whether the client had this ball when the message came. */
  afterItsBall: boolean;
}

class Client {
  readonly balls: number[] = [];
  readonly delays: number[] = [];
  readonly heard: Heard[] = [];
  lostConnections = 0;
  private close: (() => void) | null = null;
  // Node runs this file without compiling it, which rules out parameter properties.
  private readonly isPlain: boolean;

  constructor(isPlain: boolean) {
    this.isPlain = isPlain;
  }

  /** New balls and new lines only: as a fan who opens the match page now. */
  connect(): Promise<void> {
    const query = { matchId: options.match, since: String(start), include: 'commentary' };
    const onMessage = (data: unknown) => this.receive(data);
    const onClose = () => {
      if (this.close) this.lostConnections += 1;
    };
    return new Promise((resolve, reject) => {
      if (this.isPlain) {
        const address = `${origin.replace(/^http/, 'ws')}${LIVE_PATH}?${new URLSearchParams(query).toString()}`;
        const socket = new WebSocket(address, { handshakeTimeout: CONNECTION_TIMEOUT_MS });
        socket.on('open', () => {
          this.close = () => socket.terminate();
          resolve();
        });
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
        socket.on('connect', () => {
          this.close = () => socket.disconnect();
          resolve();
        });
        socket.on('message', onMessage);
        socket.on('disconnect', onClose);
        socket.on('connect_error', reject);
      }
    });
  }

  disconnect(): void {
    const { close } = this;
    this.close = null;
    close?.();
  }

  private receive(data: unknown): void {
    const now = Date.now();
    const message = liveMessageSchema.parse(data);
    if (message.type === 'ball') {
      this.balls.push(message.seq);
      this.delays.push(now - Date.parse(message.ball.bowledAt));
    } else if (message.type === 'commentary' || message.type === 'commentary:unavailable') {
      this.heard.push({
        ballSeq: message.ballSeq,
        isReady: message.type === 'commentary',
        at: now,
        afterItsBall: this.balls.includes(message.ballSeq),
      });
    }
  }
}

const percentile = (sorted: number[], share: number): number =>
  sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * share))] ?? NaN;
function describe(values: number[]): string {
  if (values.length === 0) return 'no values';
  const sorted = values.toSorted((a, b) => a - b);
  const [half, most] = [0.5, 0.95].map((share) => percentile(sorted, share));
  const ms = (value = NaN) => `${Math.round(value)} ms`;
  return `half ${ms(half)}, 95% ${ms(most)}, longest ${ms(sorted.at(-1))} (${values.length})`;
}

interface Answered {
  isOpen: boolean;
  status: number;
  ms: number;
}

/** Asks one question after another until the time is up. */
async function askQuestions(until: number, everySeconds: number): Promise<Answered[]> {
  const answered: Answered[] = [];
  for (let index = 0; Date.now() < until; index += 1) {
    const question = QUESTIONS[index % QUESTIONS.length]!;
    const startedAt = performance.now();
    const response = await fetch(`${matchUrl}/ask`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${askToken}` },
      body: JSON.stringify({ question: question.text }),
    });
    await response.arrayBuffer();
    answered.push({
      isOpen: question.isOpen,
      status: response.status,
      ms: performance.now() - startedAt,
    });
    await sleep(everySeconds * 1_000);
  }
  return answered;
}

const match = await readMatch();
if (match.simulation && !match.simulation.running) {
  fail('The simulation is paused, so there is nothing to receive. Start it first.');
}
const start = match.lastSequence;
const clientCount = numberOf('clients');
const seconds = numberOf('seconds');
if (!['plain', 'socket.io', 'both'].includes(options.transport)) fail('Unknown --transport');

const clients = Array.from({ length: clientCount }, (_, index) => {
  const isPlain = options.transport === 'both' ? index % 2 === 0 : options.transport === 'plain';
  return new Client(isPlain);
});
console.log(`${clientCount} clients follow "${options.match}" with AI commentary on ${origin}`);
await Promise.all(clients.map((client) => client.connect()));
const end = Date.now() + seconds * 1_000;
const [answered] = await Promise.all([
  askToken ? askQuestions(end, numberOf('ask-every')) : Promise.resolve([]),
  sleep(seconds * 1_000),
]);
if (!askToken) console.log('No ASK_TOKEN: no questions were asked.');

// The balls of the test, and then the news of their commentary, which comes later.
const { lastSequence: last } = await readMatch();
const settleUntil = Date.now() + numberOf('settle') * 1_000;
let entries = (await readCommentary(start)).filter((entry) => entry.ballSeq <= last);
const isSettled = () =>
  entries.every((entry) => entry.status === 'ready' || entry.status === 'unavailable') &&
  clients.every(
    (client) =>
      client.heard.filter((each) => each.ballSeq > start && each.ballSeq <= last).length >=
      entries.length,
  );
while (!isSettled() && Date.now() < settleUntil) {
  await sleep(1_000);
  entries = (await readCommentary(start)).filter((entry) => entry.ballSeq <= last);
}
await sleep(500);
for (const client of clients) client.disconnect();

const response = await fetch(`${matchUrl}/balls?since=${start}`);
const stored = ballHistorySchema
  .parse(await response.json())
  .balls.filter((ball) => ball.sequence <= last);
const bowledAt = new Map(stored.map((ball) => [ball.sequence, Date.parse(ball.bowledAt)]));

let ballsMissing = 0;
let ballsRepeated = 0;
let ballsOutOfOrder = 0;
let linesMissing = 0;
let linesRepeated = 0;
let linesBeforeTheirBall = 0;
let linesWrong = 0;
const settledEntries = entries.filter((entry) => entry.status !== 'pending');
const isReady = new Map(settledEntries.map((entry) => [entry.ballSeq, entry.status === 'ready']));
const lineDelays: number[] = [];
for (const client of clients) {
  const received = new Set(client.balls);
  ballsMissing += stored.filter((ball) => !received.has(ball.sequence)).length;
  ballsRepeated += client.balls.length - received.size;
  ballsOutOfOrder += client.balls.filter(
    (seq, index) => seq < (client.balls[index - 1] ?? 0),
  ).length;
  const heard = client.heard.filter((each) => each.ballSeq > start && each.ballSeq <= last);
  const heardOf = new Set(heard.map((each) => each.ballSeq));
  linesMissing += settledEntries.filter((entry) => !heardOf.has(entry.ballSeq)).length;
  linesRepeated += heard.length - heardOf.size;
  linesBeforeTheirBall += heard.filter((each) => !each.afterItsBall).length;
  linesWrong += heard.filter((each) => isReady.get(each.ballSeq) !== each.isReady).length;
  for (const each of heard) {
    const bowled = bowledAt.get(each.ballSeq);
    if (bowled !== undefined) lineDelays.push(each.at - bowled);
  }
}
const ready = entries.filter((entry) => entry.status === 'ready');
const unavailable = entries.filter((entry) => entry.status === 'unavailable');
const pending = entries.length - ready.length - unavailable.length;
const generation = ready.flatMap((entry) => {
  const bowled = bowledAt.get(entry.ballSeq);
  return bowled === undefined || entry.generatedAt === null
    ? []
    : [Date.parse(entry.generatedAt) - bowled];
});
const ballDelays = clients.flatMap((client) => client.delays);
const longestBall = ballDelays.reduce((a, b) => Math.max(a, b), 0);
const lost = clients.reduce((sum, client) => sum + client.lostConnections, 0);

console.log(`Balls stored:               ${stored.length}`);
console.log(`Ball delay:                 ${describe(ballDelays)}`);
console.log(
  `Balls missing: ${ballsMissing}, repeated: ${ballsRepeated}, out of order: ${ballsOutOfOrder}`,
);
console.log(`Connections lost:           ${lost}`);
console.log(
  `Commentary jobs:            ${entries.length} (ready ${ready.length}, unavailable ${unavailable.length}, still pending ${pending})`,
);
console.log(`Line written after its ball: ${describe(generation)}`);
console.log(`Line received after its ball: ${describe(lineDelays)}`);
console.log(
  `Commentary news missing: ${linesMissing}, repeated: ${linesRepeated}, before its ball: ${linesBeforeTheirBall}, wrong kind: ${linesWrong}`,
);
for (const isOpen of [false, true]) {
  const asked = answered.filter((each) => each.isOpen === isOpen);
  if (asked.length === 0) continue;
  const counts = new Map<number, number>();
  for (const { status } of asked) counts.set(status, (counts.get(status) ?? 0) + 1);
  const statuses = [...counts].map(([status, count]) => `${status} x${count}`);
  const kind = isOpen ? 'Ask, left to the model:   ' : 'Ask, answered from data: ';
  console.log(`${kind} ${describe(asked.map((each) => each.ms))}; ${statuses.join(', ')}`);
}

const isPassed =
  stored.length > 0 &&
  ballsMissing + ballsRepeated + ballsOutOfOrder + lost === 0 &&
  longestBall < LONGEST_BALL_DELAY_MS &&
  pending === 0 &&
  linesMissing + linesRepeated + linesBeforeTheirBall + linesWrong === 0;
console.log(
  isPassed
    ? 'PASSED'
    : `FAILED (every ball within ${LONGEST_BALL_DELAY_MS} ms, and every line once, after its ball)`,
);
process.exit(isPassed ? 0 : 1);
