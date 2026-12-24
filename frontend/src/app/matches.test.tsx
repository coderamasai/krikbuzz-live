import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import type { InningsAiSummary, MatchBall, MatchDetail } from '@krikbuzz/shared';
import { QueryClient } from '@tanstack/react-query';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AxiosError, AxiosHeaders, type AxiosAdapter, type AxiosResponse } from 'axios';
import { createMemoryRouter } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { apiClient } from '../api/client';
import { liveFeed, type FeedOptions } from '../features/matches/liveFeed';
import {
  apiBall,
  apiMatch,
  apiScorecard,
  AWAY,
  HOME,
  inningsId,
} from '../features/matches/matches.fixtures';
import { AppProviders } from './AppProviders';
import { routes } from './routes';
import { createStore } from './store';

/** What the fake API knows. Tests change it to let time pass. */
let match: MatchDetail;
let history: MatchBall[];
let isDown: boolean;
let role: 'admin' | 'fan';
const adapter = jest.fn<AxiosAdapter>();
let queryClient: QueryClient;
/** The live connections that are open right now. Tests decide what arrives over them. */
let feeds: FeedOptions[];
/** The AI summary of each innings that the fake API knows, by innings ID. */
let summaries: Map<string, InningsAiSummary>;

const bowlUntil = (sequence: number) => {
  match = apiMatch(sequence);
  history = Array.from({ length: sequence }, (_, index) => apiBall(index + 1));
};

function reply(url: string, params: { since?: number }): [number, unknown] {
  switch (url) {
    case 'health':
      return [200, { status: 'ok' }];
    case 'auth/me':
      return [
        200,
        {
          id: '3f0f7a52-6d1c-4a8e-9a55-0d8c2f2d7b11',
          email: 'asha@example.com',
          name: 'Asha Rao',
          role,
          createdAt: '2026-01-01T00:00:00.000Z',
        },
      ];
    case 'matches':
      return [200, { matches: [match] }];
    case 'matches/demo':
      return [200, match];
    case 'matches/demo/balls': {
      const balls = history.filter(({ sequence }) => sequence > (params.since ?? 0));
      return [200, { lastSequence: history.length, balls }];
    }
    case 'matches/demo/commentary':
      // No AI line has been written yet; the live connection brings them.
      return [
        200,
        { matchId: 'demo', entries: [], hasMore: false, lastSequence: 0, lastBall: history.length },
      ];
    case 'matches/demo/simulate':
      match = { ...match, simulation: { ...match.simulation!, running: true } };
      return [200, { matchId: 'demo', running: true, changed: true }];
    default: {
      const inningsSummary = /^matches\/demo\/innings\/([^/]+)\/summary$/.exec(url);
      if (inningsSummary) {
        const summary = summaries.get(inningsSummary[1]!);
        return summary ? [200, summary] : [404, { statusCode: 404, message: 'Innings not found' }];
      }
      return [404, { statusCode: 404, message: 'Match not found' }];
    }
  }
}

/** The fake API itself. */
const answer: AxiosAdapter = (config) => {
  if (isDown) {
    return Promise.reject(new AxiosError('Network Error', AxiosError.ERR_NETWORK, config));
  }
  const [status, data] = reply(config.url ?? '', (config.params ?? {}) as { since?: number });
  const headers = new AxiosHeaders();
  const response: AxiosResponse = { data, status, statusText: '', headers, config };
  return status < 400
    ? Promise.resolve(response)
    : Promise.reject(new AxiosError('Failed', undefined, config, undefined, response));
};

const requestsTo = (url: string) =>
  adapter.mock.calls.map(([config]) => config).filter((config) => config.url === url);

function renderApp(path: string, token: string | null = null) {
  render(
    <AppProviders store={createStore(token)} queryClient={queryClient}>
      <RouterProvider router={createMemoryRouter(routes, { initialEntries: [path] })} />
    </AppProviders>,
  );
}

/** Waits until the page follows the match, and lets the connection succeed. */
async function connect(): Promise<FeedOptions> {
  await waitFor(() => expect(feeds).toHaveLength(1));
  act(() => feeds[0]!.onConnection('connected'));
  return feeds[0]!;
}

/** Sends new balls over the live connection, and the score that counts them. */
const push = (last: number, first = last) =>
  act(() => {
    const balls = Array.from({ length: last - first + 1 }, (_, index) => apiBall(first + index));
    feeds[0]!.onUpdate({ match: apiMatch(last), balls });
  });

