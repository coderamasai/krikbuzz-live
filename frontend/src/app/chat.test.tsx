import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { chatMessageRequestSchema, type ChatMessage, type MatchDetail } from '@krikbuzz/shared';
import { QueryClient } from '@tanstack/react-query';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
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
import { apiClient } from '../api/client';
import { chatMessage, chatMessages } from '../features/chat/chat.fixtures';
import { liveFeed, type FeedOptions } from '../features/matches/liveFeed';
import { apiBall, apiMatch } from '../features/matches/matches.fixtures';
import { AppProviders } from './AppProviders';
import { routes } from './routes';
import { createStore } from './store';

/** The fan who is logged in. The messages of the fixtures are by others. */
const ME = {
  id: '9e8d7c6b-5a4f-4e3d-8c2b-1a0f9e8d7c6b',
  email: 'sam@example.com',
  name: 'Sam Patel',
  createdAt: '2026-01-01T00:00:00.000Z',
};

/** What the fake API knows. */
let match: MatchDetail;
/** The chat as the server keeps it. */
let chat: ChatMessage[];
/** Messages stored under their idempotency keys. */
let stored: Map<string, ChatMessage>;
let role: 'admin' | 'fan';
let isTokenValid: boolean;
/**
 * How the next posts are answered, one by one. `lost`: the message is stored, and the
 * answer never arrives.
 */
let posts: ({ status: number; headers?: Record<string, string> } | 'unreachable' | 'lost')[];
let queryClient: QueryClient;
let feeds: FeedOptions[];
const adapter = jest.fn<AxiosAdapter>();

const apiBalls = (first: number, last: number) =>
  Array.from({ length: last - first + 1 }, (_, index) => apiBall(first + index));

function chatPage({
  limit = 50,
  before,
  after,
}: {
  limit?: number;
  before?: number;
  after?: number;
}) {
  let messages = chat.slice(-limit);
  if (after !== undefined)
    messages = chat.filter(({ sequence }) => sequence > after).slice(0, limit);
  if (before !== undefined) {
    messages = chat.filter(({ sequence }) => sequence < before).slice(-limit);
  }
  const first = messages[0]?.sequence ?? Infinity;
  const last = messages.at(-1)?.sequence ?? -Infinity;
  return {
    matchId: 'demo',
    messages,
    hasEarlier: chat.some(({ sequence }) => sequence < first),
    hasLater: chat.some(({ sequence }) => sequence > last),
    lastSequence: chat.at(-1)?.sequence ?? 0,
  };
}

type Answer = readonly [number, unknown, Record<string, string>?] | null;

function post(config: InternalAxiosRequestConfig): Answer {
  const answer = posts.shift();
  if (answer === 'unreachable') return null;
  if (answer && answer !== 'lost') {
    return [answer.status, { statusCode: answer.status }, answer.headers];
  }
  const key = String(config.headers['Idempotency-Key']);
  const { text } = chatMessageRequestSchema.parse(JSON.parse(config.data as string));
  let message = stored.get(key);
  if (!message) {
    message = chatMessage((chat.at(-1)?.sequence ?? 0) + 1, {
      user: { id: ME.id, name: ME.name },
      text,
    });
    chat.push(message);
    stored.set(key, message);
  }
  return answer === 'lost' ? null : [201, message];
}

function reply(config: InternalAxiosRequestConfig): Answer {
  switch (config.url ?? '') {
    case 'health':
      return [200, { status: 'ok' }];
    case 'auth/me':
      return isTokenValid ? [200, { ...ME, role }] : [401, { statusCode: 401 }];
    case 'matches':
      return [200, { matches: [match] }];
    case 'matches/demo':
      return [200, match];
    case 'matches/demo/balls':
      return [200, { lastSequence: match.lastSequence, balls: apiBalls(1, match.lastSequence) }];
    case 'matches/demo/chat':
      if (config.method === 'post') return post(config);
      return [200, chatPage(config.params as { before?: number; after?: number })];
    default:
      return [404, { statusCode: 404, message: 'Match not found' }];
  }
}

