import { parseEnv } from '../src/config/env.schema';

/** Replaces src/config/env.ts in Jest, where import.meta.env does not exist. */
export const env = parseEnv({ VITE_API_BASE_URL: 'http://api.test/api' });
