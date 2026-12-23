import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
} from 'typeorm';
import { Match } from '../matches/match.entity.js';
import { User } from '../users/user.entity.js';

export const CHAT_MODERATION_STATUSES = ['approved', 'blocked'] as const;
export type ChatModerationStatus = (typeof CHAT_MODERATION_STATUSES)[number];

/**
 * A message that a fan sent to the chat of a match. Only approved messages have a sequence
 * number, and only they are ever shown. Blocked ones are kept so that a retry gets the same
 * answer without asking the moderator again.
 */
@Entity({ name: 'chat_messages' })
@Unique('chat_messages_match_id_sequence_key', ['matchId', 'sequence'])
@Unique('chat_messages_user_id_idempotency_key_key', ['userId', 'idempotencyKey'])
@Check('chat_messages_sequence_positive', `sequence >= 1`)
@Check(
  'chat_messages_approved_has_sequence',
  `(moderation_status = 'approved') = (sequence IS NOT NULL)`,
)
@Check(
  'chat_messages_blocked_has_category',
  `(moderation_status = 'blocked') = (moderation_category IS NOT NULL)`,
)
@Check('chat_messages_text_length', `char_length(message_text) BETWEEN 1 AND 280`)
@Check('chat_messages_text_trimmed', `message_text = btrim(message_text)`)
@Check('chat_messages_category_length', `char_length(moderation_category) BETWEEN 1 AND 40`)
@Check('chat_messages_idempotency_key_format', `idempotency_key ~ '^[A-Za-z0-9_-]{8,64}$'`)
export class ChatMessage {
  @PrimaryGeneratedColumn('uuid', { primaryKeyConstraintName: 'chat_messages_pkey' })
  id!: string;

  @Column('text', { name: 'match_id' })
  matchId!: string;

  @ManyToOne(() => Match, { onDelete: 'CASCADE', nullable: false })
  @JoinColumn({ name: 'match_id', foreignKeyConstraintName: 'chat_messages_match_id_fkey' })
  match?: Match;

  @Column('uuid', { name: 'user_id' })
  userId!: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE', nullable: false })
  @JoinColumn({ name: 'user_id', foreignKeyConstraintName: 'chat_messages_user_id_fkey' })
  user?: User;

  /** Null for a blocked message. */
  @Column('integer', { nullable: true })
  sequence!: number | null;

  @Column('text', { name: 'message_text' })
  text!: string;

  @Column('enum', {
    name: 'moderation_status',
    enum: [...CHAT_MODERATION_STATUSES],
    enumName: 'chat_moderation_status',
  })
  moderationStatus!: ChatModerationStatus;

  @Column('text', { name: 'moderation_category', nullable: true })
  moderationCategory!: string | null;

  @Column('text', { name: 'idempotency_key', nullable: true })
  idempotencyKey!: string | null;

  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  createdAt!: Date;
}