const requestsTo = (url: string, method = 'get') =>
  adapter.mock.calls
    .map(([config]) => config)
    .filter((config) => config.url === url && config.method === method);
const postedKeys = () =>
  requestsTo('matches/demo/chat', 'post').map((config) =>
    String(config.headers['Idempotency-Key']),
  );

function open(path = '/matches/demo', token: string | null = 'token') {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  render(
    <AppProviders store={createStore(token)} queryClient={queryClient}>
      <RouterProvider router={router} />
    </AppProviders>,
  );
}

async function connect(): Promise<FeedOptions> {
  await waitFor(() => expect(feeds).toHaveLength(1));
  act(() => feeds[0]!.onConnection('connected'));
  return feeds[0]!;
}

/** A message arrives over the live connection. */
const arrive = (message: ChatMessage) =>
  act(async () => {
    feeds[0]!.chat!.onMessage(message);
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

async function openChat() {
  await userEvent.click(await screen.findByRole('button', { name: /^Fan chat/ }));
  return screen.findByRole('dialog', { name: 'Fan chat' });
}

const shownTexts = async () => {
  const log = await screen.findByRole('log', { name: 'Messages' });
  return within(log)
    .queryAllByRole('listitem')
    .map((item) => item.querySelector('p')!.textContent);
};
const field = () => screen.getByRole('textbox', { name: 'Your message' });
/** Puts the text in the field at once, as typing it would, and sends it with Enter. */
async function send(text: string) {
  await userEvent.click(field());
  if (text) await userEvent.paste(text);
  await userEvent.keyboard('{Enter}');
}

beforeEach(() => {
  match = apiMatch(9);
  chat = chatMessages(1, 3);
  stored = new Map();
  role = 'fan';
  isTokenValid = true;
  posts = [];
  feeds = [];
  jest.spyOn(liveFeed, 'open').mockImplementation((options) => {
    feeds.push(options);
    return () => {
      feeds = feeds.filter((feed) => feed !== options);
    };
  });
  queryClient = new QueryClient({ defaultOptions: { queries: { retryDelay: 1 } } });
  apiClient.defaults.adapter = adapter;
  adapter.mockImplementation((config) => {
    const answer = reply(config);
    if (!answer) throw new AxiosError('Network Error', AxiosError.ERR_NETWORK, config);
    const [status, data, headers = {}] = answer;
    const response: AxiosResponse = {
      data,
      status,
      statusText: '',
      headers: new AxiosHeaders(headers),
      config,
    };
    if (status >= 400) throw new AxiosError('Failed', undefined, config, undefined, response);
    return Promise.resolve(response);
  });
});

afterEach(() => {
  cleanup();
  queryClient.clear();
  adapter.mockReset();
  jest.restoreAllMocks();
});

describe('reading the chat', () => {
  it('shows the newest messages to visitors too, and asks them to log in to post', async () => {
    open('/matches/demo', null);
    const dialog = await openChat();

    await waitFor(async () =>
      expect(await shownTexts()).toEqual(['Message 1', 'Message 2', 'Message 3']),
    );
    expect(within(dialog).queryByRole('textbox')).not.toBeInTheDocument();
    expect(within(dialog).getByRole('link', { name: 'Log in' })).toHaveAttribute('href', '/login');
  });

  it('follows the chat over the live connection of the match, each message once', async () => {
    open();
    const feed = await connect();
    await openChat();
    await waitFor(async () => expect(await shownTexts()).toHaveLength(3));

    expect(feed.chat).toBeDefined();
    chat.push(chatMessage(4));
    await arrive(chatMessage(4));
    await arrive(chatMessage(4));

    expect(await shownTexts()).toEqual(['Message 1', 'Message 2', 'Message 3', 'Message 4']);
    expect(screen.getByRole('status', { name: 'Chat connection' })).toHaveTextContent(
      'Live, messages arrive as they are posted',
    );
  });

  it('counts the messages that arrive while it is closed', async () => {
    open();
    await connect();
    await waitFor(() => expect(requestsTo('matches/demo/chat')).toHaveLength(1));
    chat.push(chatMessage(4), chatMessage(5, { user: { id: ME.id, name: ME.name } }));
    await arrive(chatMessage(4));
    await arrive(chat[4]!);

    // The fan's own message is not news to them.
    expect(screen.getByRole('button', { name: 'Fan chat, 1 new message' })).toBeInTheDocument();
    await openChat();
    await userEvent.click(screen.getByRole('button', { name: 'Close fan chat' }));
    expect(await screen.findByRole('button', { name: 'Fan chat' })).toBeInTheDocument();
  });

  it('asks the server for the chat after the last message it has, when it connects', async () => {
    open();
    const feed = await connect();
    await waitFor(() => expect(feed.chat!.since()).toBe(3));

    chat.push(chatMessage(4));
    await arrive(chatMessage(4));
    expect(feed.chat!.since()).toBe(4);
  });

  it('reads the messages that the connection missed when one arrives after a gap', async () => {
    open();
    await connect();
    await openChat();
    await waitFor(async () => expect(await shownTexts()).toHaveLength(3));
    chat.push(chatMessage(4), chatMessage(5), chatMessage(6));

    await arrive(chatMessage(6));

    await waitFor(async () =>
      expect(await shownTexts()).toEqual(chatMessages(1, 6).map(({ text }) => text)),
    );
    expect(requestsTo('matches/demo/chat').at(-1)!.params).toEqual({ after: 3, limit: 100 });
  });

  it('moves past the number of a message that was deleted, and asks for it only once', async () => {
    open();
    const feed = await connect();
    await openChat();
    await waitFor(async () => expect(await shownTexts()).toHaveLength(3));
    // Message 4 went with its sender's account.
    chat.push(chatMessage(5));

    await arrive(chatMessage(5));
    await waitFor(() => expect(feed.chat!.since()).toBe(5));
    const asked = requestsTo('matches/demo/chat').length;
    chat.push(chatMessage(6));
    await arrive(chatMessage(6));

    expect(await shownTexts()).toEqual(
      [1, 2, 3, 5, 6].map((sequence) => chatMessage(sequence).text),
    );
    expect(feed.chat!.since()).toBe(6);
    expect(requestsTo('matches/demo/chat')).toHaveLength(asked);
  });

  it('reads new messages from the API while there is no live connection', async () => {
    open();
    await connect();
    await openChat();
    await waitFor(async () => expect(await shownTexts()).toHaveLength(3));

    act(() => feeds[0]!.onConnection('lost'));
    chat.push(chatMessage(4));

    expect(screen.getByRole('status', { name: 'Chat connection' })).toHaveTextContent(
      'Reconnecting, new messages may be delayed',
    );
    await waitFor(async () => expect(await shownTexts()).toHaveLength(4), { timeout: 5_000 });
  });

  it('shows earlier messages when asked, down to the first one', async () => {
    chat = chatMessages(1, 60);
    open();
    await openChat();
    await waitFor(async () => expect(await shownTexts()).toHaveLength(50));

    await userEvent.click(screen.getByRole('button', { name: 'Show earlier messages' }));

    await waitFor(async () => expect(await shownTexts()).toHaveLength(60));
    expect((await shownTexts())[0]).toBe('Message 1');
    expect(screen.getByText('The chat of this match starts here')).toBeInTheDocument();
    expect(requestsTo('matches/demo/chat').at(-1)!.params).toEqual({ before: 11, limit: 50 });
  });

  it('follows a match that is over only while its chat is open', async () => {
    match = apiMatch(9, { status: 'completed', result: 'Home Side won', simulation: null });
    open();
    await screen.findByText('Home Side won');
    expect(feeds).toEqual([]);

    await openChat();
    await waitFor(() => expect(feeds).toHaveLength(1));
    expect(feeds[0]!.chat).toBeDefined();
    // Its scores will not change, so the page does not say how they arrive.
    expect(screen.queryByRole('status', { name: 'Live updates' })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Close fan chat' }));
    await waitFor(() => expect(feeds).toEqual([]));
  });

  it('is offered only for a match that exists', async () => {
    open('/matches/unknown');

    expect(await screen.findByText('Match not available')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Fan chat/ })).not.toBeInTheDocument();
  });
});

describe('posting', () => {
  it('posts as the logged-in fan, with a key, and shows the message once', async () => {
    open();
    await connect();
    await openChat();
    await send('  What   a catch!  ');

    await waitFor(async () => expect(await shownTexts()).toContain('What a catch!'));
    const [request, ...more] = requestsTo('matches/demo/chat', 'post');
    expect(more).toEqual([]);
    expect(JSON.parse(request!.data as string)).toEqual({ text: 'What a catch!' });
    expect(request!.headers['Authorization']).toBe('Bearer token');
    expect(request!.headers['Idempotency-Key']).toMatch(/^[0-9a-f]{32}$/);
    expect(field()).toHaveValue('');
    const items = within(screen.getByRole('log')).getAllByRole('listitem');
    expect(items.at(-1)).toHaveTextContent(/^You/);

    // The live connection brings it as well.
    await arrive(chat.at(-1)!);
    expect((await shownTexts()).filter((text) => text === 'What a catch!')).toHaveLength(1);
  });

  it('sends a message again with the same key when the answer was lost, so it is stored once', async () => {
    posts = ['lost'];
    open();
    await openChat();
    await send('Six over long on');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Krikbuzz Live can’t be reached, so your message wasn’t posted. Try again.',
    );

    await send('');
    await waitFor(async () => expect(await shownTexts()).toContain('Six over long on'));
    await send('And another');
    await waitFor(async () => expect(await shownTexts()).toContain('And another'));

    const [first, again, next] = postedKeys();
    expect(again).toBe(first);
    expect(next).not.toBe(first);
    expect(chat.filter(({ text }) => text === 'Six over long on')).toHaveLength(1);
    expect((await shownTexts()).filter((text) => text === 'Six over long on')).toHaveLength(1);
  });

  it('says when the moderator turns a message down, posts nothing, and lets the fan change it', async () => {
    posts = [{ status: 422 }];
    open();
    await openChat();
    await waitFor(async () => expect(await shownTexts()).toHaveLength(3));
    await send('Something rude');

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'This message can’t be posted. Keep it about the cricket and fair to everyone, then try again.',
    );
    expect(await shownTexts()).toHaveLength(3);
    expect(field()).toHaveValue('Something rude');

    await userEvent.clear(field());
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    await send('Well bowled');
    await waitFor(async () => expect(await shownTexts()).toContain('Well bowled'));
    const [turnedDown, posted] = postedKeys();
    expect(posted).not.toBe(turnedDown);
  });

  it('says how long to wait after too many messages', async () => {
    posts = [{ status: 429, headers: { 'retry-after': '4' } }];
    open();
    await openChat();
    await send('One too many');

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'You can post 5 messages every 10 seconds.',
    );
    expect(
      screen.getByRole('button', { name: /^Send message, possible in [1-4] s$/ }),
    ).toBeDisabled();
  });

  it('says that messages cannot be checked while the moderator is down', async () => {
    posts = [{ status: 503 }];
    open();
    await openChat();
    await send('Anyone there?');

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Messages can’t be checked right now, so none are posted. Try again shortly.',
    );
  });

  it('asks for a new login when the old one has expired', async () => {
    posts = [{ status: 401 }];
    open();
    await openChat();
    isTokenValid = false;
    await send('Hello');

    expect(await screen.findByRole('link', { name: 'Log in' })).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Your login has expired. Log in again to post.',
    );
  });

  it('lets administrators read the chat without posting', async () => {
    role = 'admin';
    open();
    await openChat();

    expect(
      await screen.findByText(
        'Administrators run the match, so they read the chat without posting.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: 'Your message' })).not.toBeInTheDocument();
  });
});
