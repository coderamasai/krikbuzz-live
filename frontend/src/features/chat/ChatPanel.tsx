import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import CircularProgress from '@mui/material/CircularProgress';
import IconButton from '@mui/material/IconButton';
import InputAdornment from '@mui/material/InputAdornment';
import Skeleton from '@mui/material/Skeleton';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { CHAT_MESSAGE_MAX_LENGTH, chatTextSchema } from '@krikbuzz/shared';
import {
  ArrowDown,
  ArrowUp,
  CircleAlert,
  LogIn,
  MessagesSquare,
  RefreshCw,
  ShieldCheck,
  Wifi,
  WifiOff,
  X,
  type LucideIcon,
} from 'lucide-react';
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from 'react';
import { Link, useLocation } from 'react-router';
import { EmptyState } from '../../components/EmptyState';
import { ErrorState } from '../../components/ErrorState';
import type { Loadable } from '../../components/loadable';
import { visuallyHidden } from '../../components/visuallyHidden';
import { color, radius, shadow } from '../../theme/tokens';
import { plural } from '../matches/format';
import type { Connection } from '../matches/useLiveFeeds';
import type { ChatProblem } from './chatErrorMessage';
import { formatPostedAt, type ChatEntry, type ChatView } from './toChatView';
import type { ChatAudience } from './useMatchChat';

/** How close to the end of the list still counts as reading the newest messages. */
const NEAR_THE_END_PX = 48;
/** The counter of characters appears when this few are left. */
const COUNT_FROM = 40;

export interface ComposerState {
  audience: ChatAudience;
  draft: string;
  onDraftChange: (text: string) => void;
  onSend: () => void;
  isSending: boolean;
  problem: ChatProblem | null;
}

export interface ChatPanelProps {
  state: Loadable<ChatView>;
  connection: Connection | null;
  composer: ComposerState;
  onLoadEarlier: () => void;
  onClose: () => void;
  /** The score and the current over, so that the match stays in sight. */
  scoreline?: ReactNode;
  /** Receives the heading, which takes the focus when the panel opens. */
  headingRef?: Ref<HTMLHeadingElement>;
  /** For tests. */
  now?: Date;
}

/** The fan chat of a match: messages as they are posted, and a field to post one. */
export function ChatPanel({
  state,
  connection,
  composer,
  onLoadEarlier,
  onClose,
  scoreline,
  headingRef,
  now,
}: ChatPanelProps) {
  const headingId = useId();

  return (
    <Box
      component="section"
      aria-labelledby={headingId}
      onKeyDown={(event) => {
        if (event.key === 'Escape') onClose();
      }}
      sx={{
        display: 'flex',
        flexDirection: 'column',
        height: '100%',
        minHeight: 0,
        bgcolor: color.surface,
      }}
    >
      <Box
        sx={{
          display: 'flex',
          alignItems: 'center',
          gap: 1.5,
          px: 2.5,
          py: 1.5,
          borderBottom: 1,
          borderColor: 'divider',
        }}
      >
        <Box sx={{ flexGrow: 1, minWidth: 0 }}>
          <Typography
            id={headingId}
            ref={headingRef}
            variant="h2"
            tabIndex={-1}
            sx={{ fontSize: '1.125rem', outline: 'none' }}
          >
            Fan chat
          </Typography>
          <ChatConnection connection={connection} />
        </Box>
        <IconButton aria-label="Close fan chat" onClick={onClose} edge="end">
          <X size={20} />
        </IconButton>
      </Box>
      {scoreline}
      <Box
        sx={{
          position: 'relative',
          display: 'flex',
          flexDirection: 'column',
          flex: 1,
          minHeight: 0,
        }}
      >
        {state.status === 'loading' && <ChatSkeleton />}
        {state.status === 'error' && (
          <Box sx={{ p: 2.5 }}>
            <ErrorState
              title="The chat couldn’t be loaded"
              description="Check your connection and try again."
              onRetry={state.onRetry}
            />
          </Box>
        )}
        {state.status === 'ready' && (
          <MessageList view={state.data} onLoadEarlier={onLoadEarlier} now={now} />
        )}
      </Box>
      <Composer {...composer} />
    </Box>
  );
}

const CONNECTION: Record<Connection, { icon: LucideIcon; text: string }> = {
  connecting: { icon: RefreshCw, text: 'Connecting' },
  connected: { icon: Wifi, text: 'Live, messages arrive as they are posted' },
  lost: { icon: WifiOff, text: 'Reconnecting, new messages may be delayed' },
};

