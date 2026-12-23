import {
  MATCH_FORMATS,
  MATCH_STATUSES,
  type MatchFormat,
  type MatchStatus,
} from '@krikbuzz/shared';
import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm';
import { Team } from './team.entity.js';

@Entity({ name: 'matches' })
@Index('matches_status_starts_at_idx', ['status', 'startsAt'])
@Check('matches_id_format', `id ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND char_length(id) <= 64`)
@Check('matches_teams_differ', `home_team_id <> away_team_id`)
@Check('matches_overs_range', `overs_per_innings BETWEEN 1 AND 50`)
@Check('matches_round_positive', `round >= 1`)
@Check('matches_last_sequence_not_negative', `last_sequence >= 0`)
@Check('matches_started_has_start_time', `status = 'scheduled' OR starts_at IS NOT NULL`)
export class Match {
  @PrimaryColumn('text', { primaryKeyConstraintName: 'matches_pkey' })
  id!: string;

  @Column('enum', { enum: [...MATCH_FORMATS], enumName: 'match_format' })
  format!: MatchFormat;

  /** Null means unlimited overs. */
  @Column('smallint', { name: 'overs_per_innings', nullable: true })
  oversPerInnings!: number | null;

  @Column('text')
  competition!: string;

  @Column('text')
  venue!: string;

  @Column('uuid', { name: 'home_team_id' })
  homeTeamId!: string;

  @ManyToOne(() => Team, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'home_team_id', foreignKeyConstraintName: 'matches_home_team_id_fkey' })
  homeTeam?: Team;

  @Column('uuid', { name: 'away_team_id' })
  awayTeamId!: string;

  @ManyToOne(() => Team, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'away_team_id', foreignKeyConstraintName: 'matches_away_team_id_fkey' })
  awayTeam?: Team;

  @Column('enum', { enum: [...MATCH_STATUSES], enumName: 'match_status', default: 'scheduled' })
  status!: MatchStatus;

  @Column('timestamptz', { name: 'starts_at', nullable: true })
  startsAt!: Date | null;

  /** A simulated match is played again and again. Every playing is one round. */
  @Column('integer', { default: 1 })
  round!: number;

  /** The sequence number of the newest ball. Only raised while the row is locked. */
  @Column('integer', { name: 'last_sequence', default: 0 })
  lastSequence!: number;

  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ type: 'timestamptz', name: 'updated_at' })
  updatedAt!: Date;
}
