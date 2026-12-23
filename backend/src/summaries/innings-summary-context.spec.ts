import { describe, expect, it } from '@jest/globals';
import type { WicketKind } from '@krikbuzz/shared';
import { inningsSetup } from '../matches/innings-setup.js';
import type { Player } from '../matches/player.entity.js';
import type { Delivery } from '../scoring/delivery.js';
import {
  applyDelivery,
  mayBowl,
  nextPosition,
  startInnings,
  yetToBat,
  type InningsState,
} from '../scoring/innings.js';
import { toSummaryContext, type SummarySource } from './innings-summary-context.service.js';

const HOME = { id: 'home', name: 'Harbour Hawks' };
const AWAY = { id: 'away', name: 'River Owls' };
const HOME_NAMES = ['Arun Rao', 'Mia Iyer', 'Tom Hale', 'Dev Kumar', 'Sam Cole', 'Ravi Shah'];
const AWAY_NAMES = ['Kiran Das', 'Leo Grant', 'Omar Fadel', 'Jon Pike', 'Eli Marsh', 'Ned Ward'];

const players = [
  ...HOME_NAMES.map((name, index) => ({ id: `h${index + 1}`, name, teamId: HOME.id })),
  ...AWAY_NAMES.map((name, index) => ({ id: `a${index + 1}`, name, teamId: AWAY.id })),
] as Player[];

const match = { format: 't20', oversPerInnings: 2 } as const;

type Ball = Partial<Omit<Delivery, 'wicket'>> & { out?: WicketKind; fielderId?: string };

const dot: Ball = {};
const single: Ball = { runsOffBat: 1 };
const two: Ball = { runsOffBat: 2 };
const four: Ball = { runsOffBat: 4, boundary: true };
const six: Ball = { runsOffBat: 6, boundary: true };
const wide: Ball = { wides: 1 };

/** Bowls the balls through the scoring engine, as the simulator would, and keeps the rows. */
function play(
  innings: SummarySource['innings'],
  balls: Ball[],
): Omit<SummarySource, 'firstInnings'> {
  const fielding = players.filter((player) => player.teamId !== innings.battingTeamId);
  let state: InningsState = startInnings(inningsSetup(match, innings, players));
  const rows: { overNumber: number }[] = [];
  const deliveries: Delivery[] = [];
  for (const { out, fielderId, ...ball } of balls) {
    const [first = '', second = ''] = yetToBat(state);
    const strikerId = state.strikerId ?? first;
    const nonStrikerId = state.nonStrikerId ?? (state.strikerId === null ? second : first);
    const delivery: Delivery = {
      strikerId,
      nonStrikerId,
      bowlerId: fielding.find((player) => mayBowl(state, player.id))!.id,
      runsOffBat: 0,
      wides: 0,
      noBalls: 0,
      byes: 0,
      legByes: 0,
      boundary: false,
      ...ball,
      wicket: out ? { kind: out, dismissedId: strikerId, fielderId: fielderId ?? null } : null,
    };
    rows.push({ overNumber: nextPosition(state).over });
    deliveries.push(delivery);
    state = applyDelivery(state, delivery);
  }
  return { match, innings, teams: [HOME, AWAY], players, balls: rows, deliveries };
}

/** Two overs. Worked out by hand: see the expectations. */
const FIRST_INNINGS: Ball[] = [
  four, // Rao 4
  single, // Rao 5, Iyer on strike
  six, // Iyer 6
  { out: 'caught', fielderId: 'a2' }, // Iyer caught Grant b Das: 11/1, Hale comes in
  wide, // 12
  dot,
  two, // 14/1 after the first over, Rao on strike
  single, // Rao 6, Hale on strike
  four, // Hale 6
  { out: 'bowled' }, // Hale b Grant: 19/2, Kumar comes in
  dot,
  dot,
  single, // 20/2 in 2.0 overs
];