/** Stands in for the timer that looks for new balls while there is no live connection. */
const lookAgain = () =>
  act(() => queryClient.refetchQueries({ queryKey: ['matches'], type: 'active' }));

beforeEach(() => {
  bowlUntil(9);
  summaries = new Map();
  isDown = false;
  role = 'fan';
  feeds = [];
  jest.spyOn(liveFeed, 'open').mockImplementation((options) => {
    feeds.push(options);
    return () => {
      feeds = feeds.filter((feed) => feed !== options);
    };
  });
  queryClient = new QueryClient({ defaultOptions: { queries: { retryDelay: 1 } } });
  apiClient.defaults.adapter = adapter;
  adapter.mockImplementation(answer);
});

afterEach(() => {
  cleanup();
  queryClient.clear();
  adapter.mockReset();
  jest.restoreAllMocks();
});

describe('match centre', () => {
  it('leads with the live match from the API', async () => {
    renderApp('/');

    expect(await screen.findByText('9 for 0 after 1.3 overs')).toBeInTheDocument();
    expect(screen.getByText('Run rate 6.00')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Follow this match' })).toHaveAttribute(
      'href',
      '/matches/demo',
    );
    expect(await screen.findByText('1 live match')).toBeInTheDocument();
  });

  it('does not call a paused match live', async () => {
    match = { ...match, simulation: { ...match.simulation!, running: false } };
    renderApp('/');

    expect(await screen.findByText('Paused')).toBeInTheDocument();
    expect(await screen.findByText('No live match')).toBeInTheDocument();
    // The header has the word in its brand name.
    expect(within(screen.getByRole('main')).queryByText('Live')).not.toBeInTheDocument();
  });

  it('lists a match without a start time as a fixture', async () => {
    bowlUntil(0);
    renderApp('/');

    expect(await screen.findByText('Not started yet')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Home Side/ })).toHaveAttribute(
      'href',
      '/matches/demo',
    );
  });

  it('says so when the matches cannot be loaded, and tries again', async () => {
    isDown = true;
    renderApp('/');
    expect(await screen.findByRole('alert')).toHaveTextContent('Matches couldn’t be loaded');

    isDown = false;
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByText('9 for 0 after 1.3 overs')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});

describe('matches', () => {
  it('lists what the API sends', async () => {
    renderApp('/matches');

    expect(await screen.findByRole('tab', { name: 'Live (1)' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Home Side 9 for 0 after 1\.3 overs/ })).toBeVisible();
  });
});

