import { types } from 'node:util';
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
  const connect = (task: string, isPublisher: boolean) => {
    const client = createClient({
      url,
      // The protocol of Redis 6 and later, the default of the client. With RESP 2, node-redis
      // 6.4 loses a subscription asked for while Redis cannot be reached: when Redis is back,
      // it reads each message as the reply to a command, fails, and delivers nothing.
      RESP: 3,
      // A notice that a match has changed is worth something only when it is sent. Kept while
      // Redis is away, notices would pile up for as long as that lasts and then all arrive at
      // once; the other processes find those changes in the database meanwhile anyway.
      disableOfflineQueue: isPublisher,
      socket: {
        reconnectStrategy: (retries) => Math.min(100 * 2 ** retries, LONGEST_RETRY_DELAY_MS),
      },
    });
    client.on('error', (error) => problems.failed(task, redisProblem(error)));
    client.on('ready', () => problems.worked(task));
    client.connect().catch((error: unknown) => problems.failed(task, redisProblem(error)));
    return client;
  };
  const publisher = connect('publishing to Redis', true);
  const subscriber = connect('listening to Redis', false);

  return {
    adapter: createAdapter(toleratingFailure(publisher), toleratingFailure(subscriber)),
    close: () => {
      publisher.destroy();
      subscriber.destroy();
    },
  };
}

/**
 * What went wrong, in words that are safe to log. The messages of the client and of the
 * operating system can name the host and port of Redis, and a reply of the server can repeat
 * what was sent to it. None of that goes into the log, only the kind of the problem.
 */
export function describeRedisError(error: unknown): string {
  if (!isError(error)) return 'an unknown problem';
  // The client wraps the error of the socket, and copies its message, address and all.
  const { originalError } = error as { originalError?: unknown };
  if (isError(originalError)) return describeRedisError(originalError);
  const { code } = error as { code?: unknown };
  // Such as ECONNREFUSED, ENOTFOUND or ETIMEDOUT.
  if (typeof code === 'string' && /^E[A-Z0-9_]{2,40}$/.test(code)) return code;
  // A reply of Redis begins with its kind in capitals, such as WRONGPASS, NOAUTH or ERR.
  const kind = /^([A-Z]{2,20})(?: |$)/.exec(error.message)?.[1];
  if (kind) return `Redis answered ${kind}`;
  const name = error.name === 'Error' ? error.constructor.name : error.name;
  return /^[A-Za-z]{1,60}$/.test(name) && name !== 'Error' ? name : 'a connection problem';
}

/**
 * Also an error of another realm, such as one from the network code of Node.js seen by code that
 * runs in a VM context, for which `instanceof Error` is false.
 */
const isError = (value: unknown): value is Error =>
  value instanceof Error || types.isNativeError(value);

/** An error that carries only the safe description, and no stack that could add to it. */
function redisProblem(error: unknown): Error {
  const problem = new Error(describeRedisError(error));
  problem.stack = undefined;
  return problem;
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
        return isPromise(result) ? result.catch(() => undefined) : result;
      };
    },
  });
}

/** Any promise, also one of another realm. */
const isPromise = (value: unknown): value is Promise<unknown> =>
  typeof (value as { then?: unknown } | null)?.then === 'function' &&
  typeof (value as { catch?: unknown }).catch === 'function';
