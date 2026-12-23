import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import {
  predictionRequestSchema,
  type Leaderboard,
  type MatchDetail,
  type OwnPredictions,
  type PredictionMessage,
} from '@krikbuzz/shared';
import { QueryClient } from '@tanstack/react-query';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AxiosError, AxiosHeaders, type AxiosAdapter, type AxiosResponse } from 'axios';
import { createMemoryRouter } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { apiClient } from '../api/client';
import { liveFeed, type FeedOptions } from '../features/matches/liveFeed';
import { apiBall, apiMatch, apiScorecard } from '../features/matches/matches.fixtures';
import {
  apiLeaderboard,
  apiOwn,
  apiPrediction,
  apiScored,
} from '../features/predictions/predictions.fixtures';
import { AppProviders } from './AppProviders';
import { routes } from './routes';
import { createStore } from './store';

const FAN = {
  id: '3f0f7a52-6d1c-4a8e-9a55-0d8c2f2d7b11',
  email: 'asha@example.com',
  name: 'Asha Rao',
  createdAt: '2026-01-01T00:00:00.000Z',
};

/** What the fake API knows. Tests change it to let time pass. */
let match: MatchDetail;
let own: OwnPredictions;
let leaderboard: (limit: number) => Leaderboard;
let role: 'admin' | 'fan';
/** Answers the next submissions with an error, or with nothing at all. */
let refusal: { status: number; message: string } | 'unreachable' | null;
let isTokenValid: boolean;
let isOwnDown: boolean;
/** Resolves when the API may answer a submission. */
let submissionDelay: Promise<void>;
let queryClient: QueryClient;
let feeds: FeedOptions[];
const adapter = jest.fn<AxiosAdapter>();

const apiBalls = (first: number, last: number) =>
  Array.from({ length: last - first + 1 }, (_, index) => apiBall(first + index));

const UNAUTHORIZED = [401, { statusCode: 401, message: 'Log in to continue' }] as const;

async function reply(
  url: string,
  { data, params }: { data?: unknown; params?: { limit?: number } },
): Promise<readonly [number, unknown] | null> {
  switch (url) {
    case 'health':
      return [200, { status: 'ok' }];
    case 'auth/me':
      return isTokenValid ? [200, { ...FAN, role }] : UNAUTHORIZED;
    case 'auth/login':
      return [200, { token: 'fresh', user: { ...FAN, role } }];
    case 'matches':
      return [200, { matches: [match] }];
    case 'matches/demo':
      return [200, match];
    case 'matches/demo/balls':
      return [200, { lastSequence: match.lastSequence, balls: apiBalls(1, match.lastSequence) }];
    case 'matches/demo/leaderboard':
      return [200, leaderboard(params?.limit ?? 20)];
    case 'matches/demo/predictions/me':
      if (isOwnDown) return null;
      return isTokenValid ? [200, own] : UNAUTHORIZED;
    case 'matches/demo/predictions': {
      await submissionDelay;
      if (refusal === 'unreachable') return null;
      if (refusal) return [refusal.status, { statusCode: refusal.status, ...refusal }];
      const { over, innings, bucket } = predictionRequestSchema.parse(JSON.parse(data as string));
      // Once a simulated match is over, the calls are for the next game.
      const round = (match.simulation?.round ?? 1) + (match.status === 'completed' ? 1 : 0);
      const prediction = apiPrediction(over, { round, innings, bucket });
      own = apiOwn([prediction, ...own.predictions], { standing: own.standing });
      return [201, prediction];
    }
    default:
      return [404, { statusCode: 404, message: 'Match not found' }];
  }
}

const requestsTo = (url: string) =>
  adapter.mock.calls.map(([config]) => config).filter((config) => config.url === url);

function open(path = '/predictions', token: string | null = 'token') {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  render(
    <AppProviders store={createStore(token)} queryClient={queryClient}>
      <RouterProvider router={router} />
    </AppProviders>,
  );
  return router;
}

