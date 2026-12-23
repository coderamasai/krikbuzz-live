import { Column, Entity, JoinColumn, OneToOne, PrimaryColumn } from 'typeorm';
import { User } from '../users/user.entity.js';

/** The latest attempts of a user to send a chat message. See chat-rate-limiter.ts. */
@Entity({ name: 'chat_rate_limits' })
export class ChatRateLimit {
  @PrimaryColumn('uuid', { name: 'user_id', primaryKeyConstraintName: 'chat_rate_limits_pkey' })
  userId!: string;

  @OneToOne(() => User, { onDelete: 'CASCADE', nullable: false })
  @JoinColumn({ name: 'user_id', foreignKeyConstraintName: 'chat_rate_limits_user_id_fkey' })
  user?: User;

  /** Times from the clock of the database, so that every server process counts alike. */
  @Column('timestamptz', { array: true })
  attempts!: Date[];
}
