import type { MatchDetail, MatchSummary, Team } from '../features/matches/types';

/**
 * Fictional teams, players and scores for reviewing the designs. Only the
 * development preview uses them, under a label that says so.
 */
const TEAM = {
  kites: { name: 'Harbour Kites', code: 'HBK' },
  valley: { name: 'Copper Valley', code: 'CPV' },
  rovers: { name: 'Northgate Rovers', code: 'NGR' },
  saltwater: { name: 'Saltwater XI', code: 'SWX' },
  foxes: { name: 'Highland Foxes', code: 'HFX' },
  union: { name: 'Riverside Union', code: 'RVU' },
} satisfies Record<string, Team>;

/** A time relative to today, so the samples never look out of date. */
function at(days: number, hour: number): string {
  const date = new Date();
  date.setDate(date.getDate() + days);
  date.setHours(hour, 30, 0, 0);
  return date.toISOString();
}

export const sampleDetail: MatchDetail = {
  summary: {
    id: 'sample-chase',
    status: 'live',
    format: 't20',
    competition: 'Sample T20 Cup',
    venue: 'Harbour Ground',
    startsAt: at(0, 18),
    sides: [
      { team: TEAM.kites, innings: [{ runs: 186, wickets: 6, balls: 120 }] },
      { team: TEAM.valley, innings: [{ runs: 159, wickets: 5, balls: 100 }] },
    ],
    battingSide: 1,
    note: 'Copper Valley need 28 runs from 20 balls',
  },
  innings: {
    battingSide: 1,
    target: 187,
    ballsRemaining: 20,
    partnership: { runs: 16, balls: 7 },
    batting: [
      { name: 'Rao', status: 'c Mehta b Cole', runs: 44, balls: 30, fours: 5, sixes: 1 },
      { name: 'Lindqvist', status: 'b Okafor', runs: 12, balls: 10, fours: 2, sixes: 0 },
      { name: 'Moreno', status: 'not out', runs: 57, balls: 34, fours: 4, sixes: 3 },
      { name: 'Nair', status: 'lbw b Cole', runs: 9, balls: 8, fours: 1, sixes: 0 },
      { name: 'Adeyemi', status: 'run out (Mehta)', runs: 18, balls: 11, fours: 1, sixes: 1 },
      { name: 'Walsh', status: 'c Silva b Okafor', runs: 6, balls: 4, fours: 1, sixes: 0 },
      { name: 'Petrov', status: 'not out', runs: 4, balls: 3, fours: 0, sixes: 0, onStrike: true },
    ],
    extras: 9,
    bowling: [
      { name: 'Okafor', balls: 24, maidens: 0, runs: 31, wickets: 2 },
      { name: 'Cole', balls: 22, maidens: 0, runs: 29, wickets: 2, isBowling: true },
      { name: 'Silva', balls: 24, maidens: 0, runs: 38, wickets: 0 },
      { name: 'Mehta', balls: 18, maidens: 0, runs: 30, wickets: 0 },
      { name: 'Brandt', balls: 12, maidens: 0, runs: 28, wickets: 0 },
    ],
    recentOvers: [
      {
        number: 17,
        balls: [
          { kind: 'runs', runs: 3 },
          { kind: 'runs', runs: 4 },
          { kind: 'runs', runs: 0 },
          { kind: 'runs', runs: 1 },
        ],
      },
      {
        number: 16,
        balls: [
          { kind: 'runs', runs: 6 },
          { kind: 'runs', runs: 1 },
          { kind: 'wicket', runs: 0 },
          { kind: 'runs', runs: 0 },
          { kind: 'wide', runs: 1 },
          { kind: 'runs', runs: 1 },
          { kind: 'runs', runs: 6 },
        ],
      },
      {
        number: 15,
        balls: [
          { kind: 'runs', runs: 1 },
          { kind: 'runs', runs: 4 },
          { kind: 'runs', runs: 0 },
          { kind: 'runs', runs: 2 },
          { kind: 'runs', runs: 1 },
          { kind: 'runs', runs: 2 },
        ],
      },
    ],
    runsPerOver: [7, 9, 4, 11, 8, 12, 6, 10, 13, 7, 9, 11, 5, 14, 10, 15, 8].map((runs, index) => ({
      runs,
      wickets: [3, 7, 10, 13, 16].includes(index + 1) ? 1 : 0,
    })),
    commentary: [
      {
        id: '16.4',
        sequence: 101,
        over: '16.4',
        ball: { kind: 'runs', runs: 1 },
        text: 'Worked off the pads to deep midwicket. Moreno hands the strike to Petrov.',
      },
      {
        id: '16.3',
        sequence: 100,
        over: '16.3',
        ball: { kind: 'runs', runs: 0 },
        text: 'Yorker from Cole, dug out back down the pitch.',
      },
      {
        id: '16.2',
        sequence: 99,
        over: '16.2',
        ball: { kind: 'runs', runs: 4 },
        text: 'Short and wide. Moreno leans back and cuts it past point.',
      },
      {
        id: '16.1',
        sequence: 98,
        over: '16.1',
        ball: { kind: 'runs', runs: 3 },
        text: 'Petrov drives over cover and they run hard. Saved just inside the rope.',
      },
      {
        id: '15.6',
        sequence: 96,
        over: '15.6',
        ball: { kind: 'runs', runs: 6 },
        text: 'Moreno picks the length early and sends it over long-on.',
      },
      {
        id: '15.3',
        sequence: 93,
        over: '15.3',
        ball: { kind: 'wicket', runs: 0 },
        text: 'Walsh goes for the big one and finds Silva at deep square leg. Okafor has two.',
      },
    ],
  },
};