function ChatConnection({ connection }: { connection: Connection | null }) {
  if (connection === null) return null;
  const { icon: Icon, text } = CONNECTION[connection];
  return (
    <Box
      role="status"
      aria-label="Chat connection"
      sx={{
        display: 'flex',
        alignItems: 'center',
        gap: 0.75,
        typography: 'label',
        fontSize: '0.75rem',
        color: connection === 'lost' ? color.live : 'text.secondary',
      }}
    >
      <Icon size={13} aria-hidden />
      <Box
        component="span"
        sx={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
      >
        {text}
      </Box>
    </Box>
  );
}

function ChatSkeleton() {
  return (
    <Box role="status" sx={{ display: 'grid', gap: 2.5, p: 2.5 }}>
      <Box component="span" sx={visuallyHidden}>
        Loading the chat
      </Box>
      {[70, 45, 85, 60].map((width) => (
        <Box key={width} sx={{ display: 'grid', gap: 0.75 }}>
          <Skeleton variant="rounded" width={96} height={14} />
          <Skeleton variant="rounded" width={`${width}%`} height={36} />
        </Box>
      ))}
    </Box>
  );
}

interface MessageListProps {
  view: ChatView;
  onLoadEarlier: () => void;
  now?: Date;
}

function MessageList({ view, onLoadEarlier, now }: MessageListProps) {
  const { entries, earlier } = view;
  const listRef = useRef<HTMLDivElement>(null);
  const [isAtEnd, setIsAtEnd] = useState(true);
  const first = entries[0]?.sequence;
  const last = entries.at(-1)?.sequence ?? 0;
  // Whatever arrives while the reader is at the end counts as read.
  const [seenThrough, setSeenThrough] = useState(last);
  if (isAtEnd && seenThrough !== last) setSeenThrough(last);
  const unseen = entries.filter(({ sequence, isOwn }) => sequence > seenThrough && !isOwn).length;
  const drawn = useRef<{ first?: number; last?: number; height: number }>({ height: 0 });

  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const before = drawn.current;
    drawn.current = { first, last, height: list.scrollHeight };
    if (before.last === undefined) {
      list.scrollTop = list.scrollHeight;
      return;
    }
    if (last === before.last) {
      // Older messages went in above: the ones in view stay where they were.
      if (first !== undefined && before.first !== undefined && first < before.first) {
        list.scrollTop += list.scrollHeight - before.height;
      }
      return;
    }
    const hasPosted = entries.some(({ sequence, isOwn }) => isOwn && sequence > (before.last ?? 0));
    if (isAtEnd || hasPosted) list.scrollTop = list.scrollHeight;
  }, [entries, first, last, isAtEnd]);

  const showLatest = () => {
    const list = listRef.current;
    if (!list) return;
    list.scrollTop = list.scrollHeight;
    setIsAtEnd(true);
    // The button goes away, so the focus moves to what it led to.
    list.focus();
  };

  return (
    <>
      <Box
        ref={listRef}
        role="log"
        aria-label="Messages"
        tabIndex={0}
        onScroll={(event) => {
          const { scrollHeight, scrollTop, clientHeight } = event.currentTarget;
          setIsAtEnd(scrollHeight - scrollTop - clientHeight < NEAR_THE_END_PX);
        }}
        sx={{
          flex: 1,
          minHeight: 0,
          overflowY: 'auto',
          overscrollBehavior: 'contain',
          px: 2.5,
          pt: 1,
          pb: 2.5,
          '&:focus-visible': { outlineOffset: -3 },
        }}
      >
        <Earlier state={earlier} isEmpty={entries.length === 0} onLoadEarlier={onLoadEarlier} />
        {entries.length === 0 ? (
          <EmptyState
            icon={MessagesSquare}
            title="No messages yet"
            description="Messages from fans appear here as soon as they are posted."
          />
        ) : (
          <Box component="ol" sx={{ display: 'grid', listStyle: 'none', m: 0, p: 0 }}>
            {entries.map((entry) => (
              <Message key={entry.id} entry={entry} now={now} />
            ))}
          </Box>
        )}
      </Box>
      {!isAtEnd && unseen > 0 && (
        <Button
          variant="contained"
          size="small"
          onClick={showLatest}
          startIcon={<ArrowDown size={16} />}
          sx={{
            position: 'absolute',
            bottom: 12,
            left: '50%',
            transform: 'translateX(-50%)',
            borderRadius: radius.pill,
            boxShadow: shadow.overlay,
            whiteSpace: 'nowrap',
          }}
        >
          {plural(unseen, 'new message')}
        </Button>
      )}
    </>
  );
}

interface EarlierProps {
  state: ChatView['earlier'];
  isEmpty: boolean;
  onLoadEarlier: () => void;
}

