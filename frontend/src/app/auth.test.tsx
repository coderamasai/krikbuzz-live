import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { QueryClient } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AxiosError, AxiosHeaders, type AxiosAdapter, type AxiosResponse } from 'axios';
import { createMemoryRouter } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { apiClient } from '../api/client';
import { selectToken } from '../features/session/sessionSlice';
import { AppProviders } from './AppProviders';
import { routes } from './routes';
import { createStore } from './store';

const USER = {
  id: '3f0f7a52-6d1c-4a8e-9a55-0d8c2f2d7b11',
  email: 'asha@example.com',
  name: 'Asha Rao',
  role: 'fan',
  createdAt: '2026-01-01T00:00:00.000Z',
};

type Reply = { status: number; data?: unknown; headers?: Record<string, string> };

/** Replies by path. Anything not listed gets the health response. */
let replies: Record<string, Reply | 'network error'>;
const adapter = jest.fn<AxiosAdapter>();
let queryClient: QueryClient;

function renderApp(path: string, token: string | null = null) {
  const store = createStore(token);
  render(
    <AppProviders store={store} queryClient={queryClient}>
      <RouterProvider router={createMemoryRouter(routes, { initialEntries: [path] })} />
    </AppProviders>,
  );
  return store;
}

const requestsTo = (url: string) =>
  adapter.mock.calls.map(([config]) => config).filter((config) => config.url === url);

beforeEach(() => {
  replies = { matches: { status: 200, data: { matches: [] } } };
  queryClient = new QueryClient({ defaultOptions: { queries: { retryDelay: 1 } } });
  apiClient.defaults.adapter = adapter;
  adapter.mockImplementation((config) => {
    const reply = replies[config.url ?? ''] ?? { status: 200, data: { status: 'ok' } };
    if (reply === 'network error') {
      return Promise.reject(new AxiosError('Network Error', AxiosError.ERR_NETWORK, config));
    }
    const response: AxiosResponse = {
      data: reply.data,
      status: reply.status,
      statusText: '',
      headers: new AxiosHeaders(reply.headers),
      config,
    };
    return reply.status < 400
      ? Promise.resolve(response)
      : Promise.reject(new AxiosError('Failed', undefined, config, undefined, response));
  });
});

afterEach(() => {
  cleanup();
  queryClient.clear();
  adapter.mockReset();
});

async function fillLogin(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText('Email'), ' Asha@Example.com ');
  await user.type(screen.getByLabelText('Password'), 'correct horse');
  await user.click(screen.getByRole('button', { name: 'Log in' }));
}

describe('signing up', () => {
  it('explains each mistake, goes to the first and sends nothing', async () => {
    const user = userEvent.setup();
    renderApp('/signup');

    await user.type(screen.getByLabelText('Name'), 'Asha Rao');
    await user.type(screen.getByLabelText('Email'), 'asha');
    await user.type(screen.getByLabelText('Password'), 'short');
    await user.click(screen.getByRole('button', { name: 'Create account' }));

    expect(screen.getByLabelText('Name')).toBeValid();
    expect(screen.getByLabelText('Email')).toHaveAccessibleDescription(
      'Enter an address like name@example.com',
    );
    expect(screen.getByLabelText('Password')).toHaveAccessibleDescription(
      'Use at least 8 characters',
    );
    expect(screen.getByLabelText('Email')).toHaveFocus();
    expect(adapter).not.toHaveBeenCalled();
  });

  it('creates the account and signs in', async () => {
    const user = userEvent.setup();
    replies['auth/signup'] = { status: 201, data: { token: 'new-token', user: USER } };
    const store = renderApp('/signup');

    await user.type(screen.getByLabelText('Name'), ' Asha Rao ');
    await user.type(screen.getByLabelText('Email'), 'asha@example.com');
    await user.type(screen.getByLabelText('Password'), 'correct horse');
    await user.click(screen.getByRole('button', { name: 'Create account' }));

    expect(await screen.findByRole('heading', { level: 1, name: 'Match centre' })).toBeVisible();
    expect(JSON.parse(String(requestsTo('auth/signup')[0]!.data))).toEqual({
      name: 'Asha Rao',
      email: 'asha@example.com',
      password: 'correct horse',
    });
    expect(selectToken(store.getState())).toBe('new-token');
  });

  it('shows and hides the password', async () => {
    const user = userEvent.setup();
    renderApp('/signup');
    const password = screen.getByLabelText('Password');

    expect(password).toHaveAttribute('type', 'password');
    await user.click(screen.getByRole('button', { name: 'Show password' }));
    expect(password).toHaveAttribute('type', 'text');
    await user.click(screen.getByRole('button', { name: 'Hide password' }));
    expect(password).toHaveAttribute('type', 'password');
  });
});

