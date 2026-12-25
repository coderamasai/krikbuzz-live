import { afterEach, describe, expect, it } from '@jest/globals';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import { OfflineBanner } from './OfflineBanner';
import { OfflineScorecard } from './OfflineScorecard';
import type { OfflineScorecard as Card } from './offlineScorecards';

const card: Card = {
  matchId: 'demo',
  savedAt: '2026-12-25T10:15:00.000Z',
  lastSequence: 150,
  competition: 'Simulated match',
  home: 'Harbour City',
  away: 'Ridge Rangers',
  status: 'live',
  result: null,
  innings: {
    number: 2,
    battingTeam: 'Ridge Rangers',
    runs: 40,
    wickets: 1,
    overs: '5.0',
    runRate: 8,
    target: 151,
    runsRequired: 111,
    ballsRemaining: 90,
  },
};

const setOnline = (isOnline: boolean) => {
  Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => isOnline });
  window.dispatchEvent(new Event(isOnline ? 'online' : 'offline'));
};

afterEach(() => {
  cleanup();
  setOnline(true);
});

describe('OfflineScorecard', () => {
  it('shows the saved score, with the time it was saved, as a copy that may be out of date', () => {
    render(<OfflineScorecard card={card} />);
    const region = screen.getByRole('region', {
      name: 'Saved scorecard: Harbour City v Ridge Rangers',
    });

    expect(
      within(region).getByRole('heading', { name: 'Harbour City v Ridge Rangers' }),
    ).toBeVisible();
    expect(region).toHaveTextContent('Saved copy · not live');
    expect(region).toHaveTextContent('Simulated match · In play when saved');
    expect(region.querySelector('time')).toHaveAttribute('datetime', card.savedAt);
    expect(region).toHaveTextContent('may be out of date');
    const score = within(region).getByLabelText('Saved score');
    const figures = Object.fromEntries(
      [...score.querySelectorAll('dt')].map((term) => [
        term.textContent,
        term.nextElementSibling?.textContent,
      ]),
    );
    expect(figures).toEqual({
      'Ridge Rangers, innings 2': '40/11 wicket',
      Overs: '5.0',
      'Run rate': '8.00runs an over',
      Target: '151runs to win',
      'Runs required': '111from 90 balls',
    });
    // Never presented as live.
    expect(screen.queryByText('Live')).not.toBeInTheDocument();
  });

  it('leaves out the target and the runs required when there are none', () => {
    render(
      <OfflineScorecard
        card={{
          ...card,
          innings: {
            ...card.innings!,
            number: 1,
            target: null,
            runsRequired: null,
            ballsRemaining: null,
          },
        }}
      />,
    );

    expect(screen.queryByText('Target')).not.toBeInTheDocument();
    expect(screen.queryByText('Runs required')).not.toBeInTheDocument();
  });

  it('shows the result of a match that was over', () => {
    render(
      <OfflineScorecard
        card={{ ...card, status: 'completed', result: 'Harbour City won by 12 runs' }}
      />,
    );

    expect(screen.getByText('Harbour City won by 12 runs')).toBeVisible();
    expect(screen.getByText(/Simulated match · Completed/)).toBeVisible();
  });
});

describe('OfflineBanner', () => {
  it('says OFFLINE while the browser is offline, and goes away when it is back', () => {
    render(<OfflineBanner />);
    expect(screen.queryByText('OFFLINE')).not.toBeInTheDocument();

    act(() => setOnline(false));
    expect(screen.getByRole('status')).toHaveTextContent('OFFLINE');
    expect(screen.getByRole('status')).toHaveTextContent('may be out of date');

    act(() => setOnline(true));
    expect(screen.queryByText('OFFLINE')).not.toBeInTheDocument();
  });
});
