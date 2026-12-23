import { createParamDecorator, UnauthorizedException, type ExecutionContext } from '@nestjs/common';
import type { User } from '../users/user.entity.js';
import type { AuthenticatedRequest } from './authenticated-request.js';

/** Injects the signed-in user. */
export const CurrentUser = createParamDecorator(
  (_data: unknown, context: ExecutionContext): User => {
    const { user } = context.switchToHttp().getRequest<AuthenticatedRequest>();
    if (!user) throw new UnauthorizedException('Authentication required');
    return user;
  },
);
