import { PLAYER_ROLES, type PlayerRole } from '@krikbuzz/shared';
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
import { Team } from './team.entity.js';

@Entity({ name: 'players' })
@Unique('players_team_id_name_key', ['teamId', 'name'])
@Unique('players_team_id_batting_position_key', ['teamId', 'battingPosition'])
@Check('players_name_length', `char_length(name) BETWEEN 1 AND 80`)
@Check('players_batting_position_range', `batting_position BETWEEN 1 AND 11`)
export class Player {
  @PrimaryGeneratedColumn('uuid', { primaryKeyConstraintName: 'players_pkey' })
  id!: string;

  @Column('uuid', { name: 'team_id' })
  teamId!: string;

  @ManyToOne(() => Team, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'team_id', foreignKeyConstraintName: 'players_team_id_fkey' })
  team?: Team;

  @Column('text')
  name!: string;

  @Column('enum', { enum: [...PLAYER_ROLES], enumName: 'player_role' })
  role!: PlayerRole;

  @Column('smallint', { name: 'batting_position' })
  battingPosition!: number;

  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ type: 'timestamptz', name: 'updated_at' })
  updatedAt!: Date;
}
