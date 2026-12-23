import { DataSource, type EntityManager } from 'typeorm';
import { DEMO_MATCH_ID } from '@krikbuzz/shared';
import { MatchChanges } from '../../src/matches/match-changes.service.js';
import { MatchScorer } from '../../src/matches/match-scorer.service.js';
import type { Delivery } from '../../src/scoring/delivery.js';
import type { InningsState } from '../../src/scoring/innings.js';
import { simulateDelivery } from '../../src/simulator/simulate-delivery.js';
import type { TestApp } from './test-app.js';

/** Changes the next ball that the simulator would bowl. */
export type Change = (ball: Delivery, state: InningsState) => Delivery;

/** A ball on which nothing happens. */
export const PLAIN = {
  runsOffBat: 0,
  wides: 0,
  noBalls: 0,
  byes: 0,
  legByes: 0,
  boundary: false,
  wicket: null,
} satisfies Partial<Delivery>;

export const runs =
  (runsOffBat: number): Change =>
  (ball) => ({ ...ball, ...PLAIN, runsOffBat });
export const dot = runs(0);
export const wide: Change = (ball) => ({ ...ball, ...PLAIN, wides: 1 });
export const wicket: Change = (ball) => ({
  ...ball,
  ...PLAIN,
  wicket: { kind: 'bowled', dismissedId: ball.strikerId, fielderId: null },
});

/**
 * Bowls and stores one ball, and announces it like the simulator does, but at once.
 * @returns its sequence number
 */
export async function bowl(
  app: TestApp,
  change?: Change,
  matchId = DEMO_MATCH_ID,
): Promise<number> {
  const sequence = await app
    .get(DataSource)
    .transaction((manager) => bowlWith(app, manager, change, matchId));
  app.get(MatchChanges).announce(matchId);
  return sequence;
}

/** Bowls these balls one after the other. */
export async function bowlAll(app: TestApp, changes: readonly Change[]): Promise<void> {
  for (const change of changes) await bowl(app, change);
}

/** Bowls a complete over that brings this many runs. */
export const bowlOver = (app: TestApp, total: number): Promise<void> =>
  bowlAll(app, [dot, runs(total), dot, dot, dot, dot]);

/** Stores a ball in a transaction that is committed, or not, by somebody else. */
export async function bowlWith(
  app: TestApp,
  manager: EntityManager,
  change: Change = (ball) => ball,
  matchId = DEMO_MATCH_ID,
): Promise<number> {
  const scorer = app.get(MatchScorer);
  const match = await scorer.lock(manager, matchId);
  if (!match) throw new Error(`There is no match "${matchId}"`);
  const position = await scorer.position(manager, match, () => match.homeTeamId);
  const roleOf = (id: string) => position.players.get(id)!.role;
  const ball = simulateDelivery(position.state, roleOf, Math.random);
  return scorer.record(manager, position, change(ball, position.state), 'A line of commentary.');
}
