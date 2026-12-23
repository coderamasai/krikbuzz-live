import { describe, expect, it } from '@jest/globals';
import type { CommentaryEntry, CommentaryEvent } from '@krikbuzz/shared';
import { hasPending, lineOf, NO_LINES, withEvent, withPage } from './aiLines';

const entry = (ballSeq: number, status: CommentaryEntry['status'], seq: number | null = null) => ({
  ballSeq,
  innings: 1,
  status,
  text: status === 'ready' ? `Line ${ballSeq}.` : null,
  commentarySeq: seq,
  generatedAt: status === 'ready' ? '2026-12-22T08:00:00.000Z' : null,
});
const line = (
  ballSeq: number,
  commentarySeq: number,
  text = `Live ${ballSeq}.`,
): CommentaryEvent => ({
  type: 'commentary',
  matchId: 'demo',
  ballSeq,
  commentarySeq,
  text,
});
const none = (ballSeq: number, commentarySeq: number): CommentaryEvent => ({
  type: 'commentary:unavailable',
  matchId: 'demo',
  ballSeq,
  commentarySeq,
});

describe('AI commentary lines', () => {
  it('knows nothing until the API has been read', () => {
    expect(lineOf(undefined, 1)).toBeNull();
    expect(lineOf(NO_LINES, 1)).toBeNull();
  });

  it('shows what the API answered, and a ball it did not know yet as pending', () => {
    const { lines, hasGap } = withPage(NO_LINES, 0, {
      entries: [entry(1, 'ready', 1), entry(2, 'unavailable', 2), entry(3, 'pending')],
      lastSequence: 2,
      lastBall: 3,
    });

    expect(hasGap).toBe(false);
    expect(lines.through).toBe(2);
    expect(lineOf(lines, 1)).toEqual({ status: 'ready', text: 'Line 1.' });
    expect(lineOf(lines, 2)).toEqual({ status: 'unavailable' });
    expect(lineOf(lines, 3)).toEqual({ status: 'pending' });
    expect(lineOf(lines, 4)).toEqual({ status: 'pending' });
    expect(hasPending(lines)).toBe(true);
  });

  it('leaves a ball of before AI commentary without a line', () => {
    const { lines } = withPage(NO_LINES, 0, { entries: [], lastSequence: 0, lastBall: 40 });

    expect(lineOf(lines, 40)).toBeNull();
    expect(lineOf(lines, 41)).toEqual({ status: 'pending' });
  });

  it('takes each line once, and keeps a settled line as it is', () => {
    const read = withPage(NO_LINES, 0, {
      entries: [entry(1, 'pending')],
      lastSequence: 0,
      lastBall: 1,
    }).lines;

    const first = withEvent(read, line(1, 1));
    const again = withEvent(first.lines, line(1, 1, 'Another text.'));

    expect(lineOf(first.lines, 1)).toEqual({ status: 'ready', text: 'Live 1.' });
    expect(again.lines.byBall).toBe(first.lines.byBall);
    expect(first.lines.through).toBe(1);
    expect(withEvent(first.lines, none(2, 2)).lines.byBall.get(2)).toEqual({
      status: 'unavailable',
    });
  });

  it('keeps what came live before the API answered, and notices news that came by neither', () => {
    // Connected before the API was read, and so after line 5: lines 6 and 7 were missed.
    const early = withEvent(NO_LINES, line(9, 8));
    expect(early.hasGap).toBe(false);
    expect(early.lines.liveFrom).toBe(8);

    const read = withPage(early.lines, 0, {
      entries: [entry(4, 'ready', 5)],
      lastSequence: 5,
      lastBall: 8,
    });
    expect(read.hasGap).toBe(true);
    expect(lineOf(read.lines, 9)).toEqual({ status: 'ready', text: 'Live 9.' });

    const again = withPage(read.lines, 0, {
      entries: [entry(4, 'ready', 5), entry(7, 'ready', 6), entry(8, 'ready', 7)],
      lastSequence: 8,
      lastBall: 9,
    });
    expect(again.hasGap).toBe(false);
    expect(again.lines.liveFrom).toBeNull();
    expect(lineOf(again.lines, 9)).toEqual({ status: 'ready', text: 'Live 9.' });
  });

  it('notices a line that was skipped on the live connection', () => {
    const read = withPage(NO_LINES, 0, { entries: [], lastSequence: 3, lastBall: 3 }).lines;

    expect(withEvent(read, line(4, 4)).hasGap).toBe(false);
    expect(withEvent(read, line(6, 6)).hasGap).toBe(true);
  });

  it('lets go of the lines of an earlier round', () => {
    const first = withPage(NO_LINES, 0, {
      entries: [entry(1, 'ready', 1)],
      lastSequence: 1,
      lastBall: 1,
    }).lines;
    const next = withPage(first, 200, { entries: [], lastSequence: 1, lastBall: 201 }).lines;

    expect(next.byBall.size).toBe(0);
  });
});
