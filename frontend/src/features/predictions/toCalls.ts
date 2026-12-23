import type {
  Leaderboard,
  MatchDetail,
  OwnPredictions,
  Prediction,
  PublicUser,
} from '@krikbuzz/shared';
import { plural } from '../matches/format';
import type { MatchSummary } from '../matches/types';
import { findOvers, isSameOver, overKey, type OpenOver, type OverInPlay } from './overs';
import type {
  Calls,
  LeaderboardData,
  LockedOver,
  PredictionQuestion,
  PredictionResult,
  PredictionState,
} from './types';
import type { Submission, Submissions } from './usePredictions';

/** The next over, and the one after it. */
const OPEN_OVERS = 2;

/** The API counts overs from 0. People count them from 1. */
const overName = (over: number): string => `over ${over + 1}`;
const capitalize = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);
const inInnings = (innings: number): string => (innings === 1 ? 'first innings' : 'second innings');

function toQuestion(match: MatchDetail, over: OpenOver): PredictionQuestion {
  const { ballsLeft } = over;
  const team = match.teams.find(({ id }) => id === over.battingTeamId);
  const innings = inInnings(over.innings);
  const isNextGame = over.round > (match.simulation?.round ?? 1);
  const who = isNextGame
    ? `Next game, ${innings}`
    : team
      ? `${team.name} batting, ${innings}`
      : capitalize(innings);
  return {
    over: { round: over.round, innings: over.innings, over: over.over },
    title: `How many runs will ${overName(over.over)} bring?`,
    context: `${who}. Balls ${over.over}.1 to ${over.over}.6.`,
    closes:
      ballsLeft === null
        ? `Locks when ${overName(over.over)} starts`
        : ballsLeft === 0
          ? 'Locks with the next ball'
          : `Locks in ${plural(ballsLeft, 'ball')}`,
    ballsLeft: ballsLeft ?? undefined,
  };
}

function toState(
  prediction: Prediction | undefined,
  submission: Submission | undefined,
): PredictionState {
  if (prediction) return { status: 'submitted', bucket: prediction.bucket };
  if (submission?.status === 'sending') return { status: 'submitting', bucket: submission.bucket };
  return { status: 'open', problem: submission?.message };
}

const toLocked = (over: OverInPlay, prediction: Prediction | undefined): LockedOver => ({
  title: `${capitalize(overName(over.over))} is in play`,
  detail: `${plural(over.runs, 'run')} from ${plural(over.legalBalls, 'legal ball')} so far`,
  bucket: prediction?.bucket ?? null,
});

function toResult(prediction: Prediction, currentRound: number): PredictionResult {
  const { id, round, innings, over, bucket, actualRuns, points } = prediction;
  const place = `${capitalize(overName(over))}, ${inInnings(innings)}`;
  return {
    id,
    title: round === currentRound ? place : `${place}, earlier game`,
    detail:
      actualRuns === null
        ? `You said ${bucket}. The innings ended before the over was complete.`
        : `You said ${bucket}. It brought ${plural(actualRuns, 'run')}.`,
    points,
  };
}

interface CallsInput {
  match: MatchDetail;
  summary: MatchSummary;
  audience: Calls['audience'];
  own: OwnPredictions | undefined;
  submissions: Submissions;
}

export function toCalls({ match, summary, audience, own, submissions }: CallsInput): Calls {
  const { inPlay, open } = findOvers(match, OPEN_OVERS);
  const predictions = own?.predictions ?? [];
  const find = (over: OpenOver | OverInPlay) => predictions.find((each) => isSameOver(each, over));
  return {
    match: summary,
    audience,
    startsAgain: match.simulation !== null,
    locked: inPlay && toLocked(inPlay, find(inPlay)),
    questions: open.map((over) => ({
      question: toQuestion(match, over),
      state:
        audience === 'fan' ? toState(find(over), submissions[overKey(over)]) : { status: 'guest' },
    })),
    results: predictions
      .filter(({ status }) => status === 'scored' || status === 'void')
      .map((prediction) => toResult(prediction, match.simulation?.round ?? 1)),
  };
}

export function toLeaderboard(
  { total, entries }: Leaderboard,
  fan: PublicUser | null,
  own: OwnPredictions | undefined,
): LeaderboardData {
  return {
    total,
    rows: entries.map(({ user, ...standing }) => ({ ...user, ...standing })),
    own: fan && own?.standing ? { id: fan.id, name: fan.name, ...own.standing } : null,
  };
}
