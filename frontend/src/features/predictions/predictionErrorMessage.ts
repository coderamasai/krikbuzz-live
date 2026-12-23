import { isAxiosError } from 'axios';

/** Says why a prediction was not stored, and what to do about it. */
export function predictionErrorMessage(error: unknown): string {
  if (!isAxiosError(error)) return 'Something went wrong on our side. Try again in a moment.';
  if (!error.response) {
    return 'Krikbuzz Live can’t be reached, so your call wasn’t confirmed. Try again.';
  }
  switch (error.response.status) {
    case 401:
      return 'Your login has expired. Log in again to make your call.';
    case 403:
      return 'Only fans can make calls. Administrators run the match.';
    case 409: {
      // Says which of the two it is: the over has started, or it was called before.
      const { message } = error.response.data as { message?: unknown };
      return typeof message === 'string' ? `${message}.` : 'This over is closed.';
    }
    case 429:
      return 'That was a lot of calls in a short time. Try again in a minute.';
    default:
      return 'Something went wrong on our side. Try again in a moment.';
  }
}
