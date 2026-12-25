import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { build, type Plugin } from 'vite';

const SOURCE = 'src/sw/sw.ts';
const OUTPUT = 'sw.js';

/** Every file below a directory, as paths of the site, with the file each one is. */
function filesIn(directory: string): { url: string; path: string }[] {
  const found: { url: string; path: string }[] = [];
  const walk = (current: string) => {
    for (const name of readdirSync(current).sort()) {
      const path = join(current, name);
      if (statSync(path).isDirectory()) walk(path);
      else found.push({ url: `/${relative(directory, path).split(sep).join('/')}`, path });
    }
  };
  walk(directory);
  return found;
}

/**
 * Builds the service worker after the app, as one classic script at /sw.js, with the list of
 * the files that it keeps for offline use: everything that the build wrote, the copied public
 * files such as the manifest and the icons included. Its cache is named after the content of
 * those files, so a build that changes any of them has a new service worker, which browsers
 * install, and a new cache. Only for production builds: in development there is no service
 * worker.
 */
export function serviceWorker(): Plugin {
  let root = '';
  let outDir = '';

  return {
    name: 'krikbuzz-service-worker',
    apply: 'build',
    configResolved(config) {
      root = config.root;
      outDir = resolve(config.root, config.build.outDir);
    },
    async closeBundle() {
      const files = filesIn(outDir).filter(
        ({ url }) => url !== `/${OUTPUT}` && !url.endsWith('.map'),
      );
      const hash = createHash('sha256');
      for (const { url, path } of files) hash.update(url).update(readFileSync(path));
      await build({
        configFile: false,
        root,
        logLevel: 'warn',
        define: {
          __PRECACHE_URLS__: JSON.stringify(files.map(({ url }) => url)),
          __CACHE_VERSION__: JSON.stringify(hash.digest('hex').slice(0, 16)),
        },
        build: {
          outDir,
          emptyOutDir: false,
          copyPublicDir: false,
          minify: true,
          lib: {
            entry: resolve(root, SOURCE),
            formats: ['iife'],
            name: 'krikbuzzServiceWorker',
            fileName: () => OUTPUT,
          },
        },
      });
    },
  };
}
