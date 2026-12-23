import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import type { Env } from '../config/env.js';
import { UsersModule } from '../users/users.module.js';
import { AccessTokensService } from './access-tokens.service.js';
import { AuthRateLimiter } from './auth-rate-limiter.service.js';
import { AuthController } from './auth.controller.js';
import { AuthGuard } from './auth.guard.js';
import { AuthService } from './auth.service.js';
import { Authenticator } from './authenticator.service.js';
import { createJwtOptions } from './jwt-options.js';
import { RolesGuard } from './roles.guard.js';

@Module({
  imports: [
    UsersModule,
    JwtModule.registerAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) =>
        createJwtOptions({
          JWT_SECRET: config.get('JWT_SECRET', { infer: true }),
          JWT_TTL_SECONDS: config.get('JWT_TTL_SECONDS', { infer: true }),
        }),
    }),
  ],
  controllers: [AuthController],
  providers: [
    AccessTokensService,
    Authenticator,
    AuthRateLimiter,
    AuthService,
    // Global, and in this order: identify the user first, then check the role.
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
  ],
  exports: [Authenticator],
})
export class AuthModule {}
