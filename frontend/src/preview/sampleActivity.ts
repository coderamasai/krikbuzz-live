import type { Exchange } from '../features/ask/types';
import type { Calls, LeaderboardData } from '../features/predictions/types';
import { sampleDetail } from './sampleMatches';

export const sampleCalls: Calls = {
  match: sampleDetail.summary,
  audience: 'fan',
  startsAgain: true,
  locked: {
    title: 'Over 17 is in play',
    detail: '8 runs from 4 legal balls so far',
    bucket: '6-10',
  },
  questions: [
    {
      question: {
        over: { round: 1, innings: 2, over: 17 },
        title: 'How many runs will over 18 bring?',
        context: 'Copper Valley batting, second innings. Balls 17.1 to 17.6.',
        closes: 'Locks in 2 balls',
        ballsLeft: 2,
      },
      state: { status: 'open' },
    },
    {
      question: {
        over: { round: 1, innings: 2, over: 18 },
        title: 'How many runs will over 19 bring?',
        context: 'Copper Valley batting, second innings. Balls 18.1 to 18.6.',
        closes: 'Locks when over 19 starts',
      },
      state: { status: 'submitted', bucket: '11+' },
    },
  ],
  results: [
    {
      id: '3',
      title: 'Over 16, second innings',
      detail: 'You said 11+. It brought 15 runs.',
      points: 10,
    },
    {
      id: '2',
      title: 'Over 15, second innings',
      detail: 'You said 11+. It brought 9 runs.',
      points: 3,
    },
    {
      id: '1',
      title: 'Over 13, second innings',
      detail: 'You said 11+. It brought 4 runs.',
      points: 0,
    },
  ],
};

const player = (
  rank: number,
  name: string,
  correctPredictions: number,
  totalPredictions: number,
  totalPoints: number,
) => ({ id: name, name, rank, correctPredictions, totalPredictions, totalPoints });

const sampleUser = player(4, 'Sample user', 6, 11, 69);

export const sampleLeaderboard: LeaderboardData = {
  total: 6,
  rows: [
    player(1, 'Tamsin O.', 8, 12, 89),
    player(2, 'Dev K.', 7, 13, 79),
    player(2, 'Imani R.', 7, 14, 79),
    sampleUser,
    player(5, 'Lucas B.', 5, 12, 62),
    player(6, 'Noor A.', 4, 9, 46),
  ],
  own: sampleUser,
};

export const sampleExchanges: Exchange[] = [
  {
    id: 'sample-1',
    question: 'What does the chasing side need from here?',
    state: {
      status: 'answered',
      text: 'Copper Valley need 28 runs from 20 balls to reach their target of 187, with 5 wickets in hand.',
      answeredAt: '2026-05-02T18:42:00.000Z',
    },
  },
  {
    id: 'sample-2',
    question: 'Did anyone get injured?',
    state: {
      status: 'answered',
      text: "I can't verify that from the available match data. The match data records no injuries, so I won't speculate.",
      answeredAt: '2026-05-02T18:43:00.000Z',
    },
  },
];
