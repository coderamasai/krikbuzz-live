import { Column, Entity, JoinColumn, OneToOne, PrimaryColumn } from 'typeorm';
import { User } from '../users/user.entity.js';

/** The latest questions of a user to Ask the Match. See ask.service.ts. */
@Entity({ name: 'ask_rate_limits' })
export class AskRateLimit {
  @PrimaryColumn('uuid', { name: 'user_id', primaryKeyConstraintName: 'ask_rate_limits_pkey' })
  userId!: string;

  @OneToOne(() => User, { onDelete: 'CASCADE', nullable: false })
  @JoinColumn({ name: 'user_id', foreignKeyConstraintName: 'ask_rate_limits_user_id_fkey' })
  user?: User;

  /** Times from the clock of the database, so that every server process counts alike. */
  @Column('timestamptz', { array: true })
  attempts!: Date[];
}
