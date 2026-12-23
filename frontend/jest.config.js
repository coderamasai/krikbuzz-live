import { swcTransform } from '../jest.swc.js';

export default {
  testEnvironment: '<rootDir>/test/jsdom-environment.js',
  testMatch: ['<rootDir>/src/**/*.test.{ts,tsx}'],
  extensionsToTreatAsEsm: ['.ts', '.tsx'],
  setupFilesAfterEnv: ['<rootDir>/test/setup.ts'],
  moduleNameMapper: {
    // import.meta.env exists only under Vite.
    '/config/env$': '<rootDir>/test/env.ts',
    '\\.webp$': '<rootDir>/test/asset.ts',
  },
  transform: { '^.+\\.tsx?$': swcTransform },
};
