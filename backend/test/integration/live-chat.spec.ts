import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';
import { chatMessageSchema, type ChatMessage } from '@krikbuzz/shared';
import { DataSource } from 'typeorm';
import { SimulatorService } from '../../src/simulator/simulator.service.js';
import { bowl } from './bowl.js';
import {
  addOtherMatch,
  chat,
  forgetAttempts,
  OTHER_MATCH,
  removeOtherMatch,
  seedMessages,
  sendChat,
} from './chat-client.js';
import { BLOCKED_WORD } from './fake-moderator.js';
import { createFans, type Fan } from './fans.js';
import {
  connectPlain,
  connectSocketIo,
  portOf,
  range,
  RefusedError,
  until,
  type Connect,
  type LiveClient,
  type LiveOptions,
} from './live-client.js';
import { ServerGroup } from './server-group.js';
import { resetDemoMatch, type TestApp } from './test-app.js';

const transports: [string, Connect][] = [
  ['plain WebSocket', connectPlain],
  ['Socket.IO', connectSocketIo],
];

describe('fan chat over live connections', () => {
  const servers = new ServerGroup();
  let app: TestApp;
  let fans: Fan[];
  let clients: LiveClient[] = [];

  const connect = async (connectTo: Connect, options: LiveOptions = {}, server = app) => {
    const client = await connectTo(portOf(server), { include: 'chat', ...options });
    clients.push(client);
    return client;
  };
  /** Posts messages from many fans in turn, so that no one reaches the rate limit. */
  const postMany = async (count: number, server = app) => {
    const posted: ChatMessage[] = [];
    for (let index = 0; index < count; index += 1) {
      posted.push(await chat(server, fans[index % fans.length]!, `Message ${index + 1}`));
    }
    return posted;
  };

  beforeAll(async () => {
    // Without Redis, so that other server processes learn about messages from PostgreSQL.
    process.env['REDIS_URL'] = '';
    app = await servers.start();
    await addOtherMatch(app);
  });

  beforeEach(async () => {
    await resetDemoMatch(app.get(DataSource));
    await app.get(DataSource).query('DELETE FROM users');
    fans = await createFans(app, ...range(1, 20).map((number) => `Fan ${number}`));
  });

  afterEach(async () => {
    for (const client of clients) client.disconnect();
    clients = [];
    await servers.reset();
  });

  afterAll(async () => {
    await removeOtherMatch(app);
    await servers.close();
  });

  it.each(transports)(
    'brings a new message over %s exactly as the API stored it',
    async (_name, connectTo) => {
      const client = await connect(connectTo);
      const posted = await chat(app, fans[0]!, 'What a fantastic shot!');

      await until('the message', () => client.chat.length === 1);
      expect(client.chatMessages[0]).toEqual({
        type: 'chat:message',
        matchId: 'demo',
        message: posted,
      });
      expect(chatMessageSchema.parse(client.chatMessages[0]!.message)).toEqual(posted);
    },
  );

  it('lets visitors follow the chat without logging in, and fans with their token', async () => {
    const visitor = await connect(connectPlain);
    const fan = await connect(connectSocketIo, { token: fans[0]!.token });
    await chat(app, fans[1]!, 'Hello all');

    await until('both', () => visitor.chat.length === 1 && fan.chat.length === 1);
  });

  it('keeps the chats of matches apart', async () => {
    const here = await connect(connectPlain);
    const there = await connect(connectSocketIo, { matchId: OTHER_MATCH });
    await chat(app, fans[0]!, 'For demo');
    await chat(app, fans[1]!, 'For the other match', OTHER_MATCH);
    await chat(app, fans[2]!, 'For demo again');

    await until('every message', () => here.chat.length === 2 && there.chat.length === 1);
    expect(here.chatMessages.map(({ message }) => message.text)).toEqual([
      'For demo',
      'For demo again',
    ]);
    expect(there.chatMessages.map(({ message }) => message.matchId)).toEqual([OTHER_MATCH]);
    expect(here.chatMessages.every(({ matchId }) => matchId === 'demo')).toBe(true);
  });

  it('sends nothing about the chat to clients that did not ask for it, and the balls as before', async () => {
    const plain = await connect(connectPlain, { include: 'match' });
    const chatting = await connect(connectPlain);
    await chat(app, fans[0]!, 'Hello');
    const sequence = await bowl(app);

    await until(
      'the ball',
      () => plain.balls.includes(sequence) && chatting.balls.includes(sequence),
    );
    await until('the message', () => chatting.chat.length === 1);
    expect(plain.messages.some(({ type }) => type === 'chat:message')).toBe(false);
  });

  it('never sends a blocked message', async () => {
    const client = await connect(connectPlain);
    await chat(app, fans[0]!, 'Before');
    expect((await sendChat(app, fans[1]!.token, { text: `You ${BLOCKED_WORD}` })).status).toBe(422);
    await chat(app, fans[2]!, 'After');

    await until('two messages', () => client.chat.length === 2);
    expect(client.chatMessages.map(({ message }) => message.text)).toEqual(['Before', 'After']);
    expect(client.chat).toEqual([1, 2]);
  });

  it('brings many messages that arrive at the same moment to every client in order, each once', async () => {
    const watchers = await Promise.all(
      range(1, 10).map((index) => connect(index % 2 ? connectPlain : connectSocketIo)),
    );
    // Five messages from each of ten fans, all at once.
    const responses = await Promise.all(
      range(0, 49).map((index) =>
        sendChat(app, fans[index % 10]!.token, { text: `Rush ${index}` }),
      ),
    );
    expect(responses.every(({ status }) => status === 201)).toBe(true);

    for (const watcher of watchers) {
      await until('every message', () => watcher.chat.length >= 50);
      expect(watcher.chat).toEqual(range(1, 50));
    }
  });

  it('gives a client without chatSince the messages from the moment it connected', async () => {
    await postMany(3);
    const client = await connect(connectPlain);
    await postMany(1);

    await until('the new message', () => client.chat.length === 1);
    expect(client.chat).toEqual([4]);
  });

  it.each(transports)(
    'lets a client over %s that reconnects with chatSince catch up without gaps or repeats',
    async (_name, connectTo) => {
      const before = await connect(connectTo, { chatSince: 0 });
      await postMany(4);
      await until('four', () => before.chat.length === 4);
      before.disconnect();

      // While it is away.
      await forgetAttempts(app);
      await postMany(6);
      const after = await connect(connectTo, { chatSince: before.chat.at(-1)! });
      await forgetAttempts(app);
      await postMany(3);

      await until('the rest', () => after.chat.at(-1) === 13);
      expect([...before.chat, ...after.chat]).toEqual(range(1, 13));
    },
  );

  it('meets new messages during a long replay without a gap or a repeat', async () => {
    // A long history, longer than what a channel keeps in memory.
    await seedMessages(app, fans[0]!.id, 450);
    const replaying = await Promise.all([
      connect(connectPlain, { chatSince: 0 }),
      connect(connectSocketIo, { chatSince: 10 }),
      connect(connectPlain, { chatSince: 300 }),
    ]);
    // New messages arrive while the replay is under way.
    await Promise.all(range(0, 9).map((index) => chat(app, fans[index]!, `Live ${index}`)));

    for (const [index, client] of replaying.entries()) {
      await until('everything', () => client.chat.at(-1) === 460);
      expect(client.chat).toEqual(range([1, 11, 301][index]!, 460));
    }
  });

  it('treats a chatSince beyond the newest message as the newest', async () => {
    await postMany(2);
    const client = await connect(connectPlain, { chatSince: 9_999 });
    await postMany(1);

    await until('the new message', () => client.chat.length === 1);
    expect(client.chat).toEqual([3]);
  });

  it.each(['-1', '1.5', 'abc', '99999999999'])('refuses chatSince=%s', async (chatSince) => {
    const refusal = await connectPlain(portOf(app), { include: 'chat', chatSince }).catch(
      (error: unknown) => error,
    );

    expect(refusal).toBeInstanceOf(RefusedError);
    expect((refusal as RefusedError).response.statusCode).toBe(400);
  });

  it('brings messages that another server process stored, without Redis, within a second', async () => {
    const second = await servers.start();
    const client = await connect(connectSocketIo, {}, second);
    const startedAt = performance.now();
    await chat(app, fans[0]!, 'From the first process');

    await until('the message', () => client.chat.length === 1);
    expect(performance.now() - startedAt).toBeLessThan(1_000);
  });

  it('can be restarted: clients come back with chatSince and miss nothing', async () => {
    const restarted = await servers.start();
    const port = portOf(restarted);
    const before = await Promise.all([
      connect(connectPlain, {}, restarted),
      connect(connectSocketIo, {}, restarted),
    ]);
    await postMany(3);
    await until('three', () => before.every(({ chat: received }) => received.length === 3));

    await servers.stop(restarted);
    await until('the end', () => before.every(({ isClosed }) => isClosed));
    // While it is down, the other process goes on.
    await postMany(4);

    const again = await servers.start(port);
    const after = await Promise.all(
      before.map((client, index) =>
        connect(index ? connectSocketIo : connectPlain, { chatSince: client.chat.at(-1)! }, again),
      ),
    );
    await forgetAttempts(app);
    await postMany(2);
    for (const [index, client] of after.entries()) {
      await until('the rest', () => client.chat.at(-1) === 9);
      expect([...before[index]!.chat, ...client.chat]).toEqual(range(1, 9));
    }
  });

  it('does not hold up the balls of a running match while fans chat', async () => {
    const watcher = await connect(connectPlain, { include: 'match,chat' });
    await app.get(SimulatorService).start('demo');
    // Twenty fans post as fast as the rate limit allows, while the simulator bowls.
    await Promise.all(
      fans.map(async (fan, index) => {
        for (let message = 0; message < 5; message += 1)
          await chat(app, fan, `${index}:${message}`);
      }),
    );
    await until(
      'balls and messages',
      () => watcher.balls.length >= 20 && watcher.chat.length === 100,
    );
    await app.get(SimulatorService).stop('demo');

    // Every ball arrives within a second of being bowled, as without the chat.
    watcher.messages.forEach((message, index) => {
      if (message.type === 'ball') {
        expect(watcher.arrivals[index]! - Date.parse(message.ball.bowledAt)).toBeLessThan(1_000);
      }
    });
    expect(watcher.balls).toEqual(range(1, watcher.balls.length));
    expect(watcher.chat).toEqual(range(1, 100));
  });
});
