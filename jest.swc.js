/**
 * SWC transform options shared by every workspace's Jest config.
 *
 * NestJS 12 and React Router 8 ship as ES modules only, so tests run as native
 * ES modules (see the --experimental-vm-modules flag in the test scripts).
 * SWC does not type-check: `npm run typecheck` covers that.
 */
export const swcTransform = [
  '@swc/jest',
  {
    jsc: {
      target: 'es2023',
      parser: { syntax: 'typescript', tsx: true, decorators: true },
      transform: {
        legacyDecorator: true,
        decoratorMetadata: true,
        react: { runtime: 'automatic' },
      },
    },
    module: { type: 'es6' },
  },
];
