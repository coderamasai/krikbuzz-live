import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv } from 'vite';
import { serviceWorker } from './service-worker-plugin.ts';

export default defineConfig(({ mode }) => {
  const { API_PROXY_TARGET = 'http://localhost:4000' } = loadEnv(mode, import.meta.dirname, 'API_');
  // The browser talks to one origin and Vite forwards API calls and live updates, as a
  // reverse proxy would in production. That keeps CORS out of local development.
  const proxy = {
    '/api': { target: API_PROXY_TARGET },
    '/ws': { target: API_PROXY_TARGET, ws: true },
  };

  return {
    // The service worker is built after the app, with the list of its files.
    plugins: [react(), serviceWorker()],
    server: { port: 5173, strictPort: true, proxy },
    build: {
      rolldownOptions: {
        output: {
          // Libraries change less often than the app, so they are cached separately.
          codeSplitting: {
            groups: [
              { name: 'mui', test: /node_modules[\\/]@(mui|emotion)[\\/]/, priority: 2 },
              {
                name: 'react',
                test: /node_modules[\\/](react|react-dom|react-router|scheduler)[\\/]/,
                priority: 2,
              },
              { name: 'vendor', test: /node_modules[\\/]/, priority: 1 },
            ],
          },
        },
      },
    },
    preview: { port: 4173, strictPort: true, proxy },
  };
});
