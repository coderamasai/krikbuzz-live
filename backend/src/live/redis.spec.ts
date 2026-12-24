import { runInNewContext } from 'node:vm';
import { describe, expect, it } from '@jest/globals';
import {
  ConnectionTimeoutError,
  ErrorReply,
  ReconnectStrategyError,
  SocketClosedUnexpectedlyError,
} from '@redis/client';
import { describeRedisError } from './redis.js';

const HOST = 'cache.internal.example';
const PASSWORD = 's3cret-Pa55word';

/** What Node.js gives when nothing listens at the address. */
function refused(): Error {
  return Object.assign(new Error(`connect ECONNREFUSED ${HOST}:6380`), {
    code: 'ECONNREFUSED',
    address: HOST,
    port: 6380,
  });
}

describe('the description of a Redis problem', () => {
  it.each([
    ['nobody listens', refused(), 'ECONNREFUSED'],
    [
      'the name is unknown',
      Object.assign(new Error(`getaddrinfo ENOTFOUND ${HOST}`), { code: 'ENOTFOUND' }),
      'ENOTFOUND',
    ],
    [
      'the password is wrong',
      new ErrorReply('WRONGPASS invalid username-password pair or user is disabled.'),
      'Redis answered WRONGPASS',
    ],
    [
      'no password was given',
      new ErrorReply('NOAUTH Authentication required.'),
      'Redis answered NOAUTH',
    ],
    ['the connection broke', new SocketClosedUnexpectedlyError(), 'SocketClosedUnexpectedlyError'],
    ['the server is slow', new ConnectionTimeoutError(), 'ConnectionTimeoutError'],
    [
      'the client gives up a reconnection',
      new ReconnectStrategyError(refused(), refused()),
      'ECONNREFUSED',
    ],
    ['it is not an error at all', `redis://user:${PASSWORD}@${HOST}:6380`, 'an unknown problem'],
  ])('says what kind of problem it is when %s', (_case, error, description) => {
    expect(describeRedisError(error)).toBe(description);
  });

  it('knows an error of another realm, as the network code of Node.js gives to a VM context', () => {
    const error = runInNewContext(
      `Object.assign(new Error('connect ECONNREFUSED ${HOST}:6380'), { code: 'ECONNREFUSED' })`,
    ) as unknown;
    expect(error instanceof Error).toBe(false);

    expect(describeRedisError(error)).toBe('ECONNREFUSED');
  });

  it('never repeats a message, which may name the server or what was sent to it', () => {
    const errors = [
      refused(),
      new Error(`Invalid URL redis://default:${PASSWORD}@${HOST}:6380`),
      new ErrorReply(`ERR unknown command 'AUTH ${PASSWORD}'`),
      Object.assign(new Error(`connect ETIMEDOUT ${HOST}:6380`), { code: 'ETIMEDOUT' }),
    ];
    for (const error of errors) {
      const description = describeRedisError(error);
      expect(description).not.toContain(HOST);
      expect(description).not.toContain(PASSWORD);
      expect(description).not.toContain('6380');
      expect(description).not.toContain('redis://');
    }
  });
});
