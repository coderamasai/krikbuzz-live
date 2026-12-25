import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import MuiLink from '@mui/material/Link';
import Typography from '@mui/material/Typography';
import useMediaQuery from '@mui/material/useMediaQuery';
import { ArrowLeft, CalendarClock, WifiOff } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Link, useParams } from 'react-router';
import { EmptyState } from '../components/EmptyState';
import { ErrorState } from '../components/ErrorState';
import { toLoadable, type Loadable } from '../components/loadable';
import { LoadingSkeleton } from '../components/LoadingSkeleton';
import { MessagePage } from '../components/MessagePage';
import { OutdatedNotice } from '../components/OutdatedNotice';
import { PageContainer } from '../components/PageContainer';
import { PageHeader } from '../components/PageHeader';
import { Section } from '../components/Section';
import { StatCard } from '../components/StatCard';
import { ChatDock, DOCKED_WIDTH } from '../features/chat/ChatDock';
import { ChatPanel } from '../features/chat/ChatPanel';
import { ChatScoreline } from '../features/chat/ChatScoreline';
import { toChatView } from '../features/chat/toChatView';
import { useMatchChat } from '../features/chat/useMatchChat';
import { useUnread } from '../features/chat/useUnread';
import { lineOf, type AiLine } from '../features/commentary/aiLines';
import { useAiCommentary, useAiCommentaryFeed } from '../features/commentary/useAiCommentary';
import { Commentary } from '../features/matches/Commentary';
import { formatRate, plural } from '../features/matches/format';
import { MatchHero } from '../features/matches/MatchHero';
import { OverTimeline } from '../features/matches/OverTimeline';
import { BattingTable, BowlingTable } from '../features/matches/PlayerTables';
import { RunsPerOver } from '../features/matches/RunsPerOver';
import { SimulationPanel } from '../features/matches/SimulationPanel';
import type {
  InningsCard,
  InningsScore,
  MatchDetail,
  MatchSummary,
} from '../features/matches/types';
import type { Connection } from '../features/matches/useLiveFeeds';
import type { OfflineScorecard as SavedCard } from '../features/offline/offlineScorecards';
import { OfflineScorecard } from '../features/offline/OfflineScorecard';
import { useOfflineScorecard } from '../features/offline/useOfflineScorecard';
import { useOnlineStatus } from '../features/offline/useOnlineStatus';
import { InningsSummaries } from '../features/summaries/InningsSummaries';
import { closedInnings, toSummaryCards } from '../features/summaries/summaryCards';
import {
  useInningsSummaries,
  useInningsSummaryFeed,
} from '../features/summaries/useInningsSummaries';

export function MatchDetailsPage() {
  const { matchId = '' } = useParams();
  const [isChatOpen, setChatOpen] = useState(false);
  // One live connection brings the balls, the chat, the AI commentary and innings summaries.
  const commentaryFeed = useAiCommentaryFeed(matchId);
  const summaryFeed = useInningsSummaryFeed(matchId);
  const chat = useMatchChat(matchId, isChatOpen, {
    commentary: commentaryFeed,
    summaries: summaryFeed,
  });
  const query = chat.match;
  const apiMatch = query.data?.match;
  const summaryQueries = useInningsSummaries(
    matchId,
    apiMatch ? closedInnings(apiMatch).map(({ id }) => id) : [],
    query.connection,
  );
  const aiLines = useAiCommentary(
    matchId,
    query.data?.match.firstSequence ?? null,
    query.connection,
    !!query.data,
  ).data;
  const simulation = query.data?.simulation;
  const detail = query.data?.detail;
  const isWide = useMediaQuery((theme) => theme.breakpoints.up('lg'), { noSsr: true });
  const unread = useUnread(chat.chat.data, isChatOpen, chat.userId);
  const isDocked = isWide && isChatOpen;
  const isOnline = useOnlineStatus();
  const savedCard = useOfflineScorecard(matchId);
  const state = toLoadable(query, (data) => data && data.detail);

  return (
    <MatchDetailsView
      // Offline, the scores in memory are the last ones known: they are not live.
      state={state.status === 'ready' && !isOnline ? { ...state, isOutdated: true } : state}
      offline={{ isOnline, savedCard }}
      // The scores of a match that is over do not change, even while its chat is followed.
      connection={query.data?.isFollowed ? query.connection : null}
      about={simulation && <SimulationPanel matchId={matchId} simulation={simulation} />}
      aiLineOf={(sequence) => lineOf(aiLines, sequence)}
      summaries={apiMatch && <InningsSummaries cards={toSummaryCards(apiMatch, summaryQueries)} />}
      isChatDocked={isDocked}
      chat={
        detail && (
          <ChatDock
            isOpen={isChatOpen}
            onOpen={() => setChatOpen(true)}
            onClose={() => setChatOpen(false)}
            isDocked={isWide}
            unread={unread}
          >
            {(headingRef) => (
              <ChatPanel
                headingRef={headingRef}
                state={toLoadable(chat.chat, (log) =>
                  toChatView(log, chat.userId, {
                    isLoading: chat.isLoadingEarlier,
                    hasFailed: chat.hasEarlierFailed,
                  }),
                )}
                connection={query.connection}
                scoreline={<ChatScoreline detail={detail} />}
                onLoadEarlier={chat.loadEarlier}
                onClose={() => setChatOpen(false)}
                composer={{
                  audience: chat.audience,
                  draft: chat.draft,
                  onDraftChange: chat.changeDraft,
                  onSend: chat.send,
                  isSending: chat.isSending,
                  problem: chat.problem,
                }}
              />
            )}
          </ChatDock>
        )
      }
    />
  );
}

