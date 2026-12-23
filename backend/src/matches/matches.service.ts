import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { MatchBall, MatchDetail, MatchStatus, MatchSummary } from '@krikbuzz/shared';
import { DataSource, In, type EntityManager } from 'typeorm';
import { scoreInnings } from '../scoring/innings.js';
import { Ball } from './ball.entity.js';
import { toDelivery } from './delivery.mapper.js';
import { inningsSetup } from './innings-setup.js';
import { Innings } from './innings.entity.js';
import { MatchSimulation } from './match-simulation.entity.js';
import { Match } from './match.entity.js';
import {
  playerFinder,
  toMatchBall,
  toMatchSummary,
  toScorecard,
  type FindPlayer,
} from './match.mapper.js';
import { Player } from './player.entity.js';

export const HISTORY_PAGE_SIZE = 500;
const TEAMS = { homeTeam: true, awayTeam: true } as const;
const LIST_ORDER: Record<MatchStatus, number> = { live: 0, scheduled: 1, completed: 2 };

export interface BallHistoryPages {
  lastSequence: number;
  pages: AsyncIterable<MatchBall[]>;
}

/** What to compare to find out whether a match has changed. */
export interface MatchVersion {
  matchId: string;
  lastSequence: number;
  /** Null for a match that is not simulated. */
  isRunning: boolean | null;
}

/** Everything that is read about matches. Writing is left to the MatchScorer. */
@Injectable()
export class MatchesService {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  /** Live matches first, then the next to start, then the latest results. */
  list(): Promise<MatchSummary[]> {
    return this.snapshot(async (manager) => {
      const matches = await manager.find(Match, { relations: TEAMS });
      const innings = await this.recentInnings(manager);
      const simulations = await manager.find(MatchSimulation);
      const startsAt = (match: Match) => match.startsAt?.getTime() ?? Infinity;
      return matches
        .sort((a, b) => {
          const byStatus = LIST_ORDER[a.status] - LIST_ORDER[b.status];
          if (byStatus !== 0) return byStatus;
          if (startsAt(a) === startsAt(b)) return a.id.localeCompare(b.id);
          const ascending = startsAt(a) < startsAt(b) ? -1 : 1;
          return a.status === 'completed' ? -ascending : ascending;
        })
        .map((match) =>
          toMatchSummary(
            match,
            innings.filter((each) => each.matchId === match.id),
            simulations.find((each) => each.matchId === match.id) ?? null,
          ),
        );
    });
  }

  detail(matchId: string): Promise<MatchDetail> {
    return this.snapshot((manager) => this.detailIn(manager, matchId));
  }

  /** For callers that read more about the match at the same moment, in their own snapshot. */
  async detailIn(manager: EntityManager, matchId: string): Promise<MatchDetail> {
    const match = await this.find(manager, matchId);
    const innings = await this.recentInnings(manager, matchId);
    const simulation = await manager.findOneBy(MatchSimulation, { matchId });
    const players = await this.players(manager, match);
    const findPlayer = playerFinder(players);

    let firstSequence: number | null = null;
    const scorecards = [];
    for (const each of innings.filter(({ round }) => round === match.round)) {
      const balls = await manager.find(Ball, {
        where: { inningsId: each.id },
        order: { sequence: 'ASC' },
      });
      firstSequence ??= balls[0]?.sequence ?? null;
      const state = scoreInnings(inningsSetup(match, each, players), balls.map(toDelivery));
      scorecards.push(toScorecard(each, state, findPlayer));
    }
    return { ...toMatchSummary(match, innings, simulation), scorecards, firstSequence };
  }

  /** Cheap enough to be asked all the time. Leaves out matches that do not exist. */
  async versions(matchIds: string[]): Promise<MatchVersion[]> {
    const { manager } = this.dataSource;
    const [matches, simulations] = await Promise.all([
      manager.find(Match, {
        select: { id: true, lastSequence: true },
        where: { id: In(matchIds) },
      }),
      manager.find(MatchSimulation, {
        select: { matchId: true, state: true },
        where: { matchId: In(matchIds) },
      }),
    ]);
    return matches.map(({ id, lastSequence }) => {
      const simulation = simulations.find(({ matchId }) => matchId === id);
      return {
        matchId: id,
        lastSequence,
        isRunning: simulation ? simulation.state === 'running' : null,
      };
    });
  }

  /**
   * Every ball after `since`, in ascending order, up to the newest one at this moment.
   * A simulated match collects tens of thousands of balls a day, so they are read in
   * pages and never held in memory together. The first page is read before this
   * returns, so that a database problem can still be answered with an error status.
   */
  async ballHistory(matchId: string, since: number): Promise<BallHistoryPages> {
    const { manager } = this.dataSource;
    const match = await this.find(manager, matchId);
    const findPlayer = playerFinder(await this.players(manager, match));
    const readAfter = (after: number) => this.historyPage(manager, match, after, findPlayer);
    const first = await readAfter(since);

    async function* pages(): AsyncGenerator<MatchBall[]> {
      let page = first;
      while (page.length > 0) {
        yield page;
        const last = page.at(-1);
        page = last && page.length === HISTORY_PAGE_SIZE ? await readAfter(last.sequence) : [];
      }
    }
    return { lastSequence: match.lastSequence, pages: pages() };
  }

  private async historyPage(
    manager: EntityManager,
    match: Match,
    after: number,
    findPlayer: FindPlayer,
  ): Promise<MatchBall[]> {
    const balls = await manager
      .createQueryBuilder(Ball, 'ball')
      .innerJoinAndSelect('ball.innings', 'innings')
      .where('ball.matchId = :matchId', { matchId: match.id })
      .andWhere('ball.sequence > :after', { after })
      .andWhere('ball.sequence <= :newest', { newest: match.lastSequence })
      .orderBy('ball.sequence', 'ASC')
      .limit(HISTORY_PAGE_SIZE)
      .getMany();
    return balls.map((ball) => toMatchBall(ball, findPlayer));
  }

  /** All queries of `read` see the same moment, even while balls are being bowled. */
  private snapshot<T>(read: (manager: EntityManager) => Promise<T>): Promise<T> {
    return this.dataSource.transaction('REPEATABLE READ', read);
  }

  private async find(manager: EntityManager, id: string): Promise<Match> {
    const match = await manager.findOne(Match, { where: { id }, relations: TEAMS });
    if (!match) throw new NotFoundException('Match not found');
    return match;
  }

  private players(manager: EntityManager, match: Match): Promise<Player[]> {
    return manager.find(Player, {
      where: [{ teamId: match.homeTeamId }, { teamId: match.awayTeamId }],
      order: { battingPosition: 'ASC' },
    });
  }

  /** The current round of each match, and the one before it for its result. */
  private recentInnings(manager: EntityManager, matchId?: string): Promise<Innings[]> {
    const query = manager
      .createQueryBuilder(Innings, 'innings')
      .innerJoin('innings.match', 'match')
      .where('innings.round >= match.round - 1')
      .orderBy('innings.round', 'ASC')
      .addOrderBy('innings.number', 'ASC');
    if (matchId !== undefined) query.andWhere('match.id = :matchId', { matchId });
    return query.getMany();
  }
}
