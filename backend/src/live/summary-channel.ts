import type { InningsSummaryEvent } from '@krikbuzz/shared';
import type { Limiter } from '../common/limiter.js';
import type { ProblemLog } from '../common/problem-log.js';
import type { FinishedSummary } from '../summaries/innings-summary-reader.js';
import type { ClientLink } from './client-link.js';
import { NumberedChannel, NumberedFollower, type NumberedSource } from './numbered-channel.js';

/** Where the channel reads finished summaries, in the order of `summarySeq`. */
export type SummarySource = NumberedSource<FinishedSummary>;

const numberOf = (event: InningsSummaryEvent) => event.summarySeq;

/** The summary of an innings, or the news that it will not get one. */
export function toSummaryEvent(
  matchId: string,
  { inningsId, summarySeq, highlights }: FinishedSummary,
): InningsSummaryEvent {
  return highlights === null
    ? { type: 'innings:summary:unavailable', matchId, inningsId, summarySeq }
    : { type: 'innings:summary', matchId, inningsId, highlights, summarySeq };
}

/**
 * Brings the finished AI innings summaries of one match to the clients that asked for them, in
 * the order in which they were finished, without a gap and without one twice: see
 * {@link NumberedChannel}. Its numbers are its own.
 */
export class SummaryChannel extends NumberedChannel<FinishedSummary, InningsSummaryEvent> {
  /** The ball that ended each innings. Kept beside the events, which do not carry it. */
  private readonly lastBalls: WeakMap<InningsSummaryEvent, number>;

  constructor(
    matchId: string,
    source: SummarySource,
    replays: Limiter,
    problems: ProblemLog,
    retryDelayMs?: number,
  ) {
    const lastBalls = new WeakMap<InningsSummaryEvent, number>();
    super(
      matchId,
      source,
      {
        name: 'the innings summaries',
        toEvent: (id, item) => {
          const event = toSummaryEvent(id, item);
          lastBalls.set(event, item.lastBallSequence);
          return event;
        },
        numberOf,
      },
      replays,
      problems,
      retryDelayMs,
    );
    this.lastBalls = lastBalls;
  }

  /**
   * @param cursor the last `summarySeq` that the client has, at most the newest one
   * @param lastBallSent the newest ball that this connection has been sent. A summary is held
   *   back until the ball that ended its innings has gone first, and
   *   {@link NumberedFollower.notify} is to be called whenever that changes.
   */
  add(
    link: ClientLink,
    cursor: number,
    lastBallSent: () => number,
  ): NumberedFollower<InningsSummaryEvent> {
    return this.follow(
      new NumberedFollower(
        link,
        cursor,
        numberOf,
        (event) => (this.lastBalls.get(event) ?? Infinity) <= lastBallSent(),
      ),
    );
  }
}