interface MatchDetailsViewProps {
  /** `null` means that there is no such match. */
  state: Loadable<MatchDetail | null>;
  /** A notice about the match, right under its score. */
  about?: ReactNode;
  connection?: Connection | null;
  /** The fan chat: a button that opens it, and the chat itself. */
  chat?: ReactNode;
  /** The chat is open beside the page, which then makes room for it. */
  isChatDocked?: boolean;
  /** The AI commentary of a ball, shown with the scorer's own. */
  aiLineOf?: (sequence: number) => AiLine | null;
  /** The AI summaries of the innings that are over, above the scorecard. */
  summaries?: ReactNode;
  /**
   * Whether the browser is online, and the score of this match that this device saved last.
   * Offline, or when the match cannot be loaded, the saved score is shown, marked as such.
   */
  offline?: { isOnline: boolean; savedCard: SavedCard | null };
}

export function MatchDetailsView({
  state,
  about,
  connection,
  chat,
  isChatDocked = false,
  aiLineOf,
  summaries,
  offline,
}: MatchDetailsViewProps) {
  if (state.status === 'ready') {
    if (!state.data) return <NoMatch />;
    return (
      <Box
        sx={
          isChatDocked
            ? {
                display: 'grid',
                gridTemplateColumns: `minmax(0, 1fr) ${DOCKED_WIDTH}px`,
                alignItems: 'start',
              }
            : undefined
        }
      >
        <Box sx={{ minWidth: 0 }}>
          <Scorecard
            detail={state.data}
            connection={connection}
            isChatDocked={isChatDocked}
            aiLineOf={aiLineOf}
            summaries={summaries}
            isOutdated={state.isOutdated}
            notices={
              <>
                {about}
                {state.isOutdated && (
                  <Box sx={{ mt: { xs: 3, md: 4 } }}>
                    <OutdatedNotice />
                  </Box>
                )}
              </>
            }
          />
        </Box>
        {chat}
      </Box>
    );
  }

  // Offline, requests wait for the network: the saved score is shown meanwhile.
  const showSaved = offline && (!offline.isOnline || state.status === 'error');
  return (
    <PageContainer>
      <title>Match | Krikbuzz Live</title>
      <PageHeader title="Match" />
      <Box sx={{ display: 'grid', gap: 3 }}>
        {state.status === 'error' && (
          <ErrorState
            title="This match couldn’t be loaded"
            description={
              showSaved && offline.savedCard
                ? 'Showing the last score this device saved. Check your connection and try again.'
                : 'Check your connection and try again.'
            }
            onRetry={state.onRetry}
          />
        )}
        {showSaved && offline.savedCard && <OfflineScorecard card={offline.savedCard} />}
        {showSaved && !offline.savedCard && !offline.isOnline && <NoSavedScore />}
        {state.status === 'loading' && !showSaved && (
          <LoadingSkeleton variant="rows" label="the scorecard" count={6} />
        )}
      </Box>
    </PageContainer>
  );
}

function NoSavedScore() {
  return (
    <EmptyState
      variant="page"
      icon={WifiOff}
      title="No saved score for this match"
      description="This device hasn’t saved a score for this match yet. It will load when you’re back online."
    />
  );
}

function NoMatch() {
  return (
    <>
      <title>Match not available | Krikbuzz Live</title>
      <MessagePage
        title="Match not available"
        description="There is no match at this address. It may have been mistyped, or the match may have been removed."
        action={
          <Button
            component={Link}
            to="/matches"
            variant="contained"
            startIcon={<ArrowLeft size={18} />}
          >
            Back to matches
          </Button>
        }
      />
    </>
  );
}

interface ScorecardProps extends Pick<
  MatchDetailsViewProps,
  'connection' | 'aiLineOf' | 'summaries'
> {
  detail: MatchDetail;
  notices: ReactNode;
  isChatDocked: boolean;
  isOutdated?: boolean;
}