describe('the context of an innings summary', () => {
  it('works out every fact of an innings from its balls', () => {
    const source = play({ number: 1, battingTeamId: HOME.id, target: null }, FIRST_INNINGS);

    const context = toSummaryContext({ ...source, firstInnings: null });

    expect(context?.squad).toEqual([...HOME_NAMES, ...AWAY_NAMES]);
    expect(context?.facts).toEqual({
      innings: 1,
      battingTeam: 'Harbour Hawks',
      bowlingTeam: 'River Owls',
      oversPerInnings: 2,
      total: { runs: 20, wickets: 2, overs: '2.0', score: '20/2' },
      runRate: 10,
      howItEnded: 'the overs ran out',
      target: null,
      targetSet: 21,
      result: null,
      extras: { total: 1, wides: 1, noBalls: 0, byes: 0, legByes: 0 },
      boundaries: { fours: 2, sixes: 1 },
      topScorers: [
        {
          name: 'Mia Iyer',
          runs: 6,
          balls: 2,
          fours: 0,
          sixes: 1,
          notOut: false,
          milestone: null,
        },
        {
          name: 'Arun Rao',
          runs: 6,
          balls: 3,
          fours: 1,
          sixes: 0,
          notOut: true,
          milestone: null,
        },
        {
          name: 'Tom Hale',
          runs: 6,
          balls: 4,
          fours: 1,
          sixes: 0,
          notOut: false,
          milestone: null,
        },
      ],
      topWicketTakers: [
        { name: 'Leo Grant', wickets: 1, runsConceded: 6, overs: '1.0', figures: '1/6' },
        { name: 'Kiran Das', wickets: 1, runsConceded: 14, overs: '1.0', figures: '1/14' },
      ],
      highestPartnership: {
        runs: 11,
        balls: 4,
        batters: ['Arun Rao', 'Mia Iyer'],
        forWicket: 1,
        unbroken: false,
      },
      fallOfWickets: [
        {
          wicket: 1,
          score: 11,
          overs: '0.4',
          inOver: 1,
          batter: 'Mia Iyer',
          howOut: 'caught',
          bowler: 'Kiran Das',
          fielder: 'Leo Grant',
        },
        {
          wicket: 2,
          score: 19,
          overs: '1.3',
          inOver: 2,
          batter: 'Tom Hale',
          howOut: 'bowled',
          bowler: 'Leo Grant',
          fielder: null,
        },
      ],
      scoringPeriods: [{ overs: '1-2', runs: 20, wickets: 2, fours: 2, sixes: 1 }],
      mostRunsInAnOver: { over: 1, bowler: 'Kiran Das', runs: 14, wickets: 1 },
    });
  });

  it('gives the result once the chase has ended', () => {
    const source = play({ number: 2, battingTeamId: AWAY.id, target: 21 }, [six, six, six, four]);

    const context = toSummaryContext({
      ...source,
      firstInnings: { battingTeamId: HOME.id, runs: 20, wickets: 2 },
    });

    expect(context?.facts).toMatchObject({
      innings: 2,
      battingTeam: 'River Owls',
      bowlingTeam: 'Harbour Hawks',
      total: { runs: 22, wickets: 0, overs: '0.4', score: '22/0' },
      howItEnded: 'the target was reached',
      target: 21,
      targetSet: null,
      result: 'River Owls won by 10 wickets',
      topWicketTakers: [],
      fallOfWickets: [],
      highestPartnership: {
        runs: 22,
        balls: 4,
        batters: ['Kiran Das', 'Leo Grant'],
        forWicket: 1,
        unbroken: true,
      },
    });
  });

  it('counts a half-century and a century as what they are', () => {
    // Rao keeps the strike: a single at the end of the first over brings him back to it.
    const sixes = (count: number) => Array.from({ length: count }, () => six);
    const source = play({ number: 1, battingTeamId: HOME.id, target: null }, [
      ...sixes(5),
      single,
      ...sixes(4),
      two,
      single,
    ]);

    const facts = toSummaryContext({ ...source, firstInnings: null })?.facts;

    expect(facts?.topScorers[0]).toMatchObject({
      name: 'Arun Rao',
      runs: 58,
      milestone: 'half-century',
    });
  });

  it('has no context for an innings that has not ended', () => {
    const source = play({ number: 1, battingTeamId: HOME.id, target: null }, [four, single]);

    expect(toSummaryContext({ ...source, firstInnings: null })).toBeNull();
  });

  it('splits a T20 into the powerplay, the middle overs and the last five', () => {
    const t20 = { format: 't20', oversPerInnings: 20 } as const;
    const innings = { number: 1, battingTeamId: HOME.id, target: null };
    // Up to the second wicket, which is all out for a side of three.
    const source = play(innings, FIRST_INNINGS.slice(0, 10));
    // The same balls, as if they had been the 6th and 16th overs of a T20.
    const balls = source.balls.map(({ overNumber }) => ({ overNumber: overNumber === 0 ? 5 : 15 }));

    const context = toSummaryContext({
      ...source,
      players: [...players.slice(0, 3), ...players.slice(6)],
      match: t20,
      balls,
      firstInnings: null,
    });

    expect(context?.facts.howItEnded).toBe('all out');

    expect(context?.facts.scoringPeriods).toEqual([
      { overs: '1-6', runs: 14, wickets: 1, fours: 1, sixes: 1 },
      { overs: '7-15', runs: 0, wickets: 0, fours: 0, sixes: 0 },
      { overs: '16-16', runs: 5, wickets: 1, fours: 1, sixes: 0 },
    ]);
  });
});
