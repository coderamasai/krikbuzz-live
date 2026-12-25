import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { QueryClient } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  AxiosError,
  AxiosHeaders,
  type AxiosAdapter,
  type AxiosResponse,
  type InternalAxiosRequestConfig,
} from 'axios';
import { createMemoryRouter } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { apiClient } from '../../api/client';
import { AppProviders } from '../../app/AppProviders';
import { createStore } from '../../app/store';
import { NotificationsControl } from '../../layout/NotificationsControl';
import { apiMatch } from '../matches/matches.fixtures';
import { FOLLOWED_MATCHES_KEY } from './followedMatches';
import { keyBytes } from './pushSupport';

/** The shape of a VAPID public key: 0x04 and 64 bytes. */
const PUBLIC_KEY = `B${'A'.repeat(86)}`;
const ENDPOINT = 'https://fcm.googleapis.com/fcm/send/test-browser';
const KEYS = { p256dh: `B${'b'.repeat(86)}`, auth: 'abcdefghijABCDEFGHIJ_-' };

const adapter = jest.fn<AxiosAdapter>();
let keyStatus: number;
let saveStatus: number;
let permission: NotificationPermission;
let answerToRequest: NotificationPermission;
let current: FakeSubscription | null;

class FakeSubscription {
  readonly endpoint = ENDPOINT;
  readonly options: { applicationServerKey: ArrayBuffer | null };
  readonly unsubscribe = jest.fn(() => {
    current = null;
    return Promise.resolve(true);
  });

  constructor(key: Uint8Array | null) {
    this.options = { applicationServerKey: key ? key.slice().buffer : null };
  }

  toJSON() {
    return { endpoint: this.endpoint, expirationTime: null, keys: KEYS };
  }
}

const pushManager = {
  getSubscription: jest.fn(() => Promise.resolve(current)),
  subscribe: jest.fn((options: { applicationServerKey: Uint8Array }) => {
    current = new FakeSubscription(options.applicationServerKey);
    return Promise.resolve(current);
  }),
};
const requestPermission = jest.fn(() => {
  permission = answerToRequest;
  return Promise.resolve(answerToRequest);
});

function reply(config: InternalAxiosRequestConfig): Promise<AxiosResponse> {
  const respond = (status: number, data: unknown = null) => {
    const response: AxiosResponse = {
      data,
      status,
      statusText: '',
      headers: new AxiosHeaders(status === 429 ? { 'retry-after': '42' } : {}),
      config,
    };
    return status < 400
      ? Promise.resolve(response)
      : Promise.reject(new AxiosError('Failed', undefined, config, undefined, response));
  };
  const route = `${config.method?.toUpperCase()} ${config.url}`;
  switch (route) {
    case 'GET matches':
      return respond(200, { matches: [apiMatch(9)] });
    case 'GET push/key':
      return respond(keyStatus, keyStatus === 200 ? { publicKey: PUBLIC_KEY } : null);
    case 'POST matches/demo/push-subscriptions':
      return respond(saveStatus, { matchId: 'demo', subscribed: true });
    case 'DELETE matches/demo/push-subscriptions':
      return respond(204);
    default:
      return Promise.reject(new AxiosError('Network Error', AxiosError.ERR_NETWORK, config));
  }
}

const calls = (route: string) =>
  adapter.mock.calls
    .map(([config]) => config)
    .filter((config) => `${config.method?.toUpperCase()} ${config.url}` === route);

function showPanel(token: string | null = 'fan-token') {
  const router = createMemoryRouter([{ path: '*', element: <NotificationsControl /> }]);
  render(
    <AppProviders store={createStore(token)} queryClient={new QueryClient()}>
      <RouterProvider router={router} />
    </AppProviders>,
  );
}

async function openPanel(token?: string | null) {
  showPanel(token);
  await userEvent.click(screen.getByRole('button', { name: 'Notifications' }));
  const panel = await screen.findByRole('dialog', { name: 'Notifications' });
  await within(panel).findByText('Home Side v Away Side');
  return panel;
}

const alertsSwitch = () =>
  screen.getByRole<HTMLInputElement>('switch', { name: 'Wicket alerts on this device' });

beforeEach(() => {
  keyStatus = 200;
  saveStatus = 201;
  permission = 'default';
  answerToRequest = 'granted';
  current = null;
  localStorage.clear();
  apiClient.defaults.adapter = adapter;
  adapter.mockImplementation(reply);
  Object.defineProperty(window, 'isSecureContext', { configurable: true, value: true });
  Object.defineProperty(window, 'PushManager', { configurable: true, value: class {} });
  Object.defineProperty(window, 'Notification', {
    configurable: true,
    value: {
      get permission() {
        return permission;
      },
      requestPermission,
    },
  });
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: { ready: Promise.resolve({ pushManager }) },
  });
});

afterEach(() => {
  cleanup();
  adapter.mockReset();
  jest.clearAllMocks();
  for (const name of ['PushManager', 'Notification', 'isSecureContext']) {
    Reflect.deleteProperty(window, name);
  }
  Reflect.deleteProperty(navigator, 'serviceWorker');
});

