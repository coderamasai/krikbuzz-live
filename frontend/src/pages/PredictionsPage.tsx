import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Typography from '@mui/material/Typography';
import { PREDICTION_POINTS, RUNS_BUCKETS, type OverRef, type RunsBucket } from '@krikbuzz/shared';
import { CalendarClock, ListChecks, Medal, ShieldCheck } from 'lucide-react';
import { Fragment, type ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import { EmptyState } from '../components/EmptyState';
import { ErrorState } from '../components/ErrorState';
import { toLoadable, type Loadable } from '../components/loadable';
import { LoadingSkeleton } from '../components/LoadingSkeleton';
import { OutdatedNotice } from '../components/OutdatedNotice';
import { PageContainer } from '../components/PageContainer';
import { PageHeader } from '../components/PageHeader';
import { Section } from '../components/Section';
import { ConnectionStatus } from '../features/matches/ConnectionStatus';
import { MatchCard } from '../features/matches/MatchCard';
import type { MatchSummary } from '../features/matches/types';
import type { Connection } from '../features/matches/useLiveFeeds';
import { useFeaturedMatch } from '../features/matches/useMatches';
import { LeaderboardTable } from '../features/predictions/LeaderboardTable';
import { LockedOverStrip } from '../features/predictions/LockedOverStrip';
import { OwnStanding } from '../features/predictions/OwnStanding';
import { overKey } from '../features/predictions/overs';
import { PredictionCard } from '../features/predictions/PredictionCard';
import { PredictionResults } from '../features/predictions/PredictionResults';
import { toCalls, toLeaderboard } from '../features/predictions/toCalls';
import type { Calls, LeaderboardData, PredictionResult } from '../features/predictions/types';
import { usePredictions } from '../features/predictions/usePredictions';
import { useSession } from '../features/session/useSession';
import { color, font } from '../theme/tokens';

/** Predictions for the match in `?match=`, or else for the one in play. */
export function PredictionsPage() {
  const [params] = useSearchParams();
  const featured = useFeaturedMatch();
  const asked = params.get('match');
  const matchId = asked ?? featured.data;

  if (matchId) return <MatchPredictions key={matchId} matchId={matchId} />;
  return <PredictionsView calls={toLoadable(featured, () => null)} />;
}

function MatchPredictions({ matchId }: { matchId: string }) {
  const session = useSession();
  const user = session.status === 'signedIn' ? session.user : null;
  const fan = user?.role === 'fan' ? user : null;
  const { match, own, leaderboard, submissions, submit, showMore } = usePredictions(matchId, fan);

  const isWaiting = session.status === 'unconfirmed' || (fan !== null && !own.data);

  let calls: Loadable<Calls | null>;
  if (match.data && isWaiting) {
    // Without their own predictions, fans would be asked to call an over again.
    calls = toLoadable({ ...own, data: undefined }, () => null);
  } else {
    calls = toLoadable(
      { ...match, isRefetchError: match.isRefetchError || own.isRefetchError },
      (data) =>
        data &&
        toCalls({
          match: data.match,
          summary: data.detail.summary,
          audience: fan ? 'fan' : user ? 'admin' : 'guest',
          own: fan ? own.data : undefined,
          submissions,
        }),
    );
  }

  return (
    <PredictionsView
      calls={calls}
      leaderboard={
        match.data === null
          ? undefined
          : toLoadable(leaderboard, (data) => toLeaderboard(data, fan, own.data))
      }
      connection={match.connection}
      onSubmit={(over, bucket) => submit({ ...over, bucket })}
      onShowMore={showMore}
    />
  );
}

interface PredictionsViewProps {
  /** `null` means that there is no match to predict. */
  calls: Loadable<Calls | null>;
  /** Left out if there is no match. */
  leaderboard?: Loadable<LeaderboardData>;
  connection?: Connection | null;
  onSubmit?: (over: OverRef, bucket: RunsBucket) => void;
  onShowMore?: () => void;
}

export function PredictionsView(props: PredictionsViewProps) {
  const { calls, leaderboard, connection, onSubmit, onShowMore } = props;
  const data = calls.status === 'ready' ? calls.data : null;
  return (
    <PageContainer>
      <title>Predictions | Krikbuzz Live</title>
      <PageHeader
        title="Predictions"
        description="Read the game before it happens. Call the next over, then see how you rank."
        aside={connection && <ConnectionStatus connection={connection} />}
      />
      {/* On a small screen the leaderboard follows the calls, and the rest comes after it. */}
      <Box
        sx={{
          display: 'grid',
          gridTemplateColumns: { lg: 'minmax(0, 7fr) minmax(0, 5fr)' },
          gridTemplateRows: { lg: 'auto 1fr' },
          alignItems: 'start',
          columnGap: 8,
          rowGap: 6,
          '& > *': { minWidth: 0 },
        }}
      >
        <Section title="Your calls">
          {calls.status === 'loading' && (
            <LoadingSkeleton variant="rows" label="predictions" count={5} />
          )}
          {calls.status === 'error' && (
            <Box sx={{ pt: 2.5 }}>
              <ErrorState
                title="Predictions couldn’t be loaded"
                description="Check your connection and try again."
                onRetry={calls.onRetry}
              />
            </Box>
          )}
          {calls.status === 'ready' && !calls.data && (
            <EmptyState
              icon={CalendarClock}
              title="No match to predict"
              description="Calls open here as soon as there is a match."
            />
          )}
          {calls.status === 'ready' && calls.data && (
            <OpenCalls calls={calls.data} isOutdated={calls.isOutdated} onSubmit={onSubmit} />
          )}
        </Section>

        {leaderboard && (
          <Box sx={{ gridRow: { lg: '1 / span 2' }, gridColumn: { lg: 2 } }}>
            <Section title="Leaderboard">
              <Ranking state={leaderboard} onShowMore={onShowMore} />
            </Section>
          </Box>
        )}

        <Box sx={{ display: 'grid', gap: 6 }}>
          {data?.audience === 'fan' && <OwnResults results={data.results} />}
          <HowItWorks />
        </Box>
      </Box>
    </PageContainer>
  );
}

interface OpenCallsProps extends Pick<PredictionsViewProps, 'onSubmit'> {
  calls: Calls;
  isOutdated?: boolean;
}

function OpenCalls({ calls, isOutdated, onSubmit }: OpenCallsProps) {
  const { match, audience, startsAgain, locked, questions } = calls;
  return (
    <>
      <Box sx={{ borderBottom: 1, borderColor: 'divider' }}>
        <MatchCard match={match} to={`/matches/${match.id}`} variant="row" />
      </Box>
      {isOutdated && (
        <Box sx={{ pt: 2.5 }}>
          <OutdatedNotice />
        </Box>
      )}
      {audience === 'admin' ? (
        <EmptyState
          icon={ShieldCheck}
          title="Calls are for fans"
          description="Administrators start and pause this match, so they can’t predict it."
        />
      ) : (
        <Box sx={{ display: 'grid', gap: 2.5, pt: 2.5 }}>
          {locked && <LockedOverStrip over={locked} />}
          {match.status === 'completed' && questions.length > 0 && (
            <Typography variant="body2" sx={{ color: 'text.secondary' }}>
              This game is over. The next one starts with the next ball, and its first overs are
              open.
            </Typography>
          )}
          {questions.map(({ question, state }) => (
            <PredictionCard
              key={overKey(question.over)}
              question={question}
              state={state}
              onSubmit={(bucket) => onSubmit?.(question.over, bucket)}
            />
          ))}
          {questions.length === 0 && !locked && (
            <EmptyState icon={CalendarClock} {...describeClosed(match)} />
          )}
          {questions.length === 0 && locked && (
            <Typography variant="body2" sx={{ color: 'text.secondary' }}>
              {startsAgain
                ? 'This is the last over of the game. Calls for the next one open as soon as it ends.'
                : 'This is the last over of the match.'}
            </Typography>
          )}
        </Box>
      )}
    </>
  );
}

const describeClosed = ({ status }: MatchSummary) =>
  status === 'completed'
    ? {
        title: 'This match is over',
        description: 'It won’t be played again, so there are no more overs to call.',
      }
    : {
        title: 'No calls for this match',
        description: 'Only matches with a set number of overs can be predicted.',
      };

function Ranking({
  state,
  onShowMore,
}: {
  state: Loadable<LeaderboardData>;
  onShowMore?: () => void;
}) {
  if (state.status === 'loading') {
    return <LoadingSkeleton variant="rows" label="the leaderboard" count={5} />;
  }
  if (state.status === 'error') {
    return (
      <Box sx={{ pt: 2.5 }}>
        <ErrorState
          title="The leaderboard couldn’t be loaded"
          description="Your calls still count. Try again in a moment."
          onRetry={state.onRetry}
        />
      </Box>
    );
  }
  const { total, rows, own } = state.data;
  if (total === 0) {
    return (
      <EmptyState
        icon={Medal}
        title="No scores yet"
        description="The ranking starts when the first called over is complete."
      />
    );
  }
  return (
    <>
      <OwnStanding own={own} total={total} />
      <LeaderboardTable rows={rows} own={own} />
      {rows.length < total && (
        <Box
          sx={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 2,
            pt: 2,
            borderTop: `1px solid ${color.line}`,
          }}
        >
          <Typography variant="body2" sx={{ color: 'text.secondary' }}>
            The top {rows.length} of {total} players
          </Typography>
          {onShowMore && (
            <Button variant="outlined" onClick={onShowMore}>
              Show more
            </Button>
          )}
        </Box>
      )}
    </>
  );
}

