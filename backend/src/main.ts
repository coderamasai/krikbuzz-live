import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { API_PREFIX } from '@krikbuzz/shared';
import { AppModule } from './app.module.js';
import type { Env } from './config/env.js';
import { configureApp } from './configure-app.js';

const app = await NestFactory.create<NestExpressApplication>(AppModule);
const config = app.get<ConfigService<Env, true>>(ConfigService);
const port = config.get('PORT', { infer: true });

configureApp(app, {
  CORS_ORIGINS: config.get('CORS_ORIGINS', { infer: true }),
  TRUST_PROXY_HOPS: config.get('TRUST_PROXY_HOPS', { infer: true }),
});
await app.listen(port);

new Logger('Bootstrap').log(`API listening on http://localhost:${port}/${API_PREFIX}`);
