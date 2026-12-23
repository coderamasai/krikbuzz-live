import type { JwtModuleOptions } from '@nestjs/jwt';
import type { Env } from '../config/env.js';

const ISSUER = 'krikbuzz-live';
const ALGORITHM = 'HS256';

export function createJwtOptions(
  env: Pick<Env, 'JWT_SECRET' | 'JWT_TTL_SECONDS'>,
): JwtModuleOptions {
  return {
    secret: env.JWT_SECRET,
    signOptions: { algorithm: ALGORITHM, issuer: ISSUER, expiresIn: env.JWT_TTL_SECONDS },
    // Pins the algorithm, so a token cannot choose how it is verified.
    verifyOptions: { algorithms: [ALGORITHM], issuer: ISSUER },
  };
}