export const sampleMatches: MatchSummary[] = [
  sampleDetail.summary,
  {
    id: 'sample-day-two',
    status: 'live',
    format: 'test',
    competition: 'Sample Test Series',
    venue: 'Northgate Oval',
    startsAt: at(-1, 10),
    sides: [
      { team: TEAM.rovers, innings: [{ runs: 312, wickets: 10, balls: 579 }] },
      { team: TEAM.saltwater, innings: [{ runs: 148, wickets: 4, balls: 276 }] },
    ],
    battingSide: 1,
    note: 'Day 2, Saltwater XI trail by 164 runs',
  },
  {
    id: 'sample-next-1',
    status: 'upcoming',
    format: 't20',
    competition: 'Sample T20 Cup',
    venue: 'Fox Hill Park',
    startsAt: at(1, 18),
    sides: [
      { team: TEAM.foxes, innings: [] },
      { team: TEAM.union, innings: [] },
    ],
  },
  {
    id: 'sample-next-2',
    status: 'upcoming',
    format: 'odi',
    competition: 'Sample One-Day League',
    venue: 'Valley Road',
    startsAt: at(3, 13),
    sides: [
      { team: TEAM.valley, innings: [] },
      { team: TEAM.rovers, innings: [] },
    ],
  },
  {
    id: 'sample-next-3',
    status: 'upcoming',
    format: 't20',
    competition: 'Sample T20 Cup',
    venue: 'Harbour Ground',
    startsAt: at(4, 18),
    sides: [
      { team: TEAM.kites, innings: [] },
      { team: TEAM.saltwater, innings: [] },
    ],
  },
  {
    id: 'sample-result-1',
    status: 'completed',
    format: 't20',
    competition: 'Sample T20 Cup',
    venue: 'Fox Hill Park',
    startsAt: at(-2, 18),
    sides: [
      { team: TEAM.foxes, innings: [{ runs: 171, wickets: 7, balls: 120 }] },
      { team: TEAM.union, innings: [{ runs: 148, wickets: 10, balls: 112 }] },
    ],
    note: 'Highland Foxes won by 23 runs',
  },
  {
    id: 'sample-result-2',
    status: 'completed',
    format: 'odi',
    competition: 'Sample One-Day League',
    venue: 'Saltwater Bay',
    startsAt: at(-4, 13),
    sides: [
      { team: TEAM.saltwater, innings: [{ runs: 244, wickets: 9, balls: 300 }] },
      { team: TEAM.rovers, innings: [{ runs: 245, wickets: 6, balls: 281 }] },
    ],
    note: 'Northgate Rovers won by 4 wickets',
  },
  {
    id: 'sample-result-3',
    status: 'completed',
    format: 'test',
    competition: 'Sample Test Series',
    venue: 'Riverside',
    startsAt: at(-9, 10),
    sides: [
      {
        team: TEAM.valley,
        innings: [
          { runs: 287, wickets: 10, balls: 531 },
          { runs: 198, wickets: 10, balls: 402 },
        ],
      },
      {
        team: TEAM.union,
        innings: [
          { runs: 341, wickets: 10, balls: 618 },
          { runs: 145, wickets: 3, balls: 240 },
        ],
      },
    ],
    note: 'Riverside Union won by 7 wickets',
  },
];
