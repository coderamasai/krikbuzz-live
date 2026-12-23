import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { QueryClient } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AxiosError, type AxiosAdapter, type InternalAxiosRequestConfig } from 'axios';
import { createMemoryRouter, type RouteObject } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { apiClient } from '../api/client';
import { AppProviders } from './AppProviders';
import { routes } from './routes';
import { createStore } from './store';

const adapter = jest.fn<AxiosAdapter>();
let queryClient: QueryClient;

/** There are no matches, and every other request gets this answer. */
function respondWith(data: unknown) {
  adapter.mockImplementation((config: InternalAxiosRequestConfig) =>
    Promise.resolve({
      data: config.url === 'matches' ? { matches: [] } : data,
      status: 200,
      statusText: 'OK',
      headers: {},
      config,
    }),
  );
}

function renderApp(path = '/', appRoutes: RouteObject[] = routes) {
  return render(
    <AppProviders store={createStore()} queryClient={queryClient}>
      <RouterProvider router={createMemoryRouter(appRoutes, { initialEntries: [path] })} />
    </AppProviders>,
  );
}

beforeEach(() => {
  queryClient = new QueryClient({ defaultOptions: { queries: { retryDelay: 1 } } });
  apiClient.defaults.adapter = adapter;
  respondWith({ status: 'ok' });
});

afterEach(() => {
  cleanup();
  queryClient.clear();
  adapter.mockReset();
});

describe('routing', () => {
  it.each([
    ['/', 'Match centre'],
    ['/matches', 'Matches'],
    ['/no-such-page', 'Page not found'],
  ])('shows %s as "%s" inside the shell', async (path, heading) => {
    renderApp(path);

    expect(await screen.findByRole('heading', { level: 1, name: heading })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Krikbuzz Live' })).toHaveAttribute('href', '/');
    await waitFor(() => expect(document.title).toContain(heading));
  });

  it('marks the current page in the navigation', async () => {
    renderApp('/matches');

    const nav = screen.getByRole('navigation', { name: 'Main' });
    expect(within(nav).getByRole('link', { name: 'Matches' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(within(nav).getByRole('link', { name: 'Match centre' })).not.toHaveAttribute(
      'aria-current',
    );
    expect(await screen.findByText('API online')).toBeInTheDocument();
  });

  it('keeps the shell when a page throws', async () => {
    const consoleError = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const Broken = () => {
      throw new Error('boom');
    };
    const [root] = routes;
    const pages = root!.children![0]!;

    renderApp('/broken', [
      {
        ...root,
        children: [{ ...pages, children: [{ path: 'broken', element: <Broken /> }] }],
      } as RouteObject,
    ]);

    expect(await screen.findByRole('alert')).toHaveTextContent('This page couldn’t be shown');
    expect(screen.getByRole('link', { name: 'Krikbuzz Live' })).toBeInTheDocument();
    consoleError.mockRestore();
  });
});

describe('mobile navigation', () => {
  it('opens from the menu button and closes after navigating', async () => {
    const user = userEvent.setup();
    renderApp();

    await user.click(screen.getByRole('button', { name: 'Open navigation' }));
    const drawer = await screen.findByRole('dialog');
    await user.click(within(drawer).getByRole('link', { name: 'Matches' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByRole('heading', { level: 1, name: 'Matches' })).toBeInTheDocument();
  });
});

describe('API status', () => {
  it('reports online after a valid health response', async () => {
    renderApp();

    expect(screen.getByText('Checking API').closest('[role=status]')).not.toBeNull();
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('API online'));
    const [request] = adapter.mock.calls
      .map(([config]) => config)
      .filter(({ url }) => url === 'health');
    expect(request).toMatchObject({ baseURL: 'http://api.test/api' });
  });

  it('reports offline when the request fails', async () => {
    adapter.mockRejectedValue(new AxiosError('Network Error', AxiosError.ERR_NETWORK));
    renderApp();

    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('API offline'));
  });

  it('reports offline when something other than the API answers', async () => {
    respondWith('<!doctype html><title>Proxy</title>');
    renderApp();

    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('API offline'));
  });
});
