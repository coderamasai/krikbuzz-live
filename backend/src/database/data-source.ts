import 'reflect-metadata';
import { config } from 'dotenv';
import { DataSource } from 'typeorm';
import { ENV_FILE_PATH } from '../config/env-file.js';
import { validateDatabaseEnv } from '../config/env.js';
import { createDataSourceOptions } from './data-source-options.js';

/** Entry point for the TypeORM CLI (see the migration:* scripts). */
config({ path: ENV_FILE_PATH, quiet: true });

export default new DataSource(createDataSourceOptions(validateDatabaseEnv(process.env)));
