import { ConflictException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { isUniqueViolation } from '../common/is-unique-violation.js';
import { User } from './user.entity.js';

@Injectable()
export class UsersService {
  constructor(@InjectRepository(User) private readonly users: Repository<User>) {}

  /** Role and status are not parameters: the database defaults make every new user an active fan. */
  async create(input: { name: string; email: string; passwordHash: string }): Promise<User> {
    const { name, email, passwordHash } = input;
    try {
      return await this.users.save(this.users.create({ name, email, passwordHash }));
    } catch (error) {
      // Relies on the constraint and not a prior lookup, which two simultaneous signups could pass.
      if (isUniqueViolation(error, 'users_email_key')) {
        throw new ConflictException('An account with this email already exists');
      }
      throw error;
    }
  }

  findById(id: string): Promise<User | null> {
    return this.users.findOneBy({ id });
  }

  findByEmailWithPasswordHash(email: string): Promise<User | null> {
    return this.users
      .createQueryBuilder('user')
      .addSelect('user.passwordHash')
      .where('user.email = :email', { email })
      .getOne();
  }

  list(page: { limit: number; offset: number }): Promise<[User[], number]> {
    return this.users.findAndCount({
      order: { createdAt: 'DESC', id: 'ASC' },
      take: page.limit,
      skip: page.offset,
    });
  }
}
