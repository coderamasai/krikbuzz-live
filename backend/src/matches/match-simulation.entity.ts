import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  OneToOne,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm';
import { Match } from './match.entity.js';

export const SIMULATION_STATES = ['running', 'stopped'] as const;
export type SimulationState = (typeof SIMULATION_STATES)[number];

/** Exists only for matches that the simulator may play. */
@Entity({ name: 'match_simulations' })
@Check('match_simulations_lease_complete', `(lease_owner IS NULL) = (lease_expires_at IS NULL)`)
@Check('match_simulations_stopped_has_no_lease', `state = 'running' OR lease_owner IS NULL`)
export class MatchSimulation {
  @PrimaryColumn('text', { name: 'match_id', primaryKeyConstraintName: 'match_simulations_pkey' })
  matchId!: string;

  @OneToOne(() => Match, { onDelete: 'CASCADE', nullable: false })
  @JoinColumn({ name: 'match_id', foreignKeyConstraintName: 'match_simulations_match_id_fkey' })
  match?: Match;

  /** What the administrator asked for. Survives a restart of the server. */
  @Column('enum', {
    enum: [...SIMULATION_STATES],
    enumName: 'simulation_state',
    default: 'stopped',
  })
  state!: SimulationState;

  /** The one server process that may bowl. */
  @Column('uuid', { name: 'lease_owner', nullable: true })
  leaseOwner!: string | null;

  /** After this moment another process may take over. */
  @Column('timestamptz', { name: 'lease_expires_at', nullable: true })
  leaseExpiresAt!: Date | null;

  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ type: 'timestamptz', name: 'updated_at' })
  updatedAt!: Date;
}
