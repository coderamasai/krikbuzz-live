/** @jest-environment node */
import { createServer, type Server as HttpServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import type {
  ChatMessage,
  CommentaryEvent,
  InningsSummaryEvent,
  PredictionMessage,
} from '@krikbuzz/shared';
import { Server, type Socket } from 'socket.io';
import { chatMessage } from '../chat/chat.fixtures';
import { liveFeed, type FeedOptions } from './liveFeed';
import { apiBall, apiMatch, AWAY, HOME } from './matches.fixtures';
import type { MatchSnapshot } from './snapshot';

/** The feed against a real Socket.IO server, over a real connection. */
let http: HttpServer;
let io: Server;
let port: number;
/** Every connection the server has accepted, the latest last. */
let sockets: Socket[];
/** Decides who is let in. */
let refuse: (socket: Socket) => { statusCode: number } | null;
let attempts: Socket['handshake'][];

let updates: MatchSnapshot[];
let connections: string[];
const closers: (() => void)[] = [];

async function startServer(): Promise<void> {
  http = createServer();
  io = new Server(http, { path: '/ws', transports: ['websocket'] });
  io.use((socket, next) => {
    attempts.push(socket.handshake);
    const data = refuse(socket);
    next(data ? Object.assign(new Error('Refused'), { data }) : undefined);
  });
  io.on('connection', (socket) => sockets.push(socket));
  await new Promise<void>((resolve) => http.listen(port, '127.0.0.1', resolve));
  port = (http.address() as AddressInfo).port;
}

async function until(condition: () => boolean, timeoutMs = 4_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error('Timed out');
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

function follow(changes: Partial<FeedOptions> = {}): () => void {
  const close = liveFeed.open({
    matchId: 'demo',
    since: 25,
    token: null,
    onUpdate: (update) => updates.push(update),
    onConnection: (connection) => connections.push(connection),
    origin: `http://127.0.0.1:${port}`,
    ...changes,
  });
  closers.push(close);
  return close;
}

const sendBall = (seq: number) =>
  sockets.at(-1)!.emit('message', { type: 'ball', seq, matchId: 'demo', ball: apiBall(seq) });
const sendMatch = (balls: number) =>
  sockets.at(-1)!.emit('message', { type: 'match', matchId: 'demo', match: apiMatch(balls) });
const received = () =>
  updates.map(({ match, balls }) => [match.lastSequence, balls.map(({ sequence }) => sequence)]);

beforeEach(async () => {
  port = 0;
  sockets = [];
  attempts = [];
  updates = [];
  connections = [];
  refuse = () => null;
  await startServer();
});

afterEach(async () => {
  for (const close of closers.splice(0)) close();
  await io.close();
});

describe('live feed', () => {
  it('asks for the balls after the last one it knows', async () => {
    follow();
    await until(() => connections.length > 0);

    expect(connections).toEqual(['connected']);
    expect(attempts[0]).toMatchObject({
      query: { matchId: 'demo', since: '25', include: 'match' },
      auth: {},
    });
  });

  it('asks for news about predictions only if somebody wants it', async () => {
    const news: PredictionMessage[] = [];
    follow({ onPrediction: (message) => news.push(message) });
    await until(() => sockets.length === 1);
    expect(attempts[0]!.query).toMatchObject({ include: 'match,predictions' });

    const locked = { type: 'prediction:locked', matchId: 'demo', round: 1, innings: 1, over: 5 };
    sockets[0]!.emit('message', locked);
    sendBall(26);
    sendMatch(26);
    await until(() => updates.length === 1);
    expect(news).toEqual([locked]);
    expect(received()).toEqual([[26, [26]]]);
  });

  it('asks for the chat after the message up to which the page has every one', async () => {
    follow({ chat: { since: () => 7, onMessage: () => undefined } });
    await until(() => sockets.length === 1);

    expect(attempts[0]!.query).toMatchObject({ include: 'match,chat', chatSince: '7' });
  });

  it('asks for the chat from now on while the page has not read any', async () => {
    follow({ chat: { since: () => undefined, onMessage: () => undefined } });
    await until(() => sockets.length === 1);

    expect(attempts[0]!.query).toMatchObject({ include: 'match,chat' });
    expect(attempts[0]!.query).not.toHaveProperty('chatSince');
  });

  it('hands over each chat message once, and goes on after the last one when it reconnects', async () => {
    const messages: ChatMessage[] = [];
    // Read by the feed before the page knows anything.
    let since: number | undefined = undefined;
    follow({ chat: { since: () => since, onMessage: (message) => messages.push(message) } });
    await until(() => sockets.length === 1);
    const sendChat = (sequence: number) =>
      sockets.at(-1)!.emit('message', {
        type: 'chat:message',
        matchId: 'demo',
        message: chatMessage(sequence),
      });
    for (const sequence of [1, 2, 2, 1, 3]) sendChat(sequence);
    await until(() => messages.length === 3);
    // The page itself knows less, as when it has not read its first page yet.
    since = 1;
    sockets[0]!.conn.close();
    await until(() => sockets.length === 2);
    sendChat(3);
    sendChat(4);
    await until(() => messages.length === 4);

    expect(messages.map(({ sequence }) => sequence)).toEqual([1, 2, 3, 4]);
    expect(attempts[1]!.query).toMatchObject({ include: 'match,chat', chatSince: '3' });
  });

  it('asks for the AI commentary after the line up to which the page has every one', async () => {
    follow({ commentary: { since: () => 12, onEvent: () => undefined } });
    await until(() => sockets.length === 1);

    expect(attempts[0]!.query).toMatchObject({
      include: 'match,commentary',
      since: '25',
      commentarySince: '12',
    });
  });

  it('hands over each AI line once, apart from the other news, and goes on after the last', async () => {
    const events: CommentaryEvent[] = [];
    const news: PredictionMessage[] = [];
    follow({
      onPrediction: (message) => news.push(message),
      commentary: { since: () => undefined, onEvent: (event) => events.push(event) },
    });
    await until(() => sockets.length === 1);
    expect(attempts[0]!.query).not.toHaveProperty('commentarySince');
    const sendLine = (commentarySeq: number, ballSeq: number) =>
      sockets.at(-1)!.emit('message', {
        type: 'commentary',
        matchId: 'demo',
        ballSeq,
        commentarySeq,
        text: `Line ${commentarySeq}.`,
      });
    sendLine(1, 26);
    sendLine(1, 26);
    sockets.at(-1)!.emit('message', {
      type: 'commentary:unavailable',
      matchId: 'demo',
      ballSeq: 27,
      commentarySeq: 2,
    });
    await until(() => events.length === 2);
    sockets[0]!.conn.close();
    await until(() => sockets.length === 2);
    sendLine(2, 27);
    sendLine(3, 28);
    await until(() => events.length === 3);

    expect(events.map(({ type, commentarySeq }) => [type, commentarySeq])).toEqual([
      ['commentary', 1],
      ['commentary:unavailable', 2],
      ['commentary', 3],
    ]);
    expect(attempts[1]!.query).toMatchObject({ commentarySince: '2' });
    expect(news).toEqual([]);
  });

  it('asks for innings summaries after the one up to which the page has every one', async () => {
    follow({
      commentary: { since: () => 12, onEvent: () => undefined },
      summaries: { since: () => 3, onEvent: () => undefined, onInningsEnd: () => undefined },
    });
    await until(() => sockets.length === 1);

    expect(attempts[0]!.query).toMatchObject({
      include: 'match,commentary,summaries',
      commentarySince: '12',
      summarySince: '3',
    });
  });

  it('hands over each innings summary once, apart from the other news, and goes on after the last', async () => {
    const events: InningsSummaryEvent[] = [];
    const lines: CommentaryEvent[] = [];
    const news: PredictionMessage[] = [];
    follow({
      onPrediction: (message) => news.push(message),
      commentary: { since: () => undefined, onEvent: (event) => lines.push(event) },
      summaries: {
        since: () => undefined,
        onEvent: (event) => events.push(event),
        onInningsEnd: () => undefined,
      },
    });
    await until(() => sockets.length === 1);
    expect(attempts[0]!.query).not.toHaveProperty('summarySince');
    const highlights = [1, 2, 3].map((number) => ({
      title: `Highlight ${number}`,
      description: `Fact number ${number}.`,
    }));
    const inningsId = (digit: number) => `00000000-0000-4000-8000-00000000009${digit}`;
    const sendSummary = (summarySeq: number, innings: number) =>
      sockets.at(-1)!.emit('message', {
        type: 'innings:summary',
        matchId: 'demo',
        inningsId: inningsId(innings),
        highlights,
        summarySeq,
      });
    sendSummary(1, 1);
    sendSummary(1, 1);
    await until(() => events.length === 1);
    sockets[0]!.conn.close();
    await until(() => sockets.length === 2);
    sendSummary(1, 1);
    sockets.at(-1)!.emit('message', {
      type: 'innings:summary:unavailable',
      matchId: 'demo',
      inningsId: inningsId(2),
      summarySeq: 2,
    });
    await until(() => events.length === 2);

    expect(events.map(({ type, summarySeq }) => [type, summarySeq])).toEqual([
      ['innings:summary', 1],
      ['innings:summary:unavailable', 2],
    ]);
    expect(events[0]).toMatchObject({ inningsId: inningsId(1), highlights });
    expect(attempts[1]!.query).toMatchObject({ summarySince: '1' });
    expect(lines).toEqual([]);
    expect(news).toEqual([]);
  });

  it('refuses an innings summary that does not keep to the contract', async () => {
    const events: InningsSummaryEvent[] = [];
    follow({
      summaries: {
        since: () => undefined,
        onEvent: (event) => events.push(event),
        onInningsEnd: () => undefined,
      },
    });
    await until(() => sockets.length === 1);
    await until(() => connections.includes('connected'));

    sockets.at(-1)!.emit('message', {
      type: 'innings:summary',
      matchId: 'demo',
      inningsId: '00000000-0000-4000-8000-000000000091',
      highlights: [{ title: 'Only one', description: 'Two are missing.' }],
      summarySeq: 1,
    });
    await until(() => connections.at(-1) === 'lost');

    expect(events).toEqual([]);
  });

  it('tells which innings end while it is connected, before their score, and not those before', async () => {
    const news: string[] = [];
    const id = (digit: number) => `00000000-0000-4000-8000-00000000008${digit}`;
    const innings = (number: number, digit: number, closed: boolean) => ({
      id: id(digit),
      number,
      battingTeamId: number === 1 ? HOME.id : AWAY.id,
      runs: 0,
      wickets: 0,
      legalBalls: 0,
      overs: '0.0',
      runRate: null,
      target: null,
      closed,
    });
    const sendScore = (balls: number, ...played: ReturnType<typeof innings>[]) =>
      sockets.at(-1)!.emit('message', {
        type: 'match',
        matchId: 'demo',
        match: apiMatch(balls, { innings: played }),
      });
    follow({
      onUpdate: ({ match }) => news.push(`score ${match.lastSequence}`),
      summaries: {
        since: () => undefined,
        onEvent: () => undefined,
        onInningsEnd: (inningsIds) => news.push(`ended ${inningsIds.join()}`),
      },
    });
    await until(() => sockets.length === 1);

    // The first score after connecting counts balls from before: its first innings is not news.
    sendScore(26, innings(1, 1, true), innings(2, 2, false));
    sendScore(27, innings(1, 1, true), innings(2, 2, true));
    sendScore(28, innings(1, 1, true), innings(2, 2, true));
    // The next round has innings of its own.
    sendScore(29, innings(1, 3, false));
    sendScore(30, innings(1, 3, true), innings(2, 4, false));
    await until(() => news.length === 7);
    sockets[0]!.conn.close();
    await until(() => sockets.length === 2);
    // The second innings ended while the feed was away: only the API knows about its summary.
    sendScore(31, innings(1, 3, true), innings(2, 4, true));
    sendScore(32, innings(1, 5, false));
    sendScore(33, innings(1, 5, true), innings(2, 6, false));
    await until(() => news.length === 11);

    expect(news).toEqual([
      'score 26',
      `ended ${id(2)}`,
      'score 27',
      'score 28',
      'score 29',
      `ended ${id(3)}`,
      'score 30',
      'score 31',
      'score 32',
      `ended ${id(5)}`,
      'score 33',
    ]);
  });

  it('hands over balls together with the score that counts them', async () => {
    follow();
    await until(() => sockets.length === 1);
    sendBall(26);
    sendBall(27);
    sendMatch(27);
    // This score is older than the last ball, which has to wait for the next one.
    sendBall(28);
    sendBall(29);
    sendMatch(28);
    sendMatch(29);
    await until(() => updates.length === 3);

    expect(received()).toEqual([
      [27, [26, 27]],
      [28, [28]],
      [29, [29]],
    ]);
  });

  it('ignores a ball that it has received before', async () => {
    follow();
    await until(() => sockets.length === 1);
    for (const seq of [25, 26, 26, 25, 27]) sendBall(seq);
    sendMatch(27);
    await until(() => updates.length === 1);

    expect(received()).toEqual([[27, [26, 27]]]);
  });

  it('connects again by itself, and goes on after the last ball', async () => {
    follow();
    await until(() => sockets.length === 1);
    sendBall(26);
    sendMatch(26);
    sendBall(27);
    await until(() => updates.length === 1);
    // Like a connection that breaks, without a word of goodbye.
    sockets[0]!.conn.close();
    await until(() => connections.length === 3);

    expect(connections).toEqual(['connected', 'lost', 'connected']);
    expect(attempts[1]!.query).toMatchObject({ since: '27' });
    // The ball whose score never arrived is not lost.
    sendBall(28);
    sendMatch(28);
    await until(() => updates.length === 2);
    expect(received()[1]).toEqual([28, [27, 28]]);
  });

  it('waits for a server that restarts', async () => {
    follow();
    await until(() => sockets.length === 1);
    sendBall(26);
    sendMatch(26);
    await until(() => updates.length === 1);
    await io.close();
    await until(() => connections.length >= 2);
    await startServer();
    await until(() => connections.at(-1) === 'connected', 10_000);

    expect(attempts.at(-1)!.query).toMatchObject({ since: '26' });
  }, 15_000);

  it('goes on as a visitor when the login is no longer valid', async () => {
    refuse = ({ handshake }) => (handshake.auth['token'] ? { statusCode: 401 } : null);
    follow({ token: 'expired' });
    await until(() => sockets.length === 1);

    expect(attempts.map(({ auth }) => auth)).toEqual([{ token: 'expired' }, {}]);
    // The page never had to say that something was wrong.
    await until(() => connections.length > 0);
    expect(connections).toEqual(['connected']);
  });

  it('shows who is logged in', async () => {
    follow({ token: 'valid' });
    await until(() => sockets.length === 1);
    expect(attempts[0]!.auth).toEqual({ token: 'valid' });
  });

  it('tries again later when the server cannot take it', async () => {
    refuse = () => ({ statusCode: 503 });
    follow();
    await until(() => connections.length > 0);
    expect(connections).toEqual(['lost']);

    refuse = () => null;
    await until(() => sockets.length === 1, 8_000);
    expect(attempts).toHaveLength(2);
  }, 12_000);

  it('gives up on a server that it does not understand', async () => {
    follow();
    await until(() => sockets.length === 1);
    sockets[0]!.emit('message', { type: 'ball', seq: 26 });
    await until(() => connections.includes('lost'));
    await until(() => sockets[0]!.disconnected);

    expect(connections).toEqual(['connected', 'lost']);
    expect(updates).toEqual([]);
  });

  it('is silent once it is closed', async () => {
    const close = follow();
    await until(() => connections.length === 1);
    sendBall(26);
    close();
    sendMatch(26);
    await until(() => sockets[0]!.disconnected);

    expect(updates).toEqual([]);
    expect(connections).toEqual(['connected']);
  });

  it('does not even connect if it is closed right away', async () => {
    follow()();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(attempts).toEqual([]);
  });
});

describe('live feed between pages', () => {
  /** Another page, with updates and connection news of its own. */
  function nextPage(changes: Partial<FeedOptions> = {}) {
    const page = { updates: [] as MatchSnapshot[], connections: [] as string[] };
    const close = follow({
      onUpdate: (update) => page.updates.push(update),
      onConnection: (connection) => page.connections.push(connection),
      ...changes,
    });
    return { ...page, close };
  }
  const tick = () => new Promise((resolve) => setTimeout(resolve, 100));

  it('hands the connection to the next page when it knows the same score', async () => {
    const leave = follow();
    await until(() => connections.length === 1);
    sendBall(26);
    sendMatch(26);
    await until(() => updates.length === 1);

    // As when the page changes: the old one goes, and the new one comes in the same task.
    leave();
    const page = nextPage({ since: 26 });
    expect(page.connections).toEqual(['connected']);
    sendBall(27);
    sendMatch(27);
    await until(() => page.updates.length === 1);
    await tick();

    expect(sockets).toHaveLength(1);
    expect(sockets[0]!.connected).toBe(true);
    expect(received()).toEqual([[26, [26]]]);
    expect(page.updates.map(({ match }) => match.lastSequence)).toEqual([27]);
  });

  it('hands over a ball that was waiting for its score', async () => {
    const leave = follow();
    await until(() => connections.length === 1);
    sendBall(26);
    sendMatch(26);
    await until(() => updates.length === 1);
    sendBall(27);
    // Received, but held back until its score comes.
    await tick();

    leave();
    const page = nextPage({ since: 26 });
    sendMatch(27);
    await until(() => page.updates.length === 1);

    expect(page.updates.map(({ balls }) => balls.map(({ sequence }) => sequence))).toEqual([[27]]);
    expect(sockets).toHaveLength(1);
  });

  it('connects again for a page that knows less, and starts from what that page knows', async () => {
    const leave = follow();
    await until(() => connections.length === 1);
    sendBall(26);
    sendMatch(26);
    await until(() => updates.length === 1);

    leave();
    nextPage({ since: 25 });
    await until(() => sockets.length === 2);
    await until(() => sockets[0]!.disconnected);

    expect(attempts[1]!.query).toMatchObject({ since: '25' });
  });

  it('gives a page that wants other news a connection of its own', async () => {
    const leave = follow();
    await until(() => connections.length === 1);

    leave();
    nextPage({ onPrediction: () => undefined });
    await until(() => sockets.length === 2);
    await until(() => sockets[0]!.disconnected);

    expect(attempts[1]!.query).toMatchObject({ include: 'match,predictions' });
  });

  it('gives a page with the chat, the AI commentary or the summaries a connection of its own', async () => {
    const leave = follow();
    await until(() => connections.length === 1);

    leave();
    nextPage({ chat: { since: () => undefined, onMessage: () => undefined } });
    await until(() => sockets.length === 2);
    await until(() => sockets[0]!.disconnected);

    expect(attempts[1]!.query).toMatchObject({ include: 'match,chat' });
  });

  it('does not hand a connection to somebody else who logs in', async () => {
    const leave = follow();
    await until(() => connections.length === 1);

    leave();
    nextPage({ token: 'valid' });
    await until(() => sockets.length === 2);

    expect(attempts[1]!.auth).toEqual({ token: 'valid' });
  });

  it('does not hand over a connection that has been lost', async () => {
    const leave = follow();
    await until(() => connections.length === 1);
    refuse = () => ({ statusCode: 503 });
    sockets[0]!.conn.close();
    await until(() => connections.includes('lost'));

    leave();
    refuse = () => null;
    const page = nextPage();
    await until(() => page.connections.includes('connected'));

    expect(connections).toEqual(['connected', 'lost']);
    expect(sockets).toHaveLength(2);
  });

  it('closes the connection when no page takes it over', async () => {
    const leave = follow();
    await until(() => connections.length === 1);

    leave();
    await until(() => sockets[0]!.disconnected);
    nextPage();
    await until(() => sockets.length === 2);

    expect(connections).toEqual(['connected']);
  });
});
