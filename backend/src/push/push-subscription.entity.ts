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
  UpdateDateColumn,
} from 'typeorm';
import { Match } from '../matches/match.entity.js';
import { User } from '../users/user.entity.js';

/**
 * A browser of a signed-in fan that gets a notification for every wicket of a match. See the
 * AddWicketAlerts migration. The endpoint and keys are secrets of the browser: never logged.
 */
@Entity({ name: 'push_subscriptions' })
@Unique('push_subscriptions_match_id_endpoint_key', ['matchId', 'endpoint'])
@Index('push_subscriptions_user_id_idx', ['userId'])
@Check(
  'push_subscriptions_endpoint_https',
  `endpoint LIKE 'https://%' AND char_length(endpoint) <= 1000`,
)
@Check('push_subscriptions_p256dh_format', `p256dh ~ '^B[A-Za-z0-9_-]{86}$'`)
@Check('push_subscriptions_auth_format', `auth ~ '^[A-Za-z0-9_-]{22}$'`)
export class PushSubscriptionRecord {
  @PrimaryGeneratedColumn('uuid', { primaryKeyConstraintName: 'push_subscriptions_pkey' })
  id!: string;

  @Column('uuid', { name: 'user_id' })
  userId!: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE', nullable: false })
  @JoinColumn({ name: 'user_id', foreignKeyConstraintName: 'push_subscriptions_user_id_fkey' })
  user?: User;

  @Column('text', { name: 'match_id' })
  matchId!: string;

  @ManyToOne(() => Match, { onDelete: 'CASCADE', nullable: false })
  @JoinColumn({ name: 'match_id', foreignKeyConstraintName: 'push_subscriptions_match_id_fkey' })
  match?: Match;

  @Column('text')
  endpoint!: string;

  @Column('text')
  p256dh!: string;

  @Column('text')
  auth!: string;

  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ type: 'timestamptz', name: 'updated_at' })
  updatedAt!: Date;
}
