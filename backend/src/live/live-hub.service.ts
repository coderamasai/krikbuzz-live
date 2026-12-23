import { Injectable, Logger } from '@nestjs/common';
import type { LiveQuery } from '@krikbuzz/shared';
import type { Identity } from '../auth/authenticator.service.js';
import { ChatService } from '../chat/chat.service.js';
import { CommentaryService } from '../commentary/commentary.service.js';
import { Limiter } from '../common/limiter.js';
import { ProblemLog } from '../common/problem-log.js';
import type { MatchChange } from '../matches/match-changes.service.js';
import { MatchesService } from '../matches/matches.service.js';
import { PredictionsService } from '../predictions/predictions.service.js';
import { InningsSummaryReader } from '../summaries/innings-summary-reader.js';
import { ChatChannel } from './chat-channel.js';
import { CommentaryChannel } from './commentary-channel.js';
import type { ClientLink } from './client-link.js';
import { MatchChannel, type LiveClient } from './match-channel.js';
import { PredictionChannel } from './prediction-channel.js';
import { SummaryChannel } from './summary-channel.js';

/**
 * How often the database is asked whether a change was missed, which costs a few small
 * queries for all matches together. With several server processes and no Redis, this is
 * how a process learns about balls that another one has bowled.
 */
const CHECK_INTERVAL_MS = 500;
/**
 * Each sends one block of balls. The others wait, so that clients with a lot to catch up
 * on take neither all ten database connections nor the time that new balls need.
 */
const REPLAYS_AT_ONCE = 2;

/** What is known about a client that may connect. */
export interface Admission {
  /** Has been validated, and its match exists. */
  query: LiveQuery;
  /** Null for a guest. */
  identity: Identity | null;
  /** The newest prediction event when the client was let in. */
  lastPredictionEvent: number;
  /** The last chat message that the client has, never beyond the newest one. */
  chatCursor: number;
  /** The last finished AI commentary that the client has, never beyond the newest one. */
  commentaryCursor: number;
  /** The last finished AI innings summary that the client has, never beyond the newest one. */
  summaryCursor: number;
}

/** Keeps channels for each match that somebody is following. */
@Injectable()
export class LiveHub {
  private readonly logger = new Logger(LiveHub.name);
  private readonly problems = new ProblemLog(this.logger);
  private readonly replays = new Limiter(REPLAYS_AT_ONCE);
  private readonly channels = new Map<string, MatchChannel>();
  private readonly predictionChannels = new Map<string, PredictionChannel>();
  private readonly chatChannels = new Map<string, ChatChannel>();
  private readonly commentaryChannels = new Map<string, CommentaryChannel>();
  private readonly summaryChannels = new Map<string, SummaryChannel>();
  private timer: NodeJS.Timeout | undefined;

  constructor(
    private readonly matches: MatchesService,
    private readonly predictions: PredictionsService,
    private readonly chat: ChatService,
    private readonly commentary: CommentaryService,
    private readonly summaries: InningsSummaryReader,
  ) {}

  /**
   * Sends the client every ball after `since`, and what else it has asked for, from now
   * until the returned function is called.
   */
  connect(link: ClientLink, admission: Admission): () => void {
    const { matchId, since, include } = admission.query;
    const channel = open(
      this.channels,
      matchId,
      () => new MatchChannel(matchId, this.matches, this.replays, this.problems),
    );
    const client = channel.add(link, since, include.includes('match'));
    const leavePredictions = include.includes('predictions')
      ? this.followPredictions(link, admission)
      : undefined;
    const leaveChat = include.includes('chat') ? this.followChat(link, admission) : undefined;
    const leaveCommentary = include.includes('commentary')
      ? this.followCommentary(link, admission, client)
      : undefined;
    const leaveSummaries = include.includes('summaries')
      ? this.followSummaries(link, admission, client)
      : undefined;
    this.timer ??= this.scheduleCheck();
    return () => {
      channel.remove(client);
      closeIfEmpty(this.channels, matchId, channel);
      leavePredictions?.();
      leaveChat?.();
      leaveCommentary?.();
      leaveSummaries?.();
    };
  }

  private followPredictions(link: ClientLink, admission: Admission): () => void {
    const { matchId } = admission.query;
    const channel = open(
      this.predictionChannels,
      matchId,
      () => new PredictionChannel(matchId, this.predictions, this.problems),
    );
    const follower = channel.add(link, admission.lastPredictionEvent, admission.identity);
    return () => {
      channel.remove(follower);
      closeIfEmpty(this.predictionChannels, matchId, channel);
    };
  }

