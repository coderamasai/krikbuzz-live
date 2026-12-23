import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactElement } from 'react';
import { createMemoryRouter } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import type { Calls, PredictionResult, PredictionState } from '../features/predictions/types';
import { sampleCalls, sampleLeaderboard } from '../preview/sampleActivity';
import { sampleDetail, sampleMatches } from '../preview/sampleMatches';
import { ASK_CANNOT_VERIFY } from '@krikbuzz/shared';
import type { AiLine } from '../features/commentary/aiLines';
import { AskView } from './AskPage';
import { MatchCentreView } from './MatchCentrePage';
import { MatchDetailsView } from './MatchDetailsPage';
import { MatchesView } from './MatchesPage';
import { PredictionsView } from './PredictionsPage';

function show(element: ReactElement, entry = '/') {
  const router = createMemoryRouter([{ path: '*', element }], { initialEntries: [entry] });
  render(<RouterProvider router={router} />);
  return router;
}

const cardNames = () =>
  screen.queryAllByRole('article').map((card) => within(card).getByRole('link').textContent);

afterEach(cleanup);

describe('Match Centre', () => {
  it('says that it is loading', () => {
    show(<MatchCentreView state={{ status: 'loading' }} />);

    expect(screen.getAllByRole('status').map(({ textContent }) => textContent)).toEqual([
      'Loading the featured match',
      'Loading upcoming fixtures',
      'Loading recent results',
    ]);
    expect(screen.getByRole('heading', { level: 1, name: 'Match centre' })).toBeInTheDocument();
  });

  it('offers a retry after a failure', async () => {
    const onRetry = jest.fn();
    show(<MatchCentreView state={{ status: 'error', onRetry }} />);

    expect(screen.getByRole('alert')).toHaveTextContent('Matches couldn’t be loaded');
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('leads with the featured match', () => {
    show(
      <MatchCentreView
        state={{
          status: 'ready',
          data: { featured: sampleDetail.summary, upcoming: [], results: sampleMatches.slice(5) },
        }}
      />,
    );

    expect(screen.getByText('159 for 5 after 16.4 overs')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Follow this match' })).toHaveAttribute(
      'href',
      '/matches/sample-chase',
    );
    expect(screen.getByText('No fixtures yet')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'See all recent results' })).toHaveAttribute(
      'href',
      '/matches?status=completed',
    );
  });
});

