import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import ButtonBase from '@mui/material/ButtonBase';
import MenuItem from '@mui/material/MenuItem';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { ArrowUpRight, Clock, ListChecks, LogIn, ScrollText, ShieldCheck } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router';
import { EmptyState } from '../components/EmptyState';
import { PageContainer } from '../components/PageContainer';
import { PageHeader } from '../components/PageHeader';
import { Section } from '../components/Section';
import { AnswerCard } from '../features/ask/AnswerCard';
import { AskComposer } from '../features/ask/AskComposer';
import { suggestionsFor } from '../features/ask/suggestions';
import type { Exchange } from '../features/ask/types';
import { useAskTheMatch } from '../features/ask/useAskTheMatch';
import { useSecondsUntil } from '../features/ask/useSecondsUntil';
import type { MatchSummary } from '../features/matches/types';
import { useFeaturedMatch, useMatch, useMatchesGlance } from '../features/matches/useMatches';
import { useSession } from '../features/session/useSession';
import { color, radius } from '../theme/tokens';

const SOURCES = [
  {
    Icon: ScrollText,
    title: 'Ball by ball',
    text: 'Every delivery of the match, as it was recorded.',
  },
  {
    Icon: ListChecks,
    title: 'Scorecards',
    text: 'Scores, rates and leaders are worked out by the app, never by the AI.',
  },
  {
    Icon: ShieldCheck,
    title: 'Nothing else',
    text: 'If the match data doesn’t hold the answer, the assistant says so instead of guessing.',
  },
];

const STATUS_LABEL = { live: 'Live', upcoming: 'Upcoming', completed: 'Completed' } as const;
const titleOf = ({ sides: [home, away] }: MatchSummary) => `${home.team.name} v ${away.team.name}`;

/** Asks about the match in the address, or else the one in play. */
export function AskPage() {
  const [params, setParams] = useSearchParams();
  const matches = useMatchesGlance();
  const featured = useFeaturedMatch().data;
  const matchId = params.get('match') ?? featured ?? null;
  const picker = matches && matches.length > 1 && matchId && (
    <MatchPicker
      matches={matches}
      value={matchId}
      onChange={(id) => setParams({ match: id }, { replace: true })}
    />
  );

  if (!matchId) {
    return (
      <AskView
        exchanges={[]}
        suggestions={[]}
        helperText="There is no match to ask about yet."
        empty={featured === null}
      />
    );
  }
  // Each match has a conversation of its own.
  return <AskAboutMatch key={matchId} matchId={matchId} picker={picker || undefined} />;
}

function AskAboutMatch({ matchId, picker }: { matchId: string; picker?: ReactNode }) {
  const session = useSession();
  const match = useMatch(matchId);
  const conversation = useAskTheMatch(matchId);
  const { problem } = conversation;
  const isRateLimited = problem?.kind === 'rateLimited';
  const secondsLeft = useSecondsUntil(
    isRateLimited ? problem.retryAt : null,
    isRateLimited ? problem.seconds : 0,
  );
  const detail = match.data?.detail;
  const isSignedIn = session.status === 'signedIn';
  const isWaiting = conversation.isAsking || secondsLeft > 0;

  let helperText = 'Answers come from this match’s recorded data only.';
  if (session.status === 'signedOut') helperText = 'Log in to ask questions about the match.';
  else if (match.data === null) helperText = 'This match is not available.';
  else if (secondsLeft > 0) helperText = `You can ask again in ${secondsLeft} s.`;

  return (
    <AskView
      exchanges={conversation.exchanges}
      onAsk={isSignedIn && match.data !== null ? conversation.ask : undefined}
      isWaiting={isWaiting}
      helperText={helperText}
      suggestions={suggestionsFor(detail)}
      picker={picker}
      about={detail ? <MatchLine summary={detail.summary} /> : undefined}
      notice={
        session.status === 'signedOut' ? (
          <SignInNotice />
        ) : problem?.kind === 'rateLimited' && secondsLeft > 0 ? (
          <Notice>{problem.message}</Notice>
        ) : undefined
      }
      onClear={conversation.exchanges.length > 0 ? conversation.clear : undefined}
    />
  );
}

interface AskViewProps {
  exchanges: Exchange[];
  /**
   * Leave out when questions cannot be asked.
   * @param again the id of a failed question that is asked again
   */
  onAsk?: (question: string, again?: string) => void;
  /** An answer is on its way, or it is too soon to ask again. */
  isWaiting?: boolean;
  helperText: string;
  /** Questions that the match data can answer. */
  suggestions: string[];
  /** Chooses the match, when there is more than one. */
  picker?: ReactNode;
  /** The match that questions are about. */
  about?: ReactNode;
  /** Why questions cannot be asked right now. */
  notice?: ReactNode;
  onClear?: () => void;
  /** There are no matches at all. */
  empty?: boolean;
}

