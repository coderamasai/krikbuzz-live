import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
} from 'typeorm';
import { Ball } from '../matches/ball.entity.js';

export const WICKET_ALERT_STATUSES = [
  'pending',
  'sending',
  'sent',
  'expired',
  'skipped',
  'failed',
] as const;
export type WicketAlertStatus = (typeof WICKET_ALERT_STATUSES)[number];

/**
 * The notification of one wicket: written by MatchScorer with the ball. After the commit the
 * WicketAlertWorker hands it out, one WicketAlertDelivery for each browser, and finishes it when
 * none of them is open any more. Its key is the ball, so a wicket has one alert at most. See the
 * AddWicketAlerts and AddWicketAlertDeliveries migrations.
 */
@Entity({ name: 'wicket_alerts' })
@Index('wicket_alerts_pending_idx', ['createdAt'], { where: `status = 'pending'` })
@Index('wicket_alerts_sending_idx', ['createdAt'], { where: `status = 'sending'` })
@Check(
  'wicket_alerts_claimed_has_time',
  `(status NOT IN ('sending', 'sent') OR claimed_at IS NOT NULL)
   AND (status NOT IN ('pending', 'skipped') OR claimed_at IS NULL)`,
)
@Check(
  'wicket_alerts_finished_has_time',
  `(status NOT IN ('pending', 'sending')) = (finished_at IS NOT NULL)`,
)
@Check('wicket_alerts_sending_has_message', `status <> 'sending' OR message IS NOT NULL`)
@Check('wicket_alerts_counts_not_negative', `delivered >= 0 AND failed >= 0 AND removed >= 0`)
export class WicketAlert {
  @PrimaryColumn('text', { name: 'match_id', primaryKeyConstraintName: 'wicket_alerts_pkey' })
  matchId!: string;

  @PrimaryColumn('integer', {
    name: 'ball_sequence',
    primaryKeyConstraintName: 'wicket_alerts_pkey',
  })
  ballSequence!: number;

  @ManyToOne(() => Ball, { onDelete: 'CASCADE', nullable: false })
  @JoinColumn([
    {
      name: 'match_id',
      referencedColumnName: 'matchId',
      foreignKeyConstraintName: 'wicket_alerts_ball_fkey',
    },
    {
      name: 'ball_sequence',
      referencedColumnName: 'sequence',
      foreignKeyConstraintName: 'wicket_alerts_ball_fkey',
    },
  ])
  ball?: Ball;

  @Column('enum', {
    enum: [...WICKET_ALERT_STATUSES],
    enumName: 'wicket_alert_status',
    default: 'pending',
  })
  status!: WicketAlertStatus;

  /** The payload, as JSON: every attempt for every browser sends the same. */
  @Column('text', { nullable: true })
  message!: string | null;

  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  createdAt!: Date;

  @Column('timestamptz', { name: 'claimed_at', nullable: true })
  claimedAt!: Date | null;

  @Column('timestamptz', { name: 'finished_at', nullable: true })
  finishedAt!: Date | null;

  @Column('integer', { default: 0 })
  delivered!: number;

  @Column('integer', { default: 0 })
  failed!: number;

  @Column('integer', { default: 0 })
  removed!: number;
}
