import { HttpAdapterHost } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { API_PREFIX } from '@krikbuzz/shared';
import helmet from 'helmet';
import { DatabaseErrorFilter } from './common/database-error.filter.js';
import { RateLimitFilter } from './common/rate-limit.filter.js';
import { RequestValidationPipe } from './common/request-validation.pipe.js';
import type { Env } from './config/env.js';

/**
 * Far more than any request needs: a chat message is at most 280 characters. A larger
 * body is refused with 413 before anything else reads it.
 */
export const BODY_LIMIT = '16kb';

/** HTTP setup shared by the real server and the HTTP tests. */
export function configureApp(
  app: NestExpressApplication,
  env: Pick<Env, 'CORS_ORIGINS' | 'TRUST_PROXY_HOPS'>,
): void {
  const { httpAdapter } = app.get(HttpAdapterHost);

  // Decides whether X-Forwarded-For is believed, and so which address is rate limited.
  app.set('trust proxy', env.TRUST_PROXY_HOPS);
  app.setGlobalPrefix(API_PREFIX);
  app.use(helmet());
  // Registered before Nest's own parsers, which then leave these in place.
  app.useBodyParser('json', { limit: BODY_LIMIT });
  app.useBodyParser('urlencoded', { limit: BODY_LIMIT, extended: false });
  // A page on another origin reads Retry-After only if it is exposed, to count down a 429.
  app.enableCors({ origin: env.CORS_ORIGINS, exposedHeaders: ['Retry-After'] });
  app.useGlobalPipes(new RequestValidationPipe());
  app.useGlobalFilters(new DatabaseErrorFilter(httpAdapter), new RateLimitFilter(httpAdapter));
  app.enableShutdownHooks();
}
