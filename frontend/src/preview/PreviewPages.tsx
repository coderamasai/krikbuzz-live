import type { OverRef } from '@krikbuzz/shared';
import Box from '@mui/material/Box';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import type { Loadable } from '../components/loadable';
import type { Exchange } from '../features/ask/types';
import { isSameOver } from '../features/predictions/overs';
import type { PredictionState } from '../features/predictions/types';
import { AskView } from '../pages/AskPage';
import { MatchCentreView } from '../pages/MatchCentrePage';
import { MatchDetailsView } from '../pages/MatchDetailsPage';
import { MatchesView } from '../pages/MatchesPage';
import { PredictionsView } from '../pages/PredictionsPage';
import { color } from '../theme/tokens';
import { sampleCalls, sampleExchanges, sampleLeaderboard } from './sampleActivity';
import { sampleDetail, sampleMatches } from './sampleMatches';

const REPLY_DELAY = 1200;

export function PreviewBanner() {
  return (
    <Box
      component="aside"
      aria-label="Design preview"
      sx={{
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        columnGap: 2.5,
        rowGap: 0.5,
        px: { xs: 2, sm: 3, lg: 5 },
        py: 1.25,
        typography: 'label',
        bgcolor: color.text,
        color: color.midnight,
        '& a': { py: 0.5, color: 'inherit', fontWeight: 700 },
      }}
    >
      <span>Design preview. Every team, player and score here is fictional.</span>
      <Link to="/loading">Loading</Link>
      <Link to="/error">Error</Link>
      <a href="/">Leave preview</a>
    </Box>
  );
}

export function PreviewMatchCentre() {
  return (
    <MatchCentreView
      state={{
        status: 'ready',
        data: {
          featured: sampleDetail.summary,
          upcoming: sampleMatches.filter(({ status }) => status === 'upcoming'),
          results: sampleMatches.filter(({ status }) => status === 'completed'),
        },
      }}
    />
  );
}

/** Match Centre while loading, or after a failed request. */
export function PreviewState({ status }: { status: 'loading' | 'error' }) {
  const state: Loadable<never> =
    status === 'loading' ? { status } : { status, onRetry: () => undefined };
  return <MatchCentreView state={state} />;
}

export function PreviewMatches() {
  return <MatchesView state={{ status: 'ready', data: sampleMatches }} />;
}

export function PreviewMatchDetails() {
  const { matchId } = useParams();
  const isSample = matchId === sampleDetail.summary.id;
  return <MatchDetailsView state={{ status: 'ready', data: isSample ? sampleDetail : null }} />;
}

export function PreviewPredictions() {
  const [calls, setCalls] = useState(sampleCalls);

  const setState = (over: OverRef, state: PredictionState) =>
    setCalls((current) => ({
      ...current,
      questions: current.questions.map((entry) =>
        isSameOver(entry.question.over, over) ? { ...entry, state } : entry,
      ),
    }));

  return (
    <PredictionsView
      calls={{ status: 'ready', data: calls }}
      leaderboard={{ status: 'ready', data: sampleLeaderboard }}
      onSubmit={(over, bucket) => {
        setState(over, { status: 'submitting', bucket });
        setTimeout(() => setState(over, { status: 'submitted', bucket }), REPLY_DELAY);
      }}
    />
  );
}

export function PreviewAsk() {
  const [exchanges, setExchanges] = useState<Exchange[]>(sampleExchanges);

  return (
    <AskView
      exchanges={exchanges}
      helperText="A design preview: new questions get a placeholder answer."
      suggestions={['What is the current score?', 'Who is the top scorer?']}
      onAsk={(question) => {
        const id = crypto.randomUUID();
        setExchanges((current) => [...current, { id, question, state: { status: 'asking' } }]);
        setTimeout(
          () =>
            setExchanges((current) =>
              current.map((exchange) =>
                exchange.id === id
                  ? {
                      ...exchange,
                      state: {
                        status: 'answered',
                        text: 'This is a design preview, so there is no assistant to answer new questions.',
                        answeredAt: new Date().toISOString(),
                      },
                    }
                  : exchange,
              ),
            ),
          REPLY_DELAY,
        );
      }}
    />
  );
}
