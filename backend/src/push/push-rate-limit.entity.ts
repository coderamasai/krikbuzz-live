import { Column, Entity, JoinColumn, OneToOne, PrimaryColumn } from 'typeorm';
import { User } from '../users/user.entity.js';

/** The latest changes of a user to their push subscriptions. See push-subscriptions.service.ts. */
@Entity({ name: 'push_rate_limits' })
export class PushRateLimit {
  @PrimaryColumn('uuid', { name: 'user_id', primaryKeyConstraintName: 'push_rate_limits_pkey' })
  userId!: string;

  @OneToOne(() => User, { onDelete: 'CASCADE', nullable: false })
  @JoinColumn({ name: 'user_id', foreignKeyConstraintName: 'push_rate_limits_user_id_fkey' })
  user?: User;

  /** Times from the clock of the database, so that every server process counts alike. */
  @Column('timestamptz', { array: true })
  attempts!: Date[];
}
