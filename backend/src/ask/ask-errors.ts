import { HttpException, HttpStatus } from '@nestjs/common';
import { ASK_ERROR_CODES, ASK_RATE_LIMIT } from '@krikbuzz/shared';
import { RateLimitExceededException } from '../common/rate-limit-exceeded.exception.js';

/** 429, with Retry-After. */
export class AskRateLimitedException extends RateLimitExceededException {
  constructor(retryAfterSeconds: number) {
    super(retryAfterSeconds, {
      statusCode: HttpStatus.TOO_MANY_REQUESTS,
      code: ASK_ERROR_CODES.rateLimited,
      message: `You can ask ${ASK_RATE_LIMIT.questions} questions every ${ASK_RATE_LIMIT.seconds} seconds.`,
    });
  }
}

/**
 * 503. The question needed the language model, which could not be asked or did not answer in
 * time. Nothing is made up instead.
 */
export class AssistantUnavailableException extends HttpException {
  constructor() {
    super(
      {
        statusCode: HttpStatus.SERVICE_UNAVAILABLE,
        code: ASK_ERROR_CODES.unavailable,
        message: 'The match assistant cannot answer that right now. Try again shortly.',
      },
      HttpStatus.SERVICE_UNAVAILABLE,
    );
  }
}
