import type { LoggerService } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { SimulatorService } from '../../src/simulator/simulator.service.js';
import { bowl } from './bowl.js';
import {
  connectPlain,
  connectSocketIo,
  portOf,
  until,
  type Connect,
  type LiveClient,
} from './live-client.js';
import { createTestApp, resetDemoMatch, type TestApp, type TestAppOptions } from './test-app.js';

/**
 * Several complete servers on one database. Each has its own memory, its own database
 * connections and its own port, as separate processes would. The first one stays.
 */
export class ServerGroup {
  readonly logs: string[] = [];
  private apps: TestApp[] = [];
  private clients: LiveClient[] = [];
  private readonly logger: LoggerService;

  constructor() {
    const record = (...parts: unknown[]) => {
      this.logs.push(parts.map(String).join(' '));
    };
    this.logger = { log: record, warn: record, error: record };
  }

  get first(): TestApp {
    return this.apps[0]!;
  }

  async start(port = 0, options: TestAppOptions = {}): Promise<TestApp> {
    const app = await createTestApp({
      keepData: this.apps.length > 0,
      logger: this.logger,
      ...options,
    });
    await app.listen(port);
    this.apps.push(app);
    return app;
  }

  async stop(app: TestApp): Promise<void> {
    this.apps = this.apps.filter((each) => each !== app);
    await app.close();
  }

  async join(connect: Connect, app: TestApp, since = 0): Promise<LiveClient> {
    const client = await connect(portOf(app), { since });
    this.clients.push(client);
    return client;
  }

  /** Half of the clients speak Socket.IO. */
  joinMany(count: number, app: TestApp, since: (index: number) => number = () => 0) {
    return Promise.all(
      Array.from({ length: count }, (_, index) =>
        this.join(index % 2 ? connectPlain : connectSocketIo, app, since(index)),
      ),
    );
  }

  /** The time from storing a ball through the first server until the client has it. */
  async delayTo(client: LiveClient): Promise<number> {
    const startedAt = performance.now();
    const sequence = await bowl(this.first);
    await until(`ball ${sequence}`, () => client.balls.at(-1) === sequence);
    return performance.now() - startedAt;
  }

  /** Between two tests: no other servers, no clients and no balls. */
  async reset(): Promise<void> {
    for (const client of this.clients) client.disconnect();
    this.clients = [];
    await Promise.all(this.apps.slice(1).map((app) => this.stop(app)));
    await this.first.get(SimulatorService).stop('demo');
    await resetDemoMatch(this.first.get(DataSource));
    this.logs.length = 0;
  }

  async close(): Promise<void> {
    await Promise.all(this.apps.map((app) => this.stop(app)));
  }
}