describe('Matches', () => {
  const ready = { status: 'ready', data: sampleMatches } as const;

  it('switches between live, upcoming and completed', async () => {
    const router = show(<MatchesView state={ready} />);

    expect(screen.getByRole('tab', { name: 'Live (2)' })).toHaveAttribute('aria-selected', 'true');
    expect(cardNames()).toHaveLength(2);
    // The link's name carries the score, so screen readers announce it.
    expect(
      screen.getByRole('link', { name: /Copper Valley 159 for 5 after 16\.4 overs/ }),
    ).toHaveAttribute('href', '/matches/sample-chase');

    await userEvent.click(screen.getByRole('tab', { name: 'Upcoming (3)' }));
    expect(cardNames()).toHaveLength(3);
    expect(router.state.location.search).toBe('?status=upcoming');
  });

  it('keeps every keystroke of a search, and clears it again', async () => {
    const user = userEvent.setup();
    const router = show(<MatchesView state={ready} />, '/matches?status=upcoming');
    const search = screen.getByRole('searchbox');

    await user.type(search, 'foxes');
    expect(search).toHaveValue('foxes');
    expect(router.state.location.search).toBe('?status=upcoming&search=foxes');
    expect(cardNames()).toEqual([expect.stringContaining('Highland Foxes')]);

    await user.type(search, ' nobody');
    expect(screen.getByText('No match fits these filters')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(search).toHaveValue('');
    expect(cardNames()).toHaveLength(3);
  });

  it('filters by competition and format', async () => {
    const user = userEvent.setup();
    show(<MatchesView state={ready} />, '/matches?status=upcoming');

    await user.click(screen.getByRole('combobox', { name: 'Competition' }));
    await user.click(screen.getByRole('option', { name: 'Sample T20 Cup' }));
    expect(cardNames()).toHaveLength(2);

    await user.click(screen.getByRole('combobox', { name: 'Format' }));
    await user.click(screen.getByRole('option', { name: 'ODI' }));
    expect(cardNames()).toHaveLength(0);
  });

  it('shows loading and failure', () => {
    show(<MatchesView state={{ status: 'loading' }} />);
    expect(screen.getByRole('status')).toHaveTextContent('Loading matches');
    cleanup();

    show(<MatchesView state={{ status: 'error', onRetry: jest.fn() }} />);
    expect(screen.getByRole('alert')).toHaveTextContent('Matches couldn’t be loaded');
  });
});

describe('Match details', () => {
  it('shows the whole scorecard', () => {
    show(<MatchDetailsView state={{ status: 'ready', data: sampleDetail }} />);

    const rowNames = (table: string) =>
      within(screen.getByRole('table', { name: table }))
        .getAllByRole('row')
        .map((row) => [...row.children].map(({ textContent }) => textContent).join('|'));
    expect(rowNames('Batting').at(0)).toBe('Batter|R|B|4s|6s|SR');
    expect(rowNames('Batting').at(-1)).toBe('Petrov (on strike)not out|4|3|0|0|133.3');
    expect(rowNames('Bowling')).toContain('Cole (bowling now)|3.4|0|29|2|7.91');

    const overs = screen.getByRole('list', { name: 'Balls in over 16' });
    expect(
      within(overs)
        .getAllByRole('listitem')
        .map(({ textContent }) => textContent),
    ).toEqual(['66 runs', '11 run', 'WWicket', '•No run', 'wd1 run, wide', '11 run', '66 runs']);

    const chart = screen.getByRole('list', { name: 'Runs in each over' });
    expect(within(chart).getAllByRole('listitem')).toHaveLength(17);
    expect(
      within(chart).getByRole('listitem', { name: 'Over 16: 15 runs, 1 wicket' }),
    ).toBeInTheDocument();
  });

  it('works out the chase', () => {
    show(<MatchDetailsView state={{ status: 'ready', data: sampleDetail }} />);

    const figures = screen
      .getAllByRole('term')
      .map((term) => [term.textContent, term.nextElementSibling?.textContent]);
    expect(figures).toEqual([
      ['To win', '28 runsfrom 20 balls'],
      ['Required rate', '8.40runs an over'],
      ['Current rate', '9.54runs an over'],
      ['Partnership', '16 runsfrom 7 balls'],
    ]);
  });

  it('puts the AI line of each ball under the scorer’s own, and says when there is none yet', () => {
    const aiLines = new Map<number, AiLine>([
      [101, { status: 'ready', text: 'Moreno works it off the pads for one.' }],
      [100, { status: 'pending' }],
      [99, { status: 'unavailable' }],
    ]);
    show(
      <MatchDetailsView
        state={{ status: 'ready', data: sampleDetail }}
        aiLineOf={(sequence) => aiLines.get(sequence) ?? null}
      />,
    );

    const commentary = screen.getByRole('region', { name: 'Commentary' });
    const [latest, yorker, cut, driven] = within(commentary).getAllByRole('listitem');
    expect(latest).toHaveTextContent(
      'AI commentary on ball 16.4: Moreno works it off the pads for one.',
    );
    expect(yorker).toHaveTextContent('AI commentary on ball 16.3: Being written…');
    expect(cut).toHaveTextContent('AI commentary on ball 16.2: Not available for this ball.');
    expect(driven).not.toHaveTextContent('AI commentary');
    expect(within(commentary).getByRole('link', { name: 'Ask the Match' })).toHaveAttribute(
      'href',
      `/ask?match=${sampleDetail.summary.id}`,
    );
  });
});

describe('Predictions', () => {
  const over = { round: 1, innings: 2, over: 17 };
  const [{ question }] = sampleCalls.questions as [(typeof sampleCalls.questions)[number]];
  const showCalls = (calls: Partial<Calls>, onSubmit = jest.fn()) =>
    show(
      <PredictionsView
        calls={{ status: 'ready', data: { ...sampleCalls, ...calls } }}
        leaderboard={{ status: 'ready', data: sampleLeaderboard }}
        onSubmit={onSubmit}
      />,
    );
  const showState = (state: PredictionState, onSubmit = jest.fn()) =>
    showCalls({ questions: [{ question, state }] }, onSubmit);

  it('offers the three ranges and submits only after a choice', async () => {
    const user = userEvent.setup();
    const onSubmit = jest.fn();
    showState({ status: 'open' }, onSubmit);

    const card = screen.getByRole('group', { name: 'How many runs will over 18 bring?' });
    const options = within(card).getAllByRole('radio');
    expect(options.map((option) => (option as HTMLInputElement).value)).toEqual([
      '0-5',
      '6-10',
      '11+',
    ]);
    const submit = screen.getByRole('button', { name: 'Submit prediction' });
    expect(submit).toBeDisabled();
    await user.click(screen.getByRole('radio', { name: /11\+/ }));
    await user.click(submit);
    expect(onSubmit).toHaveBeenCalledWith(over, '11+');
  });

  it.each([
    [{ status: 'submitted', bucket: '0-5' }, 'Your call is in. Locks in 2 balls'],
    [{ status: 'submitting', bucket: '0-5' }, 'Locks in 2 balls'],
  ] as const)('cannot be changed when %j', (state, text) => {
    showState(state);

    expect(screen.getByText(text)).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /0-5/ })).toBeChecked();
    for (const option of screen.getAllByRole('radio')) expect(option).toBeDisabled();
    expect(
      screen
        .queryAllByRole('button', { name: /Submit/ })
        .filter((button) => !button.matches(':disabled')),
    ).toEqual([]);
  });

  it('says why a call was not stored, and lets the user try again', () => {
    showState({ status: 'open', problem: 'Krikbuzz Live can’t be reached.' });

    expect(screen.getByRole('alert')).toHaveTextContent('Krikbuzz Live can’t be reached.');
    for (const option of screen.getAllByRole('radio')) expect(option).toBeEnabled();
  });

  it('asks visitors to log in', () => {
    showCalls({ audience: 'guest', questions: [{ question, state: { status: 'guest' } }] });

    expect(screen.getByRole('link', { name: 'Log in to predict' })).toHaveAttribute(
      'href',
      '/login',
    );
    for (const option of screen.getAllByRole('radio')) expect(option).toBeDisabled();
    expect(screen.queryByRole('region', { name: 'Your results' })).not.toBeInTheDocument();
  });

  it('shows the locked call of the over in play', () => {
    showCalls({});

    const strip = screen.getByRole('region', { name: 'Over 17 is in play' });
    expect(strip).toHaveTextContent('8 runs from 4 legal balls so far');
    expect(strip).toHaveTextContent('Your call is locked: 6-10 runs');
    expect(within(strip).queryByRole('radio')).not.toBeInTheDocument();
  });

  it('says when the user made no call for the over in play', () => {
    showCalls({ locked: { title: 'Over 17 is in play', detail: '', bucket: null } });

    expect(screen.getByText('Locked. No call from you.')).toBeInTheDocument();
  });

  it('shows what each call earned', () => {
    const cutShort = {
      id: '4',
      title: 'Over 17, first innings',
      detail: 'You said 0-5. The innings ended before the over was complete.',
      points: null,
    };
    showCalls({ results: [...sampleCalls.results, cutShort] });

    const rows = within(screen.getByRole('list', { name: 'Your results' })).getAllByRole(
      'listitem',
    );
    expect(rows.map((row) => row.textContent)).toEqual([
      'Over 16, second inningsYou said 11+. It brought 15 runs.+1010 pointsRight range',
      'Over 15, second inningsYou said 11+. It brought 9 runs.+33 pointsOne range off',
      'Over 13, second inningsYou said 11+. It brought 4 runs.00 pointsMissed',
      'Over 17, first inningsYou said 0-5. The innings ended before the over was complete.Not counted',
    ]);
  });

  it('shows the latest five results first and the others on request', async () => {
    const [result] = sampleCalls.results as [PredictionResult];
    showCalls({ results: Array.from({ length: 8 }, (_, id) => ({ ...result, id: String(id) })) });
    const list = screen.getByRole('list', { name: 'Your results' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(5);

    await userEvent.click(screen.getByRole('button', { name: 'Show all 8 results' }));
    expect(within(list).getAllByRole('listitem')).toHaveLength(8);
  });

  it('marks the user on the leaderboard, with equal ranks for equal points', () => {
    showCalls({});

    const table = screen.getByRole('table', { name: 'Leaderboard' });
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows.map((row) => row.firstElementChild?.textContent)).toEqual([
      '1',
      '2',
      '2',
      '4',
      '5',
      '6',
    ]);
    const own = rows.filter((row) => row.hasAttribute('aria-current'));
    expect(own.map((row) => row.textContent)).toEqual(['4Sample user (you)6 of 1169']);
    expect(screen.getByRole('list', { name: 'Your results' })).toBeInTheDocument();
  });

  it('adds the user below the best players when further down', () => {
    const own = { ...sampleLeaderboard.own!, rank: 57 };
    const rows = sampleLeaderboard.rows.slice(0, 2);
    const onShowMore = jest.fn();
    show(
      <PredictionsView
        calls={{ status: 'loading' }}
        leaderboard={{ status: 'ready', data: { total: 90, rows, own } }}
        onShowMore={onShowMore}
      />,
    );

    const table = screen.getByRole('table', { name: 'Leaderboard' });
    expect(within(table).getAllByRole('row').at(-1)).toHaveTextContent('57Sample user (you)');
    expect(screen.getByText('The top 2 of 90 players')).toBeInTheDocument();
  });

  it('tells administrators that calls are for fans', () => {
    showCalls({ audience: 'admin' });

    expect(screen.getByText('Calls are for fans')).toBeInTheDocument();
    expect(screen.queryByRole('radio')).not.toBeInTheDocument();
  });

  it('says when there is nothing left to call', () => {
    const match = { ...sampleCalls.match, status: 'completed' as const };
    showCalls({ match, startsAgain: false, questions: [], locked: null });

    expect(screen.getByText('This match is over')).toBeInTheDocument();
    expect(screen.getByText(/no more overs to call/)).toBeInTheDocument();
  });

  it.each([
    [true, 'This is the last over of the game. Calls for the next one open as soon as it ends.'],
    [false, 'This is the last over of the match.'],
  ])('says when the last over is in play, if the match starts again: %s', (startsAgain, text) => {
    showCalls({ startsAgain, questions: [] });

    expect(screen.getByText(text)).toBeInTheDocument();
  });

  it('says that the calls are for the next game once this one is over', () => {
    const match = { ...sampleCalls.match, status: 'completed' as const };
    showCalls({ match, locked: null });

    expect(screen.getByText(/^This game is over\. The next one starts/)).toBeInTheDocument();
    expect(screen.getAllByRole('group', { name: /How many runs/ })).toHaveLength(2);
  });

  it('keeps the calls when only the leaderboard fails', async () => {
    const onRetry = jest.fn();
    show(
      <PredictionsView
        calls={{ status: 'ready', data: sampleCalls }}
        leaderboard={{ status: 'error', onRetry }}
      />,
    );

    expect(screen.getByRole('alert')).toHaveTextContent('The leaderboard couldn’t be loaded');
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(screen.getAllByRole('group')).toHaveLength(2);
  });
});

