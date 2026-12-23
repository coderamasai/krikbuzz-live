import {
  loginRequestSchema,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  signupRequestSchema,
  type LoginRequest,
  type SignupRequest,
} from '@krikbuzz/shared';

export type AuthMode = 'login' | 'signup';
export type AuthField = 'name' | 'email' | 'password';
export type AuthValues = Record<AuthField, string>;
export type AuthRequest =
  { mode: 'signup'; body: SignupRequest } | { mode: 'login'; body: LoginRequest };

export type ValidationResult =
  | { request: AuthRequest; errors?: undefined }
  | { request?: undefined; errors: Partial<Record<AuthField, string>> };

function explain(mode: AuthMode, field: AuthField, value: string): string {
  switch (field) {
    case 'name':
      return value.trim() === '' ? 'Enter your name' : 'Use up to 80 letters, numbers and spaces';
    case 'email':
      return value.trim() === ''
        ? 'Enter your email address'
        : 'Enter an address like name@example.com';
    case 'password':
      if (value === '') return mode === 'signup' ? 'Choose a password' : 'Enter your password';
      return value.length < PASSWORD_MIN_LENGTH
        ? `Use at least ${PASSWORD_MIN_LENGTH} characters`
        : `Use at most ${PASSWORD_MAX_LENGTH} characters`;
  }
}

/** Applies the API's own schemas, so the form and the server cannot disagree. */
export function validate(mode: AuthMode, values: AuthValues): ValidationResult {
  const { name, email, password } = values;
  const result =
    mode === 'signup'
      ? signupRequestSchema.safeParse({ name, email, password })
      : loginRequestSchema.safeParse({ email, password });

  if (result.success) return { request: { mode, body: result.data } as AuthRequest };

  const errors: Partial<Record<AuthField, string>> = {};
  for (const { path } of result.error.issues) {
    const field = path[0] as AuthField;
    errors[field] = explain(mode, field, values[field]);
  }
  return { errors };
}
