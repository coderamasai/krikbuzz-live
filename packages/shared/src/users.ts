import { z } from 'zod';

export const USER_ROLES = ['fan', 'admin'] as const;
export const userRoleSchema = z.enum(USER_ROLES);
export type UserRole = z.infer<typeof userRoleSchema>;

export const USER_STATUSES = ['active', 'disabled'] as const;
export const userStatusSchema = z.enum(USER_STATUSES);
export type UserStatus = z.infer<typeof userStatusSchema>;

/** Trimmed and lowercased, so one mailbox cannot register twice with different casing. */
export const emailSchema = z.string().trim().toLowerCase().pipe(z.email().max(254));

/** A user as shown to that same user. */
export const userSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  email: z.string(),
  role: userRoleSchema,
  createdAt: z.iso.datetime(),
});
export type PublicUser = z.infer<typeof userSchema>;

/** A user as shown to administrators. */
export const adminUserSchema = userSchema.extend({
  status: userStatusSchema,
  updatedAt: z.iso.datetime(),
});
export type AdminUser = z.infer<typeof adminUserSchema>;

/** Query string of `GET /api/admin/users`. */
export const adminUserListQuerySchema = z.strictObject({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
});
export type AdminUserListQuery = z.infer<typeof adminUserListQuerySchema>;

export const adminUserListSchema = z.object({
  users: z.array(adminUserSchema),
  total: z.number().int().min(0),
});
export type AdminUserList = z.infer<typeof adminUserListSchema>;
