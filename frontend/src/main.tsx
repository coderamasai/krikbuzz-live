import '@fontsource-variable/archivo/wdth.css';
import '@fontsource-variable/instrument-sans';
import { QueryClient } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { AppProviders } from './app/AppProviders';
import { routes } from './app/routes';
import { createStore } from './app/store';
import { selectToken } from './features/session/sessionSlice';
import { loadToken, saveToken } from './features/session/tokenStorage';
import { registerServiceWorker } from './pwa/registerServiceWorker';

async function createRouter() {
  // The designs with fictional matches. Vite leaves this out of production builds.
  if (import.meta.env.DEV && /^\/preview(\/|$)/.test(window.location.pathname)) {
    const { previewRoutes } = await import('./preview/previewRoutes');
    return createBrowserRouter(previewRoutes, { basename: '/preview' });
  }
  return createBrowserRouter(routes);
}

const container = document.getElementById('root');
if (!container) throw new Error('index.html has no #root element');

let savedToken = loadToken();
const store = createStore(savedToken);
store.subscribe(() => {
  const token = selectToken(store.getState());
  if (token === savedToken) return;
  savedToken = token;
  saveToken(token);
});

// Offline use and wicket alerts, in production builds. Development has no service worker.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  registerServiceWorker(navigator.serviceWorker);
}

const router = await createRouter();

createRoot(container).render(
  <StrictMode>
    <AppProviders store={store} queryClient={new QueryClient()}>
      <RouterProvider router={router} />
    </AppProviders>
  </StrictMode>,
);
