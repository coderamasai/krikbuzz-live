import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { InningsAiSummary, InningsHighlight } from '@krikbuzz/shared';
import { DataSource } from 'typeorm';
import { formatOvers } from '../scoring/rates.js';
import type { SummaryJobStatus } from './innings-summary.entity.js';

/** An innings whose summary is settled: written, or given up on. */
export interface FinishedSummary {
  inningsId: string;
  summarySeq: number;
  /** Null if the innings has no summary and will not get one. */
  highlights: InningsHighlight[] | null;
  /** The ball that ended the innings, which goes to a live client first. */
  lastBallSequence: number;
}

interface SummaryRow {
  id: string;
  number: number;
  round: number;
  total_runs: number;
  wickets: number;
  legal_balls: number;
  closed_at: Date | null;
  team_id: string;
  team_name: string;
  team_code: string;
  status: SummaryJobStatus | null;
  highlights: InningsHighlight[] | null;
  sequence: number | null;
  completed_at: Date | null;
}

/** What the API says about the summary of an innings. Being written is nobody else's business. */
function statusOf(row: SummaryRow): InningsAiSummary['status'] {
  if (row.closed_at === null) return 'in_progress';
  // An innings that ended before there were summaries has none, and will never get one.
  if (row.status === null) return 'unavailable';
  return row.status === 'generating' ? 'pending' : row.status;
}

/** Reads AI innings summaries. Writing them is left to the InningsSummaryWorker. */
@Injectable()
export class InningsSummaryReader {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  /** @throws {NotFoundException} if there is no such match, or no such innings in it */
  get(matchId: string, inningsId: string): Promise<InningsAiSummary> {
    return this.dataSource.transaction('REPEATABLE READ', async (manager) => {
      const [match] = await manager.query<unknown[]>('SELECT 1 FROM matches WHERE id = $1', [
        matchId,
      ]);
      if (!match) throw new NotFoundException('Match not found');
      const [row] = await manager.query<SummaryRow[]>(
        `SELECT innings.id, innings.number, innings.round, innings.total_runs, innings.wickets,
                innings.legal_balls, innings.closed_at, teams.id AS team_id,
                teams.name AS team_name, teams.code AS team_code, summaries.status,
                summaries.highlights, summaries.sequence, summaries.completed_at
         FROM innings
         JOIN teams ON teams.id = innings.batting_team_id
         LEFT JOIN innings_summaries summaries ON summaries.innings_id = innings.id
         WHERE innings.id = $2 AND innings.match_id = $1`,
        [matchId, inningsId],
      );
      if (!row) throw new NotFoundException('Innings not found');
      const status = statusOf(row);
      return {
        matchId,
        inningsId: row.id,
        innings: row.number,
        round: row.round,
        battingTeam: { id: row.team_id, name: row.team_name, code: row.team_code },
        score: {
          runs: row.total_runs,
          wickets: row.wickets,
          legalBalls: row.legal_balls,
          overs: formatOvers(row.legal_balls),
        },
        status,
        highlights: status === 'ready' ? row.highlights : null,
        summarySeq: row.sequence,
        generatedAt: status === 'ready' ? (row.completed_at?.toISOString() ?? null) : null,
      };
    });
  }

  /** The `summarySeq` of the newest finished summary of each match, 0 without any. */
  async lastSequences(matchIds: readonly string[]): Promise<Map<string, number>> {
    const rows = await this.dataSource.query<{ match_id: string; last: number }[]>(
      `SELECT asked.match_id, coalesce(counters.last_sequence, 0) AS last
       FROM unnest($1::text[]) AS asked (match_id)
       LEFT JOIN summary_counters counters ON counters.match_id = asked.match_id`,
      [matchIds],
    );
    return new Map(rows.map(({ match_id: matchId, last }) => [matchId, last]));
  }

  /** Finished summaries after a `summarySeq`, in that order. For live connections. */
  async itemsAfter(matchId: string, after: number, limit: number): Promise<FinishedSummary[]> {
    const rows = await this.dataSource.query<
      {
        innings_id: string;
        sequence: number;
        highlights: InningsHighlight[] | null;
        last_ball_sequence: number;
      }[]
    >(
      `SELECT innings_id, sequence, highlights, last_ball_sequence FROM innings_summaries
       WHERE match_id = $1 AND sequence > $2
       ORDER BY sequence
       LIMIT $3`,
      [matchId, after, limit],
    );
    return rows.map((row) => ({
      inningsId: row.innings_id,
      summarySeq: row.sequence,
      highlights: row.highlights,
      lastBallSequence: row.last_ball_sequence,
    }));
  }
}
