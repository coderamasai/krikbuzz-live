import { Injectable, UnauthorizedException } from '@nestjs/common';
import type { User } from '../users/user.entity.js';
import { UsersService } from '../users/users.service.js';
import { AccessTokensService } from './access-tokens.service.js';

/** The token of an `Authorization: Bearer` header, if there is one. */
export const bearerToken = (header: string | undefined): string | undefined =>
  /^Bearer (\S+)$/i.exec(header ?? '')?.[1];

/** Who holds a token, and until when that is certain. */
export interface Identity {
  user: User;
  expiresAt: Date;
}

/** Finds out who holds a token, for HTTP requests and live connections alike. */
@Injectable()
export class Authenticator {
  constructor(
    private readonly tokens: AccessTokensService,
    private readonly users: UsersService,
  ) {}

  /** @throws {UnauthorizedException} unless the token is valid and the account is active */
  async identify(token: string): Promise<Identity> {
    const verified = await this.tokens.verify(token);
    const user = verified && (await this.users.findById(verified.userId));
    if (user?.status !== 'active') throw new UnauthorizedException('Invalid or expired token');
    return { user, expiresAt: verified!.expiresAt };
  }
}
