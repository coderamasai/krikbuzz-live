import type { InningsHighlight } from '@krikbuzz/shared';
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
import { Ball } from '../matches/ball.entity.js';
import { Innings } from '../matches/innings.entity.js';

export const SUMMARY_JOB_STATUSES = ['pending', 'generating', 'ready', 'unavailable'] as const;
export type SummaryJobStatus = (typeof SUMMARY_JOB_STATUSES)[number];

/**
 * The AI summary of one innings: first the job, then its result. Created by MatchScorer with
 * the ball that ends the innings, and finished by the InningsSummaryWorker. See the
 * AddInningsSummaries migration, which also checks the shape of the highlights.
 */
@Entity({ name: 'innings_summaries' })
@Unique('innings_summaries_innings_id_key', ['inningsId'])
@Unique('innings_summaries_match_id_sequence_key', ['matchId', 'sequence'])
@Index('innings_summaries_due_idx', ['nextAttemptAt'], {
  where: `status IN ('pending', 'generating')`,
})
@Check('innings_summaries_innings_number_range', `innings_number BETWEEN 1 AND 4`)
@Check('innings_summaries_sequence_positive', `sequence >= 1`)
@Check(
  'innings_summaries_finished_has_sequence',
  `(status IN ('ready', 'unavailable')) = (sequence IS NOT NULL)`,
)
@Check(
  'innings_summaries_finished_has_time',
  `(status IN ('ready', 'unavailable')) = (completed_at IS NOT NULL)`,
)
@Check('innings_summaries_ready_has_highlights', `(status = 'ready') = (highlights IS NOT NULL)`)
@Check(
  'innings_summaries_three_highlights',
  `highlights IS NULL OR (jsonb_typeof(highlights) = 'array' AND jsonb_array_length(highlights) = 3)`,
)
@Check(
  'innings_summaries_ready_has_model',
  `status <> 'ready' OR (provider IS NOT NULL AND model IS NOT NULL)`,
)
@Check(
  'innings_summaries_generating_has_lease',
  `(status = 'generating') = (lease_until IS NOT NULL)`,
)
@Check('innings_summaries_attempts_not_negative', `attempts >= 0`)
@Check('innings_summaries_last_error_length', `char_length(last_error) BETWEEN 1 AND 80`)
export class InningsSummaryRecord {
  @PrimaryGeneratedColumn('uuid', { primaryKeyConstraintName: 'innings_summaries_pkey' })
  id!: string;

  @Column('text', { name: 'match_id' })
  matchId!: string;

  @Column('uuid', { name: 'innings_id' })
  inningsId!: string;

  /** Joined on both columns, so a summary cannot point at an innings of another match. */
  @ManyToOne(() => Innings, { onDelete: 'CASCADE', nullable: false })
  @JoinColumn([
    {
      name: 'innings_id',
      referencedColumnName: 'id',
      foreignKeyConstraintName: 'innings_summaries_innings_fkey',
    },
    {
      name: 'match_id',
      referencedColumnName: 'matchId',
      foreignKeyConstraintName: 'innings_summaries_innings_fkey',
    },
  ])
  innings?: Innings;

  @Column('smallint', { name: 'innings_number' })
  inningsNumber!: number;

  /** The ball that ended the innings. Live clients get the summary only after it. */
  @Column('integer', { name: 'last_ball_sequence' })
  lastBallSequence!: number;

  @ManyToOne(() => Ball, { onDelete: 'CASCADE', nullable: false })
  @JoinColumn([
    {
      name: 'match_id',
      referencedColumnName: 'matchId',
      foreignKeyConstraintName: 'innings_summaries_last_ball_fkey',
    },
    {
      name: 'last_ball_sequence',
      referencedColumnName: 'sequence',
      foreignKeyConstraintName: 'innings_summaries_last_ball_fkey',
    },
  ])
  lastBall?: Ball;

  @Column('enum', {
    enum: [...SUMMARY_JOB_STATUSES],
    enumName: 'innings_summary_status',
    default: 'pending',
  })
  status!: SummaryJobStatus;

  /** The order in which summaries were finished. Null while the job is open. */
  @Column('integer', { nullable: true })
  sequence!: number | null;

  /** Exactly three, and only when the summary is ready. */
  @Column('jsonb', { nullable: true })
  highlights!: InningsHighlight[] | null;

  @Column('text', { nullable: true })
  provider!: string | null;

  @Column('text', { nullable: true })
  model!: string | null;

  @Column('smallint', { default: 0 })
  attempts!: number;

  @Column('timestamptz', { name: 'next_attempt_at', default: () => 'now()' })
  nextAttemptAt!: Date;

  @Column('timestamptz', { name: 'lease_until', nullable: true })
  leaseUntil!: Date | null;

  @Column('text', { name: 'last_error', nullable: true })
  lastError!: string | null;

  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  createdAt!: Date;

  @Column('timestamptz', { name: 'completed_at', nullable: true })
  completedAt!: Date | null;
}