describe('Ask the Match', () => {
  const question = () => screen.getByRole('textbox', { name: 'Your question' });

  it('does not take questions that nothing can answer', () => {
    show(
      <AskView exchanges={[]} suggestions={[]} helperText="There is no match to ask about yet." />,
    );

    expect(question()).toBeDisabled();
    expect(
      screen.queryAllByRole('button').filter((button) => !button.matches(':disabled')),
    ).toEqual([]);
  });

  it('shows answers, a refusal to guess, and a failure that can be asked again', async () => {
    const onAsk = jest.fn();
    const answeredAt = '2026-12-22T08:00:00.000Z';
    show(
      <AskView
        onAsk={onAsk}
        helperText="Answers come from this match’s recorded data only."
        suggestions={['Who is the top scorer?']}
        exchanges={[
          {
            id: '1',
            question: 'What is the score?',
            state: { status: 'answered', text: 'Lanterns are 92/3 after 11.2 overs.', answeredAt },
          },
          {
            id: '2',
            question: 'Did anyone get injured?',
            state: { status: 'answered', text: ASK_CANNOT_VERIFY, answeredAt },
          },
          {
            id: '3',
            question: 'Who will win?',
            state: { status: 'failed', message: 'The match assistant can’t answer that now.' },
          },
          { id: '4', question: 'And now?', state: { status: 'asking' } },
        ]}
      />,
    );

    const log = screen.getByRole('log', { name: 'Conversation' });
    const [score, injury, failed, waiting] = within(log).getAllByRole('article');
    expect(score).toHaveTextContent('You asked: What is the score?');
    expect(score).toHaveTextContent('Lanterns are 92/3 after 11.2 overs.');
    expect(score).toHaveTextContent('From this match’s recorded data');
    expect(injury).toHaveTextContent('Not in the match data');
    expect(failed).toHaveTextContent('The match assistant can’t answer that now.');
    expect(within(waiting!).getByRole('status')).toHaveTextContent('Loading the answer');

    await userEvent.click(within(failed!).getByRole('button', { name: 'Ask again' }));
    expect(onAsk).toHaveBeenLastCalledWith('Who will win?', '3');
    await userEvent.click(screen.getByRole('button', { name: 'Who is the top scorer?' }));
    expect(onAsk).toHaveBeenLastCalledWith('Who is the top scorer?');
    await userEvent.type(question(), ' Why? {Enter}');
    expect(onAsk).toHaveBeenLastCalledWith('Why?');
  });

  it('sends nothing while an answer is on its way', async () => {
    const onAsk = jest.fn();
    show(
      <AskView
        onAsk={onAsk}
        isWaiting
        helperText="You can ask again in 12 s."
        suggestions={['Who is the top scorer?']}
        exchanges={[]}
      />,
    );

    await userEvent.type(question(), 'Why?{Enter}');

    expect(onAsk).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Send question' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Who is the top scorer?' })).toBeDisabled();
    expect(screen.getByText('You can ask again in 12 s.')).toBeInTheDocument();
  });
});
