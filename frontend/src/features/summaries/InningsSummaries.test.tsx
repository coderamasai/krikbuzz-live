import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { InningsSummaries } from './InningsSummaries';
import type { SummaryCard, SummaryState } from './summaryCards';

const HIGHLIGHTS = [
  { title: 'Harbour Hawks make 164/7', description: 'Harbour Hawks made 164/7 in 20.0 overs.' },
  { title: 'Sam Quick top-scores with 71', description: 'Sam Quick made 71 from 44 balls.' },
  { title: 'Alex Long takes 3/22', description: 'Alex Long took 3 wickets for 22 runs.' },
];

const card = (summary: SummaryState, changes: Partial<SummaryCard> = {}): SummaryCard => ({
  inningsId: '00000000-0000-4000-8000-000000000091',
  team: 'Harbour Hawks',
  innings: 'First innings',
  score: { runs: 164, wickets: 7, balls: 120 },
  summary,
  ...changes,
});

afterEach(cleanup);

describe('innings summaries', () => {
  it('show three highlights, marked as written by AI, with the final score', () => {
    render(<InningsSummaries cards={[card({ status: 'ready', highlights: HIGHLIGHTS })]} />);

    const article = screen.getByRole('article', { name: 'Harbour Hawks · First innings' });
    expect(screen.getByRole('region', { name: 'Innings summary' })).toContainElement(article);
    expect(within(article).getByText('AI summary')).toBeInTheDocument();
    expect(
      within(article).getByText('Final score: 164 for 7 after 20.0 overs'),
    ).toBeInTheDocument();
    const items = within(within(article).getByRole('list')).getAllByRole('listitem');
    expect(items.map((item) => item.textContent)).toEqual(
      HIGHLIGHTS.map(({ title, description }, index) => `${index + 1}${title}${description}`),
    );
    expect(
      within(article).getByText(
        'Written by AI from the scorecard of this innings, and checked against it.',
      ),
    ).toBeInTheDocument();
    expect(within(article).getByRole('status')).toHaveTextContent(
      'The AI summary of Harbour Hawks, first innings is ready: three highlights.',
    );
  });

  it('say all out for a side that lost every wicket', () => {
    render(
      <InningsSummaries
        cards={[card({ status: 'pending' }, { score: { runs: 98, wickets: 10, balls: 105 } })]}
      />,
    );

    expect(screen.getByText('Final score: 98 all out after 17.3 overs')).toBeInTheDocument();
    expect(screen.getByText('all out, 17.3 ov')).toBeInTheDocument();
  });

  it('say that a summary is being written, and show no highlight yet', () => {
    render(<InningsSummaries cards={[card({ status: 'pending' })]} />);

    expect(screen.getByText('Writing three highlights from the scorecard…')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(
      'The AI summary of Harbour Hawks, first innings is being written.',
    );
    expect(screen.queryByRole('list')).not.toBeInTheDocument();
  });

  it('say that an innings has no summary, without one of their own', () => {
    render(<InningsSummaries cards={[card({ status: 'unavailable' })]} />);

    expect(
      screen.getByText(
        'No AI summary is available for this innings. Every figure is in the scorecard.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole('list')).not.toBeInTheDocument();
  });

  it('offer to try again when the summary could not be loaded', async () => {
    const onRetry = jest.fn();
    render(<InningsSummaries cards={[card({ status: 'error', onRetry })]} />);

    expect(screen.getByText('The summary couldn’t be loaded.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));

    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('let a keyboard reach the button that tries again', async () => {
    const onRetry = jest.fn();
    render(<InningsSummaries cards={[card({ status: 'error', onRetry })]} />);

    await userEvent.tab();
    expect(screen.getByRole('button', { name: 'Try again' })).toHaveFocus();
    await userEvent.keyboard('{Enter}');

    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('show text from the model as text, never as markup', () => {
    const planted = '<img src=x onerror="alert(1)">';
    render(
      <InningsSummaries
        cards={[
          card({
            status: 'ready',
            highlights: [{ title: planted, description: planted }, ...HIGHLIGHTS.slice(1)],
          }),
        ]}
      />,
    );

    expect(screen.getAllByText(planted)).toHaveLength(2);
    expect(document.querySelector('img')).toBeNull();
  });

  it('list the latest innings first, and say so in the title', () => {
    render(
      <InningsSummaries
        cards={[
          card(
            { status: 'pending' },
            { inningsId: 'b', team: 'River Owls', innings: 'Second innings' },
          ),
          card({ status: 'ready', highlights: HIGHLIGHTS }),
        ]}
      />,
    );

    expect(screen.getByRole('region', { name: 'Innings summaries' })).toBeInTheDocument();
    const headings = screen
      .getAllByRole('article')
      .map((article) => within(article).getByRole('heading').textContent);
    expect(headings).toEqual(['River Owls · Second innings', 'Harbour Hawks · First innings']);
  });

  it('take no room when no innings is over', () => {
    const { container } = render(<InningsSummaries cards={[]} />);

    expect(container).toBeEmptyDOMElement();
  });
});
