import { Check, Column, Entity, JoinColumn, OneToOne, PrimaryColumn } from 'typeorm';
import { Match } from '../matches/match.entity.js';

/** The number of the newest finished commentary line of a match. See commentary.worker.ts. */
@Entity({ name: 'commentary_counters' })
@Check('commentary_counters_last_sequence_not_negative', `last_sequence >= 0`)
export class CommentaryCounter {
  @PrimaryColumn('text', { name: 'match_id', primaryKeyConstraintName: 'commentary_counters_pkey' })
  matchId!: string;

  @OneToOne(() => Match, { onDelete: 'CASCADE', nullable: false })
  @JoinColumn({ name: 'match_id', foreignKeyConstraintName: 'commentary_counters_match_id_fkey' })
  match?: Match;

  @Column('integer', { name: 'last_sequence', default: 0 })
  lastSequence!: number;
}
