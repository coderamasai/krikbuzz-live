import { SetMetadata } from '@nestjs/common';
import type { UserRole } from '@krikbuzz/shared';

export const ROLES_KEY = 'roles';

/** Limits a route to users who hold one of the given roles. */
export const Roles = (...roles: [UserRole, ...UserRole[]]) => SetMetadata(ROLES_KEY, roles);
