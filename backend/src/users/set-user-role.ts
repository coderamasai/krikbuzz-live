import type { UserRole } from '@krikbuzz/shared';
import type { DataSource } from 'typeorm';
import { User } from './user.entity.js';

/** Changes the role of an existing account. Returns false if there is no such account. */
export async function setUserRole(
  dataSource: DataSource,
  email: string,
  role: UserRole,
): Promise<boolean> {
  const result = await dataSource.getRepository(User).update({ email }, { role });
  return result.affected === 1;
}
