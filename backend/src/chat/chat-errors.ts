import { HttpException, HttpStatus } from '@nestjs/common';
import { CHAT_ERROR_CODES, CHAT_RATE_LIMIT } from '@krikbuzz/shared';
import { RateLimitExceededException } from '../common/rate-limit-exceeded.exception.js';

/** 422. The same answer for every rule, so that nobody learns how to slip past one. */
export class MessageRejectedException extends HttpException {
  constructor() {
    super(
      {
        statusCode: HttpStatus.UNPROCESSABLE_ENTITY,
        code: CHAT_ERROR_CODES.rejected,
        message: 'This message cannot be sent.',
      },
      HttpStatus.UNPROCESSABLE_ENTITY,
    );
  }
}

/** 503. The message could not be checked, so it was neither stored nor sent. */
export class ModerationUnavailableException extends HttpException {
  constructor() {
    super(
      {
        statusCode: HttpStatus.SERVICE_UNAVAILABLE,
        code: CHAT_ERROR_CODES.moderationUnavailable,
        message: 'Messages cannot be checked right now, so none are posted. Try again shortly.',
      },
      HttpStatus.SERVICE_UNAVAILABLE,
    );
  }
}

/** 429, with Retry-After. */
export class ChatRateLimitedException extends RateLimitExceededException {
  constructor(retryAfterSeconds: number) {
    super(retryAfterSeconds, {
      statusCode: HttpStatus.TOO_MANY_REQUESTS,
      code: CHAT_ERROR_CODES.rateLimited,
      message: `You can send ${CHAT_RATE_LIMIT.messages} messages every ${CHAT_RATE_LIMIT.seconds} seconds.`,
    });
  }
}

/** 409. A retry has to repeat the request exactly. */
export class IdempotencyKeyReusedException extends HttpException {
  constructor() {
    super(
      {
        statusCode: HttpStatus.CONFLICT,
        code: CHAT_ERROR_CODES.keyReused,
        message: 'This Idempotency-Key was already used for another message.',
      },
      HttpStatus.CONFLICT,
    );
  }
}
