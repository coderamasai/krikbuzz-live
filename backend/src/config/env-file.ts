import { fileURLToPath } from 'node:url';

/** Absolute path of backend/.env, from both src/config and dist/config. */
export const ENV_FILE_PATH = fileURLToPath(new URL('../../.env', import.meta.url));
