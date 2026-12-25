import { afterEach, describe, expect, it } from '@jest/globals';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, screen } from '@testing-library/react';
import type { ReactElement } from 'react';
import { createMemoryRouter } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { apiMatch } from '../features/matches/matches.fixtures';
import { readOfflineScorecard, type OfflineScorecard } from '../features/offline/offlineScorecards';
import { useOfflineScorecardKeeper } from '../features/offline/useOfflineScorecard';
import { sampleDetail } from '../preview/sampleMatches';
import { MatchCentreView } from './MatchCentrePage';
import { MatchDetailsView } from './MatchDetailsPage';

const savedCard: OfflineScorecard = {
  matchId: 'demo',
  savedAt: '2026-12-25T10:15:00.000Z',
  lastSequence: 90,
  competition: 'Simulated match',
  home: 'Harbour City',
  away: 'Ridge Rangers',
  status: 'live',
  result: null,
  innings: {
    number: 1,
    battingTeam: 'Harbour City',
    runs: 101,
    wickets: 3,
    overs: '15.0',
    runRate: 6.73,
    target: null,
    runsRequired: null,
    ballsRemaining: null,
  },
};

function show(element: ReactElement) {
  const router = createMemoryRouter([{ path: '*', element }]);
  render(<RouterProvider router={router} />);
}

const savedRegion = () => screen.queryByRole('region', { name: /^Saved scorecard/ });

afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe('a match offline', () => {
  it('shows the saved score while the browser is offline and the match is not loaded', () => {
    show(
      <MatchDetailsView state={{ status: 'loading' }} offline={{ isOnline: false, savedCard }} />,
    );

    expect(savedRegion()).toHaveTextContent('Harbour City v Ridge Rangers');
    expect(savedRegion()).toHaveTextContent('101/3');
    expect(screen.queryByText('Loading the scorecard')).not.toBeInTheDocument();
  });

  it('shows the saved score under the error when the match cannot be loaded', () => {
    show(
      <MatchDetailsView
        state={{ status: 'error', onRetry: () => undefined }}
        offline={{ isOnline: true, savedCard }}
      />,
    );

    expect(screen.getByRole('alert')).toHaveTextContent('Showing the last score this device saved');
    expect(savedRegion()).toBeInTheDocument();
  });

  it('says that there is no saved score when there is none', () => {
    show(
      <MatchDetailsView
        state={{ status: 'loading' }}
        offline={{ isOnline: false, savedCard: null }}
      />,
    );

    expect(screen.getByText('No saved score for this match')).toBeVisible();
  });

  it('never shows the saved score over the match itself', () => {
    show(
      <MatchDetailsView
        state={{ status: 'ready', data: sampleDetail }}
        offline={{ isOnline: true, savedCard }}
      />,
    );

    expect(savedRegion()).not.toBeInTheDocument();
    expect(screen.getByText('Live')).toBeVisible();
  });

  it('does not call scores live that are no longer updated', () => {
    show(
      <MatchDetailsView
        state={{ status: 'ready', data: sampleDetail, isOutdated: true }}
        offline={{ isOnline: false, savedCard }}
      />,
    );

    expect(screen.queryByText('Live')).not.toBeInTheDocument();
    expect(screen.getByText('Not updating')).toBeVisible();
    expect(screen.getByRole('alert')).toHaveTextContent('Live updates have stopped');
  });
});

describe('the match centre offline', () => {
  it('shows the score saved last in place of a loading page', () => {
    show(
      <MatchCentreView state={{ status: 'loading' }} offline={{ isOnline: false, savedCard }} />,
    );

    expect(savedRegion()).toHaveTextContent('Saved copy · not live');
    expect(screen.queryByText('Loading the featured match')).not.toBeInTheDocument();
  });

  it('shows no saved score once the matches are loaded', () => {
    show(
      <MatchCentreView
        state={{ status: 'ready', data: { featured: null, upcoming: [], results: [] } }}
        offline={{ isOnline: true, savedCard }}
      />,
    );

    expect(savedRegion()).not.toBeInTheDocument();
  });
});

describe('useOfflineScorecardKeeper', () => {
  function Keeper() {
    useOfflineScorecardKeeper();
    return null;
  }

  it('saves each score the API gives, only ever a newer one, and nothing else', () => {
    const queryClient = new QueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <Keeper />
      </QueryClientProvider>,
    );

    act(() => {
      queryClient.setQueryData(['matches', 'demo'], { match: apiMatch(9), balls: [] });
    });
    expect(readOfflineScorecard('demo')?.lastSequence).toBe(9);

    // An answer that was on its way while the live connection brought a newer ball.
    act(() => {
      queryClient.setQueryData(['matches', 'demo'], { match: apiMatch(5), balls: [] });
    });
    expect(readOfflineScorecard('demo')?.lastSequence).toBe(9);

    act(() => {
      queryClient.setQueryData(['matches'], [apiMatch(12)]);
    });
    expect(readOfflineScorecard('demo')?.lastSequence).toBe(12);

    act(() => {
      queryClient.setQueryData(['chat', 'demo'], { messages: ['private'] });
    });
    act(() => {
      queryClient.setQueryData(['matches', 'other'], null);
    });
    expect(
      Object.keys(
        JSON.parse(localStorage.getItem('krikbuzz-live.offline-scorecards.v1')!) as object,
      ),
    ).toEqual(['demo']);
  });

  it('saves the demo match before its first ball, and no match of the list that is not followed', () => {
    const queryClient = new QueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <Keeper />
      </QueryClientProvider>,
    );

    act(() => {
      queryClient.setQueryData(['matches', 'demo'], { match: apiMatch(0), balls: [] });
    });
    act(() => {
      queryClient.setQueryData(
        ['matches'],
        [{ ...apiMatch(0), id: 'fixture', status: 'scheduled', simulation: null }],
      );
    });

    expect(readOfflineScorecard('demo')).toMatchObject({ lastSequence: 0, innings: null });
    expect(readOfflineScorecard('fixture')).toBeNull();
  });
});