export function AskView({
  exchanges,
  onAsk,
  isWaiting = false,
  helperText,
  suggestions,
  picker,
  about,
  notice,
  onClear,
  empty = false,
}: AskViewProps) {
  return (
    <PageContainer>
      <title>Ask the Match | Krikbuzz Live</title>
      <PageHeader
        title="Ask the Match"
        description="Put a question to the match and get an answer drawn from its own data."
      />
      <Box
        sx={{
          display: 'grid',
          gridTemplateColumns: { lg: 'minmax(0, 7fr) minmax(0, 4fr)' },
          alignItems: 'start',
          columnGap: 8,
          rowGap: 6,
        }}
      >
        <Box sx={{ display: 'grid', gap: 5, minWidth: 0 }}>
          {(picker || about) && (
            <Box sx={{ display: 'grid', gap: 2, minWidth: 0 }}>
              {picker}
              {about}
            </Box>
          )}
          {empty && (
            <EmptyState
              icon={Clock}
              title="No matches yet"
              description="Questions open here once a match is on the schedule."
            />
          )}
          {exchanges.length > 0 && (
            <Box sx={{ display: 'grid', gap: 2 }}>
              <Box role="log" aria-label="Conversation" sx={{ display: 'grid', gap: 5 }}>
                {exchanges.map((exchange) => (
                  <AnswerCard
                    key={exchange.id}
                    exchange={exchange}
                    onRetry={
                      exchange.state.status === 'failed' && onAsk && !isWaiting
                        ? () => onAsk(exchange.question, exchange.id)
                        : undefined
                    }
                  />
                ))}
              </Box>
              {onClear && (
                <Button
                  size="small"
                  onClick={onClear}
                  sx={{ justifySelf: 'start', color: 'text.secondary' }}
                >
                  Clear the conversation
                </Button>
              )}
            </Box>
          )}
          {notice}
          <AskComposer onAsk={onAsk} isWaiting={isWaiting} helperText={helperText} />
          {suggestions.length > 0 && (
            <Section title="Try asking">
              <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0 }}>
                {suggestions.map((suggestion) => (
                  <Box
                    component="li"
                    key={suggestion}
                    sx={{ '& + &': { borderTop: 1, borderColor: 'divider' } }}
                  >
                    {onAsk ? (
                      <ButtonBase
                        onClick={() => onAsk(suggestion)}
                        disabled={isWaiting}
                        sx={{
                          justifyContent: 'space-between',
                          gap: 2,
                          width: '100%',
                          py: 2,
                          typography: 'h3',
                          textAlign: 'left',
                          '&:hover': { color: color.lime },
                          '&.Mui-disabled': { color: 'text.secondary' },
                        }}
                      >
                        {suggestion}
                        <ArrowUpRight size={20} aria-hidden />
                      </ButtonBase>
                    ) : (
                      <Typography variant="h3" component="p" sx={{ py: 2 }}>
                        {suggestion}
                      </Typography>
                    )}
                  </Box>
                ))}
              </Box>
            </Section>
          )}
        </Box>
        <Section title="Where answers come from">
          <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0 }}>
            {SOURCES.map(({ Icon, title, text }) => (
              <Box
                component="li"
                key={title}
                sx={{
                  display: 'grid',
                  gridTemplateColumns: '36px minmax(0, 1fr)',
                  gap: 1,
                  pt: 2.5,
                }}
              >
                <Box sx={{ color: 'primary.main', lineHeight: 0, pt: 0.25 }}>
                  <Icon size={20} strokeWidth={1.75} aria-hidden />
                </Box>
                <Box>
                  <Typography variant="h3">{title}</Typography>
                  <Typography variant="body2" sx={{ mt: 0.25, color: 'text.secondary' }}>
                    {text}
                  </Typography>
                </Box>
              </Box>
            ))}
          </Box>
        </Section>
      </Box>
    </PageContainer>
  );
}

function MatchPicker(props: {
  matches: MatchSummary[];
  value: string;
  onChange: (matchId: string) => void;
}) {
  const { matches, value, onChange } = props;
  return (
    <TextField
      select
      id="ask-match"
      label="Match"
      value={matches.some(({ id }) => id === value) ? value : ''}
      onChange={(event) => onChange(event.target.value)}
      sx={{ maxWidth: { sm: 420 } }}
    >
      {matches.map((match) => (
        <MenuItem key={match.id} value={match.id}>
          {`${titleOf(match)} · ${STATUS_LABEL[match.status]}`}
        </MenuItem>
      ))}
    </TextField>
  );
}

function MatchLine({ summary }: { summary: MatchSummary }) {
  return (
    <Box
      sx={{
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'baseline',
        columnGap: 1.5,
        rowGap: 0.5,
        minWidth: 0,
      }}
    >
      <Typography variant="h3" component="p" sx={{ overflowWrap: 'anywhere' }}>
        <Box component="span" sx={{ color: 'text.secondary', fontWeight: 400 }}>
          Asking about{' '}
        </Box>
        <MuiMatchLink id={summary.id}>{titleOf(summary)}</MuiMatchLink>
      </Typography>
      {summary.note && (
        <Typography variant="body2" sx={{ color: 'text.secondary' }}>
          {summary.note}
        </Typography>
      )}
    </Box>
  );
}

function MuiMatchLink({ id, children }: { id: string; children: ReactNode }) {
  return (
    <Box
      component={Link}
      to={`/matches/${encodeURIComponent(id)}`}
      sx={{ color: 'inherit', textUnderlineOffset: '3px', '&:hover': { color: color.lime } }}
    >
      {children}
    </Box>
  );
}

function Notice({ children }: { children: ReactNode }) {
  return (
    <Box
      role="status"
      sx={{
        display: 'flex',
        alignItems: 'center',
        gap: 1.25,
        px: 2,
        py: 1.5,
        borderRadius: radius.control,
        bgcolor: color.raised,
        color: 'text.secondary',
      }}
    >
      <Clock size={18} aria-hidden />
      <Typography variant="body2">{children}</Typography>
    </Box>
  );
}

function SignInNotice() {
  const { pathname, search } = useLocation();
  return (
    <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, flexWrap: 'wrap' }}>
      <Typography variant="body2" sx={{ flex: '1 1 220px', color: 'text.secondary' }}>
        Log in to ask questions. Answers come from the match’s recorded data only.
      </Typography>
      <Button
        component={Link}
        to="/login"
        state={{ from: `${pathname}${search}` }}
        variant="outlined"
        size="small"
        startIcon={<LogIn size={16} />}
      >
        Log in
      </Button>
    </Box>
  );
}
