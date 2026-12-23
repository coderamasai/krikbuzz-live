import { Check, Column, Entity, JoinColumn, OneToOne, PrimaryColumn } from 'typeorm';
import { Match } from '../matches/match.entity.js';

/** The number of the newest finished innings summary of a match. See innings-summary-jobs.ts. */
@Entity({ name: 'summary_counters' })
@Check('summary_counters_last_sequence_not_negative', `last_sequence >= 0`)
export class SummaryCounter {
  @PrimaryColumn('text', { name: 'match_id', primaryKeyConstraintName: 'summary_counters_pkey' })
  matchId!: string;

  @OneToOne(() => Match, { onDelete: 'CASCADE', nullable: false })
  @JoinColumn({ name: 'match_id', foreignKeyConstraintName: 'summary_counters_match_id_fkey' })
  match?: Match;

  @Column('integer', { name: 'last_sequence', default: 0 })
  lastSequence!: number;
}