function OwnResults({ results }: { results: PredictionResult[] }) {
  return (
    <Section title="Your results">
      {results.length === 0 && (
        <EmptyState
          icon={ListChecks}
          title="No results yet"
          description="Each call is scored as soon as its over is complete."
        />
      )}
      <PredictionResults results={results} />
    </Section>
  );
}

const { exact, adjacent } = PREDICTION_POINTS;
const STEPS: { title: string; description: ReactNode }[] = [
  {
    title: 'Pick a range',
    description: (
      <>
        Say how many runs an over will bring:{' '}
        {RUNS_BUCKETS.map((bucket, index) => (
          <Fragment key={bucket}>
            {index > 0 && ', '}
            <Box component="span" sx={{ whiteSpace: 'nowrap' }}>
              {bucket}
            </Box>
          </Fragment>
        ))}
        . Every run counts, extras too.
      </>
    ),
  },
  {
    title: 'It locks',
    description:
      'A call can’t be changed, and calls close with the first ball of the over, even if that is a wide.',
  },
  {
    title: 'It scores',
    description: `When the over is complete, the right range earns ${exact} points and the one next to it ${adjacent}. If the innings ends before that, the call isn’t counted.`,
  },
  {
    title: 'You climb',
    description: 'Points add up over every game of this match. Equal points share a rank.',
  },
];

function HowItWorks() {
  return (
    <Section title="How it works">
      <Box component="ol" sx={{ listStyle: 'none', m: 0, p: 0 }}>
        {STEPS.map(({ title, description }, index) => (
          <Box
            component="li"
            key={title}
            sx={{ display: 'grid', gridTemplateColumns: '36px minmax(0, 1fr)', gap: 1, pt: 2.5 }}
          >
            <Box
              component="span"
              aria-hidden
              sx={{ fontFamily: font.display, fontWeight: 760, color: 'primary.main' }}
            >
              {index + 1}
            </Box>
            <Box>
              <Typography variant="h3">{title}</Typography>
              <Typography variant="body2" sx={{ mt: 0.25, color: 'text.secondary' }}>
                {description}
              </Typography>
            </Box>
          </Box>
        ))}
      </Box>
    </Section>
  );
}