function Scorecard({
  detail,
  notices,
  connection,
  isChatDocked,
  aiLineOf,
  summaries,
  isOutdated,
}: ScorecardProps) {
  const { summary, innings } = detail;
  const [home, away] = summary.sides;
  const title = `${home.team.name} v ${away.team.name}`;

  return (
    <>
      <title>{`${title} | Krikbuzz Live`}</title>
      <MatchHero title={title} match={summary} connection={connection} isOutdated={isOutdated} />
      <PageContainer>
        {notices}
        {innings ? (
          <Innings
            summary={summary}
            innings={innings}
            isChatDocked={isChatDocked}
            aiLineOf={aiLineOf}
            summaries={summaries}
          />
        ) : (
          <EmptyState
            variant="page"
            icon={CalendarClock}
            title="Waiting for the first ball"
            description="The scorecard, the overs and the commentary will start here with the match."
          />
        )}
      </PageContainer>
    </>
  );
}

interface InningsProps extends Pick<MatchDetailsViewProps, 'aiLineOf' | 'summaries'> {
  summary: MatchSummary;
  innings: InningsCard;
  isChatDocked: boolean;
}

function Innings({ summary, innings, isChatDocked, aiLineOf, summaries }: InningsProps) {
  const { battingSide, batting, bowling, extras, recentOvers, runsPerOver, commentary } = innings;
  const battingTeam = summary.sides[battingSide].team;
  const bowlingTeam = summary.sides[battingSide === 0 ? 1 : 0].team;
  const score = summary.sides[battingSide].innings.at(-1);

  return (
    <>
      {score && <InningsStats innings={innings} score={score} />}
      {summaries}
      <Box
        sx={{
          display: 'grid',
          // With the chat beside it, the page has two columns only on the widest screens.
          gridTemplateColumns: { [isChatDocked ? 'xl' : 'lg']: 'minmax(0, 7fr) minmax(0, 5fr)' },
          alignItems: 'start',
          columnGap: 8,
          rowGap: { xs: 6, md: 7 },
        }}
      >
        <Box sx={{ display: 'grid', gap: { xs: 6, md: 7 }, minWidth: 0 }}>
          <Section title={`${battingTeam.name} batting`}>
            <BattingTable rows={batting} />
            <Typography variant="body2" sx={{ pt: 1.5, color: 'text.secondary' }}>
              Extras: {extras}
            </Typography>
          </Section>
          <Section title={`${bowlingTeam.name} bowling`}>
            <BowlingTable rows={bowling} />
          </Section>
        </Box>
        <Box sx={{ display: 'grid', gap: { xs: 6, md: 7 }, minWidth: 0 }}>
          <Section
            title="Latest overs"
            aside={
              summary.status === 'live' && (
                <MuiLink
                  component={Link}
                  to={`/predictions?match=${encodeURIComponent(summary.id)}`}
                  variant="body2"
                  sx={{ fontWeight: 600 }}
                >
                  Call the next over
                </MuiLink>
              )
            }
          >
            <OverTimeline overs={recentOvers} />
          </Section>
          <Section title="Runs per over">
            <RunsPerOver overs={runsPerOver} />
          </Section>
          <Section
            title="Commentary"
            aside={
              <MuiLink
                component={Link}
                to={`/ask?match=${encodeURIComponent(summary.id)}`}
                variant="body2"
                sx={{ fontWeight: 600 }}
              >
                Ask the Match
              </MuiLink>
            }
          >
            <Commentary entries={commentary} aiLineOf={aiLineOf} />
          </Section>
        </Box>
      </Box>
    </>
  );
}

function InningsStats({ innings, score }: { innings: InningsCard; score: InningsScore }) {
  const { target, ballsRemaining, partnership } = innings;
  const runsNeeded = target === undefined ? undefined : target - score.runs;
  const isChasing = runsNeeded !== undefined && ballsRemaining !== undefined;

  return (
    <Box
      component="dl"
      aria-label="Innings at a glance"
      sx={{
        display: 'grid',
        gridTemplateColumns: { xs: 'repeat(2, minmax(0, 1fr))', md: 'repeat(4, minmax(0, 1fr))' },
        gap: 3,
        m: 0,
        py: { xs: 4, md: 5 },
      }}
    >
      {isChasing && (
        <StatCard
          label="To win"
          value={plural(runsNeeded, 'run')}
          detail={`from ${plural(ballsRemaining, 'ball')}`}
        />
      )}
      {isChasing && (
        <StatCard
          label="Required rate"
          value={formatRate(runsNeeded, ballsRemaining)}
          detail="runs an over"
        />
      )}
      <StatCard
        label="Current rate"
        value={formatRate(score.runs, score.balls)}
        detail="runs an over"
      />
      <StatCard
        label="Partnership"
        value={plural(partnership.runs, 'run')}
        detail={`from ${plural(partnership.balls, 'ball')}`}
      />
    </Box>
  );
}
