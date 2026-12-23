import { z } from 'zod';
import { emailSchema, userSchema } from './users.js';

export const PASSWORD_MIN_LENGTH = 8;
/** Bounds the work that hashing one password can cause. */
export const PASSWORD_MAX_LENGTH = 128;

/**
 * Body of `POST /api/auth/signup`. Strict, so an attempt to set `role`,
 * `status` or any other field is rejected and not silently ignored.
 */
export const signupRequestSchema = z.strictObject({
  email: emailSchema,
  password: z.string().min(PASSWORD_MIN_LENGTH).max(PASSWORD_MAX_LENGTH),
  name: z
    .string()
    .trim()
    .min(1)
    .max(80)
    .regex(/^\P{Cc}*$/u, 'Must not contain control characters'),
});
export type SignupRequest = z.infer<typeof signupRequestSchema>;

/** Body of `POST /api/auth/login`. The password rules may change, so they are not applied here. */
export const loginRequestSchema = z.strictObject({
  email: emailSchema,
  password: z.string().min(1).max(PASSWORD_MAX_LENGTH),
});
export type LoginRequest = z.infer<typeof loginRequestSchema>;

/** Response of both signup and login. */
export const authResponseSchema = z.object({
  token: z.string().min(1),
  user: userSchema,
});
export type AuthResponse = z.infer<typeof authResponseSchema>;
