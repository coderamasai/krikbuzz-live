import { CHAT_RATE_LIMIT } from '@krikbuzz/shared';
import { isAxiosError } from 'axios';

export type ChatProblem =
  /** The moderator turned the message down. Changing it may help. */
  | { kind: 'rejected'; message: string }
  /** Too many messages in a short time. Sending is possible again at `retryAt`. */
  | { kind: 'rateLimited'; message: string; retryAt: number; seconds: number }
  /** Anything else. Sending the same message again may work. */
  | { kind: 'failed'; message: string };

const SOMETHING_WRONG =
  'Something went wrong on our side, so your message wasn’t posted. Try again.';

/** Retry-After in seconds, as the API sends it with a 429. */
function secondsToWait(value: unknown): number {
  const seconds = Number(value);
  return Number.isFinite(seconds) && seconds > 0 ? Math.ceil(seconds) : CHAT_RATE_LIMIT.seconds;
}

/** Says why a message was not posted, and what the fan can do about it. */
export function chatProblem(error: unknown, now = Date.now()): ChatProblem {
  if (!isAxiosError(error)) return { kind: 'failed', message: SOMETHING_WRONG };
  if (!error.response) {
    return {
      kind: 'failed',
      message: 'Krikbuzz Live can’t be reached, so your message wasn’t posted. Try again.',
    };
  }
  const { status, headers } = error.response;
  switch (status) {
    case 400:
      return {
        kind: 'failed',
        message: 'That message can’t be posted. Use plain text, up to 280 characters.',
      };
    case 401:
      return { kind: 'failed', message: 'Your login has expired. Log in again to post.' };
    case 403:
      return {
        kind: 'failed',
        message: 'Only fans post in the chat. Administrators run the match.',
      };
    case 404:
      return { kind: 'failed', message: 'This match is no longer available.' };
    case 413:
      return { kind: 'failed', message: 'That message is too long to post.' };
    case 422:
      return {
        kind: 'rejected',
        message:
          'This message can’t be posted. Keep it about the cricket and fair to everyone, then try again.',
      };
    case 429: {
      const seconds = secondsToWait(headers['retry-after']);
      return {
        kind: 'rateLimited',
        message: `You can post ${CHAT_RATE_LIMIT.messages} messages every ${CHAT_RATE_LIMIT.seconds} seconds.`,
        retryAt: now + seconds * 1_000,
        seconds,
      };
    }
    case 503:
      return {
        kind: 'failed',
        message: 'Messages can’t be checked right now, so none are posted. Try again shortly.',
      };
    default:
      return { kind: 'failed', message: SOMETHING_WRONG };
  }
}