/** Waits until the page follows the match, and lets the connection succeed. */
async function connect(): Promise<void> {
  await waitFor(() => expect(feeds).toHaveLength(1));
  act(() => feeds[0]!.onConnection('connected'));
}
const setConnection = (state: 'connected' | 'lost') => act(() => feeds[0]!.onConnection(state));
/** The page takes notice a moment after a message has arrived. */
const arrive = (deliver: () => void) =>
  act(async () => {
    deliver();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
const tell = (message: PredictionMessage) => arrive(() => feeds[0]!.onPrediction!(message));

/** The match goes on until this ball, and the page learns about each one. */
const bowlUntil = (sequence: number) => {
  const balls = apiBalls(match.lastSequence + 1, sequence);
  match = apiMatch(sequence);
  return arrive(() => feeds[0]!.onUpdate({ match, balls }));
};

const findCard = (over: number) =>
  screen.findByRole('group', { name: `How many runs will over ${over} bring?` });
const queryCard = (over: number) =>
  screen.queryByRole('group', { name: `How many runs will over ${over} bring?` });

async function call(over: number, bucket: string): Promise<HTMLElement> {
  const form = (await findCard(over)).closest('form')!;
  await userEvent.click(within(form).getByDisplayValue(bucket));
  await userEvent.click(within(form).getByRole('button', { name: 'Submit prediction' }));
  return form;
}

beforeEach(() => {
  match = apiMatch(9);
  own = apiOwn();
  leaderboard = (limit) => apiLeaderboard(0, limit);
  role = 'fan';
  refusal = null;
  isTokenValid = true;
  isOwnDown = false;
  submissionDelay = Promise.resolve();
  feeds = [];
  jest.spyOn(liveFeed, 'open').mockImplementation((options) => {
    feeds.push(options);
    return () => {
      feeds = feeds.filter((feed) => feed !== options);
    };
  });
  queryClient = new QueryClient({ defaultOptions: { queries: { retryDelay: 1 } } });
  apiClient.defaults.adapter = adapter;
  adapter.mockImplementation(async (config) => {
    const answer = await reply(config.url ?? '', config);
    if (!answer) throw new AxiosError('Network Error', AxiosError.ERR_NETWORK, config);
    const [status, data] = answer;
    const headers = new AxiosHeaders();
    const response: AxiosResponse = { data, status, statusText: '', headers, config };
    if (status >= 400) throw new AxiosError('Failed', undefined, config, undefined, response);
    return response;
  });
});

afterEach(() => {
  cleanup();
  queryClient.clear();
  adapter.mockReset();
  jest.restoreAllMocks();
});

describe('calling an over', () => {
  it('offers the next two overs of the match in play', async () => {
    open();

    expect(await findCard(3)).toHaveTextContent(
      'Home Side batting, first innings. Balls 2.1 to 2.6.',
    );
    expect(screen.getByText('Locks in 3 balls')).toBeInTheDocument();
    expect(await findCard(4)).toBeInTheDocument();
    expect(screen.getByText('Locks when over 4 starts')).toBeInTheDocument();
    const strip = screen.getByRole('region', { name: 'Over 2 is in play' });
    expect(strip).toHaveTextContent('3 runs from 3 legal balls so far');
    expect(strip).toHaveTextContent('Locked. No call from you.');
  });

  it('sends the over as the API counts it, and nothing else', async () => {
    open();
    const form = await call(3, '11+');

    expect(await within(form).findByText('Your call is in. Locks in 3 balls')).toBeInTheDocument();
    const [request, ...more] = requestsTo('matches/demo/predictions');
    expect(more).toEqual([]);
    expect(JSON.parse(request!.data as string)).toEqual({ innings: 1, over: 2, bucket: '11+' });
    expect(request!.headers['Authorization']).toBe('Bearer token');
    expect(within(form).getByDisplayValue('11+')).toBeChecked();
    for (const option of within(form).getAllByRole('radio')) expect(option).toBeDisabled();
    // The other over can still be called.
    expect(within(await findCard(4)).getByDisplayValue('0-5')).toBeEnabled();
  });

  it('cannot be sent twice while the API is still working on it', async () => {
    let answer: () => void = () => undefined;
    submissionDelay = new Promise((resolve) => (answer = resolve));
    open();
    const form = await call(3, '0-5');

    for (const option of within(form).getAllByRole('radio')) expect(option).toBeDisabled();
    expect(within(form).getByRole('button')).toBeDisabled();
    expect(within(form).queryByText(/Your call is in/)).not.toBeInTheDocument();
    answer();
    expect(await within(form).findByText(/Your call is in/)).toBeInTheDocument();
    expect(requestsTo('matches/demo/predictions')).toHaveLength(1);
  });

  it('shows calls that were made before', async () => {
    own = apiOwn([apiPrediction(2, { bucket: '0-5' }), apiPrediction(1, { bucket: '11+' })]);
    open();

    expect(within(await findCard(3)).getByDisplayValue('0-5')).toBeChecked();
    expect(screen.getByRole('region', { name: 'Over 2 is in play' })).toHaveTextContent(
      'Your call is locked: 11+ runs',
    );
  });

  it('offers the first overs of the next game once this one is over', async () => {
    const card = (number: number, balls: number) => apiScorecard(balls, { number, closed: true });
    match = apiMatch(180, { status: 'completed', scorecards: [card(1, 120), card(2, 60)] });
    open();
    await connect();

    expect(await findCard(1)).toHaveTextContent('Next game, first innings. Balls 0.1 to 0.6.');
    expect(await findCard(2)).toBeInTheDocument();
    expect(screen.getByText('Locks when over 2 starts')).toBeInTheDocument();
    expect(screen.getByText(/^This game is over\. The next one starts/)).toBeInTheDocument();
    const form = await call(1, '0-5');
    expect(
      await within(form).findByText('Your call is in. Locks with the next ball'),
    ).toBeVisible();
    const [request] = requestsTo('matches/demo/predictions');
    expect(JSON.parse(request!.data as string)).toEqual({ innings: 1, over: 0, bucket: '0-5' });

    // The first ball of the next game.
    const simulation = { running: true, round: 2, previousResult: 'Home Side won by 60 runs' };
    match = apiMatch(1, { lastSequence: 181, simulation });
    const ball = apiBall(181, { round: 2, over: 0, ball: 1 });
    await arrive(() => feeds[0]!.onUpdate({ match, balls: [ball] }));
    await tell({ type: 'prediction:locked', matchId: 'demo', round: 2, innings: 1, over: 0 });

    expect(screen.getByRole('region', { name: 'Over 1 is in play' })).toHaveTextContent(
      'Your call is locked: 0-5 runs',
    );
    expect(await findCard(2)).toHaveTextContent(
      'Home Side batting, first innings. Balls 1.1 to 1.6.',
    );
    expect(queryCard(1)).not.toBeInTheDocument();
    expect(screen.queryByText(/^This game is over/)).not.toBeInTheDocument();
  });

  it('does not take the calls of an earlier game for this one', async () => {
    match = apiMatch(9, { simulation: { running: true, round: 2, previousResult: null } });
    own = apiOwn([apiPrediction(2)]);
    open();

    expect(within(await findCard(3)).getByDisplayValue('6-10')).not.toBeChecked();
  });

  it.each([
    [
      { status: 409, message: 'This over has started, so predictions for it are closed' },
      'This over has started, so predictions for it are closed.',
    ],
    [{ status: 403, message: 'Forbidden' }, 'Only fans can make calls.'],
    [{ status: 429, message: 'Too many requests' }, 'That was a lot of calls in a short time.'],
    [{ status: 500, message: 'Internal server error' }, 'Something went wrong on our side.'],
    ['unreachable', 'your call wasn’t confirmed'],
  ] as const)('says what went wrong after %j', async (problem, text) => {
    refusal = problem;
    open();
    const form = await call(3, '6-10');

    expect(await within(form).findByRole('alert')).toHaveTextContent(text);
    // The choice is still there, so another try is one click away.
    refusal = null;
    await userEvent.click(within(form).getByRole('button', { name: 'Submit prediction' }));
    expect(await within(form).findByText(/Your call is in/)).toBeInTheDocument();
    expect(within(form).queryByRole('alert')).not.toBeInTheDocument();
  });

  it('shows the older call when the over was called before', async () => {
    open();
    await findCard(3);
    own = apiOwn([apiPrediction(2, { bucket: '11+' })]);
    refusal = { status: 409, message: 'You have already predicted this over' };
    const form = await call(3, '0-5');

    expect(await within(form).findByText(/Your call is in/)).toBeInTheDocument();
    expect(within(form).getByDisplayValue('11+')).toBeChecked();
  });

  it('asks to log in again when the login has expired', async () => {
    open();
    await findCard(3);
    isTokenValid = false;
    refusal = { status: 401, message: 'Log in to continue' };
    await call(3, '0-5');

    expect(await screen.findAllByRole('link', { name: 'Log in to predict' })).toHaveLength(2);
    expect(within(await findCard(3)).getByDisplayValue('0-5')).toBeDisabled();
  });

  it('does not offer a call while it is unknown what the user has called', async () => {
    isOwnDown = true;
    open();

    expect(await screen.findByText('Predictions couldn’t be loaded')).toBeInTheDocument();
    expect(queryCard(3)).not.toBeInTheDocument();
    isOwnDown = false;
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await findCard(3)).toBeInTheDocument();
  });
});

describe('who may call', () => {
  it('sends visitors to log in, and back to the same match', async () => {
    const router = open('/predictions?match=demo', null);
    const card = await findCard(3);
    for (const option of within(card).getAllByRole('radio')) expect(option).toBeDisabled();
    expect(requestsTo('matches/demo/predictions/me')).toEqual([]);

    await userEvent.click(screen.getAllByRole('link', { name: 'Log in to predict' })[0]!);
    await userEvent.click(screen.getByRole('link', { name: 'Create an account' }));
    await userEvent.click(screen.getByRole('link', { name: 'Log in' }));
    await userEvent.type(screen.getByRole('textbox', { name: 'Email' }), FAN.email);
    await userEvent.type(screen.getByLabelText('Password'), 'long enough');
    await userEvent.click(screen.getByRole('button', { name: 'Log in' }));

    expect(within(await findCard(3)).getByDisplayValue('0-5')).toBeEnabled();
    expect(`${router.state.location.pathname}${router.state.location.search}`).toBe(
      '/predictions?match=demo',
    );
  });

  it('has the ranking for administrators, but no calls', async () => {
    role = 'admin';
    leaderboard = (limit) => apiLeaderboard(2, limit);
    open();

    expect(await screen.findByText('Calls are for fans')).toBeInTheDocument();
    expect(await screen.findByRole('table', { name: 'Leaderboard' })).toBeInTheDocument();
    expect(queryCard(3)).not.toBeInTheDocument();
    expect(requestsTo('matches/demo/predictions/me')).toEqual([]);
  });

  it('says when there is no such match', async () => {
    open('/predictions?match=unknown');

    expect(await screen.findByText('No match to predict')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Leaderboard' })).not.toBeInTheDocument();
  });

  it('leads here from the match', async () => {
    const router = open('/matches/demo');
    await userEvent.click(await screen.findByRole('link', { name: 'Call the next over' }));

    expect(await findCard(3)).toBeInTheDocument();
    expect(router.state.location.search).toBe('?match=demo');
  });
});

describe('live', () => {
  const over = { matchId: 'demo', round: 1, innings: 1, over: 2 };

  it('locks, scores and ranks a call without a request', async () => {
    open();
    await connect();
    await call(3, '6-10');
    await screen.findByText(/Your call is in/);
    await waitFor(() => expect(queryClient.isFetching()).toBe(0));
    const requests = adapter.mock.calls.length;

    await bowlUntil(12);
    expect(screen.getByText('Your call is in. Locks with the next ball')).toBeInTheDocument();

    await bowlUntil(13);
    await tell({ type: 'prediction:locked', ...over });
    expect(queryCard(3)).not.toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Over 3 is in play' })).toHaveTextContent(
      'Your call is locked: 6-10 runs',
    );
    expect(screen.getByText('No results yet')).toBeInTheDocument();

    await bowlUntil(18);
    await tell({
      type: 'prediction:scored',
      ...over,
      status: 'scored',
      actualRuns: 6,
      actualBucket: '6-10',
      prediction: apiScored(2),
    });
    const [entry] = apiLeaderboard(1).entries;
    const { user, ...standing } = entry!;
    await tell({
      type: 'leaderboard:updated',
      matchId: 'demo',
      leaderboard: {
        ...apiLeaderboard(1),
        entries: [{ ...standing, user: { ...user, id: FAN.id, name: FAN.name } }],
      },
      standing,
    });

    const results = screen.getByRole('list', { name: 'Your results' });
    expect(results).toHaveTextContent('Over 3, first innings');
    expect(results).toHaveTextContent('You said 6-10. It brought 6 runs.');
    expect(within(results).getByText('10 points')).toBeInTheDocument();
    expect(screen.getByRole('status', { name: 'Latest result' })).toHaveTextContent(
      'Over 3, first innings. You said 6-10. It brought 6 runs. Right range, 10 points.',
    );
    expect(screen.getByLabelText('Your ranking')).toHaveTextContent('#1of 1 player');
    expect(screen.getByRole('row', { name: /Asha Rao \(you\)/ })).toHaveTextContent('1 of 110');
    expect(adapter.mock.calls).toHaveLength(requests);
  });

  it('shows a call that was cut short by the end of the innings', async () => {
    own = apiOwn([apiPrediction(2)]);
    open();
    await connect();
    await findCard(3);
    await tell({
      type: 'prediction:scored',
      ...over,
      status: 'void',
      actualRuns: null,
      actualBucket: null,
      prediction: apiPrediction(2, { status: 'void', scoredAt: '2026-01-01T12:05:00.000Z' }),
    });

    const results = screen.getByRole('list', { name: 'Your results' });
    expect(results).toHaveTextContent('The innings ended before the over was complete.');
    expect(results).toHaveTextContent('Not counted');
  });

  it('reads everything again after the connection was lost', async () => {
    open();
    await connect();
    await findCard(3);
    await waitFor(() => expect(queryClient.isFetching()).toBe(0));
    const before = requestsTo('matches/demo/predictions/me').length;

    setConnection('lost');
    own = apiOwn([apiScored(1)]);
    setConnection('connected');

    expect(await screen.findByText('Over 2, first innings')).toBeInTheDocument();
    expect(requestsTo('matches/demo/predictions/me')).toHaveLength(before + 1);
  });

  it('asks the API from time to time while there is no connection', async () => {
    open();
    await findCard(3);
    expect(screen.getByText('No scores yet')).toBeInTheDocument();
    leaderboard = (limit) => apiLeaderboard(3, limit);

    // Nobody has connected, so this comes from the timer.
    const table = await screen.findByRole('table', { name: 'Leaderboard' }, { timeout: 6_000 });
    expect(within(table).getAllByRole('row')).toHaveLength(4);
  }, 10_000);
});

describe('leaderboard', () => {
  it('shows twenty players, and more on request', async () => {
    leaderboard = (limit) => apiLeaderboard(33, limit);
    own = apiOwn([], {
      standing: { rank: 34, totalPoints: 3, correctPredictions: 0, totalPredictions: 1 },
    });
    open();
    const table = await screen.findByRole('table', { name: 'Leaderboard' });
    const players = () =>
      within(table)
        .getAllByRole('rowheader')
        .map(({ textContent }) => textContent);

    await waitFor(() => expect(players()).toHaveLength(21));
    expect(players().at(-1)).toBe('Asha Rao (you)');
    expect(screen.getByText('The top 20 of 33 players')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Show more' }));
    await waitFor(() => expect(players()).toHaveLength(34));
    expect(screen.queryByRole('button', { name: 'Show more' })).not.toBeInTheDocument();
    expect(requestsTo('matches/demo/leaderboard').at(-1)?.params).toEqual({ limit: 40 });
  });
});
