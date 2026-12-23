import { describe, expect, it } from '@jest/globals';
import { AxiosError, AxiosHeaders, type AxiosResponse } from 'axios';
import { chatProblem } from './chatErrorMessage';

const NOW = 1_000_000;

function refusal(status: number, headers: Record<string, string> = {}): AxiosError {
  const config = { headers: new AxiosHeaders() };
  const response: AxiosResponse = {
    data: { statusCode: status },
    status,
    statusText: '',
    headers: new AxiosHeaders(headers),
    config,
  };
  return new AxiosError('Failed', undefined, config, undefined, response);
}

describe('why a message was not posted', () => {
  it('says that the moderator turned it down, without repeating the message', () => {
    expect(chatProblem(refusal(422))).toEqual({
      kind: 'rejected',
      message:
        'This message can’t be posted. Keep it about the cricket and fair to everyone, then try again.',
    });
  });

  it('gives the rate limit, and when the next message may go, from Retry-After', () => {
    expect(chatProblem(refusal(429, { 'retry-after': '7' }), NOW)).toEqual({
      kind: 'rateLimited',
      message: 'You can post 5 messages every 10 seconds.',
      retryAt: NOW + 7_000,
      seconds: 7,
    });
  });

  it.each([undefined, 'soon', '0', '-3'])(
    'waits the whole window when Retry-After is %p',
    (value) => {
      const headers: Record<string, string> = value === undefined ? {} : { 'retry-after': value };
      expect(chatProblem(refusal(429, headers), NOW)).toMatchObject({
        retryAt: NOW + 10_000,
        seconds: 10,
      });
    },
  );

  it.each([
    [401, 'Your login has expired. Log in again to post.'],
    [403, 'Only fans post in the chat. Administrators run the match.'],
    [400, 'That message can’t be posted. Use plain text, up to 280 characters.'],
    [404, 'This match is no longer available.'],
    [413, 'That message is too long to post.'],
    [503, 'Messages can’t be checked right now, so none are posted. Try again shortly.'],
    [500, 'Something went wrong on our side, so your message wasn’t posted. Try again.'],
  ])('explains a %i', (status, message) => {
    expect(chatProblem(refusal(status))).toEqual({ kind: 'failed', message });
  });

  it('says when the API cannot be reached', () => {
    const error = new AxiosError('Network Error', AxiosError.ERR_NETWORK);

    expect(chatProblem(error)).toEqual({
      kind: 'failed',
      message: 'Krikbuzz Live can’t be reached, so your message wasn’t posted. Try again.',
    });
  });

  it('copes with errors that do not come from the API', () => {
    expect(chatProblem(new TypeError('x'))).toMatchObject({ kind: 'failed' });
  });
});
