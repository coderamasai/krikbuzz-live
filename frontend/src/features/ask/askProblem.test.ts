import { describe, expect, it } from '@jest/globals';
import { AxiosError, AxiosHeaders } from 'axios';
import { askProblem } from './askProblem';

const failed = (status: number, headers: Record<string, string> = {}) =>
  new AxiosError('failed', 'ERR_BAD_RESPONSE', undefined, undefined, {
    status,
    statusText: '',
    headers,
    config: { headers: new AxiosHeaders() },
    data: {},
  });

describe('askProblem', () => {
  it('counts down from what the API says after too many questions', () => {
    expect(askProblem(failed(429, { 'retry-after': '12' }), 1_000)).toEqual({
      kind: 'rateLimited',
      message: 'You can ask 10 questions every 60 seconds.',
      retryAt: 13_000,
      seconds: 12,
    });
  });

  it('tells a user whose login expired to log in again', () => {
    expect(askProblem(failed(401)).kind).toBe('signedOut');
  });

  it('says that the assistant cannot answer, without its reasons', () => {
    expect(askProblem(failed(503))).toEqual({
      kind: 'failed',
      message: 'The match assistant can’t answer that right now. Try again shortly.',
    });
  });

  it('tells a lost connection and a slow answer apart', () => {
    expect(askProblem(new AxiosError('timeout', 'ECONNABORTED')).message).toBe(
      'The answer took too long. Try again.',
    );
    expect(askProblem(new AxiosError('offline', 'ERR_NETWORK')).message).toMatch(
      /can’t be reached/,
    );
    expect(askProblem(new Error('other')).kind).toBe('failed');
  });
});