describe('match details', () => {
  const comments = () =>
    screen.queryAllByText(/^Ball number/).map(({ textContent }) => textContent);

  it('shows the score, the tables and every ball of a real match', async () => {
    renderApp('/matches/demo');

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Home Side v Away Side' }),
    ).toBeInTheDocument();
    expect(screen.getByText('9 for 0 after 1.3 overs')).toBeInTheDocument();
    expect(screen.getByRole('table', { name: 'Batting' })).toHaveTextContent('Sam Striker');
    expect(comments()).toEqual([9, 8, 7, 6, 5, 4, 3, 2, 1].map((ball) => `Ball number ${ball}.`));
    expect(screen.getByRole('region', { name: 'About this match' })).toHaveTextContent(
      'This match is simulated',
    );
  });

  it('asks only for the balls it does not have yet', async () => {
    renderApp('/matches/demo');
    await screen.findByText('Ball number 9.');
    bowlUntil(11);
    await lookAgain();

    expect(await screen.findByText('Ball number 11.')).toBeInTheDocument();
    expect(screen.getByText('11 for 0 after 1.5 overs')).toBeInTheDocument();
    expect(comments()).toHaveLength(11);
    await lookAgain();
    // Nothing was bowled before the last look, so it did not ask for balls at all.
    expect(requestsTo('matches/demo/balls').map(({ params }) => params as unknown)).toEqual([
      { since: 0 },
      { since: 9 },
    ]);
  });

  it('never shows a ball that is not in the score yet', async () => {
    // The tenth ball is bowled after the score was read and before the history is.
    history.push(apiBall(10));
    renderApp('/matches/demo');

    await screen.findByText('Ball number 9.');
    expect(comments()).toHaveLength(9);

    bowlUntil(10);
    await lookAgain();
    expect(await screen.findByText('Ball number 10.')).toBeInTheDocument();
    expect(comments()).toHaveLength(10);
  });

  it('shows older commentary on request', async () => {
    bowlUntil(30);
    renderApp('/matches/demo');
    await screen.findByText('Ball number 30.');
    expect(comments()).toHaveLength(12);

    await userEvent.click(screen.getByRole('button', { name: 'Show earlier balls' }));
    await userEvent.click(screen.getByRole('button', { name: 'Show earlier balls' }));

    expect(comments()).toHaveLength(30);
    expect(screen.queryByRole('button', { name: 'Show earlier balls' })).not.toBeInTheDocument();
  });

  it('waits for the first ball', async () => {
    bowlUntil(0);
    renderApp('/matches/demo');

    expect(await screen.findByText('Waiting for the first ball')).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(requestsTo('matches/demo/balls')).toEqual([]);
  });

  it('keeps the last score when updates fail, and says that it is old', async () => {
    renderApp('/matches/demo');
    await screen.findByText('Ball number 9.');
    isDown = true;
    await lookAgain();

    expect(await screen.findByText('Live updates have stopped')).toBeInTheDocument();
    expect(screen.getByText('9 for 0 after 1.3 overs')).toBeInTheDocument();

    isDown = false;
    await lookAgain();
    await waitFor(() =>
      expect(screen.queryByText('Live updates have stopped')).not.toBeInTheDocument(),
    );
  });

  it('knows an address without a match from a failure', async () => {
    renderApp('/matches/unknown');
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Match not available' }),
    ).toBeInTheDocument();
    cleanup();

    isDown = true;
    renderApp('/matches/demo');
    expect(await screen.findByRole('alert')).toHaveTextContent('This match couldn’t be loaded');
  });
});

