import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Typography from '@mui/material/Typography';
import { ArrowRight, CalendarClock, Trophy, type LucideIcon } from 'lucide-react';
import { Link } from 'react-router';
import { EmptyState } from '../components/EmptyState';
import { ErrorState } from '../components/ErrorState';
import { FieldPlan } from '../components/FieldPlan';
import { toLoadable, type Loadable } from '../components/loadable';
import { LoadingSkeleton } from '../components/LoadingSkeleton';
import { OutdatedNotice } from '../components/OutdatedNotice';
import { PageContainer } from '../components/PageContainer';
import { Section } from '../components/Section';
import { Tagline } from '../components/Tagline';
import { FORMAT_LABEL } from '../features/matches/format';
import { MatchCard } from '../features/matches/MatchCard';
import { MatchHero } from '../features/matches/MatchHero';
import { MATCH_FORMATS, type MatchFormat, type MatchSummary } from '../features/matches/types';
import type { Connection } from '../features/matches/useLiveFeeds';
import { useMatches } from '../features/matches/useMatches';
import type { OfflineScorecard as SavedCard } from '../features/offline/offlineScorecards';
import { OfflineScorecard } from '../features/offline/OfflineScorecard';
import { useOfflineScorecard } from '../features/offline/useOfflineScorecard';
import { useOnlineStatus } from '../features/offline/useOnlineStatus';
import { color, motion, radius } from '../theme/tokens';

export interface MatchCentreData {
  featured: MatchSummary | null;
  upcoming: MatchSummary[];
  results: MatchSummary[];
}

export function MatchCentrePage() {
  const query = useMatches();
  const isOnline = useOnlineStatus();
  const savedCard = useOfflineScorecard();
  const state = toLoadable(query, toMatchCentre);
  return (
    <MatchCentreView
      // Offline, the matches in memory are the last ones known: they are not live.
      state={state.status === 'ready' && !isOnline ? { ...state, isOutdated: true } : state}
      connection={query.connection}
      offline={{ isOnline, savedCard }}
    />
  );
}

function toMatchCentre(matches: MatchSummary[]): MatchCentreData {
  const withStatus = (status: MatchSummary['status']) =>
    matches.filter((match) => match.status === status);
  const live = withStatus('live');
  return {
    // A paused match gives way to one that is being played.
    featured: live.find(({ isPaused }) => !isPaused) ?? live[0] ?? null,
    upcoming: withStatus('upcoming'),
    results: withStatus('completed'),
  };
}

interface MatchCentreViewProps {
  state: Loadable<MatchCentreData>;
  connection?: Connection | null;
  /**
   * Whether the browser is online, and the score that this device saved last. Offline, or when
   * the matches cannot be loaded, the saved score is shown, marked as such.
   */
  offline?: { isOnline: boolean; savedCard: SavedCard | null };
}

export function MatchCentreView({ state, connection, offline }: MatchCentreViewProps) {
  const data = state.status === 'ready' ? state.data : null;
  const featured = data?.featured ?? null;
  const isOffline = offline?.isOnline === false;
  const savedCard =
    state.status !== 'ready' && (isOffline || state.status === 'error') ? offline?.savedCard : null;

  return (
    <>
      <title>Match centre | Krikbuzz Live</title>
      <MatchHero
        title="Match centre"
        match={featured}
        connection={connection}
        to={featured ? `/matches/${featured.id}` : undefined}
        isOutdated={state.status === 'ready' && state.isOutdated}
        fallback={state.status === 'loading' && !isOffline ? <LoadingHero /> : <Introduction />}
      />
      <PageContainer>
        <Box sx={{ display: 'grid', gap: { xs: 6, md: 9 }, pt: { xs: 5, md: 7 } }}>
          {state.status === 'ready' && state.isOutdated && <OutdatedNotice />}
          {savedCard && <OfflineScorecard card={savedCard} />}
          {state.status === 'error' && (
            <ErrorState
              title="Matches couldn’t be loaded"
              description="Check your connection and try again."
              onRetry={state.onRetry}
            />
          )}
          {state.status !== 'error' && (
            <Box
              sx={{
                display: 'grid',
                gridTemplateColumns: { md: 'repeat(2, minmax(0, 1fr))' },
                gap: { xs: 6, md: 7 },
              }}
            >
              <MatchList
                title="Upcoming fixtures"
                matches={data?.upcoming}
                status="upcoming"
                icon={CalendarClock}
                emptyTitle="No fixtures yet"
                emptyDescription="Scheduled matches will be listed here with their start times."
              />
              <MatchList
                title="Recent results"
                matches={data?.results}
                status="completed"
                icon={Trophy}
                emptyTitle="No results yet"
                emptyDescription="Completed matches will be listed here with their final scores."
              />
            </Box>
          )}
          <Discovery />
        </Box>
      </PageContainer>
    </>
  );
}

