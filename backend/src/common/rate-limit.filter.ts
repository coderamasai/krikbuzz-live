import { Catch, type ArgumentsHost } from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import type { Response } from 'express';
import { RateLimitExceededException } from './rate-limit-exceeded.exception.js';

/** Adds the standard Retry-After header to 429 responses. */
@Catch(RateLimitExceededException)
export class RateLimitFilter extends BaseExceptionFilter {
  override catch(exception: RateLimitExceededException, host: ArgumentsHost): void {
    host
      .switchToHttp()
      .getResponse<Response>()
      .setHeader('Retry-After', String(exception.retryAfterSeconds));
    super.catch(exception, host);
  }
}
