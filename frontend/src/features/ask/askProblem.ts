import { ASK_RATE_LIMIT } from '@krikbuzz/shared';
import { isAxiosError } from 'axios';

export type AskProblem =
  /** Too many questions in a short time. Asking is possible again at `retryAt`. */
  | { kind: 'rateLimited'; message: string; retryAt: number; seconds: number }
  /** The login has expired, or there is none. */
  | { kind: 'signedOut'; message: string }
  /** Anything else. Asking the same question again may work. */
  | { kind: 'failed'; message: string };

const SOMETHING_WRONG = 'Something went wrong on our side, so there is no answer. Try again.';

/** Retry-After in seconds, as the API sends it with a 429. */
function secondsToWait(value: unknown): number {
  const seconds = Number(value);
  return Number.isFinite(seconds) && seconds > 0 ? Math.ceil(seconds) : ASK_RATE_LIMIT.seconds;
}

/** Says why a question got no answer, and what the fan can do about it. */
export function askProblem(error: unknown, now = Date.now()): AskProblem {
  if (!isAxiosError(error)) return { kind: 'failed', message: SOMETHING_WRONG };
  if (!error.response) {
    return error.code === 'ECONNABORTED'
      ? { kind: 'failed', message: 'The answer took too long. Try again.' }
      : {
          kind: 'failed',
          message: 'Krikbuzz Live can’t be reached, so there is no answer. Try again.',
        };
  }
  const { status, headers } = error.response;
  switch (status) {
    case 400:
      return {
        kind: 'failed',
        message: 'That question can’t be asked. Use plain text, up to 300 characters.',
      };
    case 401:
      return { kind: 'signedOut', message: 'Your login has expired. Log in again to ask.' };
    case 404:
      return { kind: 'failed', message: 'This match is no longer available.' };
    case 429: {
      const seconds = secondsToWait(headers['retry-after']);
      return {
        kind: 'rateLimited',
        message: `You can ask ${ASK_RATE_LIMIT.questions} questions every ${ASK_RATE_LIMIT.seconds} seconds.`,
        retryAt: now + seconds * 1_000,
        seconds,
      };
    }
    case 503:
      return {
        kind: 'failed',
        message: 'The match assistant can’t answer that right now. Try again shortly.',
      };
    default:
      return { kind: 'failed', message: SOMETHING_WRONG };
  }
}
