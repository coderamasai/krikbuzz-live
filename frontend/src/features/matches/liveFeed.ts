import {
  LIVE_PATH,
  liveMessageSchema,
  type ChatMessage,
  type CommentaryEvent,
  type InningsSummaryEvent,
  type MatchBall,
  type PredictionMessage,
} from '@krikbuzz/shared';
import { io } from 'socket.io-client';
import { env } from '../../config/env';
import type { MatchSnapshot } from './snapshot';

const LONGEST_RETRY_DELAY_MS = 5_000;

/** For networks that swallow a connection without refusing it. */
const CONNECT_TIMEOUT_MS = 8_000;

/** Asks for the chat of the match as well, with a counter of its own. */
export interface ChatFeedOptions {
  /**
   * The chat message up to which the page misses nothing, read whenever the feed connects.
   * Undefined while that is not known yet: the server then sends what is posted from that
   * moment on.
   */
  since: () => number | undefined;
  /** Each message once, in order, also those that were posted while the feed was away. */
  onMessage: (message: ChatMessage) => void;
}

/** Asks for the AI commentary of the match as well, with a counter of its own. */
export interface CommentaryFeedOptions {
  /**
   * The `commentarySeq` up to which the page has every line, read whenever the feed connects.
   * Undefined while that is not known yet: the server then sends what is finished from that
   * moment on.
   */
  since: () => number | undefined;
  /** Each line, or the news that a ball has none, once and in the order they were finished. */
  onEvent: (event: CommentaryEvent) => void;
}

/** Asks for the AI summaries of innings that end, with a counter of their own. */
export interface SummaryFeedOptions {
  /**
   * The `summarySeq` up to which the page has every summary, read whenever the feed connects.
   * Undefined while that is not known yet: the server then sends what is finished from that
   * moment on.
   */
  since: () => number | undefined;
  /** Each summary, or the news that an innings has none, once and in the order they were finished. */
  onEvent: (event: InningsSummaryEvent) => void;
  /**
   * The innings that end while the connection is open, before the score that shows it. Their
   * summaries are finished later, so the connection brings them. Not the innings that the first
   * score after connecting shows over: they may have ended before the connection opened, and
   * their summaries been finished then too, which only the API has. The server's first score
   * counts every ball stored before the connection opened, so that nothing else can have.
   */
  onInningsEnd: (inningsIds: string[]) => void;
}

export interface FeedOptions {
  matchId: string;
  /** Sequence number of the newest ball that is known already. */
  since: number;
  /** Null for a visitor who is not logged in. */
  token: string | null;
  /** Called with each new state of the match, and the new balls that led to it. */
  onUpdate: (update: MatchSnapshot) => void;
  onConnection: (connection: 'connected' | 'lost') => void;
  /** Asks for news about predictions as well. There is no replay of what happened before. */
  onPrediction?: (message: PredictionMessage) => void;
  chat?: ChatFeedOptions;
  commentary?: CommentaryFeedOptions;
  summaries?: SummaryFeedOptions;
  /** Where the server is. By default the origin of the API. */
  origin?: string;
}

const apiOrigin = () => new URL(env.VITE_API_BASE_URL, window.location.href).origin;

/**
 * Follows a match over a live connection. The feed remembers the last sequence number
 * it received and asks for the balls after it whenever it has to connect again, so
 * nothing is lost while it is away. It keeps trying until it is closed.
 *
 * A page that replaces another one, such as the list of matches after the match centre, takes
 * over the connection of the page before if it asks for the same news, as the same user, and
 * knows the same score: it then misses nothing and gets nothing twice. Otherwise it gets a
 * connection of its own, which starts from the score it knows. The chat, the AI commentary and
 * the innings summaries have cursors of their own, and a summary depends on the first score of
 * its connection, so a page that wants any of them always gets a connection of its own.
 * @returns closes the feed
 */
