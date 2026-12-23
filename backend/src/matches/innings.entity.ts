import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
  UpdateDateColumn,
} from 'typeorm';
import { Match } from './match.entity.js';
import { Team } from './team.entity.js';

@Entity({ name: 'innings' })
@Unique('innings_match_id_round_number_key', ['matchId', 'round', 'number'])
@Unique('innings_id_match_id_key', ['id', 'matchId'])
@Check('innings_round_positive', `round >= 1`)
@Check('innings_number_range', `number BETWEEN 1 AND 4`)
@Check('innings_target_only_in_chase', `target IS NULL OR (target > 0 AND number > 1)`)
@Check('innings_total_runs_not_negative', `total_runs >= 0`)
@Check('innings_wickets_range', `wickets BETWEEN 0 AND 10`)
@Check('innings_legal_balls_not_negative', `legal_balls >= 0`)
export class Innings {
  @PrimaryGeneratedColumn('uuid', { primaryKeyConstraintName: 'innings_pkey' })
  id!: string;

  @Column('text', { name: 'match_id' })
  matchId!: string;

  @ManyToOne(() => Match, { onDelete: 'CASCADE', nullable: false })
  @JoinColumn({ name: 'match_id', foreignKeyConstraintName: 'innings_match_id_fkey' })
  match?: Match;

  @Column('integer')
  round!: number;

  @Column('smallint')
  number!: number;

  @Column('uuid', { name: 'batting_team_id' })
  battingTeamId!: string;

  @ManyToOne(() => Team, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'batting_team_id', foreignKeyConstraintName: 'innings_batting_team_id_fkey' })
  battingTeam?: Team;

  /** Runs needed to win, for a chasing side. */
  @Column('smallint', { nullable: true })
  target!: number | null;

  /** This total and the two below are a cache of what the balls add up to. */
  @Column('smallint', { name: 'total_runs', default: 0 })
  totalRuns!: number;

  @Column('smallint', { default: 0 })
  wickets!: number;

  @Column('smallint', { name: 'legal_balls', default: 0 })
  legalBalls!: number;

  @Column('timestamptz', { name: 'closed_at', nullable: true })
  closedAt!: Date | null;

  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ type: 'timestamptz', name: 'updated_at' })
  updatedAt!: Date;
}
