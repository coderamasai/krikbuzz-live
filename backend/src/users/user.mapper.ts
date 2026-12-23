import type { AdminUser, PublicUser } from '@krikbuzz/shared';
import type { User } from './user.entity.js';

/** Lists each field on purpose, so a new column is never exposed by accident. */
export function toPublicUser(user: User): PublicUser {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    createdAt: user.createdAt.toISOString(),
  };
}

export function toAdminUser(user: User): AdminUser {
  return {
    ...toPublicUser(user),
    status: user.status,
    updatedAt: user.updatedAt.toISOString(),
  };
}
