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
import { PushSubscriptionRecord } from './push-subscription.entity.js';
import { WicketAlert } from './wicket-alert.entity.js';

export const WICKET_DELIVERY_STATUSES = [
  'pending',
  'sending',
  'sent',
  'failed',
  'expired',
] as const;
export type WicketDeliveryStatus = (typeof WICKET_DELIVERY_STATUSES)[number];

/**
 * One wicket for one browser: pending until its push service has taken the message, however
 * many attempts and server processes that needs. Its key is the wicket and the browser, so a
 * browser has one delivery of a wicket at most. See the AddWicketAlertDeliveries migration.
 */
@Entity({ name: 'wicket_alert_deliveries' })
@Index('wicket_alert_deliveries_due_idx', ['nextAttemptAt'], { where: `status = 'pending'` })
@Index('wicket_alert_deliveries_lease_idx', ['leaseUntil'], { where: `status = 'sending'` })
@Index('wicket_alert_deliveries_finished_idx', ['finishedAt'], {
  where: 'finished_at IS NOT NULL',
})
@Index('wicket_alert_deliveries_subscription_id_idx', ['subscriptionId'])
@Check(
  'wicket_alert_deliveries_sending_has_lease',
  `(status = 'sending') = (lease_until IS NOT NULL)`,
)
@Check(
  'wicket_alert_deliveries_finished_has_time',
  `(status NOT IN ('pending', 'sending')) = (finished_at IS NOT NULL)`,
)
@Check(
  'wicket_alert_deliveries_attempts_counted',
  `attempts >= 0 AND (status NOT IN ('sending', 'sent') OR attempts > 0)`,
)
@Check('wicket_alert_deliveries_last_error_length', `char_length(last_error) BETWEEN 1 AND 80`)
export class WicketAlertDelivery {
  @PrimaryColumn('text', {
    name: 'match_id',
    primaryKeyConstraintName: 'wicket_alert_deliveries_pkey',
  })
  matchId!: string;

  @PrimaryColumn('integer', {
    name: 'ball_sequence',
    primaryKeyConstraintName: 'wicket_alert_deliveries_pkey',
  })
  ballSequence!: number;

  @PrimaryColumn('uuid', {
    name: 'subscription_id',
    primaryKeyConstraintName: 'wicket_alert_deliveries_pkey',
  })
  subscriptionId!: string;

  @ManyToOne(() => WicketAlert, { onDelete: 'CASCADE', nullable: false })
  @JoinColumn([
    {
      name: 'match_id',
      referencedColumnName: 'matchId',
      foreignKeyConstraintName: 'wicket_alert_deliveries_alert_fkey',
    },
    {
      name: 'ball_sequence',
      referencedColumnName: 'ballSequence',
      foreignKeyConstraintName: 'wicket_alert_deliveries_alert_fkey',
    },
  ])
  alert?: WicketAlert;

  @ManyToOne(() => PushSubscriptionRecord, { onDelete: 'CASCADE', nullable: false })
  @JoinColumn({
    name: 'subscription_id',
    foreignKeyConstraintName: 'wicket_alert_deliveries_subscription_id_fkey',
  })
  subscription?: PushSubscriptionRecord;

  @Column('enum', {
    enum: [...WICKET_DELIVERY_STATUSES],
    enumName: 'wicket_delivery_status',
    default: 'pending',
  })
  status!: WicketDeliveryStatus;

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

  @Column('timestamptz', { name: 'finished_at', nullable: true })
  finishedAt!: Date | null;
}
