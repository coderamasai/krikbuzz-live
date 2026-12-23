import { USER_ROLES, USER_STATUSES, type UserRole, type UserStatus } from '@krikbuzz/shared';
import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  Unique,
  UpdateDateColumn,
} from 'typeorm';

@Entity({ name: 'users' })
@Unique('users_email_key', ['email'])
@Check('users_email_normalized', `email = lower(btrim(email))`)
@Check('users_email_length', `char_length(email) BETWEEN 3 AND 254`)
@Check('users_name_length', `char_length(name) BETWEEN 1 AND 80`)
@Check('users_password_hash_argon2id', `password_hash LIKE '$argon2id$%'`)
export class User {
  @PrimaryGeneratedColumn('uuid', { primaryKeyConstraintName: 'users_pkey' })
  id!: string;

  @Column('text')
  name!: string;

  @Column('text')
  email!: string;

  /** Left out of every query unless it is selected by name. */
  @Column('text', { name: 'password_hash', select: false })
  passwordHash?: string;

  @Column('enum', { enum: [...USER_ROLES], enumName: 'user_role', default: 'fan' })
  role!: UserRole;

  @Column('enum', { enum: [...USER_STATUSES], enumName: 'user_status', default: 'active' })
  status!: UserStatus;

  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ type: 'timestamptz', name: 'updated_at' })
  updatedAt!: Date;
}
