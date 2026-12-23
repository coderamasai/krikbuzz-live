import {
  PREDICTION_STATUSES,
  RUNS_BUCKETS,
  type PredictionStatus,
  type RunsBucket,
} from '@krikbuzz/shared';
import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
} from 'typeorm';
import { Innings } from '../matches/innings.entity.js';
import { Match } from '../matches/match.entity.js';
import { User } from '../users/user.entity.js';

/**
 * How many runs a user expects from one over. The choice is never changed. What comes of
 * it is filled in by the transaction that records the balls, see settle-predictions.ts.
 */
@Entity({ name: 'predictions' })
@Unique('predictions_one_per_user_and_over', [
  'userId',
  'matchId',
  'round',
  'inningsNumber',
  'overNumber',
])
@Index('predictions_pending_idx', ['matchId', 'round', 'inningsNumber', 'overNumber'], {
  where: `status IN ('submitted', 'locked')`,
})
@Index('predictions_leaderboard_idx', ['matchId', 'userId', 'points'], {
  where: `status = 'scored'`,
})
@Check('predictions_round_positive', `round >= 1`)
@Check('predictions_innings_number_range', `innings_number BETWEEN 1 AND 4`)
@Check('predictions_over_number_range', `over_number BETWEEN 0 AND 49`)
@Check('predictions_started_has_innings', `status = 'submitted' OR innings_id IS NOT NULL`)
@Check('predictions_actual_runs_not_negative', `actual_runs >= 0`)
@Check(
  'predictions_result_complete',
  `num_nonnulls(actual_runs, actual_bucket, points, scored_at)
    = CASE WHEN status = 'scored' THEN 4 ELSE 0 END`,
)
@Check(
  'predictions_bucket_matches_runs',
  `actual_bucket = CASE WHEN actual_runs <= 5 THEN '0-5'::runs_bucket
    WHEN actual_runs <= 10 THEN '6-10'::runs_bucket ELSE '11+'::runs_bucket END`,
)
@Check(
  'predictions_points_follow_rule',
  `points = CASE WHEN actual_bucket = predicted_bucket THEN 10
    WHEN actual_bucket = '6-10' OR predicted_bucket = '6-10' THEN 3 ELSE 0 END`,
)
export class Prediction {
  @PrimaryGeneratedColumn('uuid', { primaryKeyConstraintName: 'predictions_pkey' })
  id!: string;

  @Column('uuid', { name: 'user_id' })
  userId!: string;

  @ManyToOne(() => User, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'user_id', foreignKeyConstraintName: 'predictions_user_id_fkey' })
  user?: User;

  @Column('text', { name: 'match_id' })
  matchId!: string;

  @ManyToOne(() => Match, { onDelete: 'CASCADE', nullable: false })
  @JoinColumn({ name: 'match_id', foreignKeyConstraintName: 'predictions_match_id_fkey' })
  match?: Match;

  @Column('integer')
  round!: number;

  @Column('smallint', { name: 'innings_number' })
  inningsNumber!: number;

  /** Null until the innings begins, because it has no row before that. */
  @Column('uuid', { name: 'innings_id', nullable: true })
  inningsId!: string | null;

  /** Joined on both columns, so a prediction cannot point at an innings of another match. */
  @ManyToOne(() => Innings, { nullable: true })
  @JoinColumn([
    {
      name: 'innings_id',
      referencedColumnName: 'id',
      foreignKeyConstraintName: 'predictions_innings_id_match_id_fkey',
    },
    {
      name: 'match_id',
      referencedColumnName: 'matchId',
      foreignKeyConstraintName: 'predictions_innings_id_match_id_fkey',
    },
  ])
  innings?: Innings | null;

  /** Counted from 0, as in {@link Ball}. */
  @Column('smallint', { name: 'over_number' })
  overNumber!: number;

  @Column('enum', { name: 'predicted_bucket', enum: [...RUNS_BUCKETS], enumName: 'runs_bucket' })
  predictedBucket!: RunsBucket;

  @Column('enum', {
    enum: [...PREDICTION_STATUSES],
    enumName: 'prediction_status',
    default: 'submitted',
  })
  status!: PredictionStatus;

  /** This and the next three are null until the prediction is scored. */
  @Column('smallint', { name: 'actual_runs', nullable: true })
  actualRuns!: number | null;

  @Column('enum', {
    name: 'actual_bucket',
    enum: [...RUNS_BUCKETS],
    enumName: 'runs_bucket',
    nullable: true,
  })
  actualBucket!: RunsBucket | null;

  @Column('smallint', { nullable: true })
  points!: number | null;

  @Column('timestamptz', { name: 'scored_at', nullable: true })
  scoredAt!: Date | null;

  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  createdAt!: Date;
}
