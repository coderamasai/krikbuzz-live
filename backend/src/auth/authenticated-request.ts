import type { Request } from 'express';
import type { User } from '../users/user.entity.js';

/** `user` is set by AuthGuard, from the database. */
export type AuthenticatedRequest = Request & { user?: User };
