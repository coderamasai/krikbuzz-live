import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { Match } from '../matches/match.entity.js';
import { User } from '../users/user.entity.js';

export const PREDICTION_EVENT_TYPES = ['submitted', 'locked', 'scored', 'void'] as const;
export type PredictionEventType = (typeof PREDICTION_EVENT_TYPES)[number];

/**
 * Something that live connections have to be told. Written in the transaction that makes
 * the change, so there is an event exactly if the change was committed. Every server
 * process finds it here, whichever one made the change.
 */
@Entity({ name: 'prediction_events' })
@Index('prediction_events_match_id_id_idx', ['matchId', 'id'])
@Check('prediction_events_submitted_has_user', `(type = 'submitted') = (user_id IS NOT NULL)`)
@Check('prediction_events_scored_has_runs', `(type = 'scored') = (actual_runs IS NOT NULL)`)
export class PredictionEvent {
  /** Rises in the order of the commits. The driver returns this type as text. */
  @PrimaryGeneratedColumn('identity', {
    type: 'bigint',
    generatedIdentity: 'ALWAYS',
    primaryKeyConstraintName: 'prediction_events_pkey',
  })
  id!: string;

  @Column('text', { name: 'match_id' })
  matchId!: string;

  @ManyToOne(() => Match, { onDelete: 'CASCADE', nullable: false })
  @JoinColumn({ name: 'match_id', foreignKeyConstraintName: 'prediction_events_match_id_fkey' })
  match?: Match;

  @Column('enum', { enum: [...PREDICTION_EVENT_TYPES], enumName: 'prediction_event_type' })
  type!: PredictionEventType;

  @Column('integer')
  round!: number;

  @Column('smallint', { name: 'innings_number' })
  inningsNumber!: number;

  @Column('smallint', { name: 'over_number' })
  overNumber!: number;

  /** Whom the event is for. Null means everybody. */
  @Column('uuid', { name: 'user_id', nullable: true })
  userId!: string | null;

  @ManyToOne(() => User, { onDelete: 'CASCADE', nullable: true })
  @JoinColumn({ name: 'user_id', foreignKeyConstraintName: 'prediction_events_user_id_fkey' })
  user?: User | null;

  @Column('smallint', { name: 'actual_runs', nullable: true })
  actualRuns!: number | null;

  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  createdAt!: Date;
}
