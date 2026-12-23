import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  Unique,
  UpdateDateColumn,
} from 'typeorm';

@Entity({ name: 'teams' })
@Unique('teams_name_key', ['name'])
@Unique('teams_code_key', ['code'])
@Check('teams_name_length', `char_length(name) BETWEEN 1 AND 60`)
@Check('teams_code_format', `code ~ '^[A-Z0-9]{2,4}$'`)
export class Team {
  @PrimaryGeneratedColumn('uuid', { primaryKeyConstraintName: 'teams_pkey' })
  id!: string;

  @Column('text')
  name!: string;

  /** Short name for scoreboards, such as CMC. */
  @Column('text')
  code!: string;

  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ type: 'timestamptz', name: 'updated_at' })
  updatedAt!: Date;
}