describe('live updates', () => {
  const status = () => screen.getByRole('status', { name: 'Live updates' });

  it('show each ball as it arrives, without asking the API', async () => {
    renderApp('/matches/demo');
    expect(await connect()).toMatchObject({ matchId: 'demo', since: 9, token: null });
    expect(status()).toHaveTextContent('Connected');
    await waitFor(() => expect(requestsTo('matches/demo/commentary')).toHaveLength(1));
    const requests = adapter.mock.calls.length;

    push(10);
    expect(await screen.findByText('Ball number 10.')).toBeInTheDocument();
    expect(screen.getByText('10 for 0 after 1.4 overs')).toBeInTheDocument();
    push(13, 11);
    expect(await screen.findByText('Ball number 13.')).toBeInTheDocument();
    expect(screen.getAllByText(/^Ball number/)).toHaveLength(12);
    act(() =>
      feeds[0]!.commentary!.onEvent({
        type: 'commentary',
        matchId: 'demo',
        ballSeq: 13,
        commentarySeq: 1,
        text: 'A single to finish the over.',
      }),
    );
    expect(await screen.findByText('A single to finish the over.')).toBeInTheDocument();
    expect(adapter).toHaveBeenCalledTimes(requests);
  });

  it('ask the API every two seconds only while there is no connection', async () => {
    jest.useFakeTimers();
    const wait = (ms: number) => act(() => jest.advanceTimersByTimeAsync(ms));
    const count = () => requestsTo('matches/demo').length;
    try {
      renderApp('/matches/demo');
      await wait(100);
      act(() => feeds[0]!.onConnection('connected'));
      const connected = count();
      await wait(12_000);
      expect(count()).toBe(connected);

      act(() => feeds[0]!.onConnection('lost'));
      expect(status()).toHaveTextContent('Reconnecting, scores may be delayed');
      bowlUntil(12);
      await wait(2_100);
      expect(screen.getByText('Ball number 12.')).toBeInTheDocument();
      expect(count()).toBe(connected + 1);
      await wait(4_000);
      expect(count()).toBe(connected + 3);

      act(() => feeds[0]!.onConnection('connected'));
      await wait(12_000);
      expect(count()).toBe(connected + 3);
      // The replay after a new connection repeats what the API has told already.
      push(13, 10);
      await wait(10);
      expect(screen.getAllByText(/^Ball number/)).toHaveLength(12);
      expect(screen.getAllByText('Ball number 13.')).toHaveLength(1);
      expect(count()).toBe(connected + 3);
    } finally {
      jest.useRealTimers();
    }
  });

  it('go on when the API cannot be reached', async () => {
    renderApp('/matches/demo');
    await connect();
    isDown = true;
    await lookAgain();
    expect(screen.queryByText('Live updates have stopped')).not.toBeInTheDocument();

    push(10);
    expect(await screen.findByText('Ball number 10.')).toBeInTheDocument();
    act(() => feeds[0]!.onConnection('lost'));
    await lookAgain();
    expect(await screen.findByText('Live updates have stopped')).toBeInTheDocument();
  });

  it('read the missing balls from the API if there is a gap', async () => {
    renderApp('/matches/demo');
    await connect();
    bowlUntil(12);
    push(12);

    expect(await screen.findByText('Ball number 10.')).toBeInTheDocument();
    expect(screen.getByText(/^12 for 0 after/)).toBeInTheDocument();
  });

  it('are not undone by an older answer from the API', async () => {
    renderApp('/matches/demo');
    await connect();
    let answer = () => undefined as void;
    const immediately = adapter.getMockImplementation()!;
    adapter.mockImplementation(async (config) => {
      const response = await immediately(config);
      await new Promise<void>((resolve) => (answer = resolve));
      return response;
    });
    const look = queryClient.refetchQueries({ queryKey: ['matches', 'demo'] });
    await waitFor(() => expect(requestsTo('matches/demo')).toHaveLength(2));
    push(10);
    await act(async () => {
      answer();
      await look;
    });

    expect(await screen.findByText('10 for 0 after 1.4 overs')).toBeInTheDocument();
    expect(screen.queryByText('9 for 0 after 1.3 overs')).not.toBeInTheDocument();
  });

  it('reach the match centre and the list too', async () => {
    for (const path of ['/', '/matches']) {
      renderApp(path);
      expect(await connect()).toMatchObject({ matchId: 'demo', since: 9 });
      expect(status()).toHaveTextContent('Connected');
      push(11);
      expect((await screen.findAllByText('11 for 0 after 1.5 overs'))[0]).toBeInTheDocument();
      cleanup();
      queryClient.clear();
      expect(feeds).toEqual([]);
    }
  });

  it('say so when the match is paused, also in the header', async () => {
    renderApp('/matches/demo');
    await connect();
    expect(await screen.findByText('1 live match')).toBeInTheDocument();
    const simulation = { running: false, round: 1, previousResult: null };
    act(() => feeds[0]!.onUpdate({ match: apiMatch(9, { simulation }), balls: [] }));

    expect(await screen.findByText('Paused')).toBeInTheDocument();
    expect(await screen.findByText('No live match')).toBeInTheDocument();
  });

  it('are not needed for a real match that is over', async () => {
    match = apiMatch(9, { status: 'completed', result: 'Home Side won', simulation: null });
    renderApp('/matches/demo');

    await screen.findByText('Home Side won');
    expect(feeds).toEqual([]);
    expect(screen.queryByRole('status', { name: 'Live updates' })).not.toBeInTheDocument();
  });

  it('use the login of the user', async () => {
    renderApp('/matches/demo', 'fan-token');
    expect(await connect()).toMatchObject({ token: 'fan-token' });
  });
});

