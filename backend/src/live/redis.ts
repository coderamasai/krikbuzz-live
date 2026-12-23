import type { Logger } from '@nestjs/common';
import { createAdapter } from '@socket.io/redis-adapter';
import { createClient } from 'redis';
import { ProblemLog } from '../common/problem-log.js';

const LONGEST_RETRY_DELAY_MS = 5_000;

/**
 * Connects the server processes of one installation. Live updates do not depend on it:
 * while Redis cannot be reached, each process finds new balls in the database, a little
 * later. So the server starts without waiting for Redis and keeps trying to reach it.
 */
export function connectToRedis(url: string, logger: Logger) {
  const problems = new ProblemLog(logger);
  const connect = (task: string) => {
    const client = createClient({
      url,
      // Publishing and subscribing work the same in every version of the protocol.
      RESP: 2,
      socket: {
        reconnectStrategy: (retries) => Math.min(100 * 2 ** retries, LONGEST_RETRY_DELAY_MS),
      },
    });
    client.on('error', (error) => problems.failed(task, error));
    client.on('ready', () => problems.worked(task));
    client.connect().catch((error: unknown) => problems.failed(task, error));
    return client;
  };
  const publisher = connect('publishing to Redis');
  const subscriber = connect('listening to Redis');

  return {
    adapter: createAdapter(toleratingFailure(publisher), toleratingFailure(subscriber)),
    close: () => {
      publisher.destroy();
      subscriber.destroy();
    },
  };
}

/**
 * The adapter sends commands without looking at the outcome. A command that fails
 * because Redis went away would then end the process as an unhandled rejection.
 */
function toleratingFailure<T extends object>(client: T): T {
  return new Proxy(client, {
    get(target, name) {
      const value: unknown = Reflect.get(target, name, target);
      if (typeof value !== 'function') return value;
      return (...args: unknown[]): unknown => {
        const result: unknown = Reflect.apply(value, target, args);
        return result instanceof Promise ? result.catch(() => undefined) : result;
      };
    },
  });
}
