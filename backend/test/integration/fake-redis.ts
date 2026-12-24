import { createServer, type Server, type Socket } from 'node:net';

/** What one connection has asked for: its channels, and version 2 or 3 of the protocol. */
type Subscriptions = { exact: Set<string>; patterns: Set<string>; protocol: 2 | 3 };

const bulk = (value: string) => `$${Buffer.byteLength(value, 'latin1')}\r\n${value}\r\n`;
const item = (part: string | number) => (typeof part === 'number' ? `:${part}\r\n` : bulk(part));
/** News from the server: an array in version 2 of the protocol, a push in version 3. */
const push = (protocol: 2 | 3, ...parts: (string | number)[]) =>
  `${protocol === 3 ? '>' : '*'}${parts.length}\r\n${parts.map(item).join('')}`;
/** The answer to HELLO 3, as Redis 7 gives it. */
const HELLO_3 =
  '%7\r\n' +
  [
    ['server', 'redis'],
    ['version', '7.2.0'],
    ['proto', 3],
    ['id', 1],
    ['mode', 'standalone'],
    ['role', 'master'],
  ]
    .map(([key, entry]) => bulk(String(key)) + item(entry!))
    .join('') +
  `${bulk('modules')}*0\r\n`;

/**
 * NOT a Redis server. It speaks as much of the Redis protocol, in version 2 or 3, as
 * publishing and subscribing need, so that the tests can run without Redis and can end the
 * connection at any moment. It says nothing about how a real server behaves.
 */
export class FakeRedis {
  private server: Server | undefined;
  private readonly clients = new Map<Socket, Subscriptions>();
  published = 0;

  /** @returns the port, which stays the same after a restart */
  async start(port = 0): Promise<number> {
    const server = createServer((socket) => this.accept(socket));
    this.server = server;
    await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve));
    return (server.address() as { port: number }).port;
  }

  async stop(): Promise<void> {
    for (const socket of this.clients.keys()) socket.destroy();
    await new Promise((resolve) => this.server?.close(resolve));
  }

  get subscriberCount(): number {
    return [...this.clients.values()].filter(({ exact }) => exact.size > 0).length;
  }

  private accept(socket: Socket): void {
    const subscriptions: Subscriptions = { exact: new Set(), patterns: new Set(), protocol: 2 };
    this.clients.set(socket, subscriptions);
    let input = '';
    socket.on('error', () => undefined);
    socket.on('close', () => this.clients.delete(socket));
    socket.on('data', (data) => {
      input += data.toString('latin1');
      for (;;) {
        const parsed = this.parse(input);
        if (!parsed) return;
        input = parsed.rest;
        socket.write(this.execute(parsed.command, subscriptions), 'latin1');
      }
    });
  }

  /** One command: an array of strings with their lengths in front. */
  private parse(input: string): { command: string[]; rest: string } | null {
    const header = /^\*(\d+)\r\n/.exec(input);
    if (!header) return null;
    let at = header[0].length;
    const command: string[] = [];
    for (let left = Number(header[1]); left > 0; left -= 1) {
      const size = /^\$(\d+)\r\n/.exec(input.slice(at, at + 20));
      if (!size) return null;
      const start = at + size[0].length;
      const end = start + Number(size[1]);
      if (input.length < end + 2) return null;
      command.push(input.slice(start, end));
      at = end + 2;
    }
    return { command, rest: input.slice(at) };
  }

  private execute([name = '', ...args]: string[], own: Subscriptions): string {
    const change = (kind: string, set: Set<string>, isAdding: boolean) =>
      args
        .map((channel) => {
          if (isAdding) set.add(channel);
          else set.delete(channel);
          return push(own.protocol, kind, channel, own.exact.size + own.patterns.size);
        })
        .join('');
    switch (name.toUpperCase()) {
      case 'HELLO':
        if (args[0] !== '3') return '-NOPROTO unsupported protocol version\r\n';
        own.protocol = 3;
        return HELLO_3;
      case 'SUBSCRIBE':
        return change('subscribe', own.exact, true);
      case 'PSUBSCRIBE':
        return change('psubscribe', own.patterns, true);
      case 'UNSUBSCRIBE':
        return change('unsubscribe', own.exact, false);
      case 'PUNSUBSCRIBE':
        return change('punsubscribe', own.patterns, false);
      case 'PUBLISH':
        return `:${this.publish(args[0] ?? '', args[1] ?? '')}\r\n`;
      case 'PING':
        return '+PONG\r\n';
      default:
        return '+OK\r\n';
    }
  }

  private publish(channel: string, message: string): number {
    this.published += 1;
    let receivers = 0;
    for (const [socket, { exact, patterns, protocol }] of this.clients) {
      if (exact.has(channel)) {
        socket.write(push(protocol, 'message', channel, message), 'latin1');
        receivers += 1;
      }
      for (const pattern of patterns) {
        if (!channel.startsWith(pattern.replace(/\*$/, ''))) continue;
        socket.write(push(protocol, 'pmessage', pattern, channel, message), 'latin1');
        receivers += 1;
      }
    }
    return receivers;
  }
}
