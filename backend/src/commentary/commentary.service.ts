import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { CommentaryEntry, CommentaryPage, CommentaryQuery } from '@krikbuzz/shared';
import { DataSource, type EntityManager } from 'typeorm';

/** A ball whose commentary is settled: written, or given up on. */
export interface FinishedCommentary {
  ballSeq: number;
  commentarySeq: number;
  /** Null if the ball has no line and will not get one. */
  text: string | null;
}

interface EntryRow {
  ball_sequence: number;
  innings_number: number;
  status: 'pending' | 'generating' | 'ready' | 'unavailable';
  commentary_text: string | null;
  sequence: number | null;
  generated_at: Date | null;
}

const toEntry = (row: EntryRow): CommentaryEntry => ({
  ballSeq: row.ball_sequence,
  innings: row.innings_number,
  // Whether a worker is busy with it is nobody else's business.
  status: row.status === 'generating' ? 'pending' : row.status,
  text: row.status === 'ready' ? row.commentary_text : null,
  commentarySeq: row.sequence,
  generatedAt: row.generated_at?.toISOString() ?? null,
});

/** Reads AI commentary. Writing it is left to the CommentaryWorker. */
@Injectable()
export class CommentaryService {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  /** The commentary of the balls after `since`, in ball order, as of one moment. */
  list(matchId: string, { since, limit }: CommentaryQuery): Promise<CommentaryPage> {
    return this.dataSource.transaction('REPEATABLE READ', async (manager) => {
      const [match] = await manager.query<{ last_sequence: number }[]>(
        'SELECT last_sequence FROM matches WHERE id = $1',
        [matchId],
      );
      if (!match) throw new NotFoundException('Match not found');
      const lastSequence = (await this.lastSequences([matchId], manager)).get(matchId) ?? 0;
      const rows = await manager.query<EntryRow[]>(
        `SELECT ball_sequence, innings_number, status, commentary_text, sequence, generated_at
         FROM ball_commentaries
         WHERE match_id = $1 AND ball_sequence > $2
         ORDER BY ball_sequence
         LIMIT $3`,
        [matchId, since, limit + 1],
      );
      return {
        matchId,
        entries: rows.slice(0, limit).map(toEntry),
        hasMore: rows.length > limit,
        lastSequence,
        lastBall: match.last_sequence,
      };
    });
  }

  /** The `commentarySeq` of the newest finished line of each match, 0 without any. */
  async lastSequences(
    matchIds: readonly string[],
    manager: EntityManager = this.dataSource.manager,
  ): Promise<Map<string, number>> {
    const rows = await manager.query<{ match_id: string; last: number }[]>(
      `SELECT asked.match_id, coalesce(counters.last_sequence, 0) AS last
       FROM unnest($1::text[]) AS asked (match_id)
       LEFT JOIN commentary_counters counters ON counters.match_id = asked.match_id`,
      [matchIds],
    );
    return new Map(rows.map(({ match_id: matchId, last }) => [matchId, last]));
  }

  /** Finished commentary after a `commentarySeq`, in that order. For live connections. */
  async itemsAfter(matchId: string, after: number, limit: number): Promise<FinishedCommentary[]> {
    const rows = await this.dataSource.query<
      { ball_sequence: number; sequence: number; commentary_text: string | null }[]
    >(
      `SELECT ball_sequence, sequence, commentary_text FROM ball_commentaries
       WHERE match_id = $1 AND sequence > $2
       ORDER BY sequence
       LIMIT $3`,
      [matchId, after, limit],
    );
    return rows.map((row) => ({
      ballSeq: row.ball_sequence,
      commentarySeq: row.sequence,
      text: row.commentary_text,
    }));
  }
}
