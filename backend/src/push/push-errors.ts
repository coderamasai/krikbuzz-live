import { HttpException, HttpStatus } from '@nestjs/common';
import { PUSH_ERROR_CODES, PUSH_RATE_LIMIT } from '@krikbuzz/shared';
import { RateLimitExceededException } from '../common/rate-limit-exceeded.exception.js';

/** 429, with Retry-After. */
export class PushRateLimitedException extends RateLimitExceededException {
  constructor(retryAfterSeconds: number) {
    super(retryAfterSeconds, {
      statusCode: HttpStatus.TOO_MANY_REQUESTS,
      code: PUSH_ERROR_CODES.rateLimited,
      message: `You can change wicket alerts ${PUSH_RATE_LIMIT.requests} times every ${PUSH_RATE_LIMIT.seconds} seconds.`,
    });
  }
}

/** 503. This server has no VAPID keys, so it sends no push notifications. */
export class PushUnavailableException extends HttpException {
  constructor() {
    super(
      {
        statusCode: HttpStatus.SERVICE_UNAVAILABLE,
        code: PUSH_ERROR_CODES.unavailable,
        message: 'Wicket alerts are not available on this server.',
      },
      HttpStatus.SERVICE_UNAVAILABLE,
    );
  }
}
