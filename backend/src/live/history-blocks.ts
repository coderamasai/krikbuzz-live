import type { BallMessage } from '@krikbuzz/shared';
import { HISTORY_PAGE_SIZE } from '../matches/matches.service.js';

/** About 15 MB if every block is full. */
const BLOCKS_IN_MEMORY = 20;

/**
 * The stored balls of a match in blocks of equal size, for clients that have a lot to
 * catch up on. Many of them ask for the same balls at the same time, for example after
 * a restart. Stored balls never change, so what was read for one client is right for
 * all of them, and the latest blocks are kept for a while.
 */
export class HistoryBlocks {
  private readonly blocks = new Map<string, Promise<BallMessage[]>>();

  /** @param read returns the balls with `after < seq <= upTo`, in ascending order */
  constructor(private readonly read: (after: number, upTo: number) => Promise<BallMessage[]>) {}

  /** @returns the balls after `cursor`, up to `end`: where its block ends, or the newest ball */
  async after(cursor: number, newest: number): Promise<{ balls: BallMessage[]; end: number }> {
    const start = cursor - (cursor % HISTORY_PAGE_SIZE);
    const end = Math.min(start + HISTORY_PAGE_SIZE, newest);
    const key = `${start}-${end}`;
    const block = this.blocks.get(key) ?? this.read(start, end);
    // A map keeps its entries in the order they were added, so the first one is the
    // one that nobody has asked for the longest.
    this.blocks.delete(key);
    this.blocks.set(key, block);
    if (this.blocks.size > BLOCKS_IN_MEMORY) {
      this.blocks.delete(this.blocks.keys().next().value!);
    }
    try {
      return { balls: (await block).filter(({ seq }) => seq > cursor), end };
    } catch (error) {
      if (this.blocks.get(key) === block) this.blocks.delete(key);
      throw error;
    }
  }
}
