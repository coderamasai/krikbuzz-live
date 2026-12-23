import { Injectable, Logger } from '@nestjs/common';

/**
 * `match` is the match itself, and with it maybe its predictions. `predictions` is only
 * those, `chat` only a new message in its chat, `commentary` only finished AI commentary, and
 * `summary` only a finished AI summary of an innings.
 */
export type MatchChange = 'match' | 'predictions' | 'chat' | 'commentary' | 'summary';
type Listener = (matchId: string, change: MatchChange) => void;

/**
 * Tells other parts of this process that a change to a match has been committed. The
 * news holds no data: whoever is interested reads the match from the database, so
 * nobody can see a ball that was rolled back.
 */
@Injectable()
export class MatchChanges {
  private readonly logger = new Logger(MatchChanges.name);
  private readonly listeners = new Set<Listener>();

  /** Call this after the transaction has committed, never inside it. */
  announce(matchId: string, change: MatchChange = 'match'): void {
    for (const listener of this.listeners) {
      try {
        listener(matchId, change);
      } catch (error) {
        // The change is stored already, and that must not look like a failure.
        this.logger.error('A listener failed', error instanceof Error ? error.stack : error);
      }
    }
  }

  /** @returns a function that ends the subscription */
  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}
