import { setImmediate as nextTurn } from 'node:timers/promises';
import { describe, expect, it, jest } from '@jest/globals';
import { Logger } from '@nestjs/common';
import type { LiveMessage } from '@krikbuzz/shared';
import type { FinishedCommentary } from '../commentary/commentary.service.js';
import { Limiter } from '../common/limiter.js';
import { ProblemLog } from '../common/problem-log.js';
import type { ClientLink } from './client-link.js';
import { CommentaryChannel, type CommentarySource } from './commentary-channel.js';

class FakeSource implements CommentarySource {
  readonly lines: FinishedCommentary[] = [];

  lastSequences() {
    return Promise.resolve(new Map([['demo', this.lines.at(-1)?.commentarySeq ?? 0]]));
  }

  itemsAfter(_matchId: string, after: number, limit: number) {
    return Promise.resolve(this.lines.filter((line) => line.commentarySeq > after).slice(0, limit));
  }

  /** Lines are finished in this order, not in the order of their balls. */
  finish(ballSeq: number, text: string | null = `Line about ball ${ballSeq}.`) {
    this.lines.push({ ballSeq, commentarySeq: this.lines.length + 1, text });
  }
}

class FakeLink implements ClientLink {
  readonly received: LiveMessage[] = [];
  ready = (): Promise<void> => Promise.resolve();
  send(message: LiveMessage): void {
    this.received.push(message);
  }
}

const settle = async () => {
  for (let turn = 0; turn < 60; turn += 1) await nextTurn();
};

describe('CommentaryChannel', () => {
  const logger = new Logger('test');
  jest.spyOn(logger, 'error').mockImplementation(() => undefined);
  const channel = (source: FakeSource) =>
    new CommentaryChannel('demo', source, new Limiter(2), new ProblemLog(logger), 1);

  it('holds a line back until its ball has been sent on the same connection', async () => {
    const source = new FakeSource();
    source.finish(1);
    source.finish(3);
    source.finish(2, null);
    let lastBall = 1;
    const link = new FakeLink();
    const follower = channel(source).add(link, 0, () => lastBall);

    await settle();
    expect(link.received).toEqual([
      {
        type: 'commentary',
        matchId: 'demo',
        ballSeq: 1,
        text: 'Line about ball 1.',
        commentarySeq: 1,
      },
    ]);

    // Ball 2 does not let the line of ball 3 through, and the order of the lines stays.
    lastBall = 2;
    follower.notify();
    await settle();
    expect(link.received).toHaveLength(1);

    lastBall = 3;
    follower.notify();
    await settle();
    expect(link.received.slice(1)).toEqual([
      {
        type: 'commentary',
        matchId: 'demo',
        ballSeq: 3,
        text: 'Line about ball 3.',
        commentarySeq: 2,
      },
      { type: 'commentary:unavailable', matchId: 'demo', ballSeq: 2, commentarySeq: 3 },
    ]);
  });

  it('remembers a notification that came before it waited', async () => {
    const source = new FakeSource();
    source.finish(5);
    let lastBall = 4;
    const link = new FakeLink();
    const follower = channel(source).add(link, 0, () => lastBall);
    // Comes while the loop is still busy, not waiting yet.
    lastBall = 5;
    follower.notify();

    await settle();
    expect(link.received).toHaveLength(1);
  });
});
