import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createServer, type AddressInfo } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { createClient } from 'redis';

/** The channel on which the Socket.IO Redis adapter sends what one server emits to the others. */
export const REQUEST_CHANNEL = 'socket.io-request#/#';

/**
 * Returns REDIS_SERVER, the path of a redis-server program, or throws: without a real Redis
 * server these tests must fail, not pass by skipping. See docs/testing.md.
 */
export function getRedisServerProgram(): string {
  const program = process.env['REDIS_SERVER'];
  if (!program) {
    throw new Error(
      'REDIS_SERVER is not set: the path of a redis-server program. See docs/testing.md.',
    );
  }
  return program;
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

/**
 * A real Redis server of its own: on 127.0.0.1 only, with a random password, keeping nothing on
 * disk. It can be stopped the hard way, as a crash would, and started again on the same port.
 */
export class RedisServer {
  readonly password = randomBytes(24).toString('base64url');
  /** What the server has written, to explain a failure. */
  readonly output: string[] = [];
  port = 0;
  private child: ChildProcess | undefined;

  get url(): string {
    return `redis://default:${this.password}@127.0.0.1:${this.port}`;
  }

  get isRunning(): boolean {
    return this.child !== undefined;
  }

  async start(): Promise<void> {
    if (this.child) throw new Error('Redis is running already');
    this.port ||= await findFreePort();
    // The settings come on standard input, so that the password is not in the list of processes.
    const child = spawn(getRedisServerProgram(), ['-'], { stdio: ['pipe', 'pipe', 'pipe'] });
    const record = (chunk: Buffer) => this.output.push(chunk.toString());
    child.stdout.on('data', record);
    child.stderr.on('data', record);
    child.stdin.end(
      [
        `port ${this.port}`,
        'bind 127.0.0.1',
        'protected-mode yes',
        'save ""',
        'appendonly no',
        `requirepass ${this.password}`,
        '',
      ].join('\n'),
    );
    this.child = child;
    child.once('exit', () => {
      if (this.child === child) this.child = undefined;
    });
    try {
      await this.waitUntilReady();
    } catch (error) {
      await this.kill();
      throw new Error(`Redis did not start: ${this.output.join('').slice(-2_000)}`, {
        cause: error,
      });
    }
  }

  /** Ends the server at once, without a word to its clients. */
  async kill(): Promise<void> {
    const { child } = this;
    if (!child) return;
    const exited = once(child, 'exit');
    child.kill('SIGKILL');
    await exited;
    this.child = undefined;
  }

  /** Runs one command as a client of its own. */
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

  /** How many clients listen on a channel. */
  async subscribers(channel = REQUEST_CHANNEL): Promise<number> {
    const [, count] = (await this.command('PUBSUB', 'NUMSUB', channel)) as [string, number];
    return Number(count);
  }

  /** How many connections the server has, besides the one that asks. */
  async connections(): Promise<number> {
    const list = String(await this.command('CLIENT', 'LIST'));
    return list.split('\n').filter((line) => line.trim() !== '').length - 1;
  }

  /**
   * Waits until this many application servers are connected: each listens on the channel through
   * one connection, and publishes through another.
   */
  async waitForServers(count: number, timeoutMs = 30_000): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    let seen = '';
    while (Date.now() < deadline) {
      const [subscribers, connections] = [await this.subscribers(), await this.connections()];
      if (subscribers === count && connections === count * 2) return;
      seen = `${subscribers} subscribers and ${connections} connections`;
      await sleep(20);
    }
    throw new Error(`Timed out waiting for ${count} servers to use Redis; there are ${seen}`);
  }

  /** Listens on the channel and keeps what goes through it. */
  async watch(channel = REQUEST_CHANNEL): Promise<{ messages: string[]; stop: () => void }> {
    const client = createClient({ url: this.url, RESP: 2, socket: { reconnectStrategy: false } });
    client.on('error', () => undefined);
    await client.connect();
    const messages: string[] = [];
    await client.subscribe(channel, (message) => messages.push(message));
    return { messages, stop: () => client.destroy() };
  }

  private async waitUntilReady(): Promise<void> {
    const deadline = Date.now() + 15_000;
    for (;;) {
      if (!this.child) throw new Error('Redis stopped');
      try {
        if ((await this.command('PING')) === 'PONG') return;
      } catch (error) {
        if (Date.now() > deadline) throw error;
      }
      await sleep(50);
    }
  }
}
