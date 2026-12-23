import { Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { z } from 'zod';

const payloadSchema = z.object({ sub: z.uuid(), exp: z.number() });

export interface VerifiedToken {
  userId: string;
  expiresAt: Date;
}

/**
 * Issues and checks access tokens. A token says only who the user is. Role and
 * status are read from the database on each request, so they cannot go stale.
 */
@Injectable()
export class AccessTokensService {
  constructor(private readonly jwt: JwtService) {}

  issue(userId: string): Promise<string> {
    return this.jwt.signAsync({ sub: userId });
  }

  /** Returns null if the token is malformed, forged or expired. */
  async verify(token: string): Promise<VerifiedToken | null> {
    try {
      const { sub, exp } = payloadSchema.parse(await this.jwt.verifyAsync<object>(token));
      return { userId: sub, expiresAt: new Date(exp * 1_000) };
    } catch {
      return null;
    }
  }
}