function open(options: FeedOptions): () => void {
  if (options.chat || options.commentary || options.summaries) return openConnection(options);
  const { origin = apiOrigin(), matchId, token, since, onPrediction } = options;
  const key = JSON.stringify([origin, matchId, token, onPrediction !== undefined]);
  const known = shared.get(key);
  const feed = known?.delivered === since ? known : share(key, options);
  return join(key, feed, options);
}

/** A connection that pages hand to one another. */
interface SharedFeed {
  /** The pages that follow the match over it. */
  readonly pages: Set<FeedOptions>;
  /** The last score that it handed over, or the one that the first page knew. */
  delivered: number;
  /** Null until it connects. A connection that is lost is not handed over. */
  connection: 'connected' | null;
  close: () => void;
}

/** The connections that a page could take over, by what they ask for. */
const shared = new Map<string, SharedFeed>();

function share(key: string, first: FeedOptions): SharedFeed {
  const feed: SharedFeed = {
    pages: new Set(),
    delivered: first.since,
    connection: null,
    close: () => undefined,
  };
  const toEach = (send: (page: FeedOptions) => void) => {
    for (const page of [...feed.pages]) send(page);
  };
  feed.close = openConnection({
    matchId: first.matchId,
    since: first.since,
    token: first.token,
    origin: first.origin,
    onUpdate: (update) => {
      feed.delivered = update.match.lastSequence;
      toEach((page) => page.onUpdate(update));
    },
    onConnection: (connection) => {
      if (connection === 'connected') feed.connection = connection;
      // Lost for a while, or given up: a page that comes now gets a connection of its own.
      else forget(key, feed);
      toEach((page) => page.onConnection(connection));
    },
    onPrediction:
      first.onPrediction && ((message) => toEach((page) => page.onPrediction?.(message))),
  });
  shared.set(key, feed);
  return feed;
}

function join(key: string, feed: SharedFeed, page: FeedOptions): () => void {
  feed.pages.add(page);
  if (feed.connection) page.onConnection(feed.connection);
  let hasLeft = false;
  return () => {
    if (hasLeft) return;
    hasLeft = true;
    feed.pages.delete(page);
    // Not at once: the page that replaces this one is set up in the same task, and may take the
    // connection over. Before any timer, so that a feed closed right away never connects.
    queueMicrotask(() => {
      if (feed.pages.size > 0) return;
      forget(key, feed);
      feed.close();
    });
  };
}

function forget(key: string, feed: SharedFeed): void {
  if (shared.get(key) === feed) shared.delete(key);
}

