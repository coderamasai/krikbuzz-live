import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { QueryClient } from '@tanstack/react-query';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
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
  const router = createMemoryRouter(appRoutes, { initialEntries: [path] });
  return {
    router,
    ...render(
      <AppProviders store={createStore()} queryClient={queryClient}>
        <RouterProvider router={router} />
      </AppProviders>,
    ),
  };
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

describe('navigation', () => {
  const PAGES = [
    ['Matches', 'Matches'],
    ['Predictions', 'Predictions'],
    ['Ask the Match', 'Ask the Match'],
    ['Match centre', 'Match centre'],
  ] as const;
  const current = (name: string) =>
    within(screen.getByRole('navigation', { name })).getByRole('link', { current: 'page' });
  const announcer = () => document.querySelector('[aria-live="polite"]');
  const shellParts = () => [
    // Pages have headers of their own.
    screen.getByRole('button', { name: 'Open navigation' }).closest('header'),
    screen.getByRole('navigation', { name: 'Main' }),
    screen.getByRole('main'),
    screen.getByRole('contentinfo'),
    screen.getByRole('navigation', { name: 'Quick access' }),
  ];

  it('keeps the shell in place while the pages change', async () => {
    const user = userEvent.setup();
    renderApp();
    await screen.findByRole('heading', { level: 1, name: 'Match centre' });
    const shell = shellParts();

    for (const [link, heading] of PAGES) {
      await user.click(
        within(screen.getByRole('navigation', { name: 'Main' })).getByRole('link', { name: link }),
      );
      expect(await screen.findByRole('heading', { level: 1, name: heading })).toBeInTheDocument();
      // The same elements, not new ones drawn in their place.
      shellParts().forEach((element, index) => expect(element).toBe(shell[index]));
      expect(shell[0]).toBeInTheDocument();
      expect(current('Main')).toHaveAccessibleName(link);
      expect(current('Quick access')).toHaveAccessibleName(link);
    }
  });

  it('goes back and forward through the pages it has shown', async () => {
    const user = userEvent.setup();
    const { router } = renderApp('/matches');
    await screen.findByRole('heading', { level: 1, name: 'Matches' });
    await user.click(screen.getAllByRole('link', { name: 'Predictions' })[0]!);
    await screen.findByRole('heading', { level: 1, name: 'Predictions' });

    await act(() => router.navigate(-1));
    expect(await screen.findByRole('heading', { level: 1, name: 'Matches' })).toBeInTheDocument();
    expect(current('Main')).toHaveAccessibleName('Matches');
    expect(current('Quick access')).toHaveAccessibleName('Matches');

    await act(() => router.navigate(1));
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Predictions' }),
    ).toBeInTheDocument();
    expect(current('Main')).toHaveAccessibleName('Predictions');
  });

  it('tells screen readers which page has opened, but not the first one', async () => {
    const user = userEvent.setup();
    renderApp();
    await screen.findByRole('heading', { level: 1, name: 'Match centre' });
    expect(announcer()).toHaveAttribute('aria-atomic', 'true');
    expect(announcer()).toBeEmptyDOMElement();

    await user.click(screen.getAllByRole('link', { name: 'Matches' })[0]!);
    await waitFor(() => expect(announcer()).toHaveTextContent('Matches | Krikbuzz Live'));
    // Focus stays on the link that was used.
    expect(document.activeElement).toHaveAccessibleName('Matches');
  });

  it('shows a page of its own for an address that leads nowhere, and goes on from there', async () => {
    const user = userEvent.setup();
    renderApp('/no-such-page');
    await screen.findByRole('heading', { level: 1, name: 'Page not found' });
    const nav = screen.getByRole('navigation', { name: 'Main' });
    expect(within(nav).queryByRole('link', { current: 'page' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('link', { name: 'Go to match centre' }));
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Match centre' }),
    ).toBeInTheDocument();
    expect(current('Main')).toHaveAccessibleName('Match centre');
  });

  describe('fade', () => {
    const animate = jest.fn<HTMLElement['animate']>();
    let lessMotion = false;

    beforeEach(() => {
      lessMotion = false;
      HTMLElement.prototype.animate = animate;
      window.matchMedia = ((query: string) => ({
        matches: query === '(prefers-reduced-motion: reduce)' && lessMotion,
        media: query,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      })) as unknown as typeof window.matchMedia;
    });

    afterEach(() => {
      animate.mockReset();
      // jsdom has neither of them.
      delete (HTMLElement.prototype as Partial<HTMLElement>).animate;
      delete (window as Partial<Window>).matchMedia;
    });

    it('brings a new page in with a short fade, but not the first one', async () => {
      const user = userEvent.setup();
      renderApp();
      await screen.findByRole('heading', { level: 1, name: 'Match centre' });
      expect(animate).not.toHaveBeenCalled();

      await user.click(screen.getAllByRole('link', { name: 'Matches' })[0]!);
      await screen.findByRole('heading', { level: 1, name: 'Matches' });

      expect(animate).toHaveBeenCalledTimes(1);
      expect(animate.mock.contexts[0]).toBe(screen.getByRole('main'));
      expect(animate).toHaveBeenCalledWith([{ opacity: 0.5 }, { opacity: 1 }], {
        duration: 160,
        easing: 'ease-out',
      });
    });

    it('does not fade for anybody who asks for less motion', async () => {
      lessMotion = true;
      const user = userEvent.setup();
      renderApp();
      await screen.findByRole('heading', { level: 1, name: 'Match centre' });

      await user.click(screen.getAllByRole('link', { name: 'Matches' })[0]!);
      await screen.findByRole('heading', { level: 1, name: 'Matches' });

      expect(animate).not.toHaveBeenCalled();
    });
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

  it('closes when Back leaves the page behind it', async () => {
    const user = userEvent.setup();
    const { router } = renderApp('/matches');
    await user.click(screen.getAllByRole('link', { name: 'Predictions' })[0]!);
    await screen.findByRole('heading', { level: 1, name: 'Predictions' });

    await user.click(screen.getByRole('button', { name: 'Open navigation' }));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    await act(() => router.navigate(-1));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByRole('heading', { level: 1, name: 'Matches' })).toBeInTheDocument();
  });

  it('stays open while the page behind it stays', async () => {
    const user = userEvent.setup();
    renderApp('/matches');
    await screen.findByRole('heading', { level: 1, name: 'Matches' });

    await user.click(screen.getByRole('button', { name: 'Open navigation' }));
    const drawer = await screen.findByRole('dialog');
    expect(within(drawer).getByRole('link', { current: 'page' })).toHaveAccessibleName('Matches');
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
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
