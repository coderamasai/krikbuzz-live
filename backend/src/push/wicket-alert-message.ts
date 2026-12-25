import {
  wicketAlertPayloadSchema,
  type PlayerRef,
  type WicketAlertPayload,
  type WicketKind,
} from '@krikbuzz/shared';
import { describeDismissal } from '../matches/match.mapper.js';
import { formatOvers } from '../scoring/rates.js';

/** What a wicket alert says, all of it read from the recorded balls of the innings. */
export interface WicketFacts {
  matchId: string;
  /** The ball on which the wicket fell. */
  sequence: number;
  kind: WicketKind;
  dismissed: PlayerRef;
  bowler: PlayerRef;
  fielder: PlayerRef | null;
  battingTeam: { name: string; code: string };
  /** The innings' score once the ball was bowled, that wicket included. */
  runs: number;
  wickets: number;
  legalBalls: number;
}

const clip = (text: string, length: number) =>
  text.length <= length ? text : `${text.slice(0, length - 1)}…`;

/**
 * For example "Wicket! HCH 87/3" and "Ari Thessel c Marr b Pellow. Harbour City are 87/3 after
 * 9.4 overs." Only facts of the match that every visitor sees: nothing about the fan.
 */
export function wicketAlertMessage(facts: WicketFacts): WicketAlertPayload {
  const players = new Map(
    [facts.dismissed, facts.bowler, facts.fielder]
      .filter((player): player is PlayerRef => player !== null)
      .map((player) => [player.id, player]),
  );
  const how = describeDismissal(
    { kind: facts.kind, bowlerId: facts.bowler.id, fielderId: facts.fielder?.id ?? null },
    (id) => players.get(id) ?? { id, name: 'sub' },
  );
  const score = `${facts.runs}/${facts.wickets}`;
  const overs = formatOvers(facts.legalBalls);
  return wicketAlertPayloadSchema.parse({
    type: 'wicket',
    matchId: facts.matchId,
    sequence: facts.sequence,
    title: clip(`Wicket! ${facts.battingTeam.code} ${score}`, 120),
    body: clip(
      `${facts.dismissed.name} ${how}. ${facts.battingTeam.name} are ${score} after ${overs} overs.`,
      240,
    ),
  });
}
