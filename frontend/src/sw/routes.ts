/** The page that every address of the single-page app is answered with, when offline. */
export const APP_SHELL = '/index.html';

/** What the service worker does with a request. `network`: nothing, the browser goes ahead. */
export type Strategy = 'navigation' | 'precached' | 'network';

interface RequestLike {
  method: string;
  mode: string;
  url: string;
}

/**
 * The API and the live connection are never answered from a cache: they carry accounts,
 * predictions and chat, and every score must be the current one. Nor is the service worker
 * itself, so that a new version is always found.
 */
export const isNeverCached = (pathname: string): boolean =>
  /^\/(api|ws)(\/|$)/.test(pathname) || pathname === '/sw.js';

/**
 * Only reading requests for this site are handled. Pages come from the network while there is
 * one, and from the cached app shell when there is not; the built files, whose names change with
 * their content, come from the cache. Everything else is left to the browser: so no response of
 * the API, which is on another origin in production, is ever stored.
 */
export function strategyFor(
  request: RequestLike,
  origin: string,
  precached: ReadonlySet<string>,
): Strategy {
  if (request.method !== 'GET') return 'network';
  const url = new URL(request.url);
  if (url.origin !== origin || isNeverCached(url.pathname)) return 'network';
  if (request.mode === 'navigate') return 'navigation';
  return url.search === '' && precached.has(url.pathname) ? 'precached' : 'network';
}

/** The cache of one build. A new build has a new one, and the old ones are deleted. */
export const cacheName = (version: string): string => `krikbuzz-live-${version}`;
export const isOwnCache = (name: string): boolean => name.startsWith('krikbuzz-live-');
