import { isAxiosError } from 'axios';

function describeWait(retryAfter: unknown): string {
  const seconds = Number(retryAfter);
  if (!Number.isFinite(seconds) || seconds <= 0) return 'later';
  const minutes = Math.ceil(seconds / 60);
  return minutes === 1 ? 'in a minute' : `in ${minutes} minutes`;
}

/** Says what went wrong and what to do about it. */
export function authErrorMessage(error: unknown): string {
  if (isAxiosError(error) && error.response) {
    switch (error.response.status) {
      case 401:
        return 'That email and password don’t match. Check both and try again.';
      case 403:
        return 'This account is disabled.';
      case 409:
        return 'An account with this email already exists. Log in instead.';
      case 429:
        return `Too many attempts. Try again ${describeWait(error.response.headers['retry-after'])}.`;
    }
  }
  if (isAxiosError(error) && !error.response) {
    return 'Krikbuzz Live can’t be reached. Check your connection and try again.';
  }
  return 'Something went wrong on our side. Try again in a moment.';
}
