import type { CommentaryEvent } from '@krikbuzz/shared';
import type { FinishedCommentary } from '../commentary/commentary.service.js';
import type { Limiter } from '../common/limiter.js';
import type { ProblemLog } from '../common/problem-log.js';
import type { ClientLink } from './client-link.js';
import { NumberedChannel, NumberedFollower, type NumberedSource } from './numbered-channel.js';

/** Where the channel reads finished commentary, in the order of `commentarySeq`. */
export type CommentarySource = NumberedSource<FinishedCommentary>;

const numberOf = (event: CommentaryEvent) => event.commentarySeq;

/** A line of commentary, or the news that a ball will not get one. */
export function toCommentaryEvent(
  matchId: string,
  { ballSeq, commentarySeq, text }: FinishedCommentary,
): CommentaryEvent {
  return text === null
    ? { type: 'commentary:unavailable', matchId, ballSeq, commentarySeq }
    : { type: 'commentary', matchId, ballSeq, text, commentarySeq };
}

/**
 * Brings the finished AI commentary of one match to the clients that asked for it, in the
 * order in which the lines were finished, without a gap and without a line twice: see
 * {@link NumberedChannel}. Its numbers are its own, not those of the balls.
 */
export class CommentaryChannel extends NumberedChannel<FinishedCommentary, CommentaryEvent> {
  constructor(
    matchId: string,
    source: CommentarySource,
    replays: Limiter,
    problems: ProblemLog,
    retryDelayMs?: number,
  ) {
    super(
      matchId,
      source,
      { name: 'the commentary', toEvent: toCommentaryEvent, numberOf },
      replays,
      problems,
      retryDelayMs,
    );
  }

  /**
   * @param cursor the last `commentarySeq` that the client has, at most the newest one
   * @param lastBallSent the newest ball that this connection has been sent. A line is held
   *   back until its ball has gone first, and {@link NumberedFollower.notify} is to be called
   *   whenever that changes.
   */
  add(
    link: ClientLink,
    cursor: number,
    lastBallSent: () => number,
  ): NumberedFollower<CommentaryEvent> {
    return this.follow(
      new NumberedFollower(link, cursor, numberOf, (event) => event.ballSeq <= lastBallSent()),
    );
  }
}