describe('innings summaries', () => {
  const HIGHLIGHTS = [
    { title: 'Home Side make 12', description: 'Home Side made 12 in 2.0 overs.' },
    { title: 'Sam Striker top-scores with 12', description: 'Sam Striker made 12 from 12 balls.' },
    { title: 'Twelve singles', description: 'Every one of the 12 balls brought a single.' },
  ];
  const summary = (changes: Partial<InningsAiSummary> = {}): InningsAiSummary => ({
    matchId: 'demo',
    inningsId: inningsId(1),
    innings: 1,
    round: 1,
    battingTeam: HOME,
    score: { runs: 12, wickets: 0, legalBalls: 12, overs: '2.0' },
    status: 'pending',
    highlights: null,
    summarySeq: null,
    generatedAt: null,
    ...changes,
  });
  const READY = summary({
    status: 'ready',
    highlights: HIGHLIGHTS,
    summarySeq: 4,
    generatedAt: '2026-12-22T20:00:00.000Z',
  });
  const summaryRequests = () => requestsTo(`matches/demo/innings/${inningsId(1)}/summary`);
  const card = () => screen.findByRole('article', { name: 'Home Side · First innings' });
  const highlights = (article: HTMLElement) =>
    within(article)
      .queryAllByRole('listitem')
      .map((item) => item.textContent);

  /** The first innings is over after 12 balls, and the chase has begun. */
  function endFirstInnings(summaryOfFirst: InningsAiSummary = summary()) {
    match = apiMatch(15, {
      scorecards: [
        apiScorecard(12, { number: 1, closed: true }),
        apiScorecard(3, { number: 2, battingTeamId: AWAY.id, target: 13 }),
      ],
    });
    history = Array.from({ length: 15 }, (_, index) =>
      apiBall(index + 1, { innings: index < 12 ? 1 : 2 }),
    );
    summaries.set(inningsId(1), summaryOfFirst);
  }

  it('are not asked for while no innings is over', async () => {
    renderApp('/matches/demo');
    await connect();
    await screen.findByText('Ball number 9.');

    expect(screen.queryByRole('region', { name: /^Innings summar/ })).not.toBeInTheDocument();
    expect(adapter.mock.calls.some(([config]) => config.url?.includes('/summary'))).toBe(false);
  });

  it('appear as soon as the summary is written, over the live connection', async () => {
    endFirstInnings();
    renderApp('/matches/demo');

    const article = await card();
    expect(
      within(article).getByText('Writing three highlights from the scorecard…'),
    ).toBeInTheDocument();
    expect(highlights(article)).toEqual([]);
    expect(within(article).getByText('Final score: 12 for 0 after 2.0 overs')).toBeInTheDocument();
    const feed = await connect();
    expect(feed.summaries).toBeDefined();
    // What was finished before the connection opened is read once more, as it is not sent.
    await waitFor(() => expect(summaryRequests()).toHaveLength(2));
    const requests = adapter.mock.calls.length;

    act(() =>
      feed.summaries!.onEvent({
        type: 'innings:summary',
        matchId: 'demo',
        inningsId: inningsId(1),
        highlights: HIGHLIGHTS,
        summarySeq: 4,
      }),
    );

    await waitFor(() => expect(highlights(article)).toHaveLength(3));
    expect(highlights(article)).toEqual(
      HIGHLIGHTS.map(({ title, description }, index) => `${index + 1}${title}${description}`),
    );
    expect(within(article).getByText('AI summary')).toBeInTheDocument();
    expect(adapter).toHaveBeenCalledTimes(requests);
    expect(feed.summaries!.since()).toBe(4);
  });

  it('read a summary that was finished before the connection opened', async () => {
    endFirstInnings();
    renderApp('/matches/demo');
    const article = await card();
    await waitFor(() => expect(summaryRequests()).toHaveLength(1));
    summaries.set(inningsId(1), READY);

    await connect();

    await waitFor(() => expect(highlights(article)).toHaveLength(3));
  });

  it('show a stored summary right away, and do not read it again', async () => {
    endFirstInnings(READY);
    renderApp('/matches/demo');

    const article = await card();
    await waitFor(() => expect(highlights(article)).toHaveLength(3));
    const feed = await connect();
    expect(feed.summaries!.since()).toBe(4);
    await screen.findByText('Ball number 15.');
    expect(summaryRequests()).toHaveLength(1);
  });

  it('say that an innings has no summary, and make none up', async () => {
    endFirstInnings(summary({ status: 'unavailable', summarySeq: 2 }));
    renderApp('/matches/demo');

    const article = await card();
    expect(
      await within(article).findByText(
        'No AI summary is available for this innings. Every figure is in the scorecard.',
      ),
    ).toBeInTheDocument();
    expect(highlights(article)).toEqual([]);
  });

  it('offer to read a summary again that could not be loaded', async () => {
    endFirstInnings();
    summaries.clear();
    renderApp('/matches/demo');

    const article = await card();
    expect(
      await within(article).findByText('The summary couldn’t be loaded.', {}, { timeout: 4_000 }),
    ).toBeInTheDocument();
    summaries.set(inningsId(1), READY);
    await userEvent.click(within(article).getByRole('button', { name: 'Try again' }));

    await waitFor(() => expect(highlights(article)).toHaveLength(3));
  });

  describe('of an innings that ends while the page is connected', () => {
    const SHOWN = HIGHLIGHTS.map(
      ({ title, description }, index) => `${index + 1}${title}${description}`,
    );
    const READY_EVENT = {
      type: 'innings:summary' as const,
      matchId: 'demo',
      inningsId: inningsId(1),
      highlights: HIGHLIGHTS,
      summarySeq: 4,
    };
    /** What the live connection does when a score shows that the first innings has ended. */
    const endFirstInningsLive = () => {
      endFirstInnings();
      act(() => {
        feeds[0]!.summaries!.onInningsEnd([inningsId(1)]);
        feeds[0]!.onUpdate({ match, balls: history.slice(9) });
      });
    };
    /** Gives a request that the page was about to make the time to be made. */
    const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    const announcement = (article: HTMLElement) => within(article).getByRole('status');

    it('say at once that the summary is being written, show it when it arrives, and never ask the API', async () => {
      renderApp('/matches/demo');
      const feed = await connect();
      await screen.findByText('Ball number 9.');
      const requests = adapter.mock.calls.length;

      endFirstInningsLive();

      const article = await card();
      expect(
        within(article).getByText('Writing three highlights from the scorecard…'),
      ).toBeInTheDocument();
      expect(announcement(article)).toHaveTextContent(
        'The AI summary of Home Side, first innings is being written.',
      );
      expect(
        within(article).getByText('Final score: 12 for 0 after 2.0 overs'),
      ).toBeInTheDocument();
      await settle();
      expect(summaryRequests()).toEqual([]);

      act(() => feed.summaries!.onEvent(READY_EVENT));

      await waitFor(() => expect(highlights(article)).toEqual(SHOWN));
      expect(announcement(article)).toHaveTextContent(
        'The AI summary of Home Side, first innings is ready: three highlights.',
      );
      expect(feed.summaries!.since()).toBe(4);
      await settle();
      expect(summaryRequests()).toEqual([]);
      expect(adapter).toHaveBeenCalledTimes(requests);
    });

    it('say that the innings has no summary when the connection says so, without asking the API', async () => {
      renderApp('/matches/demo');
      const feed = await connect();
      await screen.findByText('Ball number 9.');
      endFirstInningsLive();
      const article = await card();

      act(() =>
        feed.summaries!.onEvent({
          type: 'innings:summary:unavailable',
          matchId: 'demo',
          inningsId: inningsId(1),
          summarySeq: 2,
        }),
      );

      expect(
        await within(article).findByText(
          'No AI summary is available for this innings. Every figure is in the scorecard.',
        ),
      ).toBeInTheDocument();
      expect(announcement(article)).toHaveTextContent(
        'There is no AI summary of Home Side, first innings.',
      );
      expect(highlights(article)).toEqual([]);
      expect(feed.summaries!.since()).toBe(2);
      await settle();
      expect(summaryRequests()).toEqual([]);
    });

    it('take a summary that arrives before the card is drawn', async () => {
      renderApp('/matches/demo');
      const feed = await connect();
      await screen.findByText('Ball number 9.');
      endFirstInnings();

      act(() => {
        feed.summaries!.onInningsEnd([inningsId(1)]);
        feed.onUpdate({ match, balls: history.slice(9) });
        feed.summaries!.onEvent(READY_EVENT);
      });

      const article = await card();
      expect(highlights(article)).toEqual(SHOWN);
      await settle();
      expect(summaryRequests()).toEqual([]);
    });

    it('read the summary again once the connection is back, as it may have been written meanwhile', async () => {
      renderApp('/matches/demo');
      const feed = await connect();
      await screen.findByText('Ball number 9.');
      endFirstInningsLive();
      const article = await card();
      act(() => feed.onConnection('lost'));
      summaries.set(inningsId(1), READY);
      await settle();
      expect(summaryRequests()).toEqual([]);

      act(() => feed.onConnection('connected'));

      await waitFor(() => expect(highlights(article)).toEqual(SHOWN));
      expect(summaryRequests()).toHaveLength(1);
    });
  });

  it('read from the API an innings that the first score after connecting shows over', async () => {
    renderApp('/matches/demo');
    const feed = await connect();
    // The innings ended, and its summary was finished, just before the connection opened: the
    // connection will not send that summary.
    endFirstInnings(READY);

    // The feed does not report the innings that its first score shows over.
    act(() => feed.onUpdate({ match, balls: history.slice(9) }));

    const article = await card();
    await waitFor(() => expect(highlights(article)).toHaveLength(3));
    expect(summaryRequests()).toHaveLength(1);
  });

  it('read from the API an innings that ended while the connection was away', async () => {
    renderApp('/matches/demo');
    const feed = await connect();
    await screen.findByText('Ball number 9.');
    act(() => feed.onConnection('lost'));
    endFirstInnings(READY);

    act(() => feed.onConnection('connected'));
    // The first score after connecting. The feed does not report the innings that it shows over.
    act(() => feed.onUpdate({ match, balls: history.slice(9) }));

    const article = await card();
    await waitFor(() => expect(highlights(article)).toHaveLength(3));
    expect(summaryRequests()).toHaveLength(1);
  });

  it('are read from the API every five seconds while there is no connection, until settled', async () => {
    jest.useFakeTimers();
    const wait = (ms: number) => act(() => jest.advanceTimersByTimeAsync(ms));
    try {
      endFirstInnings();
      renderApp('/matches/demo');
      await wait(100);
      act(() => feeds[0]!.onConnection('lost'));
      const article = screen.getByRole('article', { name: 'Home Side · First innings' });
      expect(
        within(article).getByText('Writing three highlights from the scorecard…'),
      ).toBeInTheDocument();
      expect(summaryRequests()).toHaveLength(1);

      await wait(5_000);
      expect(summaryRequests()).toHaveLength(2);
      summaries.set(inningsId(1), READY);
      await wait(5_000);
      expect(summaryRequests()).toHaveLength(3);
      expect(highlights(article)).toHaveLength(3);
      await wait(20_000);
      expect(summaryRequests()).toHaveLength(3);
    } finally {
      jest.useRealTimers();
    }
  });

  it('are not undone by an answer from the API that was on its way', async () => {
    endFirstInnings();
    renderApp('/matches/demo');
    const article = await card();
    await within(article).findByText('Writing three highlights from the scorecard…');
    // From here on, an answer about the summary waits until the test lets it go.
    const held: (() => void)[] = [];
    adapter.mockImplementation((config) =>
      config.url?.endsWith('/summary')
        ? new Promise<AxiosResponse>((resolve, reject) =>
            held.push(() => void answer(config).then(resolve, reject)),
          )
        : answer(config),
    );
    // The summary is read again when the connection opens.
    const feed = await connect();
    await waitFor(() => expect(held).toHaveLength(1));

    act(() =>
      feed.summaries!.onEvent({
        type: 'innings:summary',
        matchId: 'demo',
        inningsId: inningsId(1),
        highlights: HIGHLIGHTS,
        summarySeq: 4,
      }),
    );
    await waitFor(() => expect(highlights(article)).toHaveLength(3));
    // The answer tells what the API knew before the summary was finished.
    await act(async () => {
      held[0]!();
      await new Promise((resolve) => setTimeout(resolve, 50));
    });

    expect(highlights(article)).toHaveLength(3);
    expect(feed.summaries!.since()).toBe(4);
  });
});

