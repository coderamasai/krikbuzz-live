import { Check, Column, Entity, JoinColumn, OneToOne, PrimaryColumn } from 'typeorm';
import { Match } from '../matches/match.entity.js';

/**
 * The number of the newest approved message of a match. Exists from its first message on.
 * Written only together with that message, see chat.service.ts.
 */
@Entity({ name: 'chat_counters' })
@Check('chat_counters_last_sequence_not_negative', `last_sequence >= 0`)
export class ChatCounter {
  @PrimaryColumn('text', { name: 'match_id', primaryKeyConstraintName: 'chat_counters_pkey' })
  matchId!: string;

  @OneToOne(() => Match, { onDelete: 'CASCADE', nullable: false })
  @JoinColumn({ name: 'match_id', foreignKeyConstraintName: 'chat_counters_match_id_fkey' })
  match?: Match;

  @Column('integer', { name: 'last_sequence', default: 0 })
  lastSequence!: number;
}
