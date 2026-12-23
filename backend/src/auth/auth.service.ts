import { randomUUID } from 'node:crypto';
import {
  ForbiddenException,
  Injectable,
  UnauthorizedException,
  type OnModuleInit,
} from '@nestjs/common';
import type { AuthResponse, LoginRequest, SignupRequest } from '@krikbuzz/shared';
import type { User } from '../users/user.entity.js';
import { toPublicUser } from '../users/user.mapper.js';
import { UsersService } from '../users/users.service.js';
import { AccessTokensService } from './access-tokens.service.js';
import { AuthRateLimiter } from './auth-rate-limiter.service.js';
import { hashPassword, verifyPassword } from './password.js';

@Injectable()
export class AuthService implements OnModuleInit {
  /** Checked when an email is unknown, so that response takes as long as a wrong password. */
  private decoyHash = '';

  constructor(
    private readonly users: UsersService,
    private readonly tokens: AccessTokensService,
    private readonly rateLimiter: AuthRateLimiter,
  ) {}

  async onModuleInit(): Promise<void> {
    this.decoyHash = await hashPassword(randomUUID());
  }

  async signup({ name, email, password }: SignupRequest, ip: string): Promise<AuthResponse> {
    await this.rateLimiter.consumeSignup(ip);
    const passwordHash = await hashPassword(password);
    return this.createResponse(await this.users.create({ name, email, passwordHash }));
  }

  async login({ email, password }: LoginRequest, ip: string): Promise<AuthResponse> {
    await this.rateLimiter.consumeLogin(ip, email);

    const user = await this.users.findByEmailWithPasswordHash(email);
    const passwordMatches = await verifyPassword(user?.passwordHash ?? this.decoyHash, password);
    if (!user || !passwordMatches) throw new UnauthorizedException('Invalid email or password');
    // Safe to reveal: the caller has just proved that the account is theirs.
    if (user.status !== 'active') throw new ForbiddenException('This account is disabled');

    await this.rateLimiter.loginSucceeded(ip, email);
    return this.createResponse(user);
  }

  private async createResponse(user: User): Promise<AuthResponse> {
    return { token: await this.tokens.issue(user.id), user: toPublicUser(user) };
  }
}