describe('simulator control', () => {
  const panel = () => screen.findByRole('region', { name: 'About this match' });

  it('is not offered to visitors and fans', async () => {
    renderApp('/matches/demo');
    expect(within(await panel()).queryByRole('button')).not.toBeInTheDocument();
    cleanup();
    queryClient.clear();

    renderApp('/matches/demo', 'fan-token');
    // The initial appears once the API has confirmed the session, and with it the role.
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Your account' })).toHaveTextContent('A'),
    );
    expect(within(await panel()).queryByRole('button')).not.toBeInTheDocument();
  });

  it('lets an administrator start the match', async () => {
    role = 'admin';
    bowlUntil(0);
    renderApp('/matches/demo', 'admin-token');

    await userEvent.click(await screen.findByRole('button', { name: 'Start simulation' }));

    expect(await screen.findByRole('button', { name: 'Pause simulation' })).toBeInTheDocument();
    const [request] = requestsTo('matches/demo/simulate');
    expect(request).toMatchObject({ method: 'post', data: '{"action":"start"}' });
    expect(request!.headers.get('Authorization')).toBe('Bearer admin-token');
  });

  it('reports a refusal', async () => {
    role = 'admin';
    bowlUntil(0);
    renderApp('/matches/demo', 'admin-token');
    const button = await screen.findByRole('button', { name: 'Start simulation' });

    isDown = true;
    await userEvent.click(button);

    expect(await within(await panel()).findByRole('alert')).toHaveTextContent('didn’t work');
  });
});
