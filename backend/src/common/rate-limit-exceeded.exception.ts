import { HttpException, HttpStatus } from '@nestjs/common';

/** Answered with a Retry-After header, see rate-limit.filter.ts. */
export class RateLimitExceededException extends HttpException {
  constructor(
    readonly retryAfterSeconds: number,
    body: object = {
      statusCode: HttpStatus.TOO_MANY_REQUESTS,
      error: 'Too Many Requests',
      message: 'Too many attempts. Try again later.',
    },
  ) {
    super(body, HttpStatus.TOO_MANY_REQUESTS);
  }
}
