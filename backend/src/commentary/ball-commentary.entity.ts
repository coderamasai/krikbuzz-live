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

export const COMMENTARY_JOB_STATUSES = ['pending', 'generating', 'ready', 'unavailable'] as const;
export type CommentaryJobStatus = (typeof COMMENTARY_JOB_STATUSES)[number];

/**
 * The AI commentary of one ball: first the job, then its result. Created together with the
 * ball by MatchScorer, and finished by the CommentaryWorker. See the AddAiCommentary migration.
 */
@Entity({ name: 'ball_commentaries' })
@Unique('ball_commentaries_match_id_ball_sequence_key', ['matchId', 'ballSequence'])
@Unique('ball_commentaries_match_id_sequence_key', ['matchId', 'sequence'])
@Index('ball_commentaries_due_idx', ['nextAttemptAt'], {
  where: `status IN ('pending', 'generating')`,
})
@Check('ball_commentaries_innings_number_range', `innings_number BETWEEN 1 AND 4`)
@Check('ball_commentaries_sequence_positive', `sequence >= 1`)
@Check(
  'ball_commentaries_finished_has_sequence',
  `(status IN ('ready', 'unavailable')) = (sequence IS NOT NULL)`,
)
@Check('ball_commentaries_ready_has_text', `(status = 'ready') = (commentary_text IS NOT NULL)`)
@Check('ball_commentaries_ready_has_time', `(status = 'ready') = (generated_at IS NOT NULL)`)
@Check(
  'ball_commentaries_ready_has_model',
  `status <> 'ready' OR (provider IS NOT NULL AND model IS NOT NULL)`,
)
@Check(
  'ball_commentaries_generating_has_lease',
  `(status = 'generating') = (lease_until IS NOT NULL)`,
)
@Check('ball_commentaries_text_length', `char_length(commentary_text) BETWEEN 1 AND 160`)
@Check('ball_commentaries_attempts_not_negative', `attempts >= 0`)
@Check('ball_commentaries_last_error_length', `char_length(last_error) BETWEEN 1 AND 80`)
export class BallCommentary {
  @PrimaryGeneratedColumn('uuid', { primaryKeyConstraintName: 'ball_commentaries_pkey' })
  id!: string;

  @Column('text', { name: 'match_id' })
  matchId!: string;

  @Column('integer', { name: 'ball_sequence' })
  ballSequence!: number;

  /** Deleted with its ball, for example when old rounds are tidied up. */
  @ManyToOne(() => Ball, { onDelete: 'CASCADE', nullable: false })
  @JoinColumn([
    {
      name: 'match_id',
      referencedColumnName: 'matchId',
      foreignKeyConstraintName: 'ball_commentaries_ball_fkey',
    },
    {
      name: 'ball_sequence',
      referencedColumnName: 'sequence',
      foreignKeyConstraintName: 'ball_commentaries_ball_fkey',
    },
  ])
  ball?: Ball;

  @Column('smallint', { name: 'innings_number' })
  inningsNumber!: number;

  @Column('enum', {
    enum: [...COMMENTARY_JOB_STATUSES],
    enumName: 'commentary_status',
    default: 'pending',
  })
  status!: CommentaryJobStatus;

  /** The order in which lines were finished. Null while the job is open. */
  @Column('integer', { nullable: true })
  sequence!: number | null;

  @Column('text', { name: 'commentary_text', nullable: true })
  text!: string | null;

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

  @Column('timestamptz', { name: 'generated_at', nullable: true })
  generatedAt!: Date | null;
}
