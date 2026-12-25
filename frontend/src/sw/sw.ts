/// <reference lib="webworker" />
/**
 * The service worker of Krikbuzz Live. It keeps the app shell, so that the app opens without a
 * network and shows the last saved score, and it shows wicket alerts. It is built by
 * service-worker-plugin.ts, which fills in the files of the build.
 */
import { APP_SHELL, cacheName, isOwnCache, strategyFor } from './routes';
import { clickTarget, toWicketNotification, UNREADABLE_PUSH } from './wicketAlert';

declare const self: ServiceWorkerGlobalScope;
/** The files of this build: the app shell, its scripts, styles, fonts, images and icons. */
declare const __PRECACHE_URLS__: string[];
/** Changes with every build whose files change. */
declare const __CACHE_VERSION__: string;

const CACHE = cacheName(__CACHE_VERSION__);
const PRECACHED: ReadonlySet<string> = new Set(__PRECACHE_URLS__);
/** A page request that takes longer than this gets the cached shell, when there is one. */
const NAVIGATION_TIMEOUT_MS = 5_000;

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      // Past the HTTP cache, so that the files are those of this build.
      await cache.addAll([...PRECACHED].map((url) => new Request(url, { cache: 'reload' })));
      // A new version takes over at once: nobody stays on an old one.
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys()) {
        if (isOwnCache(name) && name !== CACHE) await caches.delete(name);
      }
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('fetch', (event) => {
  const strategy = strategyFor(event.request, self.location.origin, PRECACHED);
  if (strategy === 'navigation') event.respondWith(navigate(event.request));
  else if (strategy === 'precached') event.respondWith(precached(event.request));
});

/** The network first, so that a new version is seen at once; the cached shell without one. */
async function navigate(request: Request): Promise<Response> {
  try {
    return await fetch(request, { signal: AbortSignal.timeout(NAVIGATION_TIMEOUT_MS) });
  } catch (error) {
    const shell = await caches.match(APP_SHELL, { cacheName: CACHE });
    if (shell) return shell;
    throw error;
  }
}

/**
 * Built files never change under the same name, so the cached copy is always right: whatever a
 * `Vary` header of the host says, as for `Vary: Origin`, which would otherwise keep the module
 * scripts, sent with an `Origin` header, from ever matching the copies cached without one.
 */
async function precached(request: Request): Promise<Response> {
  return (await caches.match(request, { cacheName: CACHE, ignoreVary: true })) ?? fetch(request);
}

self.addEventListener('push', (event) => {
  let data: unknown = null;
  try {
    data = event.data?.json();
  } catch {
    // Not JSON: shown as a message that could not be read.
  }
  const { title, options } = toWicketNotification(data) ?? UNREADABLE_PUSH;
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = clickTarget(event.notification.data, self.location.origin);
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const open = windows.find((client) => client.url === target) ?? windows[0];
      if (open) {
        try {
          const focused = await open.focus();
          if (focused.url !== target) await focused.navigate(target);
          return;
        } catch {
          // A window that this worker does not control cannot be sent elsewhere.
        }
      }
      await self.clients.openWindow(target);
    })(),
  );
});
