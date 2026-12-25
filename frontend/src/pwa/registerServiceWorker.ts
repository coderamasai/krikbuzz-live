/** Dispatched on `window` when a new version of the app has taken over this page. */
export const APP_UPDATED_EVENT = 'krikbuzz:app-updated';

/** How often an open app looks for a new version, besides each time it comes back into view. */
const UPDATE_CHECK_MS = 60 * 60 * 1_000;

/**
 * Registers the service worker of a production build, which keeps the app shell for offline use
 * and shows wicket alerts. Without one, the app works as a plain website. A new version takes
 * over by itself (see src/sw/sw.ts), and the page is told so that it can offer a reload.
 */
export function registerServiceWorker(container: ServiceWorkerContainer): void {
  let isControlled = container.controller !== null;
  container.addEventListener('controllerchange', () => {
    // The first service worker taking control is no new version; a later one is.
    if (isControlled) window.dispatchEvent(new Event(APP_UPDATED_EVENT));
    isControlled = true;
  });

  const register = async () => {
    try {
      // Never from the HTTP cache, so that a new version is always found.
      const registration = await container.register('/sw.js', {
        scope: '/',
        updateViaCache: 'none',
      });
      const check = () => void registration.update().catch(() => undefined);
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') check();
      });
      setInterval(check, UPDATE_CHECK_MS);
    } catch {
      // A browser that refuses (private mode in some, for one) gets the plain website.
    }
  };
  if (document.readyState === 'complete') void register();
  else window.addEventListener('load', () => void register(), { once: true });
}