describe('wicket alerts in the notifications panel', () => {
  it('asks for nothing until the fan turns them on', async () => {
    await openPanel();

    await waitFor(() => expect(alertsSwitch()).toBeEnabled());
    expect(alertsSwitch()).not.toBeChecked();
    expect(requestPermission).not.toHaveBeenCalled();
    expect(pushManager.subscribe).not.toHaveBeenCalled();
    expect(screen.getByText(/Get a notification on this device when a wicket falls/)).toBeVisible();
  });

  it('turns them on: permission, a subscription with the server key, and the API', async () => {
    await openPanel();
    await waitFor(() => expect(alertsSwitch()).toBeEnabled());

    await userEvent.click(alertsSwitch());

    expect(await screen.findByText(/Wicket alerts are on/)).toBeVisible();
    expect(alertsSwitch()).toBeChecked();
    expect(requestPermission).toHaveBeenCalledTimes(1);
    const [options] = pushManager.subscribe.mock.calls[0]!;
    expect(options).toMatchObject({ userVisibleOnly: true });
    expect([...options.applicationServerKey]).toEqual([...keyBytes(PUBLIC_KEY)]);
    expect(options.applicationServerKey).toHaveLength(65);
    const [save] = calls('POST matches/demo/push-subscriptions');
    expect(JSON.parse(save!.data as string)).toEqual({
      endpoint: ENDPOINT,
      expirationTime: null,
      keys: KEYS,
    });
    expect(save!.headers['Authorization']).toBe('Bearer fan-token');
    expect(JSON.parse(localStorage.getItem(FOLLOWED_MATCHES_KEY)!)).toEqual(['demo']);
  });

  it('turns them off: the API, then the browser subscription', async () => {
    current = new FakeSubscription(keyBytes(PUBLIC_KEY));
    permission = 'granted';
    localStorage.setItem(FOLLOWED_MATCHES_KEY, JSON.stringify(['demo']));
    await openPanel();
    await waitFor(() => expect(alertsSwitch()).toBeChecked());
    const subscription = current;

    await userEvent.click(alertsSwitch());

    expect(await screen.findByText('Wicket alerts are off on this device.')).toBeVisible();
    expect(alertsSwitch()).not.toBeChecked();
    const [removal] = calls('DELETE matches/demo/push-subscriptions');
    expect(JSON.parse(removal!.data as string)).toEqual({ endpoint: ENDPOINT });
    expect(subscription.unsubscribe).toHaveBeenCalledTimes(1);
    expect(JSON.parse(localStorage.getItem(FOLLOWED_MATCHES_KEY)!)).toEqual([]);
  });

  it('says so when the fan blocks notifications, and stores nothing', async () => {
    answerToRequest = 'denied';
    await openPanel();
    await waitFor(() => expect(alertsSwitch()).toBeEnabled());

    await userEvent.click(alertsSwitch());

    expect(await screen.findByText(/Allow them in your browser’s site settings/)).toBeVisible();
    expect(alertsSwitch()).toBeDisabled();
    expect(pushManager.subscribe).not.toHaveBeenCalled();
    expect(calls('POST matches/demo/push-subscriptions')).toEqual([]);
  });

  it('starts blocked when notifications were blocked before', async () => {
    permission = 'denied';
    await openPanel();

    expect(await screen.findByText(/Notifications are blocked for this site/)).toBeVisible();
    expect(alertsSwitch()).toBeDisabled();
  });

  it('says when the server sends no push notifications', async () => {
    keyStatus = 503;
    await openPanel();
    await waitFor(() => expect(alertsSwitch()).toBeEnabled());

    await userEvent.click(alertsSwitch());

    expect(
      await screen.findAllByText('Wicket alerts aren’t available on this server right now.'),
    ).not.toHaveLength(0);
    expect(pushManager.subscribe).not.toHaveBeenCalled();
    expect(alertsSwitch()).toBeDisabled();
  });

  it('keeps them off when the API cannot store the subscription', async () => {
    saveStatus = 429;
    await openPanel();
    await waitFor(() => expect(alertsSwitch()).toBeEnabled());

    await userEvent.click(alertsSwitch());

    expect(await screen.findByText(/Try again in 42 seconds/)).toBeVisible();
    expect(alertsSwitch()).not.toBeChecked();
    expect(localStorage.getItem(FOLLOWED_MATCHES_KEY)).toBeNull();
  });

  it('asks a signed-out visitor to log in', async () => {
    await openPanel(null);

    expect(await screen.findByText(/Log in to get a notification/)).toBeVisible();
    expect(screen.getByRole('link', { name: 'Log in' })).toHaveAttribute('href', '/login');
    expect(alertsSwitch()).toBeDisabled();
  });

  it('says when the browser cannot get push notifications', async () => {
    Reflect.deleteProperty(window, 'PushManager');
    await openPanel();

    expect(await screen.findByText('This browser can’t show push notifications.')).toBeVisible();
    expect(alertsSwitch()).toBeDisabled();
  });
});
