import type { InningsSetup } from '../scoring/innings.js';
import type { Innings } from './innings.entity.js';
import type { Match } from './match.entity.js';
import type { Player } from './player.entity.js';

/** In limited overs, a bowler may bowl a fifth of the innings. */
const BOWLERS_NEEDED = 5;

/** @param players both teams, in batting order */
export function inningsSetup(
  match: Pick<Match, 'format' | 'oversPerInnings'>,
  innings: Pick<Innings, 'battingTeamId' | 'target'>,
  players: readonly Player[],
): InningsSetup {
  const ids = (batting: boolean) =>
    players
      .filter((player) => (player.teamId === innings.battingTeamId) === batting)
      .map((player) => player.id);
  return {
    battingIds: ids(true),
    fieldingIds: ids(false),
    oversLimit: match.oversPerInnings,
    oversPerBowler:
      match.oversPerInnings === null ? null : Math.ceil(match.oversPerInnings / BOWLERS_NEEDED),
    freeHits: match.format !== 'test',
    target: innings.target,
  };
}
