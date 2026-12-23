import type { CommentaryEntry, CommentaryEvent } from '@krikbuzz/shared';

/** The AI commentary of one ball, as the page shows it. */
export type AiLine =
  { status: 'ready'; text: string } | { status: 'pending' } | { status: 'unavailable' };

/** The AI commentary of a match, as far as the page knows it. */
export interface AiLines {
  /** By the sequence number of the ball that each line is about. */
  byBall: ReadonlyMap<number, AiLine>;
  /** The newest `commentarySeq` that the page has: the cursor of the live connection. */
  through: number;
  /** Whether the API has been read. Until then, only news from the live connection is known. */
  isRead: boolean;
  /** A ball up to this one without an entry was bowled before AI commentary began. */
  lastBall: number;
  /** The first news that came live before the API was read, to find out whether any was missed. */
  liveFrom: number | null;
}

export const NO_LINES: AiLines = {
  byBall: new Map(),
  through: 0,
  isRead: false,
  lastBall: 0,
  liveFrom: null,
};

const isSettled = (line: AiLine | undefined) => line !== undefined && line.status !== 'pending';

function toLine({ status, text }: CommentaryEntry): AiLine {
  if (status === 'ready' && text !== null) return { status: 'ready', text };
  return status === 'unavailable' ? { status: 'unavailable' } : { status: 'pending' };
}

/**
 * What the API answered, together with what arrived live in the meantime. A line that is
 * settled stays as it is: lines never change once written.
 * @param since the ball after which the API was read. Older lines are let go.
 * @returns the lines, and whether news was missed between the answer and the live connection
 */
export function withPage(
  lines: AiLines,
  since: number,
  page: { entries: readonly CommentaryEntry[]; lastSequence: number; lastBall: number },
): { lines: AiLines; hasGap: boolean } {
  const byBall = new Map([...lines.byBall].filter(([ball]) => ball > since));
  for (const entry of page.entries) {
    if (!isSettled(byBall.get(entry.ballSeq))) byBall.set(entry.ballSeq, toLine(entry));
  }
  // The live connection began later than the answer, and so news in between came by neither.
  const hasGap = lines.liveFrom !== null && lines.liveFrom > page.lastSequence + 1;
  return {
    lines: {
      byBall,
      through: Math.max(lines.through, page.lastSequence),
      isRead: true,
      lastBall: Math.max(lines.lastBall, page.lastBall),
      liveFrom: hasGap ? lines.liveFrom : null,
    },
    hasGap,
  };
}

/** @returns the lines with the news, and whether news was missed before it */
export function withEvent(
  lines: AiLines,
  event: CommentaryEvent,
): { lines: AiLines; hasGap: boolean } {
  const known = lines.byBall.get(event.ballSeq);
  if (isSettled(known)) {
    return {
      lines: { ...lines, through: Math.max(lines.through, event.commentarySeq) },
      hasGap: false,
    };
  }
  const hasGap = lines.isRead && event.commentarySeq > lines.through + 1;
  const byBall = new Map(lines.byBall);
  byBall.set(
    event.ballSeq,
    event.type === 'commentary' ? { status: 'ready', text: event.text } : { status: 'unavailable' },
  );
  return {
    lines: {
      ...lines,
      byBall,
      through: Math.max(lines.through, event.commentarySeq),
      liveFrom: lines.isRead ? lines.liveFrom : (lines.liveFrom ?? event.commentarySeq),
    },
    hasGap,
  };
}

/**
 * The AI commentary of a ball. A ball that the API did not know yet is waiting for its line.
 * @returns null if the ball has none and never will, or while nothing is known
 */
export function lineOf(lines: AiLines | undefined, ballSeq: number): AiLine | null {
  if (!lines?.isRead) return null;
  return lines.byBall.get(ballSeq) ?? (ballSeq > lines.lastBall ? { status: 'pending' } : null);
}

/** Whether a line is still being written, which is worth asking the API about. */
export const hasPending = (lines: AiLines | undefined): boolean =>
  !!lines && [...lines.byBall.values()].some((line) => line.status === 'pending');
