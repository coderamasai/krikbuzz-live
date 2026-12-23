import { argon2id, hash, verify } from 'argon2';

/**
 * Argon2id at the OWASP baseline: 19 MiB, 2 passes, 1 lane. Node runs up to
 * four hashes at once by default, so logins stay under about 80 MiB, which
 * suits small servers. Each hash records its own settings, so raising these
 * later does not break existing passwords.
 */
const HASH_OPTIONS = {
  type: argon2id,
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
} as const;

export function hashPassword(password: string): Promise<string> {
  return hash(password, HASH_OPTIONS);
}

export function verifyPassword(passwordHash: string, password: string): Promise<boolean> {
  return verify(passwordHash, password);
}