function HeroTitle() {
  return (
    <Typography component="h1" variant="h3" sx={{ mb: 2, color: 'text.secondary' }}>
      Match centre
    </Typography>
  );
}

function LoadingHero() {
  return (
    <>
      <HeroTitle />
      <LoadingSkeleton variant="hero" label="the featured match" />
    </>
  );
}

function Introduction() {
  return (
    <Box sx={{ maxWidth: 680 }}>
      <HeroTitle />
      <Tagline />
      <Typography sx={{ mt: 3, maxWidth: '46ch', fontSize: { md: '1.125rem' } }}>
        Live scores, predictions and answers in one place. When a match is in play, it takes over
        this space.
      </Typography>
      <Button
        component={Link}
        to="/matches"
        variant="contained"
        size="large"
        endIcon={<ArrowRight size={20} />}
        sx={{ mt: 4 }}
      >
        Browse matches
      </Button>
    </Box>
  );
}

interface MatchListProps {
  title: string;
  /** Undefined while loading. */
  matches: MatchSummary[] | undefined;
  /** The tab that lists all of them. */
  status: 'upcoming' | 'completed';
  icon: LucideIcon;
  emptyTitle: string;
  emptyDescription: string;
}

function MatchList({ title, matches, status, icon, emptyTitle, emptyDescription }: MatchListProps) {
  return (
    <Section
      title={title}
      aside={
        matches &&
        matches.length > 0 && (
          <Typography
            component={Link}
            to={`/matches?status=${status}`}
            variant="body2"
            aria-label={`See all ${title.toLowerCase()}`}
            sx={{ py: 0.5, color: 'primary.main', fontWeight: 600, textDecoration: 'none' }}
          >
            See all
          </Typography>
        )
      }
    >
      {matches === undefined && <LoadingSkeleton variant="rows" label={title.toLowerCase()} />}
      {matches?.length === 0 && (
        <EmptyState icon={icon} title={emptyTitle} description={emptyDescription} />
      )}
      {matches && matches.length > 0 && (
        <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0 }}>
          {matches.map((match) => (
            <Box
              component="li"
              key={match.id}
              sx={{ '& + &': { borderTop: 1, borderColor: 'divider' } }}
            >
              <MatchCard variant="row" match={match} to={`/matches/${match.id}`} />
            </Box>
          ))}
        </Box>
      )}
    </Section>
  );
}

const FORMAT_SUMMARY: Record<MatchFormat, string> = {
  t20: '20 overs a side',
  odi: '50 overs a side',
  test: 'Two innings each, up to five days',
};

/** Ways into the match list. */
function Discovery() {
  return (
    <Box
      sx={{
        display: 'grid',
        gridTemplateColumns: {
          md: 'minmax(0, 5fr) minmax(0, 7fr)',
          lg: 'minmax(0, 4fr) 260px minmax(0, 6fr)',
        },
        alignItems: 'center',
        gap: { xs: 3, md: 6 },
        p: { xs: 2.5, sm: 4, md: 6 },
        borderRadius: radius.surface,
        bgcolor: 'background.paper',
      }}
    >
      <Box>
        <Typography variant="h1" component="h2">
          Pick your format
        </Typography>
        <Typography sx={{ mt: 1.5, maxWidth: '36ch', color: 'text.secondary' }}>
          An evening of sixes or five days of patience. Start with the cricket you follow.
        </Typography>
      </Box>
      <FieldPlan sx={{ display: { xs: 'none', lg: 'block' }, width: '100%', opacity: 0.7 }} />
      <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0 }}>
        {[...MATCH_FORMATS].reverse().map((format) => (
          <Box
            component="li"
            key={format}
            sx={{ '& + &': { borderTop: `1px solid ${color.lineStrong}` } }}
          >
            <Box
              component={Link}
              to={`/matches?status=upcoming&format=${format}`}
              sx={{
                display: 'grid',
                gridTemplateColumns: {
                  xs: '92px minmax(0, 1fr) auto',
                  md: '156px minmax(0, 1fr) auto',
                },
                alignItems: 'center',
                gap: 2,
                py: 2.25,
                color: 'text.primary',
                textDecoration: 'none',
                '& svg': { transition: `transform ${motion.gentle}` },
                '&:hover': { color: color.lime },
                '&:hover svg': { transform: 'translateX(6px)' },
              }}
            >
              <Typography component="span" variant="h1">
                {FORMAT_LABEL[format]}
              </Typography>
              <Typography component="span" variant="body2" sx={{ color: 'text.secondary' }}>
                {FORMAT_SUMMARY[format]}
              </Typography>
              <ArrowRight size={24} strokeWidth={1.75} aria-hidden />
            </Box>
          </Box>
        ))}
      </Box>
    </Box>
  );
}