function Earlier({ state, isEmpty, onLoadEarlier }: EarlierProps) {
  const centred = {
    display: 'flex',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 1,
    py: 1,
  };
  if (state === 'none') {
    return isEmpty ? null : (
      <Typography
        variant="body2"
        sx={{ ...centred, typography: 'label', fontSize: '0.75rem', color: 'text.secondary' }}
      >
        The chat of this match starts here
      </Typography>
    );
  }
  if (state === 'loading') {
    return (
      <Box role="status" sx={{ ...centred, typography: 'label', color: 'text.secondary' }}>
        <CircularProgress size={14} aria-hidden />
        Loading earlier messages
      </Box>
    );
  }
  return (
    <Box sx={centred}>
      {state === 'failed' && (
        <Typography variant="body2" role="alert" sx={{ color: 'text.secondary' }}>
          Earlier messages couldn’t be loaded.
        </Typography>
      )}
      <Button size="small" onClick={onLoadEarlier}>
        {state === 'failed' ? 'Try again' : 'Show earlier messages'}
      </Button>
    </Box>
  );
}

function Message({ entry, now }: { entry: ChatEntry; now?: Date }) {
  const { author, text, postedAt, isOwn, continues } = entry;
  const name = isOwn ? 'You' : author;
  const time = (
    <Box
      component="time"
      dateTime={postedAt}
      title={new Date(postedAt).toLocaleString()}
      sx={{
        typography: 'label',
        fontSize: '0.75rem',
        color: 'text.secondary',
        fontVariantNumeric: 'tabular-nums',
      }}
    >
      {formatPostedAt(postedAt, { now })}
    </Box>
  );

  return (
    <Box component="li" sx={{ display: 'grid', justifyItems: 'start', pt: continues ? 0.5 : 2 }}>
      {continues ? (
        <Box component="span" sx={visuallyHidden}>
          {name}, {time}:
        </Box>
      ) : (
        <Box sx={{ display: 'flex', alignItems: 'baseline', gap: 1, mb: 0.75, maxWidth: '100%' }}>
          <Box
            component="span"
            sx={{
              typography: 'label',
              fontWeight: 700,
              color: isOwn ? color.lime : 'text.primary',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {name}
          </Box>
          {time}
        </Box>
      )}
      {/* Text only: React escapes it, so a message can never become markup. */}
      <Box
        component="p"
        sx={{
          m: 0,
          maxWidth: '100%',
          px: 1.5,
          py: 1,
          typography: 'body2',
          lineHeight: 1.5,
          overflowWrap: 'anywhere',
          borderRadius: `2px ${radius.surface} ${radius.surface} ${radius.surface}`,
          bgcolor: isOwn ? color.limeWash : color.raised,
          boxShadow: isOwn ? `inset 2px 0 0 ${color.lime}` : 'none',
        }}
      >
        {text}
      </Box>
    </Box>
  );
}

/** Seconds until a fan who posted too much may post again. */
function useSecondsLeft(problem: ChatProblem | null): number {
  const retryAt = problem?.kind === 'rateLimited' ? problem.retryAt : null;
  const [tick, setTick] = useState<{ retryAt: number | null; left: number }>({
    retryAt: null,
    left: 0,
  });
  useEffect(() => {
    if (retryAt === null) return;
    const timer = setInterval(() => {
      const left = Math.max(0, Math.ceil((retryAt - Date.now()) / 1_000));
      setTick({ retryAt, left });
      if (left === 0) clearInterval(timer);
    }, 250);
    return () => clearInterval(timer);
  }, [retryAt]);
  if (problem?.kind !== 'rateLimited') return 0;
  return tick.retryAt === retryAt ? tick.left : problem.seconds;
}

/** As the server will count it: spaces in a row are one, and those at either end go. */
const countCharacters = (text: string) => text.normalize('NFC').replace(/\s+/g, ' ').trim().length;

function Composer({ audience, draft, onDraftChange, onSend, isSending, problem }: ComposerState) {
  const statusId = useId();
  const secondsLeft = useSecondsLeft(problem);
  const { pathname, search } = useLocation();

  if (audience === 'guest' || audience === 'admin') {
    return (
      <ComposerFrame>
        {problem && <ProblemNote problem={problem} secondsLeft={0} />}
        {audience === 'guest' ? (
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, flexWrap: 'wrap' }}>
            <Typography variant="body2" sx={{ flex: '1 1 160px', color: 'text.secondary' }}>
              Log in as a fan to post in the chat. Anyone can read it.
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
        ) : (
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25, color: 'text.secondary' }}>
            <ShieldCheck size={18} aria-hidden />
            <Typography variant="body2">
              Administrators run the match, so they read the chat without posting.
            </Typography>
          </Box>
        )}
      </ComposerFrame>
    );
  }

  const isChecking = audience === 'checking';
  const isValid = chatTextSchema.safeParse(draft).success;
  const length = countCharacters(draft);
  const over = length - CHAT_MESSAGE_MAX_LENGTH;
  const canSend = isValid && !isSending && !isChecking && secondsLeft === 0;
  let hint: string | null = null;
  if (over > 0) hint = `${plural(over, 'character')} over the limit of ${CHAT_MESSAGE_MAX_LENGTH}.`;
  else if (length > 0 && !isValid) hint = 'Remove the hidden characters to post this message.';
  const left = CHAT_MESSAGE_MAX_LENGTH - length;

  return (
    <ComposerFrame>
      <form
        aria-label="Post a message"
        onSubmit={(event) => {
          event.preventDefault();
          if (canSend) onSend();
        }}
      >
        <TextField
          fullWidth
          size="small"
          value={draft}
          onChange={(event) => onDraftChange(event.target.value)}
          disabled={isChecking}
          placeholder={isChecking ? 'Checking your login' : 'Say something about the match'}
          error={hint !== null}
          slotProps={{
            htmlInput: {
              'aria-label': 'Your message',
              'aria-describedby': statusId,
              // Room to see that a pasted message is too long, without taking any amount.
              maxLength: CHAT_MESSAGE_MAX_LENGTH * 2,
              autoComplete: 'off',
              enterKeyHint: 'send',
            },
            input: {
              sx: { bgcolor: color.sunken, pr: 0.75 },
              endAdornment: (
                <InputAdornment position="end">
                  <IconButton
                    type="submit"
                    aria-label={
                      secondsLeft > 0
                        ? `Send message, possible in ${secondsLeft} s`
                        : 'Send message'
                    }
                    disabled={!canSend}
                    size="small"
                    sx={{
                      width: 34,
                      height: 34,
                      bgcolor: 'primary.main',
                      color: 'primary.contrastText',
                      '&:hover': { bgcolor: 'primary.light' },
                      '&.Mui-disabled': { bgcolor: color.raised, color: 'text.secondary' },
                    }}
                  >
                    {isSending ? (
                      <CircularProgress size={16} color="inherit" aria-hidden />
                    ) : secondsLeft > 0 ? (
                      <Box
                        component="span"
                        aria-hidden
                        sx={{
                          typography: 'label',
                          fontWeight: 700,
                          fontVariantNumeric: 'tabular-nums',
                        }}
                      >
                        {secondsLeft}
                      </Box>
                    ) : (
                      <ArrowUp size={18} />
                    )}
                  </IconButton>
                </InputAdornment>
              ),
            },
          }}
        />
      </form>
      <Box
        id={statusId}
        sx={{ display: 'flex', alignItems: 'flex-start', gap: 1.5, minHeight: 20, mt: 1 }}
      >
        <Box sx={{ flexGrow: 1, minWidth: 0 }}>
          {isSending ? (
            <Box role="status" sx={{ typography: 'label', color: 'text.secondary' }}>
              Posting your message
            </Box>
          ) : problem ? (
            <ProblemNote problem={problem} secondsLeft={secondsLeft} />
          ) : (
            hint && <Box sx={{ typography: 'label', color: color.live }}>{hint}</Box>
          )}
        </Box>
        {left <= COUNT_FROM && (
          <Box
            component="span"
            aria-hidden
            sx={{
              typography: 'label',
              fontVariantNumeric: 'tabular-nums',
              color: left < 0 ? color.live : 'text.secondary',
            }}
          >
            {left}
          </Box>
        )}
      </Box>
    </ComposerFrame>
  );
}

function ComposerFrame({ children }: { children: ReactNode }) {
  return (
    <Box
      sx={{
        px: 2.5,
        pt: 1.75,
        pb: 'calc(12px + env(safe-area-inset-bottom))',
        borderTop: 1,
        borderColor: 'divider',
        bgcolor: color.surface,
      }}
    >
      {children}
    </Box>
  );
}

function ProblemNote({ problem, secondsLeft }: { problem: ChatProblem; secondsLeft: number }) {
  return (
    <Box
      sx={{ display: 'flex', gap: 1, alignItems: 'flex-start', mb: 1, '&:last-child': { mb: 0 } }}
    >
      <Box component="span" aria-hidden sx={{ display: 'flex', pt: '2px', color: color.live }}>
        <CircleAlert size={15} />
      </Box>
      <Box sx={{ typography: 'label', color: 'text.primary' }}>
        {/* Announced once. The countdown beside it changes every second, so it is not. */}
        <span role="alert">{problem.message}</span>
        {problem.kind === 'rateLimited' && secondsLeft > 0 && (
          <Box component="span" aria-hidden sx={{ color: 'text.secondary' }}>
            {` Next one in ${secondsLeft} s.`}
          </Box>
        )}
      </Box>
    </Box>
  );
}