describe('logging in', () => {
  it('opens the account menu, and signs out again', async () => {
    const user = userEvent.setup();
    replies['auth/login'] = { status: 200, data: { token: 'a-token', user: USER } };
    const store = renderApp('/login');

    await fillLogin(user);
    await user.click(await screen.findByRole('button', { name: 'Your account' }));
    expect(screen.getByText('Asha Rao')).toBeInTheDocument();
    expect(screen.getByText('asha@example.com')).toBeInTheDocument();
    expect(screen.queryByText('Administrator')).not.toBeInTheDocument();

    await user.click(screen.getByRole('menuitem', { name: 'Sign out' }));
    expect(await screen.findByRole('link', { name: 'Log in' })).toBeInTheDocument();
    expect(selectToken(store.getState())).toBeNull();
  });

  it.each<[string, Reply | 'network error', string]>([
    ['wrong details', { status: 401 }, 'That email and password don’t match'],
    ['a disabled account', { status: 403 }, 'This account is disabled.'],
    [
      'too many attempts',
      { status: 429, headers: { 'retry-after': '90' } },
      'Too many attempts. Try again in 2 minutes.',
    ],
    ['a server error', { status: 500 }, 'Something went wrong on our side'],
    ['no connection', 'network error', 'can’t be reached'],
    ['a reply that is not from the API', { status: 200, data: '<html>' }, 'Something went wrong'],
  ])('explains %s and stays signed out', async (_case, reply, message) => {
    const user = userEvent.setup();
    replies['auth/login'] = reply;
    const store = renderApp('/login');

    await fillLogin(user);

    expect(await screen.findByRole('alert')).toHaveTextContent(message);
    expect(screen.getByLabelText('Password')).toHaveValue('correct horse');
    expect(selectToken(store.getState())).toBeNull();
  });

  it('starts with an empty form after switching between the two pages', async () => {
    const user = userEvent.setup();
    renderApp('/login');

    await user.type(screen.getByLabelText('Password'), 'typed on the wrong page');
    await user.click(screen.getByRole('link', { name: 'Create an account' }));
    expect(await screen.findByLabelText('Password')).toHaveValue('');
  });
});

describe('a saved session', () => {
  it('asks the API who the user is', async () => {
    replies['auth/me'] = { status: 200, data: { ...USER, role: 'admin' } };
    renderApp('/', 'saved-token');

    await userEvent.click(await screen.findByRole('button', { name: 'Your account' }));
    expect(await screen.findByText('Administrator')).toBeInTheDocument();
    expect(requestsTo('auth/me')[0]!.headers.get('Authorization')).toBe('Bearer saved-token');
  });

  it('is dropped when the API refuses it', async () => {
    replies['auth/me'] = { status: 401 };
    const store = renderApp('/', 'expired-token');

    expect(await screen.findByRole('link', { name: 'Log in' })).toBeInTheDocument();
    await waitFor(() => expect(selectToken(store.getState())).toBeNull());
  });

  it('survives the API being offline', async () => {
    replies['auth/me'] = 'network error';
    const store = renderApp('/', 'saved-token');

    await userEvent.click(await screen.findByRole('button', { name: 'Your account' }));
    expect(screen.getByText('Checking your account')).toBeInTheDocument();
    await waitFor(() => expect(requestsTo('auth/me')).toHaveLength(2));
    expect(selectToken(store.getState())).toBe('saved-token');
  });
});
