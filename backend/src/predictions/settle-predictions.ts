import { RUNS_BUCKETS } from '@krikbuzz/shared';
import { In, LessThan, type EntityManager } from 'typeorm';
import type { Innings } from '../matches/innings.entity.js';
import { currentOver, type InningsState } from '../scoring/innings.js';
import { bucketOf, pointsFor } from '../scoring/prediction-points.js';
import { PredictionEvent } from './prediction-event.entity.js';
import { Prediction } from './prediction.entity.js';

/** Every process has reported an event long before that. */
const EVENTS_KEPT_FOR_MS = 60 * 60 * 1_000;

type OfInnings = Pick<Prediction, 'matchId' | 'round' | 'inningsNumber'>;
type OfOver = OfInnings & Pick<Prediction, 'overNumber'>;

export interface RecordedBall {
  innings: Pick<Innings, 'id' | 'matchId' | 'round' | 'number'>;
  /** The innings without the ball, and with it. */
  before: InningsState;
  after: InningsState;
}

/**
 * Brings the predictions up to date with a ball. Runs in the transaction that records the
 * ball, so an over cannot be stored as started without its predictions being locked, or as
 * complete without them being scored. A prediction moves on in one direction only, from
 * `submitted` to `locked` to `scored` or `void`, so doing this twice changes nothing.
 */
export async function settlePredictions(
  manager: EntityManager,
  { innings, before, after }: RecordedBall,
): Promise<void> {
  const { matchId, round, number: inningsNumber } = innings;
  const ofInnings = { matchId, round, inningsNumber };
  const overNumber = after.overs.length - 1;
  const ofOver = { ...ofInnings, overNumber };

  if (before.overs.length === 0) {
    // Made while the innings had no row yet.
    await manager.update(Prediction, ofInnings, { inningsId: innings.id });
  }
  if (!currentOver(before)) await lock(manager, ofOver);
  if (!currentOver(after)) await score(manager, ofOver, after.overs[overNumber]!.runs);
  if (after.end) await cancelTheRest(manager, ofInnings);
}

async function lock(manager: EntityManager, over: OfOver): Promise<void> {
  const { affected } = await manager.update(
    Prediction,
    { ...over, status: 'submitted' },
    { status: 'locked' },
  );
  if (affected) await manager.insert(PredictionEvent, { ...over, type: 'locked' });
  await manager.delete(PredictionEvent, {
    matchId: over.matchId,
    createdAt: LessThan(new Date(Date.now() - EVENTS_KEPT_FOR_MS)),
  });
}

async function score(manager: EntityManager, over: OfOver, actualRuns: number): Promise<void> {
  const actualBucket = bucketOf(actualRuns);
  const scoredAt = new Date();
  let count = 0;
  for (const predictedBucket of RUNS_BUCKETS) {
    const { affected } = await manager.update(
      Prediction,
      { ...over, status: 'locked', predictedBucket },
      {
        status: 'scored',
        actualRuns,
        actualBucket,
        points: pointsFor(predictedBucket, actualBucket),
        scoredAt,
      },
    );
    count += affected ?? 0;
  }
  if (count > 0) await manager.insert(PredictionEvent, { ...over, type: 'scored', actualRuns });
}

/**
 * The innings has ended. An over that was cut short, and overs that will never be bowled,
 * have no result, so nobody gains or loses anything by them.
 */
async function cancelTheRest(manager: EntityManager, innings: OfInnings): Promise<void> {
  const result = await manager
    .createQueryBuilder()
    .update(Prediction)
    .set({ status: 'void' })
    .where({ ...innings, status: In(['submitted', 'locked']) })
    .returning('over_number')
    .execute();
  const rows = result.raw as { over_number: number }[];
  const overs = new Set(rows.map((row) => row.over_number));
  for (const overNumber of [...overs].sort((a, b) => a - b)) {
    await manager.insert(PredictionEvent, { ...innings, overNumber, type: 'void' });
  }
}
