import { describe, expect, it } from '@jest/globals';
import { loginRequestSchema, signupRequestSchema } from './auth.js';

const valid = { email: 'asha@example.com', password: 'correct horse', name: 'Asha Rao' };

describe('signupRequestSchema', () => {
  it('normalises the email and name but never the password', () => {
    expect(
      signupRequestSchema.parse({
        email: '  Asha@Example.COM ',
        password: '  Spaces Kept  ',
        name: '  Asha Rao ',
      }),
    ).toEqual({ email: 'asha@example.com', password: '  Spaces Kept  ', name: 'Asha Rao' });
  });

  it('accepts names in any script', () => {
    for (const name of ['విరాట్', 'क्‍षितिज', "D'Arcy O’Neil-Śmith"]) {
      expect(signupRequestSchema.parse({ ...valid, name }).name).toBe(name);
    }
  });

  it.each([
    ['a role', { ...valid, role: 'admin' }],
    ['a status', { ...valid, status: 'active' }],
    ['an invalid email', { ...valid, email: 'asha' }],
    ['an email that is too long', { ...valid, email: `${'a'.repeat(250)}@example.com` }],
    ['a short password', { ...valid, password: '1234567' }],
    ['an oversized password', { ...valid, password: 'x'.repeat(129) }],
    ['a blank name', { ...valid, name: '   ' }],
    ['a name with a control character', { ...valid, name: 'Asha\u0000Rao' }],
    ['a password that is not a string', { ...valid, password: { $ne: '' } }],
    ['a missing field', { email: valid.email, password: valid.password }],
    ['a body that is not an object', 'asha'],
  ])('rejects %s', (_case, body) => {
    expect(signupRequestSchema.safeParse(body).success).toBe(false);
  });
});

describe('loginRequestSchema', () => {
  it('normalises the email the same way as signup', () => {
    expect(loginRequestSchema.parse({ email: ' ASHA@example.com', password: 'x' }).email).toBe(
      'asha@example.com',
    );
  });
});