/** One live connection for one page, as {@link open} describes. */
function openConnection(options: FeedOptions): () => void {
  const {
    matchId,
    onUpdate,
    onConnection,
    onPrediction,
    chat,
    commentary,
    summaries,
    origin = apiOrigin(),
  } = options;
  const include = [
    'match',
    onPrediction && 'predictions',
    chat && 'chat',
    commentary && 'commentary',
    summaries && 'summaries',
  ]
    .filter(Boolean)
    .join();
  let last = options.since;
  /** The newest chat message that arrived over this feed. */
  let lastMessage: number | undefined;
  /** The newest commentary news that arrived over this feed. Not the number of a ball. */
  let lastCommentary: number | undefined;
  /** The newest innings summary news that arrived over this feed. */
  let lastSummary: number | undefined;
  /**
   * The innings that the last score over this connection showed over. Null until the first score
   * after connecting, which counts balls from before the connection opened.
   */
  let endedInnings: ReadonlySet<string> | null = null;
  /** Balls that wait for the state of the match that counts them. */
  let waiting: MatchBall[] = [];
  let isGuest = options.token === null;

  const socket = io(origin, {
    path: LIVE_PATH,
    transports: ['websocket'],
    forceNew: true,
    autoConnect: false,
    auth: isGuest ? {} : { token: options.token },
    timeout: CONNECT_TIMEOUT_MS,
    reconnectionDelayMax: LONGEST_RETRY_DELAY_MS,
  });
  const askForTheRest = () => {
    const chatSince = newest(lastMessage, chat?.since());
    const commentarySince = newest(lastCommentary, commentary?.since());
    const summarySince = newest(lastSummary, summaries?.since());
    socket.io.opts.query = {
      matchId,
      since: String(last),
      include,
      ...(chatSince !== undefined && { chatSince: String(chatSince) }),
      ...(commentarySince !== undefined && { commentarySince: String(commentarySince) }),
      ...(summarySince !== undefined && { summarySince: String(summarySince) }),
    };
  };
  const connect = () => {
    askForTheRest();
    socket.connect();
  };
  // Not at once: a page that is left right away should not open a connection at all.
  let timer = setTimeout(connect);
  const connectLater = () => {
    clearTimeout(timer);
    timer = setTimeout(connect, LONGEST_RETRY_DELAY_MS);
  };
  const close = () => {
    clearTimeout(timer);
    socket.off();
    socket.disconnect();
  };

  socket.io.on('reconnect_attempt', askForTheRest);
  socket.on('connect', () => {
    endedInnings = null;
    onConnection('connected');
  });
  socket.on('disconnect', () => {
    endedInnings = null;
    onConnection('lost');
    // Socket.IO connects again by itself, unless it was the server that ended the session.
    if (!socket.active) connectLater();
  });
  socket.on('connect_error', (error) => {
    if (!socket.active) {
      const { data } = error as { data?: { statusCode?: number } };
      if (data?.statusCode === 401 && !isGuest) {
        // The login has expired. Everybody may follow a match, so go on without it.
        isGuest = true;
        socket.auth = {};
        connect();
        return;
      }
      connectLater();
    }
    onConnection('lost');
  });
  socket.on('message', (data: unknown) => {
    const result = liveMessageSchema.safeParse(data);
    if (!result.success) {
      // The server has moved on and this page has not. Reading from the API has to do.
      close();
      onConnection('lost');
      return;
    }
    const message = result.data;
    if (message.type === 'ball') {
      if (message.seq <= last) return;
      last = message.seq;
      waiting.push(message.ball);
      return;
    }
    if (message.type === 'chat:message') {
      const { sequence } = message.message;
      if (lastMessage !== undefined && sequence <= lastMessage) return;
      lastMessage = sequence;
      chat?.onMessage(message.message);
      return;
    }
    if (message.type === 'commentary' || message.type === 'commentary:unavailable') {
      if (lastCommentary !== undefined && message.commentarySeq <= lastCommentary) return;
      lastCommentary = message.commentarySeq;
      commentary?.onEvent(message);
      return;
    }
    if (message.type === 'innings:summary' || message.type === 'innings:summary:unavailable') {
      if (lastSummary !== undefined && message.summarySeq <= lastSummary) return;
      lastSummary = message.summarySeq;
      summaries?.onEvent(message);
      return;
    }
    if (message.type !== 'match') {
      onPrediction?.(message);
      return;
    }
    const { match } = message;
    if (summaries) {
      const before = endedInnings;
      const ended = match.innings.filter(({ closed }) => closed).map(({ id }) => id);
      endedInnings = new Set(ended);
      const justEnded = before === null ? [] : ended.filter((id) => !before.has(id));
      if (justEnded.length > 0) summaries.onInningsEnd(justEnded);
    }
    const isCounted = ({ sequence }: MatchBall) => sequence <= match.lastSequence;
    onUpdate({ match, balls: waiting.filter(isCounted) });
    waiting = waiting.filter((ball) => !isCounted(ball));
  });
  return close;
}

/** The larger of two cursors, either of which may not be known. */
function newest(a: number | undefined, b: number | undefined): number | undefined {
  if (a === undefined) return b;
  return b === undefined ? a : Math.max(a, b);
}

/** An object, so that tests can put something else in place of the network. */
export const liveFeed = { open };