  private followChat(link: ClientLink, admission: Admission): () => void {
    const { matchId } = admission.query;
    const channel = open(
      this.chatChannels,
      matchId,
      () => new ChatChannel(matchId, this.chat, this.replays, this.problems),
    );
    const follower = channel.add(link, admission.chatCursor);
    return () => {
      channel.remove(follower);
      closeIfEmpty(this.chatChannels, matchId, channel);
    };
  }

  /**
   * A line goes to this client only after its ball: the follower waits for the ball cursor of
   * the same connection, and is told whenever that moves.
   */
  private followCommentary(link: ClientLink, admission: Admission, client: LiveClient): () => void {
    const { matchId } = admission.query;
    const channel = open(
      this.commentaryChannels,
      matchId,
      () => new CommentaryChannel(matchId, this.commentary, this.replays, this.problems),
    );
    const follower = channel.add(link, admission.commentaryCursor, () => client.cursor);
    const stopWatching = client.watch(() => follower.notify());
    return () => {
      stopWatching();
      channel.remove(follower);
      closeIfEmpty(this.commentaryChannels, matchId, channel);
    };
  }

  /** As the commentary: a summary goes to this client only after the ball that ended its innings. */
  private followSummaries(link: ClientLink, admission: Admission, client: LiveClient): () => void {
    const { matchId } = admission.query;
    const channel = open(
      this.summaryChannels,
      matchId,
      () => new SummaryChannel(matchId, this.summaries, this.replays, this.problems),
    );
    const follower = channel.add(link, admission.summaryCursor, () => client.cursor);
    const stopWatching = client.watch(() => follower.notify());
    return () => {
      stopWatching();
      channel.remove(follower);
      closeIfEmpty(this.summaryChannels, matchId, channel);
    };
  }

  changed(matchId: string, change: MatchChange): void {
    // A message changes nothing else, so the balls and predictions are not read again for it.
    if (change === 'chat') {
      this.chatChannels.get(matchId)?.changed();
      return;
    }
    if (change === 'commentary') {
      this.commentaryChannels.get(matchId)?.changed();
      return;
    }
    if (change === 'summary') {
      this.summaryChannels.get(matchId)?.changed();
      return;
    }
    if (change === 'match') this.channels.get(matchId)?.changed();
    // A ball may have locked or scored predictions.
    this.predictionChannels.get(matchId)?.changed();
  }

  private scheduleCheck(): NodeJS.Timeout {
    return setTimeout(() => void this.check(), CHECK_INTERVAL_MS).unref();
  }

  private async check(): Promise<void> {
    this.timer = undefined;
    if (this.channels.size === 0) return;
    try {
      const versions = await this.matches.versions([...this.channels.keys()]);
      for (const version of versions) this.channels.get(version.matchId)?.compare(version);
      if (this.predictionChannels.size > 0) {
        const lastEvents = await this.predictions.lastEvents([...this.predictionChannels.keys()]);
        for (const [matchId, last] of lastEvents)
          this.predictionChannels.get(matchId)?.compare(last);
      }
      if (this.chatChannels.size > 0) {
        const lastMessages = await this.chat.lastSequences([...this.chatChannels.keys()]);
        for (const [matchId, last] of lastMessages) this.chatChannels.get(matchId)?.compare(last);
      }
      if (this.commentaryChannels.size > 0) {
        const lastLines = await this.commentary.lastSequences([...this.commentaryChannels.keys()]);
        for (const [matchId, last] of lastLines) {
          this.commentaryChannels.get(matchId)?.compare(last);
        }
      }
      if (this.summaryChannels.size > 0) {
        const lastSummaries = await this.summaries.lastSequences([...this.summaryChannels.keys()]);
        for (const [matchId, last] of lastSummaries)
          this.summaryChannels.get(matchId)?.compare(last);
      }
      this.problems.worked('looking for missed changes');
    } catch (error) {
      this.problems.failed('looking for missed changes', error);
    }
    this.timer ??= this.scheduleCheck();
  }
}

function open<T>(channels: Map<string, T>, matchId: string, create: () => T): T {
  const channel = channels.get(matchId) ?? create();
  channels.set(matchId, channel);
  return channel;
}

function closeIfEmpty<T extends { isEmpty: boolean }>(
  channels: Map<string, T>,
  matchId: string,
  channel: T,
): void {
  // A channel without clients may already have been replaced by a new one.
  if (channel.isEmpty && channels.get(matchId) === channel) channels.delete(matchId);
}
